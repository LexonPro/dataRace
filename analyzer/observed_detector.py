"""
Observed-Order Conflict Detector for DataRace (Phase 4B).

Analyzes live SQL traces captured by `Tracer` to distinguish:
1. Potential / serialized / prevented conflicts (e.g., atomic UPDATE lock wait,
   SELECT FOR UPDATE serialization, SQLSTATE 40001/23505 rollback, blind WW overwrite)
2. Confirmed concurrency anomalies (Lost Update, Inventory Overselling, Write Skew,
   Inconsistent Read) with human-readable explanations and evidence.
"""

from dataclasses import asdict, dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

from datarace.analyzer.conflict_graph import ConflictGraph
from datarace.core.models import (
    AnomalyReport,
    AnomalyType,
    ConflictEdge,
    DependencyType,
    OpType,
    Operation,
    Schedule,
    Transaction,
)


_INVENTORY_KEY_HINTS = ("stock", "inventory", "qty", "quantity", "products", "seats", "coupons", "jobs", "bookings")
_FULFILLMENT_TABLES = {"orders", "bookings", "coupon_redemptions", "job_claims", "withdrawals"}


@dataclass
class PotentialConflict:
    """Non-anomalous or prevented concurrency contention observed in a trace."""

    conflict_kind: str  # ATOMIC_WW_CONTENTION, LOCK_SERIALIZED, SERIALIZATION_PREVENTED, ROLLED_BACK_CONFLICT, BLIND_WW_OVERWRITE, SEQUENTIAL_ACCESS
    involved_transactions: List[str]
    item_key: str
    reason: str
    sqlstates: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class ConfirmedAnomaly:
    """Verified concurrency anomaly derived from an observed DSG cycle or trace pattern."""

    anomaly_type: AnomalyType
    title: str
    description: str
    explanation: str
    involved_transactions: List[str]
    conflicting_keys: List[str]
    edges: List[ConflictEdge]
    evidence: List[str]
    suggested_fix: str
    invariant_failures: List[str] = field(default_factory=list)

    def to_anomaly_report(self, schedule: Optional[Schedule] = None) -> AnomalyReport:
        return AnomalyReport(
            anomaly_type=self.anomaly_type,
            title=self.title,
            description=self.description,
            involved_transactions=self.involved_transactions,
            conflicting_keys=self.conflicting_keys,
            conflict_edges=self.edges,
            counterexample_schedule=schedule or Schedule(
                schedule_id="observed_trace",
                steps=[],
                description="Observed live PostgreSQL trace",
            ),
            invariant_name=self.invariant_failures[0] if self.invariant_failures else None,
            actual_state="; ".join(self.evidence),
            reproduced=True,
            suggested_fix=self.suggested_fix,
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            "anomaly_type": self.anomaly_type.value,
            "title": self.title,
            "description": self.description,
            "explanation": self.explanation,
            "involved_transactions": self.involved_transactions,
            "conflicting_keys": self.conflicting_keys,
            "edges": [e.to_dict() for e in self.edges],
            "evidence": self.evidence,
            "suggested_fix": self.suggested_fix,
            "invariant_failures": self.invariant_failures,
        }


@dataclass
class ConflictAnalysisResult:
    """Complete output of observed-order conflict analysis."""

    graph: ConflictGraph
    cycles: List[List[ConflictEdge]]
    potential_conflicts: List[PotentialConflict]
    confirmed_anomalies: List[ConfirmedAnomaly]

    @property
    def has_confirmed_anomaly(self) -> bool:
        return len(self.confirmed_anomalies) > 0

    def to_dict(self) -> Dict[str, Any]:
        return {
            "edge_count": len(self.graph.edges),
            "cycle_count": len(self.cycles),
            "potential_conflicts": [p.to_dict() for p in self.potential_conflicts],
            "confirmed_anomalies": [c.to_dict() for c in self.confirmed_anomalies],
        }


