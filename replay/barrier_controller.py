"""
Deterministic Multi-Thread Barrier Controller for DataRace.
Coordinates thread execution according to exact schedule step indices with lock-wait deferral
so real PostgreSQL row locks do not deadlock the Python synchronization barrier.
"""

import threading
import time
from typing import Any, Dict, List, Optional, Set, Tuple
from datarace.core.models import Schedule


class BarrierController:
    """
    Coordinates concurrent transaction threads to execute exactly at schedule step `global_step_idx`.
    """

    def __init__(self, schedule: Schedule, timeout_sec: float = 1.0):
        self.schedule = schedule
        self.timeout_sec = timeout_sec
        self.current_step = 0
        self.lock = threading.Lock()
        self.condition = threading.Condition(self.lock)
        self.aborted = False
        self.completed = len(schedule.steps) == 0
        self.execution_log: List[Tuple[str, int, float]] = []
        self.step_states: Dict[int, str] = {i: "PENDING" for i in range(len(schedule.steps))}
        self.active_pids: Dict[int, Tuple[str, Optional[int], float]] = {}
        self.deferred_steps: Set[int] = set()
        self.blocked_txs: Set[str] = set()
        self.lock_events: List[Dict[str, Any]] = []

    def wait_for_step(self, expected_step_idx: int) -> bool:
        start_wait = time.time()
        with self.condition:
            while not self.aborted:
                if expected_step_idx in self.deferred_steps:
                    self.step_states[expected_step_idx] = "RUNNING"
                    return True
                if self.current_step == expected_step_idx:
                    self.step_states[expected_step_idx] = "RUNNING"
                    return True
                if self.current_step > expected_step_idx or self.current_step >= len(self.schedule.steps):
                    return False

                elapsed = time.time() - start_wait
                remaining = self.timeout_sec - elapsed
                if remaining <= 0:
                    self.aborted = True
                    self.condition.notify_all()
                    return False

                self.condition.wait(timeout=remaining)

            return not self.aborted

    def register_step_pid(self, expected_step_idx: int, tx_id: str, pg_pid: Optional[int]) -> None:
        with self.condition:
            if self.step_states.get(expected_step_idx) == "RUNNING":
                self.active_pids[expected_step_idx] = (tx_id, pg_pid, time.time())

    def get_current_running_step(self) -> Optional[Tuple[int, str, Optional[int], float]]:
        with self.condition:
            if self.aborted or self.current_step >= len(self.schedule.steps):
                return None
            idx = self.current_step
            if self.step_states.get(idx) == "RUNNING" and idx in self.active_pids:
                tx_id, pg_pid, started_at = self.active_pids[idx]
                return (idx, tx_id, pg_pid, started_at)
            return None

    def defer_step_on_lock(
        self,
        expected_step_idx: int,
        tx_id: str,
        blocker_pid: Optional[int] = None,
    ) -> bool:
        """
        Advances the barrier past a step blocked inside PostgreSQL's lock manager (and any
        immediately following steps of that same blocked transaction) so the lock-holding
        transaction can proceed to COMMIT/ROLLBACK without deadlocking Python.
        """
        with self.condition:
            if (
                not self.aborted
                and self.current_step == expected_step_idx
                and self.step_states.get(expected_step_idx) == "RUNNING"
            ):
                self.step_states[expected_step_idx] = "DEFERRED_ON_LOCK"
                self.deferred_steps.add(expected_step_idx)
                self.blocked_txs.add(tx_id)
                self.active_pids.pop(expected_step_idx, None)
                self.lock_events.append({
                    "event": "LOCK_WAIT_DEFERRED",
                    "step_idx": expected_step_idx,
                    "tx_id": tx_id,
                    "blocker_pid": blocker_pid,
                    "timestamp": time.time(),
                })
                self.current_step += 1

                # Advance past consecutive steps belonging to any blocked transaction
                while (
                    self.current_step < len(self.schedule.steps)
                    and self.schedule.steps[self.current_step][0] in self.blocked_txs
                ):
                    skipped_idx = self.current_step
                    skipped_tx = self.schedule.steps[skipped_idx][0]
                    self.step_states[skipped_idx] = "DEFERRED_WHILE_BLOCKED"
                    self.deferred_steps.add(skipped_idx)
                    self.lock_events.append({
                        "event": "STEP_DEFERRED_WHILE_LOCKED",
                        "step_idx": skipped_idx,
                        "tx_id": skipped_tx,
                        "timestamp": time.time(),
                    })
                    self.current_step += 1

                self.condition.notify_all()
                return True
            return False

    def mark_step_done(
        self,
        tx_id: str,
        op_index: int,
        expected_step_idx: Optional[int] = None,
    ) -> None:
        with self.condition:
            if expected_step_idx is not None:
                self.active_pids.pop(expected_step_idx, None)

            was_deferred = (
                expected_step_idx is not None
                and expected_step_idx in self.deferred_steps
            )
            self.execution_log.append((tx_id, op_index, time.time()))

            if was_deferred:
                self.deferred_steps.discard(expected_step_idx)
                self.blocked_txs.discard(tx_id)
                self.step_states[expected_step_idx] = "COMPLETED"
                self.lock_events.append({
                    "event": "LOCK_RESUMED",
                    "step_idx": expected_step_idx,
                    "tx_id": tx_id,
                    "timestamp": time.time(),
                })
            else:
                if expected_step_idx is not None:
                    self.step_states[expected_step_idx] = "COMPLETED"
                self.current_step += 1
                # Also skip over any steps already marked DEFERRED_WHILE_BLOCKED if current_step landed on them
                while (
                    self.current_step < len(self.schedule.steps)
                    and self.schedule.steps[self.current_step][0] in self.blocked_txs
                ):
                    skipped_idx = self.current_step
                    skipped_tx = self.schedule.steps[skipped_idx][0]
                    self.step_states[skipped_idx] = "DEFERRED_WHILE_BLOCKED"
                    self.deferred_steps.add(skipped_idx)
                    self.lock_events.append({
                        "event": "STEP_DEFERRED_WHILE_LOCKED",
                        "step_idx": skipped_idx,
                        "tx_id": skipped_tx,
                        "timestamp": time.time(),
                    })
                    self.current_step += 1

            if (
                self.current_step >= len(self.schedule.steps)
                and all(state == "COMPLETED" for state in self.step_states.values())
            ):
                self.completed = True

            self.condition.notify_all()

    def abort(self) -> None:
        with self.condition:
            self.aborted = True
            self.condition.notify_all()
