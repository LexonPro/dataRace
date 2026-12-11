"""
Side-by-Side Fix Verification Workflow for DataRace (Phase 5).

Compares an original vulnerable PostgreSQL transaction workload against candidate fixes
(SELECT FOR UPDATE, Atomic UPDATE, UNIQUE Constraints, and Isolation Levels) under
both serial baselines and DPOR-generated concurrent schedules, reporting whether business
invariants hold without modifying application source files.
"""

from dataclasses import asdict, dataclass, field
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple

from datarace.core.models import Schedule
from datarace.invariants.engine import InvariantEngine
from datarace.pg_env.config import PostgresTestConfig, load_test_config
from datarace.reducer.delta_debugger import DeltaDebugger
from datarace.replay.pg_sandbox import PostgresReplaySandbox, ReplayResult, WorkloadTransaction
from datarace.scheduler.dpor import DPOScheduler


class FixStrategy:
    VULNERABLE = "VULNERABLE"
    SELECT_FOR_UPDATE = "SELECT_FOR_UPDATE"
    ATOMIC_UPDATE = "ATOMIC_UPDATE"
    UNIQUE_CONSTRAINT = "UNIQUE_CONSTRAINT"
    ISOLATION_LEVEL = "ISOLATION_LEVEL"


@dataclass
class FixCandidate:
    """A testable candidate remediation for a concurrency scenario."""

    fix_id: str
    strategy: str
    title: str
    explanation: str
    sql_example: str
    setup_sql: str
    workloads: List[WorkloadTransaction]
    retry_on_serialization_failure: bool = False


@dataclass
class ImplementationRunResult:
    """Aggregated serial + concurrent execution results for one implementation."""

    label: str
    strategy: str
    title: str
    explanation: str
    sql_example: str
    serial_runs: int
    serial_passed: bool
    concurrent_schedules_tested: int
    concurrent_failures: int
    invariants_hold: bool
    failing_schedule_id: Optional[str]
    failed_invariants: List[str]
    observed_anomalies: List[str]
    sqlstates_observed: List[str]
    lock_wait_events: int
    sample_snapshot: Dict[str, List[List[Any]]]
    sample_trace: List[Dict[str, Any]]
    duration_ms: float
    retry_enabled: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class FixComparisonResult:
    """Complete side-by-side comparison between vulnerable and candidate fixes."""

    scenario_id: str
    title: str
    description: str
    vulnerable: ImplementationRunResult
    failing_schedule: Optional[Schedule]
    minimal_schedule: Optional[Schedule]
    fixes: List[ImplementationRunResult] = field(default_factory=list)

    @property
    def verified_working_fixes(self) -> List[str]:
        return [f.label for f in self.fixes if f.invariants_hold]

    def to_dict(self) -> Dict[str, Any]:
        return {
            "scenario_id": self.scenario_id,
            "title": self.title,
            "description": self.description,
            "vulnerable": self.vulnerable.to_dict(),
            "failing_schedule": self.failing_schedule.to_dict() if self.failing_schedule else None,
            "minimal_schedule": self.minimal_schedule.to_dict() if self.minimal_schedule else None,
            "fixes": [f.to_dict() for f in self.fixes],
            "verified_working_fixes": self.verified_working_fixes,
        }


def _schedule_compatible(schedule: Optional[Schedule], workloads: Sequence[WorkloadTransaction]) -> bool:
    if schedule is None or not schedule.steps:
        return False
    wl_map = {w.tx_id: w for w in workloads}
    for tid, op_idx in schedule.steps:
        wl = wl_map.get(tid)
        if wl is None or op_idx >= len(wl.steps):
            return False
    return True