class ObservedConflictDetector:
    """
    Analyzes ordered SQL transaction traces to detect lost updates and inventory overselling
    while eliminating false positives on safe SQL patterns.
    """

    def analyze(
        self,
        transactions: List[Transaction],
        invariant_failures: Optional[List[str]] = None,
    ) -> ConflictAnalysisResult:
        graph = ConflictGraph(transactions, mode="observed")
        cycles = graph.find_cycles()
        inv_fails = list(invariant_failures or [])

        potential_conflicts: List[PotentialConflict] = []
        confirmed_anomalies: List[ConfirmedAnomaly] = []

        tx_map = {tx.tx_id: tx for tx in transactions}
        op_map = {op.op_id: op for tx in transactions for op in tx.operations}

        # 1. Inspect aborted / error-prevented transactions first
        self._collect_prevented_or_aborted_conflicts(tx_map, potential_conflicts)

        # 2. Classify confirmed DSG cycles
        seen_cycle_sigs: Set[Tuple[str, Tuple[str, ...]]] = set()
        for cycle in cycles:
            involved_txs = sorted({e.source_tx for e in cycle} | {e.target_tx for e in cycle})
            keys_in_cycle = sorted({e.item_key for e in cycle})
            sig = (tuple(involved_txs), tuple(keys_in_cycle))
            if sig in seen_cycle_sigs:
                continue
            seen_cycle_sigs.add(sig)

            anomaly = self._classify_observed_cycle(cycle, tx_map, op_map, inv_fails)
            if anomaly is not None:
                confirmed_anomalies.append(anomaly)

        # 3. Record non-anomalous / acyclic conflicts as potential conflicts
        cycle_edge_ids = {
            (e.source_tx, e.target_tx, e.dep_type, e.item_key)
            for c in cycles
            for e in c
        }
        self._collect_acyclic_potential_conflicts(graph, tx_map, op_map, cycle_edge_ids, potential_conflicts)

        # 4. If an invariant failed concurrently without a cycle (e.g., cross-table fulfillment check),
        # surface an invariant-backed confirmation rather than hiding it.
        if inv_fails and not confirmed_anomalies:
            confirmed_anomalies.append(self._fallback_invariant_anomaly(transactions, graph, inv_fails))

        return ConflictAnalysisResult(
            graph=graph,
            cycles=cycles,
            potential_conflicts=potential_conflicts,
            confirmed_anomalies=confirmed_anomalies,
        )

    @staticmethod
    def _tx_window(tx: Transaction) -> Tuple[int, int]:
        seqs = [op.seq for op in tx.operations if op.seq > 0]
        if not seqs:
            return (0, 0)
        return (min(seqs), max(seqs))

    @staticmethod
    def _windows_overlap(tx1: Transaction, tx2: Transaction) -> bool:
        s1, e1 = ObservedConflictDetector._tx_window(tx1)
        s2, e2 = ObservedConflictDetector._tx_window(tx2)
        if not (s1 and s2):
            return False
        return s1 <= e2 and s2 <= e1

    @staticmethod
    def _op_writes_same_key(op: Operation, item_key: str) -> bool:
        if item_key in op.keys:
            return True
        table = item_key.split(":")[0]
        return any(k == f"{table}:*" or k == f"{table}:insert" for k in op.keys) and item_key.startswith(f"{table}:")

    def _collect_prevented_or_aborted_conflicts(
        self,
        tx_map: Dict[str, Transaction],
        potential_conflicts: List[PotentialConflict],
    ) -> None:
        committed_keys: Dict[str, List[str]] = {}
        for tx in tx_map.values():
            if tx.status != "ABORTED":
                for k in tx.write_set | tx.read_set | tx.lock_set:
                    committed_keys.setdefault(k, []).append(tx.tx_id)

        for tx in tx_map.values():
            tx_keys = tx.read_set | tx.lock_set | tx.write_set
            err_ops = [op for op in tx.operations if op.status == "ERROR"]
            sqlstates = [op.error_code for op in err_ops if op.error_code]
            if any(code in ("40001", "40P01", "23505") for code in sqlstates):
                touched = sorted(
                    {k for op in err_ops for k in op.keys}
                    | tx_keys
                )
                key_label = touched[0] if touched else "database"
                peers = [tid for tid in committed_keys.get(key_label, []) if tid != tx.tx_id]
                potential_conflicts.append(PotentialConflict(
                    conflict_kind="SERIALIZATION_PREVENTED",
                    involved_transactions=sorted({tx.tx_id, *peers}),
                    item_key=key_label,
                    reason=(
                        f"{tx.tx_id} aborted with PostgreSQL SQLSTATE {', '.join(sqlstates)}, "
                        "preventing concurrent corruption."
                    ),
                    sqlstates=sqlstates,
                ))
            elif tx.status == "ABORTED":
                overlapping_peers = [
                    other.tx_id
                    for other in tx_map.values()
                    if other.tx_id != tx.tx_id
                    and (tx_keys & (other.read_set | other.lock_set | other.write_set))
                ]
                if overlapping_peers:
                    shared = sorted(tx_keys & set().union(
                        *(tx_map[p].read_set | tx_map[p].lock_set | tx_map[p].write_set for p in overlapping_peers)
                    ))
                    potential_conflicts.append(PotentialConflict(
                        conflict_kind="ROLLED_BACK_CONFLICT",
                        involved_transactions=sorted([tx.tx_id, *overlapping_peers]),
                        item_key=shared[0] if shared else "unknown",
                        reason=f"{tx.tx_id} rolled back, leaving no committed conflicting modifications.",
                        sqlstates=sqlstates,
                    ))

    def _collect_acyclic_potential_conflicts(
        self,
        graph: ConflictGraph,
        tx_map: Dict[str, Transaction],
        op_map: Dict[str, Operation],
        cycle_edge_ids: Set[Tuple[str, str, DependencyType, str]],
        potential_conflicts: List[PotentialConflict],
    ) -> None:
        seen: Set[Tuple[Tuple[str, ...], str, str]] = set()
        for edge in graph.edges:
            if (edge.source_tx, edge.target_tx, edge.dep_type, edge.item_key) in cycle_edge_ids:
                continue

            t1 = tx_map[edge.source_tx]
            t2 = tx_map[edge.target_tx]
            op1 = op_map.get(edge.source_op_id)
            op2 = op_map.get(edge.target_op_id)
            overlaps = self._windows_overlap(t1, t2)

            t1_locked = edge.item_key in t1.lock_set
            t2_locked = edge.item_key in t2.lock_set
            if (op1 and op1.op_type == OpType.LOCK) or (op2 and op2.op_type == OpType.LOCK) or (t1_locked and t2_locked):
                kind = "LOCK_SERIALIZED"
                reason = (
                    f"Row locking (SELECT ... FOR UPDATE) serialized {t1.tx_id} before {t2.tx_id} on {edge.item_key}."
                )
            elif edge.dep_type == DependencyType.WW:
                both_atomic = bool(
                    op1 and op2
                    and op1.metadata.get("atomic_relative_update")
                    and op2.metadata.get("atomic_relative_update")
                )
                if both_atomic:
                    kind = "ATOMIC_WW_CONTENTION" if overlaps else "SEQUENTIAL_ACCESS"
                    reason = (
                        f"Both {t1.tx_id} and {t2.tx_id} used atomic relative UPDATEs on {edge.item_key}; "
                        "PostgreSQL row locks serialized updates without stale-read overwrite."
                    )
                else:
                    kind = "BLIND_WW_OVERWRITE" if overlaps else "SEQUENTIAL_ACCESS"
                    reason = (
                        f"{t1.tx_id} and {t2.tx_id} executed sequential/blind writes on {edge.item_key} "
                        "without forming a serialization cycle."
                    )
            elif not overlaps:
                kind = "SEQUENTIAL_ACCESS"
                reason = f"{t1.tx_id} committed completely before {t2.tx_id} accessed {edge.item_key}."
            else:
                kind = "ACYCLIC_CONCURRENT_ACCESS"
                reason = f"Overlapping access ({edge.dep_type.value}) between {t1.tx_id} and {t2.tx_id} on {edge.item_key} remained acyclic."

            dedup = (tuple(sorted([t1.tx_id, t2.tx_id])), edge.item_key, kind)
            if dedup not in seen:
                seen.add(dedup)
                potential_conflicts.append(PotentialConflict(
                    conflict_kind=kind,
                    involved_transactions=sorted([t1.tx_id, t2.tx_id]),
                    item_key=edge.item_key,
                    reason=reason,
                ))

    def _classify_observed_cycle(
        self,
        cycle: List[ConflictEdge],
        tx_map: Dict[str, Transaction],
        op_map: Dict[str, Operation],
        inv_fails: List[str],
    ) -> Optional[ConfirmedAnomaly]:
        involved_txs = sorted({e.source_tx for e in cycle} | {e.target_tx for e in cycle})
        keys_in_cycle = sorted({e.item_key for e in cycle})
        rw_edges = [e for e in cycle if e.dep_type == DependencyType.RW]

        # Build human-readable timeline evidence from involved operations
        evidence = self._build_evidence(involved_txs, keys_in_cycle, tx_map, op_map)

        # Check for Write Skew across disjoint modified keys
        if len(rw_edges) >= 2 and len(keys_in_cycle) > 1:
            return ConfirmedAnomaly(
                anomaly_type=AnomalyType.WRITE_SKEW,
                title="Write Skew Anomaly (G2 / A5B)",
                description="Concurrent transactions read overlapping state and updated disjoint rows, violating a cross-row invariant.",
                explanation=(
                    f"Transactions {', '.join(involved_txs)} read overlapping records ({', '.join(keys_in_cycle)}) "
                    "before either committed, then modified separate records."
                ),
                involved_transactions=involved_txs,
                conflicting_keys=keys_in_cycle,
                edges=cycle,
                evidence=evidence,
                suggested_fix="Use SERIALIZABLE isolation or acquire a shared parent row lock with SELECT ... FOR UPDATE.",
                invariant_failures=inv_fails,
            )

        # Check Inventory Overselling vs Lost Update on single/shared entity
        primary_key = keys_in_cycle[0]
        if self._looks_like_inventory_overselling(involved_txs, primary_key, tx_map, inv_fails):
            return ConfirmedAnomaly(
                anomaly_type=AnomalyType.INVENTORY_OVERSELLING,
                title="Inventory Overselling / Check-Then-Act Race",
                description=(
                    f"Concurrent transactions read stale availability on {primary_key} without row locks "
                    "and all proceeded to decrement stock or fulfill orders."
                ),
                explanation=(
                    f"Both transactions ({', '.join(involved_txs)}) executed unlocked SELECT queries on {primary_key} "
                    "and observed sufficient availability before either committed, causing multiple decrements/fulfillments."
                ),
                involved_transactions=involved_txs,
                conflicting_keys=keys_in_cycle,
                edges=cycle,
                evidence=evidence,
                suggested_fix=(
                    "Replace check-then-act with conditional atomic update "
                    "`UPDATE ... SET stock = stock - 1 WHERE id = %s AND stock >= 1` (checking rowcount == 1) "
                    "or lock the row with `SELECT ... FOR UPDATE`."
                ),
                invariant_failures=inv_fails,
            )

        # Lost Update (G0 / P4): RW cycle with non-atomic stale-read overwrites (or RW + WW)
        if any(e.dep_type in (DependencyType.RW, DependencyType.WW) for e in cycle):
            return ConfirmedAnomaly(
                anomaly_type=AnomalyType.LOST_UPDATE,
                title="Lost Update Anomaly (G0 / P4)",
                description=(
                    f"Concurrent transactions read stale values on {primary_key} and overwrote each other's updates."
                ),
                explanation=(
                    f"Transactions {', '.join(involved_txs)} both read {primary_key} before either committed "
                    "and wrote updated values computed from stale snapshots, silently discarding one update."
                ),
                involved_transactions=involved_txs,
                conflicting_keys=keys_in_cycle,
                edges=cycle,
                evidence=evidence,
                suggested_fix=(
                    "Use `SELECT ... FOR UPDATE` to serialize the read-modify-write cycle, "
                    "use an atomic relative update (`SET balance = balance + %s`), or run under `REPEATABLE READ` with retry."
                ),
                invariant_failures=inv_fails,
            )

        atype, title, desc = ConflictGraph([], mode="static").classify_cycle_anomaly(cycle)
        return ConfirmedAnomaly(
            anomaly_type=atype,
            title=title,
            description=desc,
            explanation=desc,
            involved_transactions=involved_txs,
            conflicting_keys=keys_in_cycle,
            edges=cycle,
            evidence=evidence,
            suggested_fix="Use row-level locking (`SELECT ... FOR UPDATE`) or stronger isolation.",
            invariant_failures=inv_fails,
        )

    def _looks_like_inventory_overselling(
        self,
        involved_txs: List[str],
        primary_key: str,
        tx_map: Dict[str, Transaction],
        inv_fails: List[str],
    ) -> bool:
        key_lower = primary_key.lower()
        inv_text = " ".join(inv_fails).lower()
        has_inv_hint = any(h in key_lower or h in inv_text for h in _INVENTORY_KEY_HINTS)

        unlocked_read_then_relative_or_fulfill = 0
        for tid in involved_txs:
            tx = tx_map[tid]
            read_seqs = [
                op.seq for op in tx.operations
                if op.op_type == OpType.READ and op.status != "ERROR" and self._op_writes_same_key(op, primary_key)
            ]
            if not read_seqs:
                continue
            first_read = min(read_seqs)
            has_relative_write = any(
                op.op_type == OpType.WRITE
                and op.status != "ERROR"
                and (op.rowcount is None or op.rowcount > 0)
                and op.seq > first_read
                and op.metadata.get("atomic_relative_update")
                and self._op_writes_same_key(op, primary_key)
                for op in tx.operations
            )
            has_fulfillment_insert = any(
                op.op_type == OpType.WRITE
                and op.status != "ERROR"
                and op.seq > first_read
                and (op.table in _FULFILLMENT_TABLES or "INSERT" in op.sql.upper())
                for op in tx.operations
            )
            if has_relative_write or has_fulfillment_insert:
                unlocked_read_then_relative_or_fulfill += 1

        if unlocked_read_then_relative_or_fulfill >= 2:
            return True
        return has_inv_hint and unlocked_read_then_relative_or_fulfill >= 1

    def _build_evidence(
        self,
        involved_txs: List[str],
        keys_in_cycle: List[str],
        tx_map: Dict[str, Transaction],
        op_map: Dict[str, Operation],
    ) -> List[str]:
        relevant_ops: List[Operation] = []
        key_set = set(keys_in_cycle)
        for tid in involved_txs:
            for op in tx_map[tid].operations:
                if op.op_type in (OpType.COMMIT, OpType.ABORT):
                    relevant_ops.append(op)
                elif op.op_type in (OpType.READ, OpType.LOCK, OpType.WRITE):
                    if any(self._op_writes_same_key(op, k) for k in key_set) or (op.table in _FULFILLMENT_TABLES):
                        relevant_ops.append(op)

        relevant_ops.sort(key=lambda o: (o.seq, o.timestamp))
        lines: List[str] = []
        for op in relevant_ops:
            detail = ""
            if op.rows_preview:
                detail = f" -> rows={op.rows_preview}"
            elif op.rowcount is not None and op.op_type == OpType.WRITE:
                detail = f" (rowcount={op.rowcount})"
            lines.append(f"[seq={op.seq}] {op.tx_id} {op.op_type.value}: {op.sql}{detail}")
        return lines

    def _fallback_invariant_anomaly(
        self,
        transactions: List[Transaction],
        graph: ConflictGraph,
        inv_fails: List[str],
    ) -> ConfirmedAnomaly:
        tx_ids = [tx.tx_id for tx in transactions if tx.status != "ABORTED"]
        keys = sorted({e.item_key for e in graph.edges})
        return ConfirmedAnomaly(
            anomaly_type=AnomalyType.INVARIANT_VIOLATION,
            title="Concurrent Invariant Violation",
            description="Business invariant failed under concurrent transaction execution.",
            explanation=f"Invariant check failed ({'; '.join(inv_fails)}) across concurrent transactions {', '.join(tx_ids)}.",
            involved_transactions=tx_ids,
            conflicting_keys=keys,
            edges=graph.edges,
            evidence=[f"Failed invariant: {f}" for f in inv_fails],
            suggested_fix="Add row-level locks (`SELECT ... FOR UPDATE`), unique constraints, or conditional atomic updates.",
            invariant_failures=inv_fails,
        )
