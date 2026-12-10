"""
Conflict-Directed Dynamic Partial-Order Reduction (DPOR) & Bounded Schedule Generator.
Explores transaction interleavings targeted at reversing conflicting operations without combinatorial explosion.
"""

import itertools
from typing import Dict, List, Optional, Sequence, Set, Tuple, Union
import uuid

from datarace.analyzer.conflict_graph import ConflictGraph
from datarace.core.models import OpType, Schedule, Transaction


class DPOScheduler:
    """
    Explores candidate schedules using Conflict-Directed Partial-Order Reduction.
    Prioritizes preemption points at read/write conflict boundaries and enforces `max_preemptions`.
    """

    def __init__(self, transactions: Sequence[Union[Transaction, object]], max_preemptions: int = 2):
        normalized: List[Transaction] = [
            tx.to_transaction() if hasattr(tx, "to_transaction") else tx  # supports WorkloadTransaction
            for tx in transactions
        ]
        self.transactions: Dict[str, Transaction] = {tx.tx_id: tx for tx in normalized}
        self.max_preemptions = max_preemptions
        self.conflict_graph = ConflictGraph(normalized, mode="static")

    def generate_schedules(self) -> List[Schedule]:
        """
        Generates prioritized set of schedules:
        1. Serial baselines (T1 then T2, T2 then T1; bounded when n > 4 to avoid n! blowup).
        2. Conflict-directed interleavings reversing critical R/W operation pairs within max_preemptions.
        """
        schedules: List[Schedule] = []
        seen_signatures: Set[str] = set()

        tx_ids = list(self.transactions.keys())

        # 1. Serial schedules (exact permutations for n <= 4; bounded rotations for n > 4)
        if len(tx_ids) <= 4:
            serial_orders = list(itertools.permutations(tx_ids))
        else:
            serial_orders = [tuple(tx_ids), tuple(reversed(tx_ids))]
            for shift in range(1, len(tx_ids)):
                serial_orders.append(tuple(tx_ids[shift:] + tx_ids[:shift]))

        for perm in serial_orders:
            steps: List[Tuple[str, int]] = []
            for tid in perm:
                tx = self.transactions[tid]
                for op_idx in range(len(tx.operations)):
                    steps.append((tid, op_idx))
            sig = self._schedule_signature(steps)
            if sig not in seen_signatures:
                seen_signatures.add(sig)
                schedules.append(Schedule(
                    schedule_id=f"sched_serial_{len(schedules)+1}",
                    steps=steps,
                    preemption_points=0,
                    description=f"Serial execution: {' -> '.join(perm)}",
                ))

        # 2. Conflict-directed interleavings
        for edge in self.conflict_graph.edges:
            t1 = self.transactions.get(edge.source_tx)
            t2 = self.transactions.get(edge.target_tx)
            if not t1 or not t2 or t1.tx_id == t2.tx_id:
                continue

            op1_idx = next((i for i, op in enumerate(t1.operations) if op.op_id == edge.source_op_id), -1)
            op2_idx = next((i for i, op in enumerate(t2.operations) if op.op_id == edge.target_op_id), -1)

            if op1_idx != -1 and op2_idx != -1:
                for cand in (
                    self._build_interleaved_schedule(t1, t2, op1_idx, op2_idx),
                    self._build_interleaved_schedule(t2, t1, op2_idx, op1_idx),
                    self._build_rmw_interleaved_schedule(t1, t2),
                ):
                    if cand is None:
                        continue
                    if cand.preemption_points > self.max_preemptions:
                        continue
                    sig = self._schedule_signature(cand.steps)
                    if sig not in seen_signatures:
                        seen_signatures.add(sig)
                        schedules.append(cand)

        return schedules

    def _build_interleaved_schedule(
        self,
        t1: Transaction,
        t2: Transaction,
        t1_split: int,
        t2_split: int,
    ) -> Schedule:
        steps: List[Tuple[str, int]] = []

        for i in range(0, t1_split + 1):
            steps.append((t1.tx_id, i))
        for j in range(0, t2_split + 1):
            steps.append((t2.tx_id, j))
        for i in range(t1_split + 1, len(t1.operations)):
            steps.append((t1.tx_id, i))
        for j in range(t2_split + 1, len(t2.operations)):
            steps.append((t2.tx_id, j))

        for tid, tx in self.transactions.items():
            if tid not in (t1.tx_id, t2.tx_id):
                for k in range(len(tx.operations)):
                    steps.append((tid, k))

        preemptions = self._count_preemptions(steps)
        return Schedule(
            schedule_id=f"sched_dpor_{uuid.uuid4().hex[:5]}",
            steps=steps,
            preemption_points=preemptions,
            description=(
                f"Conflict-directed interleaving: {t1.tx_id} (op 0..{t1_split}) -> "
                f"{t2.tx_id} (op 0..{t2_split}) -> {t1.tx_id} rest -> {t2.tx_id} rest"
            ),
        )

    def _build_rmw_interleaved_schedule(self, t1: Transaction, t2: Transaction) -> Optional[Schedule]:
        """Builds fine-grained interleaved Read-Read-Write-Write schedule."""
        t1_reads = [i for i, op in enumerate(t1.operations) if op.op_type in (OpType.READ, OpType.LOCK)]
        t1_writes = [i for i, op in enumerate(t1.operations) if op.op_type == OpType.WRITE]
        t2_reads = [i for i, op in enumerate(t2.operations) if op.op_type in (OpType.READ, OpType.LOCK)]
        t2_writes = [i for i, op in enumerate(t2.operations) if op.op_type == OpType.WRITE]

        if not (t1_reads and t1_writes and t2_reads and t2_writes):
            return None

        steps: List[Tuple[str, int]] = []
        t1_first_write = t1_writes[0]
        for i in range(0, t1_first_write):
            steps.append((t1.tx_id, i))

        t2_first_write = t2_writes[0]
        for j in range(0, t2_first_write):
            steps.append((t2.tx_id, j))

        for i in range(t1_first_write, len(t1.operations)):
            steps.append((t1.tx_id, i))

        for j in range(t2_first_write, len(t2.operations)):
            steps.append((t2.tx_id, j))

        for tid, tx in self.transactions.items():
            if tid not in (t1.tx_id, t2.tx_id):
                for k in range(len(tx.operations)):
                    steps.append((tid, k))

        preemptions = self._count_preemptions(steps)
        return Schedule(
            schedule_id=f"sched_rmw_{uuid.uuid4().hex[:5]}",
            steps=steps,
            preemption_points=preemptions,
            description=(
                f"Read-Modify-Write Race Interleaving: {t1.tx_id} READ -> "
                f"{t2.tx_id} READ -> {t1.tx_id} WRITE -> {t2.tx_id} WRITE"
            ),
        )

    def _count_preemptions(self, steps: List[Tuple[str, int]]) -> int:
        """
        Counts mid-transaction context switches where the outgoing transaction
        still has remaining operations later in the schedule.
        """
        if not steps:
            return 0
        last_idx_for_tx: Dict[str, int] = {}
        for idx, (tid, _) in enumerate(steps):
            last_idx_for_tx[tid] = idx

        preemptions = 0
        for i in range(1, len(steps)):
            prev_tx = steps[i - 1][0]
            curr_tx = steps[i][0]
            if curr_tx != prev_tx and last_idx_for_tx[prev_tx] > (i - 1):
                preemptions += 1
        return preemptions

    def _schedule_signature(self, steps: List[Tuple[str, int]]) -> str:
        return ",".join(f"{tid}:{idx}" for tid, idx in steps)
