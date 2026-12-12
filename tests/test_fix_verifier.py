"""
Tests for Phase 5: Side-by-Side Fix Verification Workflow (unit + live PostgreSQL).
"""

import pytest

from datarace.core.models import IsolationLevel, OpType, Schedule
from datarace.invariants.engine import InvariantEngine
from datarace.pg_env.config import load_test_config
from datarace.pg_env.db import IsolatedPostgresHarness
from datarace.replay.pg_sandbox import WorkloadStep, WorkloadTransaction
from datarace.verifier.catalog import get_verification_scenarios, verify_scenario_by_id
from datarace.verifier.fix_verifier import FixCandidate, FixStrategy, FixVerifier, _schedule_compatible


def test_verification_catalog_contains_all_scenarios_and_explanations():
    specs = get_verification_scenarios()
    assert set(specs.keys()) == {
        "scenario_a_inventory_overselling",
        "scenario_b_double_withdrawal",
        "scenario_c_double_booking",
        "scenario_d_lost_update",
    }
    for sid, spec in specs.items():
        cands = spec.candidates_fn()
        assert len(cands) >= 3, f"{sid} should offer multiple candidate strategies"
        for c in cands:
            assert c.explanation.strip()
            assert c.sql_example.strip()
            assert len(c.workloads) == 2


def test_schedule_compatibility_helper():
    specs = get_verification_scenarios()
    spec_d = specs["scenario_d_lost_update"]
    vuln = spec_d.vulnerable_workloads_fn()
    atomic = [c for c in spec_d.candidates_fn() if c.fix_id == "atomic_relative_update"][0].workloads

    sched_4step_tx = Schedule("s1", [("T1_Deposit50", 0), ("T1_Deposit50", 3), ("T2_Withdraw20", 0), ("T2_Withdraw20", 3)])
    assert _schedule_compatible(sched_4step_tx, vuln) is True
    assert _schedule_compatible(sched_4step_tx, atomic) is False  # atomic txs have only 3 steps (indices 0..2)


def _skip_if_no_pg():
    cfg = load_test_config()
    h = IsolatedPostgresHarness(cfg)
    ok, msg = h.check_health()
    if not ok:
        pytest.skip(f"PostgreSQL test database unavailable: {msg}")
    return cfg


@pytest.mark.postgres
def test_pg_verify_scenario_a_inventory_overselling():
    cfg = _skip_if_no_pg()
    res = verify_scenario_by_id("scenario_a_inventory_overselling", config=cfg)

    assert res.vulnerable.serial_passed is True
    assert res.vulnerable.invariants_hold is False
    assert "INVENTORY_OVERSELLING" in res.vulnerable.observed_anomalies
    assert res.minimal_schedule is not None

    fixes_by_id = {f.label: f for f in res.fixes}
    assert fixes_by_id["select_for_update"].invariants_hold is True
    assert fixes_by_id["select_for_update"].lock_wait_events > 0
    assert fixes_by_id["atomic_conditional_update"].invariants_hold is True
    assert fixes_by_id["serializable_with_retry"].invariants_hold is True
    assert "40001" in fixes_by_id["serializable_with_retry"].sqlstates_observed


@pytest.mark.postgres
def test_pg_verify_scenario_b_double_withdrawal():
    cfg = _skip_if_no_pg()
    res = verify_scenario_by_id("scenario_b_double_withdrawal", config=cfg)

    assert res.vulnerable.serial_passed is True
    assert res.vulnerable.invariants_hold is False

    fixes_by_id = {f.label: f for f in res.fixes}
    assert fixes_by_id["select_for_update"].invariants_hold is True
    assert fixes_by_id["atomic_conditional_update"].invariants_hold is True
    assert fixes_by_id["repeatable_read_with_retry"].invariants_hold is True
    assert "40001" in fixes_by_id["repeatable_read_with_retry"].sqlstates_observed


