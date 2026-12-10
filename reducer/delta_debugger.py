"""
Delta Debugging (ddmin) Counterexample Minimizer for DataRace.
Systematically prunes non-essential transactions and operations from a failing schedule
using Zeller's ddmin partitioning while preserving concurrency-only failure semantics.
"""

from typing import Dict, List, Set, Tuple
from datarace.core.models import OpType, Schedule


class DeltaDebugger:
    """
    Applies Zeller's ddmin algorithm to database transaction schedules.
    Works with both SQLite `ReplaySandbox` and PostgreSQL `PostgresReplaySandbox`.
    """

    def __init__(self, sandbox):
        self.sandbox = sandbox

    def minimize_schedule(
        self,
        failing_schedule: Schedule,
        require_concurrency_only: bool = True,
    ) -> Schedule:
        """
        Reduces `failing_schedule` to a minimal failing counterexample.
        When `failing_schedule` passes under serial execution, enforces that the reduced
        schedule continues to pass serially while failing concurrently (preventing
        degenerate `BEGIN; COMMIT;` reductions).
        """
        current_steps = list(failing_schedule.steps)

        if not self._replays_with_failure(current_steps):
            return failing_schedule

        serial_passes = not self._replays_with_failure(self._serial_projection(current_steps))
        enforce_concurrency_only = require_concurrency_only and serial_passes

        # 1. Transaction-level ddmin: drop unrelated transactions when > 2 transactions exist
        tx_order = self._tx_appearance_order(current_steps)
        if len(tx_order) > 2:
            kept_txs = self._ddmin_subset(
                tx_order,
                test_fn=lambda subset: self._is_valid_failure(
                    [s for s in current_steps if s[0] in set(subset)],
                    enforce_concurrency_only=enforce_concurrency_only,
                ),
            )
            current_steps = [s for s in current_steps if s[0] in set(kept_txs)]

        # 2. Operation-level ddmin on removable (non-BEGIN/COMMIT/ABORT) operations
        removable_positions = [
            i for i, (tid, op_idx) in enumerate(current_steps)
            if not self._is_control_op(tid, op_idx)
        ]

        if removable_positions and len(current_steps) > 4:
            # Find minimal subset of removable positions to KEEP
            kept_positions = set(self._ddmin_subset(
                removable_positions,
                test_fn=lambda keep_pos: self._test_kept_positions(
                    current_steps,
                    removable_positions,
                    set(keep_pos),
                    enforce_concurrency_only=enforce_concurrency_only,
                ),
            ))
            current_steps = [
                step for idx, step in enumerate(current_steps)
                if idx not in removable_positions or idx in kept_positions
            ]

        return Schedule(
            schedule_id=f"minimal_{failing_schedule.schedule_id}",
            steps=current_steps,
            preemption_points=self._count_preemptions(current_steps),
            description=f"Minimized Counterexample ({len(current_steps)} operations)",
        )

    def _ddmin_subset(self, items: List, test_fn) -> List:
        """Classic Zeller ddmin partitioning algorithm returning a minimal passing subset."""
        current = list(items)
        n = 2

        while len(current) >= 2:
            chunk_size = max(1, len(current) // n)
            subsets = [current[i : i + chunk_size] for i in range(0, len(current), chunk_size)]
            reduced = False

            # First try keeping just one chunk
            for sub in subsets:
                if len(sub) < len(current) and test_fn(sub):
                    current = sub
                    n = 2
                    reduced = True
                    break
            if reduced:
                continue

            # Next try removing one chunk (complement)
            for idx in range(len(subsets)):
                complement = [x for j, s in enumerate(subsets) if j != idx for x in s]
                if complement and len(complement) < len(current) and test_fn(complement):
                    current = complement
                    n = max(n - 1, 2)
                    reduced = True
                    break
            if reduced:
                continue

            if n >= len(current):
                break
            n = min(len(current), n * 2)

        # Final single-item pass if chunking stopped slightly above 1-minimal
        changed = True
        while changed and len(current) > 1:
            changed = False
            for i in range(len(current)):
                cand = current[:i] + current[i + 1 :]
                if test_fn(cand):
                    current = cand
                    changed = True
                    break

        return current

    def _test_kept_positions(
        self,
        base_steps: List[Tuple[str, int]],
        all_removable: List[int],
        keep_positions: Set[int],
        enforce_concurrency_only: bool,
    ) -> bool:
        drop_set = set(all_removable) - keep_positions
        candidate_steps = [s for idx, s in enumerate(base_steps) if idx not in drop_set]
        return self._is_valid_failure(candidate_steps, enforce_concurrency_only=enforce_concurrency_only)

    def _is_control_op(self, tx_id: str, op_idx: int) -> bool:
        tx = self.sandbox.transactions.get(tx_id)
        if not tx or op_idx >= len(tx.operations):
            return False
        return tx.operations[op_idx].op_type in (OpType.BEGIN, OpType.COMMIT, OpType.ABORT)

    def _is_valid_failure(self, steps: List[Tuple[str, int]], enforce_concurrency_only: bool) -> bool:
        if len(steps) < 4:
            return False
        if not self._has_valid_tx_structure(steps, require_data_ops=enforce_concurrency_only):
            return False
        if enforce_concurrency_only:
            if self._count_preemptions(steps) == 0:
                return False
            # Serial projection of this exact reduced trace MUST still pass
            if self._replays_with_failure(self._serial_projection(steps)):
                return False
        return self._replays_with_failure(steps)

    def _has_valid_tx_structure(self, steps: List[Tuple[str, int]], require_data_ops: bool) -> bool:
        per_tx: Dict[str, List[int]] = {}
        for tid, op_idx in steps:
            per_tx.setdefault(tid, []).append(op_idx)

        if require_data_ops and len(per_tx) < 2:
            return False

        for tid, indices in per_tx.items():
            # Operations within a transaction must stay in ascending order
            if indices != sorted(indices):
                return False
            tx = self.sandbox.transactions.get(tid)
            if not tx:
                return False
            if require_data_ops:
                has_data = any(
                    idx < len(tx.operations) and tx.operations[idx].op_type not in (OpType.BEGIN, OpType.COMMIT, OpType.ABORT)
                    for idx in indices
                )
                if not has_data:
                    return False
        return True

    def _replays_with_failure(self, steps: List[Tuple[str, int]]) -> bool:
        if not steps:
            return False
        sched = Schedule(schedule_id="ddmin_probe", steps=steps, preemption_points=self._count_preemptions(steps))
        fails, inv_fails, _ = self.sandbox.replay_schedule(sched)
        return bool(fails and inv_fails) if inv_fails is not None else bool(fails)

    def _serial_projection(self, steps: List[Tuple[str, int]]) -> List[Tuple[str, int]]:
        grouped: Dict[str, List[Tuple[str, int]]] = {}
        for tid, op_idx in steps:
            grouped.setdefault(tid, []).append((tid, op_idx))
        serial: List[Tuple[str, int]] = []
        for tid in self._tx_appearance_order(steps):
            serial.extend(grouped[tid])
        return serial

    def _tx_appearance_order(self, steps: List[Tuple[str, int]]) -> List[str]:
        order: List[str] = []
        seen: Set[str] = set()
        for tid, _ in steps:
            if tid not in seen:
                seen.add(tid)
                order.append(tid)
        return order

    def _count_preemptions(self, steps: List[Tuple[str, int]]) -> int:
        if not steps:
            return 0
        last_idx_for_tx: Dict[str, int] = {}
        for idx, (tid, _) in enumerate(steps):
            last_idx_for_tx[tid] = idx

        count = 0
        for i in range(1, len(steps)):
            prev_tx = steps[i - 1][0]
            curr_tx = steps[i][0]
            if curr_tx != prev_tx and last_idx_for_tx[prev_tx] > (i - 1):
                count += 1
        return count
