"""Tests for Phase 3 PostgreSQL isolation configuration and Scenarios A-D."""

import pytest

from datarace.pg_env.config import load_test_config, validate_isolated_target
from datarace.pg_env.db import IsolatedPostgresHarness, TraceRecorder
from datarace.pg_env.runner import run_concurrent_trial, run_serial_trial
from datarace.pg_env.scenarios import get_phase3_scenarios


def test_validate_isolated_target_rejects_non_test_db():
    with pytest.raises(ValueError, match="non-test database"):
        validate_isolated_target("postgresql://user:pass@localhost:5432/production", "datarace_exp")

    with pytest.raises(ValueError, match="non-test database"):
        validate_isolated_target("postgresql://user:pass@localhost:5432/datarace_db", "datarace_exp")


def test_validate_isolated_target_rejects_public_schema():
    with pytest.raises(ValueError, match="shared schema"):
        validate_isolated_target("postgresql://user:pass@localhost:5432/datarace_test", "public")


def test_validate_isolated_target_accepts_safe_target():
    db = validate_isolated_target("postgresql://user:pass@localhost:5432/datarace_test", "datarace_exp")
    assert db == "datarace_test"


def test_load_test_config_from_env(monkeypatch):
    monkeypatch.setenv("DATARACE_TEST_DATABASE_URL", "postgresql://u:p@localhost:5432/custom_test")
    monkeypatch.setenv("DATARACE_TEST_SCHEMA", "datarace_exp_ci")
    cfg = load_test_config()
    assert cfg.database == "custom_test"
    assert cfg.schema == "datarace_exp_ci"


def test_trace_recorder_collects_ordered_events():
    recorder = TraceRecorder()
    e1 = recorder.record("T1", "SELECT 1;", (), 0.5, 1, [(1,)], "OK")
    e2 = recorder.record("T2", "UPDATE x SET y=1;", (1,), 1.2, 0, [], "ERROR", "40001", "serialization failure")
    assert e1.seq == 1
    assert e2.seq == 2
    assert e2.error_code == "40001"


def test_phase3_scenarios_registered():
    scenarios = get_phase3_scenarios()
    assert set(scenarios.keys()) == {
        "scenario_a_inventory_overselling",
        "scenario_b_double_withdrawal",
        "scenario_c_double_booking",
        "scenario_d_lost_update",
    }


@pytest.fixture
def pg_harness():
    cfg = load_test_config()
    harness = IsolatedPostgresHarness(cfg)
    healthy, msg = harness.check_health()
    if not healthy:
        pytest.skip(f"PostgreSQL test database unavailable: {msg}")
    yield harness
    harness.cleanup_schema()


@pytest.mark.postgres
@pytest.mark.parametrize(
    "scenario_id",
    [
        "scenario_a_inventory_overselling",
        "scenario_b_double_withdrawal",
        "scenario_c_double_booking",
        "scenario_d_lost_update",
    ],
)
def test_scenario_serial_passes_and_concurrent_reproduces(pg_harness, scenario_id):
    scenario = get_phase3_scenarios()[scenario_id]

    # Both serial orderings MUST satisfy all domain invariants
    res_t1_t2 = run_serial_trial(pg_harness, scenario, reverse_order=False)
    res_t2_t1 = run_serial_trial(pg_harness, scenario, reverse_order=True)
    assert res_t1_t2.passed, f"{scenario_id} failed serial T1->T2: {res_t1_t2.failed_invariants}"
    assert res_t2_t1.passed, f"{scenario_id} failed serial T2->T1: {res_t2_t1.failed_invariants}"

    # Repeated synchronized concurrent trials MUST reproduce the concurrency anomaly
    failures = 0
    for idx in range(1, 6):
        conc_res = run_concurrent_trial(pg_harness, scenario, synchronized=True, trial_index=idx)
        assert len(conc_res.sql_trace) >= 6
        if not conc_res.passed:
            failures += 1

    assert failures == 5, f"Expected 5/5 synchronized concurrent failures for {scenario_id}, got {failures}"