@pytest.mark.postgres
def test_pg_verify_scenario_c_double_booking():
    cfg = _skip_if_no_pg()
    res = verify_scenario_by_id("scenario_c_double_booking", config=cfg)

    assert res.vulnerable.serial_passed is True
    assert res.vulnerable.invariants_hold is False

    fixes_by_id = {f.label: f for f in res.fixes}
    assert fixes_by_id["select_for_update"].invariants_hold is True
    assert fixes_by_id["atomic_conditional_update"].invariants_hold is True
    assert fixes_by_id["unique_constraint"].invariants_hold is True
    assert "23505" in fixes_by_id["unique_constraint"].sqlstates_observed
    assert fixes_by_id["serializable_with_retry"].invariants_hold is True
    assert "40001" in fixes_by_id["serializable_with_retry"].sqlstates_observed


@pytest.mark.postgres
def test_pg_verify_scenario_d_lost_update_and_retry_caveat():
    cfg = _skip_if_no_pg()
    res = verify_scenario_by_id("scenario_d_lost_update", config=cfg)

    assert res.vulnerable.serial_passed is True
    assert res.vulnerable.invariants_hold is False
    assert "LOST_UPDATE" in res.vulnerable.observed_anomalies

    fixes_by_id = {f.label: f for f in res.fixes}
    assert fixes_by_id["select_for_update"].invariants_hold is True
    assert fixes_by_id["atomic_relative_update"].invariants_hold is True
    assert fixes_by_id["repeatable_read_with_retry"].invariants_hold is True
    assert "40001" in fixes_by_id["repeatable_read_with_retry"].sqlstates_observed

    # Without retry, REPEATABLE READ catches 40001 but drops the withdrawal -> invariant fails!
    no_retry = fixes_by_id["repeatable_read_without_retry"]
    assert no_retry.invariants_hold is False
    assert "40001" in no_retry.sqlstates_observed


@pytest.mark.postgres
def test_pg_verify_rejects_broken_incomplete_fix():
    """Asserts that locking only one side (half-fix) still fails invariant verification."""
    cfg = _skip_if_no_pg()
    spec_d = get_verification_scenarios()["scenario_d_lost_update"]

    # T1 uses FOR UPDATE, T2 forgets FOR UPDATE (plain SELECT ignores row locks under READ COMMITTED!)
    def mk(tx_id: str, delta: int, use_lock: bool) -> WorkloadTransaction:
        sql = "SELECT balance FROM accounts WHERE id = %s FOR UPDATE;" if use_lock else "SELECT balance FROM accounts WHERE id = %s;"
        op = OpType.LOCK if use_lock else OpType.READ
        return WorkloadTransaction(
            tx_id=tx_id,
            isolation_level=IsolationLevel.READ_COMMITTED,
            steps=[
                WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                WorkloadStep(f"{tx_id}_r", op, "accounts", ["accounts:id=1"], sql, lambda c, s: s.__setitem__("b", c.execute(sql, (1,), fetch=True)[0][0])),
                WorkloadStep(f"{tx_id}_w", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = %s WHERE id = 1;", lambda c, s: c.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (s["b"] + delta, 1))),
                WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
            ],
        )

    broken_fix = FixCandidate(
        fix_id="partial_for_update_only_t1",
        strategy=FixStrategy.SELECT_FOR_UPDATE,
        title="Incomplete Fix (Only T1 locks)",
        explanation="Only T1 locks; T2 plain SELECT reads stale MVCC snapshot.",
        sql_example="SELECT ... FOR UPDATE (T1 only)",
        setup_sql=spec_d.setup_sql,
        workloads=[mk("T1_Deposit50", 50, True), mk("T2_Withdraw20", -20, False)],
    )

    comp = FixVerifier(config=cfg).verify(
        scenario_id="partial_fix_check",
        title="Incomplete Fix Test",
        description="Verify FixVerifier rejects half-fixed implementations.",
        setup_sql=spec_d.setup_sql,
        vulnerable_workloads=spec_d.vulnerable_workloads_fn(),
        invariants=spec_d.invariants,
        candidates=[broken_fix],
        snapshot_queries=spec_d.snapshot_queries,
    )
    assert comp.fixes[0].invariants_hold is False
    assert comp.fixes[0].concurrent_failures > 0
