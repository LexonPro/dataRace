"""
Lock-Aware PostgreSQL Deterministic Replay Sandbox for DataRace (Phase 4C).

Replays candidate Schedule interleavings against an isolated PostgreSQL test schema
for both dynamic Python step-wise transaction workloads and static Transaction models.
Detects real PostgreSQL lock waits via `pg_stat_activity` so row locks do not deadlock
the Python barrier, surfaces all SQLSTATE errors, and distinguishes serial-safe
concurrency bugs from sequential logic errors.
"""

from dataclasses import dataclass, field
import threading
import time
from typing import Any, Callable, Dict, List, Optional, Sequence, Tuple, Union

from datarace.analyzer.observed_detector import ConflictAnalysisResult, ObservedConflictDetector
from datarace.core.models import AnomalyReport, AnomalyType, IsolationLevel, OpType, Operation, Schedule, Transaction
from datarace.invariants.engine import InvariantEngine
from datarace.pg_env.config import PostgresTestConfig, load_test_config
from datarace.pg_env.db import IsolatedPostgresHarness, TraceRecorder, TracedConnection
from datarace.replay.barrier_controller import BarrierController
from datarace.tracer.tracer import Tracer


@dataclass
class WorkloadStep:
    """Single step in a dynamic PostgreSQL transaction workload."""

    op_id: str
    op_type: OpType
    table: Optional[str] = None
    keys: List[str] = field(default_factory=list)
    sql_hint: str = ""
    fn: Optional[Callable[[TracedConnection, Dict[str, Any]], None]] = None

    def to_operation(self, tx_id: str) -> Operation:
        return Operation(
            op_id=self.op_id,
            tx_id=tx_id,
            op_type=self.op_type,
            table=self.table,
            keys=list(self.keys),
            sql=self.sql_hint,
        )


@dataclass
class WorkloadTransaction:
    """Transaction modeled as ordered Python+SQL steps supporting read-decide-write branching."""

    tx_id: str
    name: str = ""
    isolation_level: IsolationLevel = IsolationLevel.READ_COMMITTED
    steps: List[WorkloadStep] = field(default_factory=list)

    def to_transaction(self) -> Transaction:
        tx = Transaction(
            tx_id=self.tx_id,
            name=self.name or self.tx_id,
            isolation_level=self.isolation_level,
        )
        tx.operations = [step.to_operation(self.tx_id) for step in self.steps]
        return tx


@dataclass
class ReplayResult:
    """Complete result from replaying one Schedule against PostgreSQL."""

    schedule: Schedule
    has_anomaly: bool
    failed_invariants: List[str]
    sql_errors: List[Dict[str, Any]]
    thread_errors: List[Tuple[str, str]]
    lock_events: List[Dict[str, Any]]
    completed: bool
    aborted: bool
    steps_executed: int
    tracer: Tracer
    analysis: ConflictAnalysisResult
    db_snapshot: Dict[str, List[List[Any]]]
    duration_ms: float

    def to_metadata(self) -> Dict[str, Any]:
        return {
            "schedule_id": self.schedule.schedule_id,
            "steps_executed": self.steps_executed,
            "completed": self.completed,
            "aborted": self.aborted,
            "errors": self.thread_errors,
            "sql_errors": self.sql_errors,
            "lock_events": self.lock_events,
            "failed_invariants": self.failed_invariants,
            "db_snapshot": self.db_snapshot,
            "duration_ms": self.duration_ms,
            "analysis": self.analysis.to_dict(),
        }


def _static_tx_to_workload(tx: Transaction) -> WorkloadTransaction:
    """Wraps a static Transaction's SQL operations into executable WorkloadSteps."""
    steps: List[WorkloadStep] = []
    for op in tx.operations:
        def make_fn(captured_op: Operation) -> Callable[[TracedConnection, Dict[str, Any]], None]:
            def _exec(conn: TracedConnection, state: Dict[str, Any]) -> None:
                if captured_op.op_type == OpType.BEGIN:
                    conn.begin(tx.isolation_level)
                elif captured_op.op_type == OpType.COMMIT:
                    conn.commit()
                elif captured_op.op_type == OpType.ABORT:
                    conn.rollback()
                elif captured_op.sql:
                    fetch = captured_op.op_type in (OpType.READ, OpType.LOCK)
                    params = tuple(captured_op.params.values()) if isinstance(captured_op.params, dict) and captured_op.params else None
                    # Support named %(name)s or :name dicts directly if present in SQL
                    if params is not None and ("%(" in captured_op.sql):
                        rows = conn.execute(captured_op.sql, captured_op.params, fetch=fetch)
                    else:
                        rows = conn.execute(captured_op.sql, params, fetch=fetch)
                    state["last_rows"] = rows
            return _exec

        steps.append(WorkloadStep(
            op_id=op.op_id,
            op_type=op.op_type,
            table=op.table,
            keys=list(op.keys),
            sql_hint=op.sql,
            fn=make_fn(op),
        ))

    return WorkloadTransaction(
        tx_id=tx.tx_id,
        name=tx.name or tx.tx_id,
        isolation_level=tx.isolation_level,
        steps=steps,
    )


