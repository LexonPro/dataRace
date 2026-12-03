"""
Repeated PostgreSQL scenario runner that saves SQL traces and execution logs.
"""

from dataclasses import asdict, dataclass
import json
from pathlib import Path
import threading
import time
from typing import Any, Dict, List, Optional

from datarace.pg_env.config import PostgresTestConfig, load_test_config
from datarace.pg_env.db import IsolatedPostgresHarness, TraceRecorder
from datarace.pg_env.scenarios import ScenarioSpec, get_phase3_scenarios


@dataclass
class TrialResult:
    """Outcome of a single serial or concurrent scenario trial."""

    scenario_id: str
    mode: str  # serial_t1_t2, serial_t2_t1, concurrent_synchronized, concurrent_free
    trial_index: int
    passed: bool
    failed_invariants: List[str]
    tx_outcomes: Dict[str, Any]
    db_snapshot: Dict[str, List[List[Any]]]
    errors: List[Dict[str, str]]
    duration_ms: float
    sql_trace: List[Dict[str, Any]]

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


def _capture_snapshot(harness: IsolatedPostgresHarness, queries: Dict[str, str]) -> Dict[str, List[List[Any]]]:
    snapshot: Dict[str, List[List[Any]]] = {}
    with harness.open_connection(autocommit=True) as conn:
        with conn.cursor() as cur:
            for label, query in queries.items():
                cur.execute(query)
                snapshot[label] = [list(r) for r in cur.fetchall()]
    return snapshot


def _evaluate_invariants(harness: IsolatedPostgresHarness, scenario: ScenarioSpec) -> List[str]:
    failed: List[str] = []
    with harness.open_connection(autocommit=True) as conn:
        for name, passed, exp, act in scenario.invariants.check_all(db_connection=conn):
            if not passed:
                failed.append(f"{name}: expected {exp}, got {act}")
    return failed


def run_serial_trial(
    harness: IsolatedPostgresHarness,
    scenario: ScenarioSpec,
    reverse_order: bool = False,
    trial_index: int = 1,
) -> TrialResult:
    """Executes tx1 and tx2 sequentially without overlap."""
    harness.reset_schema(scenario.setup_sql)
    recorder = TraceRecorder()
    outcomes: Dict[str, Any] = {}
    errors: List[Dict[str, str]] = []
    t0 = time.perf_counter()

    order = (
        [(scenario.tx2_id, scenario.tx2_fn), (scenario.tx1_id, scenario.tx1_fn)]
        if reverse_order
        else [(scenario.tx1_id, scenario.tx1_fn), (scenario.tx2_id, scenario.tx2_fn)]
    )

    for tx_id, fn in order:
        conn = harness.open_traced_connection(tx_id, recorder)
        try:
            outcomes[tx_id] = fn(conn, None)
        except Exception as exc:
            errors.append({"tx_id": tx_id, "error": str(exc)})
        finally:
            conn.close()

    failed_invariants = _evaluate_invariants(harness, scenario)
    snapshot = _capture_snapshot(harness, scenario.snapshot_queries)
    dt = round((time.perf_counter() - t0) * 1000.0, 3)

    return TrialResult(
        scenario_id=scenario.scenario_id,
        mode="serial_t2_t1" if reverse_order else "serial_t1_t2",
        trial_index=trial_index,
        passed=(len(failed_invariants) == 0 and len(errors) == 0),
        failed_invariants=failed_invariants,
        tx_outcomes=outcomes,
        db_snapshot=snapshot,
        errors=errors,
        duration_ms=dt,
        sql_trace=[e.to_dict() for e in recorder.events],
    )


def run_concurrent_trial(
    harness: IsolatedPostgresHarness,
    scenario: ScenarioSpec,
    synchronized: bool = True,
    trial_index: int = 1,
) -> TrialResult:
    """Executes tx1 and tx2 concurrently in separate threads and PostgreSQL connections."""
    harness.reset_schema(scenario.setup_sql)
    recorder = TraceRecorder()
    outcomes: Dict[str, Any] = {}
    errors: List[Dict[str, str]] = []
    outcome_lock = threading.Lock()
    gate = threading.Barrier(2) if synchronized else None
    t0 = time.perf_counter()

    def worker(tx_id: str, fn: Any) -> None:
        conn = harness.open_traced_connection(tx_id, recorder)
        try:
            res = fn(conn, gate)
            with outcome_lock:
                outcomes[tx_id] = res
        except Exception as exc:
            with outcome_lock:
                errors.append({"tx_id": tx_id, "error": str(exc)})
        finally:
            conn.close()

    t1 = threading.Thread(target=worker, name=scenario.tx1_id, args=(scenario.tx1_id, scenario.tx1_fn))
    t2 = threading.Thread(target=worker, name=scenario.tx2_id, args=(scenario.tx2_id, scenario.tx2_fn))
    t1.start()
    t2.start()
    t1.join(timeout=10.0)
    t2.join(timeout=10.0)

    failed_invariants = _evaluate_invariants(harness, scenario)
    snapshot = _capture_snapshot(harness, scenario.snapshot_queries)
    dt = round((time.perf_counter() - t0) * 1000.0, 3)

    return TrialResult(
        scenario_id=scenario.scenario_id,
        mode="concurrent_synchronized" if synchronized else "concurrent_free",
        trial_index=trial_index,
        passed=(len(failed_invariants) == 0 and len(errors) == 0),
        failed_invariants=failed_invariants,
        tx_outcomes=outcomes,
        db_snapshot=snapshot,
        errors=errors,
        duration_ms=dt,
        sql_trace=[e.to_dict() for e in recorder.events],
    )