class FixVerifier:
    """
    Runs vulnerable and candidate-fix workloads against an isolated PostgreSQL schema
    to verify which fixes hold under concurrent interleaving.
    """

    def __init__(self, config: Optional[PostgresTestConfig] = None):
        self.config = config or load_test_config()

    def _evaluate_implementation(
        self,
        label: str,
        strategy: str,
        title: str,
        explanation: str,
        sql_example: str,
        setup_sql: str,
        workloads: List[WorkloadTransaction],
        invariants: InvariantEngine,
        snapshot_queries: Optional[Dict[str, str]],
        retry_on_40001: bool = False,
        reference_schedule: Optional[Schedule] = None,
        minimize_failing: bool = False,
    ) -> Tuple[ImplementationRunResult, Optional[Schedule], Optional[Schedule]]:
        t0 = time.perf_counter()
        sandbox = PostgresReplaySandbox(
            setup_sql=setup_sql,
            workloads=workloads,
            invariants=invariants,
            config=self.config,
            snapshot_queries=snapshot_queries,
        )
        try:
            schedules = DPOScheduler(workloads).generate_schedules()
            # Prepend the exact reference failing schedule when structurally compatible
            if _schedule_compatible(reference_schedule, workloads):
                assert reference_schedule is not None
                ref_sig = tuple(reference_schedule.steps)
                if not any(tuple(s.steps) == ref_sig for s in schedules):
                    schedules.append(reference_schedule)

            serial_scheds = [s for s in schedules if s.preemption_points == 0]
            interleaved_scheds = [s for s in schedules if s.preemption_points > 0]

            serial_results: List[ReplayResult] = [
                sandbox.replay_schedule_detailed(s, retry_on_40001=retry_on_40001)
                for s in serial_scheds
            ]
            serial_passed = all(not r.has_anomaly for r in serial_results)

            conc_results: List[ReplayResult] = [
                sandbox.replay_schedule_detailed(s, retry_on_40001=retry_on_40001)
                for s in interleaved_scheds
            ]
            failing_res = next((r for r in conc_results if r.has_anomaly), None)
            concurrent_failures = sum(1 for r in conc_results if r.has_anomaly)

            representative = failing_res or (conc_results[-1] if conc_results else (serial_results[0] if serial_results else None))
            all_runs = serial_results + conc_results

            sqlstates = sorted({
                err["sqlstate"]
                for r in all_runs
                for err in r.sql_errors
                if err.get("sqlstate")
            })
            lock_waits = sum(
                sum(1 for ev in r.lock_events if ev.get("event") == "LOCK_WAIT_DEFERRED")
                for r in all_runs
            )
            observed_anomalies = sorted({
                a.anomaly_type.value
                for r in all_runs
                for a in r.analysis.confirmed_anomalies
            })

            failing_sched = failing_res.schedule if failing_res else None
            minimal_sched: Optional[Schedule] = None
            if minimize_failing and failing_sched is not None:
                minimal_sched = DeltaDebugger(sandbox).minimize_schedule(failing_sched)

            dt_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            summary = ImplementationRunResult(
                label=label,
                strategy=strategy,
                title=title,
                explanation=explanation,
                sql_example=sql_example,
                serial_runs=len(serial_results),
                serial_passed=serial_passed,
                concurrent_schedules_tested=len(conc_results),
                concurrent_failures=concurrent_failures,
                invariants_hold=(serial_passed and concurrent_failures == 0),
                failing_schedule_id=failing_sched.schedule_id if failing_sched else None,
                failed_invariants=list(failing_res.failed_invariants) if failing_res else [],
                observed_anomalies=observed_anomalies,
                sqlstates_observed=sqlstates,
                lock_wait_events=lock_waits,
                sample_snapshot=representative.db_snapshot if representative else {},
                sample_trace=[op.to_dict() for op in representative.tracer.get_ordered_operations()] if representative else [],
                duration_ms=dt_ms,
                retry_enabled=retry_on_40001,
            )
            return summary, failing_sched, minimal_sched
        finally:
            sandbox.cleanup()

    def verify(
        self,
        scenario_id: str,
        title: str,
        description: str,
        setup_sql: str,
        vulnerable_workloads: List[WorkloadTransaction],
        invariants: InvariantEngine,
        candidates: List[FixCandidate],
        snapshot_queries: Optional[Dict[str, str]] = None,
        vulnerable_explanation: str = "Unlocked read-then-write under READ COMMITTED allows concurrent stale reads.",
        vulnerable_sql_example: str = "",
    ) -> FixComparisonResult:
        """
        Executes the vulnerable implementation to obtain its failing concurrent schedule,
        then reruns every candidate fix under concurrent execution to test whether invariants hold.
        """
        vuln_res, failing_sched, min_sched = self._evaluate_implementation(
            label="vulnerable",
            strategy=FixStrategy.VULNERABLE,
            title=f"{title} (Vulnerable)",
            explanation=vulnerable_explanation,
            sql_example=vulnerable_sql_example,
            setup_sql=setup_sql,
            workloads=vulnerable_workloads,
            invariants=invariants,
            snapshot_queries=snapshot_queries,
            retry_on_40001=False,
            minimize_failing=True,
        )

        fix_results: List[ImplementationRunResult] = []
        for cand in candidates:
            res, _, _ = self._evaluate_implementation(
                label=cand.fix_id,
                strategy=cand.strategy,
                title=cand.title,
                explanation=cand.explanation,
                sql_example=cand.sql_example,
                setup_sql=cand.setup_sql,
                workloads=cand.workloads,
                invariants=invariants,
                snapshot_queries=snapshot_queries,
                retry_on_40001=cand.retry_on_serialization_failure,
                reference_schedule=failing_sched,
                minimize_failing=False,
            )
            fix_results.append(res)

        return FixComparisonResult(
            scenario_id=scenario_id,
            title=title,
            description=description,
            vulnerable=vuln_res,
            failing_schedule=failing_sched,
            minimal_schedule=min_sched,
            fixes=fix_results,
        )