class PostgresReplaySandbox:
    """
    Replays candidate schedules deterministically against an isolated PostgreSQL schema.
    Supports both ReplaySandbox-compatible `replay_schedule(schedule)` tuples and rich
    `replay_schedule_detailed(schedule) -> ReplayResult` diagnostics.
    """

    def __init__(
        self,
        setup_sql: str,
        workloads: Sequence[Union[WorkloadTransaction, Transaction]],
        invariants: InvariantEngine,
        config: Optional[PostgresTestConfig] = None,
        snapshot_queries: Optional[Dict[str, str]] = None,
        step_timeout_sec: float = 5.0,
        lock_detect_delay_sec: float = 0.06,
    ):
        self.setup_sql = setup_sql
        self.workloads: Dict[str, WorkloadTransaction] = {}
        for item in workloads:
            wl = item if isinstance(item, WorkloadTransaction) else _static_tx_to_workload(item)
            self.workloads[wl.tx_id] = wl

        # Expose `.transactions` compatible with DeltaDebugger & existing tooling
        self.transactions: Dict[str, Transaction] = {
            tid: wl.to_transaction() for tid, wl in self.workloads.items()
        }
        self.invariants = invariants
        self.config = config or load_test_config()
        self.harness = IsolatedPostgresHarness(self.config)
        self.snapshot_queries = snapshot_queries or {}
        self.step_timeout_sec = step_timeout_sec
        self.lock_detect_delay_sec = lock_detect_delay_sec
        self.detector = ObservedConflictDetector()

    def _run_lock_monitor(
        self,
        controller: BarrierController,
        stop_event: threading.Event,
    ) -> None:
        """
        Polls PostgreSQL `pg_stat_activity` when a barrier step stays RUNNING longer than
        `lock_detect_delay_sec`. Defers non-deadlocked lock waits so the holder can commit.
        """
        monitor_conn = None
        try:
            monitor_conn = self.harness.open_connection(autocommit=True)
            while not stop_event.is_set() and not controller.aborted and not controller.completed:
                running = controller.get_current_running_step()
                if running is not None:
                    step_idx, tx_id, pg_pid, started_at = running
                    if pg_pid is not None and (time.time() - started_at) >= self.lock_detect_delay_sec:
                        try:
                            with monitor_conn.cursor() as cur:
                                cur.execute(
                                    "SELECT wait_event_type, pg_blocking_pids(pid) "
                                    "FROM pg_stat_activity WHERE pid = %s;",
                                    (pg_pid,),
                                )
                                row = cur.fetchone()
                                if row and row[0] == "Lock" and row[1]:
                                    blocker_pids = list(row[1])
                                    # Check whether blocker is itself blocked on a lock (mutual deadlock)
                                    cur.execute(
                                        "SELECT COUNT(*) FROM pg_stat_activity "
                                        "WHERE pid = ANY(%s) AND wait_event_type = 'Lock';",
                                        (blocker_pids,),
                                    )
                                    blocked_blockers = cur.fetchone()[0]
                                    if blocked_blockers == 0:
                                        controller.defer_step_on_lock(
                                            step_idx,
                                            tx_id,
                                            blocker_pid=blocker_pids[0],
                                        )
                        except Exception:
                            pass
                stop_event.wait(0.02)
        except Exception:
            pass
        finally:
            if monitor_conn is not None:
                try:
                    monitor_conn.close()
                except Exception:
                    pass

    def replay_schedule_detailed(
        self,
        schedule: Schedule,
        retry_on_40001: bool = False,
        max_serialization_retries: int = 3,
    ) -> ReplayResult:
        """Replays `schedule` against a clean isolated PostgreSQL schema and returns rich diagnostics."""
        t0 = time.perf_counter()
        self.harness.reset_schema(self.setup_sql)

        controller = BarrierController(schedule, timeout_sec=self.step_timeout_sec)
        tracer = Tracer()
        recorder = TraceRecorder()
        sql_errors: List[Dict[str, Any]] = []
        thread_errors: List[Tuple[str, str]] = []
        err_lock = threading.Lock()

        tx_steps: Dict[str, List[Tuple[int, int]]] = {tid: [] for tid in self.workloads}
        for global_step_idx, (tid, op_idx) in enumerate(schedule.steps):
            if tid in tx_steps:
                tx_steps[tid].append((global_step_idx, op_idx))

        stop_monitor = threading.Event()
        monitor_thread = threading.Thread(
            target=self._run_lock_monitor,
            args=(controller, stop_monitor),
            daemon=True,
        )
        monitor_thread.start()

        def worker(tx_id: str, wl: WorkloadTransaction, steps_to_run: List[Tuple[int, int]]) -> None:
            conn: Optional[TracedConnection] = None
            state: Dict[str, Any] = {}
            tx_aborted = False
            try:
                conn = self.harness.open_traced_connection(tx_id, recorder, tracer=tracer)
                pg_pid = getattr(conn.conn.info, "backend_pid", None)

                for global_step_idx, op_idx in steps_to_run:
                    if op_idx >= len(wl.steps):
                        continue

                    step = wl.steps[op_idx]
                    permitted = controller.wait_for_step(global_step_idx)
                    if not permitted:
                        return

                    controller.register_step_pid(global_step_idx, tx_id, pg_pid)

                    if not tx_aborted:
                        try:
                            if step.fn is not None:
                                step.fn(conn, state)
                            elif step.op_type == OpType.BEGIN:
                                conn.begin(wl.isolation_level)
                            elif step.op_type == OpType.COMMIT:
                                conn.commit()
                            elif step.op_type == OpType.ABORT:
                                conn.rollback()
                        except Exception as exc:
                            sqlstate = getattr(exc, "sqlstate", None)
                            with err_lock:
                                sql_errors.append({
                                    "tx_id": tx_id,
                                    "op_id": step.op_id,
                                    "sqlstate": sqlstate,
                                    "error": str(exc).strip(),
                                })
                            tx_aborted = True
                            try:
                                conn.rollback()
                            except Exception:
                                pass

                    controller.mark_step_done(tx_id, op_idx, expected_step_idx=global_step_idx)
            except Exception as exc:
                with err_lock:
                    thread_errors.append((tx_id, str(exc)))
                controller.abort()
            finally:
                if conn is not None:
                    try:
                        conn.close()
                    except Exception:
                        pass

        threads: List[threading.Thread] = []
        for tx_id, wl in self.workloads.items():
            steps = tx_steps.get(tx_id, [])
            if steps:
                th = threading.Thread(target=worker, name=tx_id, args=(tx_id, wl, steps))
                threads.append(th)
                th.start()

        for th in threads:
            th.join(timeout=max(self.step_timeout_sec * 2.0, 10.0))

        stop_monitor.set()
        monitor_thread.join(timeout=1.0)

        # Optional application-level retry for transactions aborted with SQLSTATE 40001
        if retry_on_40001:
            aborted_40001_txs = [
                err["tx_id"] for err in sql_errors if err.get("sqlstate") == "40001"
            ]
            for base_tx_id in aborted_40001_txs:
                wl = self.workloads.get(base_tx_id)
                if wl is None:
                    continue
                for attempt in range(1, max_serialization_retries + 1):
                    retry_tx_id = f"{base_tx_id}_retry_{attempt}"
                    r_conn: Optional[TracedConnection] = None
                    r_state: Dict[str, Any] = {}
                    succeeded = False
                    try:
                        r_conn = self.harness.open_traced_connection(retry_tx_id, recorder, tracer=tracer)
                        for step in wl.steps:
                            if step.fn is not None:
                                step.fn(r_conn, r_state)
                            elif step.op_type == OpType.BEGIN:
                                r_conn.begin(wl.isolation_level)
                            elif step.op_type == OpType.COMMIT:
                                r_conn.commit()
                            elif step.op_type == OpType.ABORT:
                                r_conn.rollback()
                        succeeded = True
                        break
                    except Exception as retry_exc:
                        r_sqlstate = getattr(retry_exc, "sqlstate", None)
                        sql_errors.append({
                            "tx_id": retry_tx_id,
                            "op_id": "retry",
                            "sqlstate": r_sqlstate,
                            "error": str(retry_exc).strip(),
                        })
                        try:
                            if r_conn is not None:
                                r_conn.rollback()
                        except Exception:
                            pass
                        if r_sqlstate != "40001":
                            break
                    finally:
                        if r_conn is not None:
                            try:
                                r_conn.close()
                            except Exception:
                                pass
                if not succeeded:
                    thread_errors.append((base_tx_id, "Exhausted serialization retries"))

        failed_invariants: List[str] = []
        snapshot: Dict[str, List[List[Any]]] = {}
        with self.harness.open_connection(autocommit=True) as eval_conn:
            failed_invariants = self.invariants.check_failed(db_connection=eval_conn)
            if self.snapshot_queries:
                with eval_conn.cursor() as cur:
                    for label, query in self.snapshot_queries.items():
                        cur.execute(query)
                        snapshot[label] = [list(r) for r in cur.fetchall()]

        analysis = self.detector.analyze(tracer.get_trace(), invariant_failures=failed_invariants)
        has_deadlock = any(e.get("sqlstate") == "40P01" for e in sql_errors)
        has_anomaly = bool(failed_invariants) or bool(thread_errors) or has_deadlock or analysis.has_confirmed_anomaly
        duration_ms = round((time.perf_counter() - t0) * 1000.0, 3)

        return ReplayResult(
            schedule=schedule,
            has_anomaly=has_anomaly,
            failed_invariants=failed_invariants,
            sql_errors=sql_errors,
            thread_errors=thread_errors,
            lock_events=list(controller.lock_events),
            completed=controller.completed,
            aborted=controller.aborted,
            steps_executed=len(controller.execution_log),
            tracer=tracer,
            analysis=analysis,
            db_snapshot=snapshot,
            duration_ms=duration_ms,
        )

    def replay_schedule(self, schedule: Schedule) -> Tuple[bool, List[str], Dict[str, Any]]:
        """
        ReplaySandbox-compatible interface returning:
            (has_anomaly, failed_invariants, metadata)
        """
        res = self.replay_schedule_detailed(schedule)
        # Ensure deadlock errors surface even when invariants evaluate on post-rollback state
        reported_failures = list(res.failed_invariants)
        for err in res.sql_errors:
            if err.get("sqlstate") == "40P01":
                reported_failures.append(f"PostgreSQL DeadlockDetected (SQLSTATE 40P01): {err['error']}")
        return res.has_anomaly, reported_failures, res.to_metadata()

    def find_concurrency_bug(
        self,
        schedules: Sequence[Schedule],
        require_serial_pass: bool = True,
    ) -> Tuple[Optional[AnomalyReport], Optional[ReplayResult], List[ReplayResult]]:
        """
        Tests serial baselines first (`preemption_points == 0`), then interleaved schedules.
        Returns (AnomalyReport or None, failing ReplayResult or None, all ReplayResults).
        """
        serial_scheds = [s for s in schedules if s.preemption_points == 0]
        interleaved_scheds = [s for s in schedules if s.preemption_points > 0]

        all_results: List[ReplayResult] = []
        serial_passed = True

        for sched in serial_scheds:
            res = self.replay_schedule_detailed(sched)
            all_results.append(res)
            if res.has_anomaly:
                serial_passed = False

        if require_serial_pass and not serial_passed:
            return None, None, all_results

        for sched in interleaved_scheds:
            res = self.replay_schedule_detailed(sched)
            all_results.append(res)
            if res.has_anomaly:
                if res.analysis.confirmed_anomalies:
                    report = res.analysis.confirmed_anomalies[0].to_anomaly_report(sched)
                elif any(e.get("sqlstate") == "40P01" for e in res.sql_errors):
                    dl_err = next(e for e in res.sql_errors if e.get("sqlstate") == "40P01")
                    report = AnomalyReport(
                        anomaly_type=AnomalyType.DEADLOCK,
                        title="PostgreSQL Deadlock Detected (SQLSTATE 40P01)",
                        description="Concurrent transactions acquired row locks in conflicting order and deadlocked.",
                        involved_transactions=list(self.workloads.keys()),
                        conflicting_keys=[],
                        conflict_edges=res.analysis.graph.edges,
                        counterexample_schedule=sched,
                        actual_state=dl_err["error"],
                        reproduced=True,
                        suggested_fix="Acquire row locks in a consistent global key order (e.g., ascending ID).",
                    )
                else:
                    report = AnomalyReport(
                        anomaly_type=AnomalyType.INVARIANT_VIOLATION,
                        title="Concurrent Invariant Violation",
                        description="Concurrent schedule violated domain invariants while serial baselines passed.",
                        involved_transactions=list(self.workloads.keys()),
                        conflicting_keys=[],
                        conflict_edges=res.analysis.graph.edges,
                        counterexample_schedule=sched,
                        invariant_name=res.failed_invariants[0] if res.failed_invariants else None,
                        actual_state=str(res.db_snapshot),
                        reproduced=True,
                        suggested_fix="Protect shared reads/writes with `SELECT ... FOR UPDATE`, atomic updates, or constraints.",
                    )
                return report, res, all_results

        return None, None, all_results

    def cleanup(self) -> None:
        self.harness.cleanup_schema()
