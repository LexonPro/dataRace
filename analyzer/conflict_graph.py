"""
Direct Serialization Graph (DSG) & Adya Dependency Analyzer for DataRace.
Constructs conflict graphs (WW, WR, RW edges), detects cycles, and classifies isolation anomalies.
Supports both static planning mode (for DPOR schedule generation) and observed execution-order mode
(for analyzing real SQL traces captured by Tracer).
"""

from collections import defaultdict
from typing import Dict, List, Optional, Set, Tuple
from datarace.core.models import (
    AnomalyType,
    ConflictEdge,
    DependencyType,
    IsolationLevel,
    OpType,
    Operation,
    Transaction,
)


def _pick_specific_key(keys: Set[str]) -> str:
    """Deterministically chooses the most specific item key from an overlapping key set."""
    return sorted(
        keys,
        key=lambda k: (1 if ("*" in k or k.endswith(":insert")) else 0, k),
    )[0]


class ConflictGraph:
    """
    Constructs and analyzes the Direct Serialization Graph (DSG) across transactions.
    Identifies Adya anomalies: G0 (Lost Update), G1 (Inconsistent Read), G2 (Write Skew).
    """

    def __init__(self, transactions: List[Transaction], mode: str = "auto"):
        """
        Args:
            transactions: List of transactions to analyze.
            mode: "static" (all-pairs potential conflicts for DPOR),
                  "observed" (respects execution order, commit boundaries, rollbacks, rowcount, and LOCKs),
                  or "auto" (uses "observed" when operations have seq > 0, else "static").
        """
        if mode not in ("auto", "static", "observed"):
            raise ValueError(f"Unsupported ConflictGraph mode: {mode!r}")

        self.transactions: Dict[str, Transaction] = {tx.tx_id: tx for tx in transactions}
        has_observed_seq = any(op.seq > 0 for tx in transactions for op in tx.operations)
        self.mode = ("observed" if has_observed_seq else "static") if mode == "auto" else mode
        self.edges: List[ConflictEdge] = []
        self.adjacency: Dict[str, List[ConflictEdge]] = defaultdict(list)

        if self.mode == "observed":
            self._build_observed_graph()
        else:
            self._build_static_graph()

    def _keys_overlap(self, keys1: List[str], keys2: List[str]) -> Tuple[bool, str]:
        """Checks if two operation key sets refer to the same database row/entity."""
        s1 = set(keys1)
        s2 = set(keys2)
        common = s1.intersection(s2)
        if common:
            return True, _pick_specific_key(common)

        for k1 in sorted(s1):
            for k2 in sorted(s2):
                parts1 = k1.split(":")
                parts2 = k2.split(":")
                if parts1[0] == parts2[0]:
                    if "*" in k1 or "*" in k2 or "insert" in k1 or "insert" in k2:
                        return True, f"{parts1[0]}:wildcard"
        return False, ""

    def _build_static_graph(self) -> None:
        """Static all-pairs graph used by DPOScheduler when planning candidate interleavings."""
        tx_list = list(self.transactions.values())
        n = len(tx_list)

        for i in range(n):
            t1 = tx_list[i]
            for j in range(n):
                if i == j:
                    continue
                t2 = tx_list[j]

                for op1 in t1.operations:
                    if op1.op_type in (OpType.BEGIN, OpType.COMMIT, OpType.ABORT):
                        continue

                    for op2 in t2.operations:
                        if op2.op_type in (OpType.BEGIN, OpType.COMMIT, OpType.ABORT):
                            continue

                        overlap, item_key = self._keys_overlap(op1.keys, op2.keys)
                        if not overlap:
                            continue

                        if op1.op_type == OpType.WRITE and op2.op_type == OpType.WRITE:
                            self._add_edge(ConflictEdge(
                                source_tx=t1.tx_id,
                                target_tx=t2.tx_id,
                                source_op_id=op1.op_id,
                                target_op_id=op2.op_id,
                                dep_type=DependencyType.WW,
                                item_key=item_key,
                                description=f"{t1.tx_id} writes {item_key}, {t2.tx_id} overwrites {item_key}",
                            ))
                        elif op1.op_type == OpType.WRITE and op2.op_type in (OpType.READ, OpType.LOCK):
                            self._add_edge(ConflictEdge(
                                source_tx=t1.tx_id,
                                target_tx=t2.tx_id,
                                source_op_id=op1.op_id,
                                target_op_id=op2.op_id,
                                dep_type=DependencyType.WR,
                                item_key=item_key,
                                description=f"{t1.tx_id} writes {item_key}, {t2.tx_id} reads {item_key}",
                            ))
                        elif op1.op_type in (OpType.READ, OpType.LOCK) and op2.op_type == OpType.WRITE:
                            self._add_edge(ConflictEdge(
                                source_tx=t1.tx_id,
                                target_tx=t2.tx_id,
                                source_op_id=op1.op_id,
                                target_op_id=op2.op_id,
                                dep_type=DependencyType.RW,
                                item_key=item_key,
                                description=f"{t1.tx_id} reads {item_key}, {t2.tx_id} overwrites {item_key}",
                            ))

    @staticmethod
    def _is_committed(tx: Transaction) -> bool:
        if tx.status == "ABORTED":
            return False
        if tx.status == "COMMITTED":
            return True
        if any(op.op_type == OpType.ABORT for op in tx.operations):
            return False
        if any(op.op_type == OpType.COMMIT and op.status == "OK" for op in tx.operations):
            return True
        # Treat active transactions without a commit as uncommitted
        return tx.status == "PENDING"

    @staticmethod
    def _commit_seq(tx: Transaction) -> int:
        for op in reversed(tx.operations):
            if op.op_type == OpType.COMMIT and op.status == "OK":
                return op.seq
        return max((op.seq for op in tx.operations), default=0)

    @staticmethod
    def _snapshot_seq(tx: Transaction) -> Optional[int]:
        if tx.isolation_level in (IsolationLevel.REPEATABLE_READ, IsolationLevel.SERIALIZABLE):
            for op in tx.operations:
                if op.op_type in (OpType.READ, OpType.LOCK, OpType.WRITE) and op.seq > 0:
                    return op.seq
        return None

    def _effective_read_seq(self, tx: Transaction, op: Operation) -> int:
        snap = self._snapshot_seq(tx)
        return snap if snap is not None else op.seq

    @staticmethod
    def _tx_locked_key_before_write(tx: Transaction, item_key: str, write_seq: int) -> bool:
        for op in tx.operations:
            if op.op_type == OpType.LOCK and op.status != "ERROR" and op.seq <= write_seq:
                if item_key in op.keys:
                    return True
                # Same table wildcard
                table = item_key.split(":")[0]
                if any(k.startswith(f"{table}:") and ("*" in k) for k in op.keys):
                    return True
        return False

    def _build_observed_graph(self) -> None:
        """
        Builds directed DSG edges using observed execution sequence, commit order,
        transaction isolation snapshots, rowcount > 0 filtering, and FOR UPDATE lock serialization.
        """
        tx_list = list(self.transactions.values())
        committed_map = {tx.tx_id: self._is_committed(tx) for tx in tx_list}
        commit_seqs = {tx.tx_id: self._commit_seq(tx) for tx in tx_list}

        def valid_data_ops(tx: Transaction) -> List[Operation]:
            ops: List[Operation] = []
            for op in tx.operations:
                if op.op_type in (OpType.BEGIN, OpType.COMMIT, OpType.ABORT):
                    continue
                if op.status == "ERROR":
                    continue
                # A conditional UPDATE/DELETE affecting 0 rows did not modify any entity
                if op.op_type == OpType.WRITE and op.rowcount == 0:
                    continue
                ops.append(op)
            return ops

        ops_by_tx = {tx.tx_id: valid_data_ops(tx) for tx in tx_list}

        for i, t1 in enumerate(tx_list):
            if t1.status == "ABORTED":
                continue
            t1_committed = committed_map[t1.tx_id]
            t1_cseq = commit_seqs[t1.tx_id]

            for j, t2 in enumerate(tx_list):
                if i == j or t2.status == "ABORTED":
                    continue
                t2_committed = committed_map[t2.tx_id]
                t2_cseq = commit_seqs[t2.tx_id]

                for op1 in ops_by_tx[t1.tx_id]:
                    for op2 in ops_by_tx[t2.tx_id]:
                        overlap, item_key = self._keys_overlap(op1.keys, op2.keys)
                        if not overlap:
                            continue

                        # 1. WW: both committed, t1 committed before t2 committed
                        if op1.op_type == OpType.WRITE and op2.op_type == OpType.WRITE:
                            # Distinct INSERT rows (e.g. orders with SERIAL PK) do not overwrite each other
                            # unless they explicitly collide on the same primary id key.
                            both_inserts = (
                                any(k.endswith(":insert") for k in op1.keys)
                                and any(k.endswith(":insert") for k in op2.keys)
                            )
                            same_pk_id = any(
                                ":id=" in k and k in op2.keys for k in op1.keys
                            )
                            if both_inserts and not same_pk_id:
                                continue
                            if t1_committed and t2_committed and (t1_cseq < t2_cseq or (t1_cseq == t2_cseq and op1.seq < op2.seq)):
                                self._add_edge(ConflictEdge(
                                    source_tx=t1.tx_id,
                                    target_tx=t2.tx_id,
                                    source_op_id=op1.op_id,
                                    target_op_id=op2.op_id,
                                    dep_type=DependencyType.WW,
                                    item_key=item_key,
                                    description=f"{t1.tx_id} committed write on {item_key} (seq={t1_cseq}) before {t2.tx_id} (seq={t2_cseq})",
                                ))

                        # 2. WR: committed t1 wrote before t2's effective read
                        elif op1.op_type == OpType.WRITE and op2.op_type in (OpType.READ, OpType.LOCK):
                            r_seq = self._effective_read_seq(t2, op2)
                            if t1_committed and t1_cseq < r_seq:
                                self._add_edge(ConflictEdge(
                                    source_tx=t1.tx_id,
                                    target_tx=t2.tx_id,
                                    source_op_id=op1.op_id,
                                    target_op_id=op2.op_id,
                                    dep_type=DependencyType.WR,
                                    item_key=item_key,
                                    description=f"{t1.tx_id} committed write on {item_key} (seq={t1_cseq}) before {t2.tx_id} read (seq={r_seq})",
                                ))

                        # 3. RW: t1 read before committed t2's write became visible
                        elif op1.op_type in (OpType.READ, OpType.LOCK) and op2.op_type == OpType.WRITE:
                            if not t2_committed:
                                continue
                            r_seq = self._effective_read_seq(t1, op1)
                            # If BOTH transactions hold OpType.LOCK on this key, PostgreSQL serializes
                            # the second locker after the first commits; respect commit order instead of
                            # emitting a spurious backward RW edge.
                            if op1.op_type == OpType.LOCK and self._tx_locked_key_before_write(t2, item_key, op2.seq):
                                if t1_committed and t2_cseq < t1_cseq:
                                    continue
                            if r_seq < t2_cseq:
                                self._add_edge(ConflictEdge(
                                    source_tx=t1.tx_id,
                                    target_tx=t2.tx_id,
                                    source_op_id=op1.op_id,
                                    target_op_id=op2.op_id,
                                    dep_type=DependencyType.RW,
                                    item_key=item_key,
                                    description=f"{t1.tx_id} read {item_key} (seq={r_seq}) before {t2.tx_id} committed write (seq={t2_cseq})",
                                ))

    def _add_edge(self, edge: ConflictEdge) -> None:
        for existing in self.edges:
            if (
                existing.source_tx == edge.source_tx
                and existing.target_tx == edge.target_tx
                and existing.dep_type == edge.dep_type
                and existing.item_key == edge.item_key
            ):
                return
        self.edges.append(edge)
        self.adjacency[edge.source_tx].append(edge)

    def find_cycles(self) -> List[List[ConflictEdge]]:
        """Finds all elementary cycles in the Direct Serialization Graph using DFS."""
        cycles: List[List[ConflictEdge]] = []
        visited = set()
        rec_stack: List[str] = []

        def dfs(current_tx: str, path: List[ConflictEdge]) -> None:
            rec_stack.append(current_tx)
            for edge in self.adjacency.get(current_tx, []):
                target = edge.target_tx
                if target in rec_stack:
                    cycle_start_idx = rec_stack.index(target)
                    cycle_txs = rec_stack[cycle_start_idx:]
                    sub_path = path + [edge]
                    cycle_edges = sub_path[-len(cycle_txs):]
                    if cycle_edges and len(cycle_edges) == len(cycle_txs):
                        edge_keys = tuple(sorted(
                            (e.source_tx, e.target_tx, e.dep_type, e.item_key)
                            for e in cycle_edges
                        ))
                        if edge_keys not in visited:
                            visited.add(edge_keys)
                            cycles.append(cycle_edges)
                elif target not in rec_stack:
                    dfs(target, path + [edge])

            rec_stack.pop()

        for tx_id in self.transactions:
            dfs(tx_id, [])

        return cycles

    def classify_cycle_anomaly(self, cycle: List[ConflictEdge]) -> Tuple[AnomalyType, str, str]:
        """
        Classifies the exact isolation anomaly represented by a DSG cycle.
        """
        dep_types = [e.dep_type for e in cycle]
        rw_count = dep_types.count(DependencyType.RW)
        ww_count = dep_types.count(DependencyType.WW)
        wr_count = dep_types.count(DependencyType.WR)
        keys_in_cycle = {e.item_key for e in cycle}

        if len(keys_in_cycle) == 1 and (ww_count >= 1 or rw_count >= 1):
            return (
                AnomalyType.LOST_UPDATE,
                "Lost Update Anomaly (G0 / P4)",
                "Concurrent transactions read the same initial entity and overwrite each other's updates without row locks.",
            )
        if rw_count >= 2 and len(keys_in_cycle) > 1:
            return (
                AnomalyType.WRITE_SKEW,
                "Write Skew Anomaly (G2 / A5B)",
                "Concurrent transactions read overlapping state and perform disjoint writes that jointly violate global invariants (Snapshot Isolation anomaly).",
            )
        if rw_count >= 1 and ww_count >= 1:
            return (
                AnomalyType.LOST_UPDATE,
                "Lost Update Anomaly (G0 / P4)",
                "Concurrent transactions perform conflicting read-modify-writes on the same database rows.",
            )
        if wr_count >= 1 and rw_count >= 1:
            return (
                AnomalyType.INCONSISTENT_READ,
                "Inconsistent / Non-Repeatable Read (G1c / P2)",
                "Transaction observes intermediate state resulting in a circular dependency flow.",
            )
        if ww_count >= 2:
            return (
                AnomalyType.LOST_UPDATE,
                "Write-Write Conflict Cycle (G0)",
                "Direct write conflict cycle violating strict serial ordering.",
            )
        return (
            AnomalyType.INVARIANT_VIOLATION,
            "Serialization Cycle Anomaly",
            "Cycle detected in Direct Serialization Graph violating Serializability (SER).",
        )