def run_all_phase3_experiments(
    config: Optional[PostgresTestConfig] = None,
    sync_trials: int = 10,
    free_trials: int = 10,
    output_dir: Optional[Path] = None,
) -> Dict[str, Any]:
    """
    Runs serial baselines and repeated concurrent trials for Scenarios A-D,
    saving full SQL traces and execution logs to disk.
    """
    cfg = config or load_test_config()
    harness = IsolatedPostgresHarness(cfg)
    healthy, msg = harness.check_health()
    if not healthy:
        raise RuntimeError(msg)

    out_root = output_dir or (Path(__file__).resolve().parent.parent / "logs" / "phase3")
    out_root.mkdir(parents=True, exist_ok=True)

    scenarios = get_phase3_scenarios()
    summary_lines = [
        f"DataRace Phase 3 PostgreSQL Experiment Log ({msg})",
        f"Target DB: {cfg.database} | Isolated Schema: {cfg.schema}",
        "=" * 78,
    ]
    all_reports: Dict[str, Any] = {}

    try:
        for scenario_id, spec in scenarios.items():
            serial_results = [
                run_serial_trial(harness, spec, reverse_order=False, trial_index=1),
                run_serial_trial(harness, spec, reverse_order=True, trial_index=2),
            ]
            sync_results = [
                run_concurrent_trial(harness, spec, synchronized=True, trial_index=i + 1)
                for i in range(sync_trials)
            ]
            free_results = [
                run_concurrent_trial(harness, spec, synchronized=False, trial_index=i + 1)
                for i in range(free_trials)
            ]

            serial_pass = sum(1 for r in serial_results if r.passed)
            sync_fail = sum(1 for r in sync_results if not r.passed)
            free_fail = sum(1 for r in free_results if not r.passed)

            scenario_report = {
                "scenario_id": spec.scenario_id,
                "code": spec.code,
                "title": spec.title,
                "description": spec.description,
                "initial_state": spec.initial_state_desc,
                "expected_outcome": spec.expected_outcome,
                "counts": {
                    "serial_total": len(serial_results),
                    "serial_passed": serial_pass,
                    "sync_concurrent_total": len(sync_results),
                    "sync_concurrent_failed": sync_fail,
                    "free_concurrent_total": len(free_results),
                    "free_concurrent_failed": free_fail,
                },
                "serial_trials": [r.to_dict() for r in serial_results],
                "sync_concurrent_trials": [r.to_dict() for r in sync_results],
                "free_concurrent_trials": [r.to_dict() for r in free_results],
            }
            all_reports[scenario_id] = scenario_report

            trace_file = out_root / f"{scenario_id}.json"
            trace_file.write_text(json.dumps(scenario_report, indent=2), encoding="utf-8")

            summary_lines.extend([
                f"[Scenario {spec.code}] {spec.title}",
                f"  Serial Baselines : {serial_pass}/{len(serial_results)} passed",
                f"  Sync Concurrent  : {sync_fail}/{len(sync_results)} reproduced invariant violation",
                f"  Free Concurrent  : {free_fail}/{len(free_results)} reproduced invariant violation",
                f"  Sample Snapshot  : {sync_results[0].db_snapshot if sync_results else {}}",
                f"  Trace File       : {trace_file}",
                "-" * 78,
            ])
    finally:
        harness.cleanup_schema()

    log_file = out_root / "execution_summary.log"
    log_file.write_text("\n".join(summary_lines) + "\n", encoding="utf-8")
    return {"summary": "\n".join(summary_lines), "reports": all_reports, "log_file": str(log_file)}


if __name__ == "__main__":
    result = run_all_phase3_experiments()
    print(result["summary"])
