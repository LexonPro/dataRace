"""
Tests for Phase 4B: Observed-Order Conflict Detection (unit + live PostgreSQL traces).
"""

import threading
import time
import pytest

from datarace.analyzer.conflict_graph import ConflictGraph
from datarace.analyzer.observed_detector import ObservedConflictDetector
from datarace.core.models import AnomalyType, IsolationLevel
from datarace.pg_env.config import load_test_config
from datarace.pg_env.db import IsolatedPostgresHarness, TraceRecorder
from datarace.pg_env.scenarios import get_phase3_scenarios
from datarace.tracer.tracer import Tracer


# ---------------------------------------------------------------------------
# Unit tests using Tracer-recorded sequences
# ---------------------------------------------------------------------------

def test_unit_interleaved_same_account_detects_lost_update():
    tracer = Tracer()
    t1 = tracer.start_transaction("T1_Deposit")
    t2 = tracer.start_transaction("T2_Withdraw")

    tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), tx_id="T1_Deposit", rows_preview=[(100,)])
    tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), tx_id="T2_Withdraw", rows_preview=[(100,)])
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (80, 1), tx_id="T2_Withdraw", rowcount=1)
    tracer.commit_transaction("T2_Withdraw")
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (150, 1), tx_id="T1_Deposit", rowcount=1)
    tracer.commit_transaction("T1_Deposit")

    result = ObservedConflictDetector().analyze(tracer.get_trace())
    assert result.has_confirmed_anomaly is True
    assert len(result.confirmed_anomalies) == 1
    anom = result.confirmed_anomalies[0]
    assert anom.anomaly_type == AnomalyType.LOST_UPDATE
    assert anom.conflicting_keys == ["accounts:id=1"]
    assert set(anom.involved_transactions) == {"T1_Deposit", "T2_Withdraw"}
    assert "stale snapshots" in anom.explanation
    report = anom.to_anomaly_report()
    assert report.reproduced is True


def test_unit_different_accounts_no_conflicts():
    tracer = Tracer()
    tracer.start_transaction("T1")
    tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), tx_id="T1", rows_preview=[(100,)])
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (150, 1), tx_id="T1", rowcount=1)
    tracer.commit_transaction("T1")

    tracer.start_transaction("T2")
    tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (2,), tx_id="T2", rows_preview=[(200,)])
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (180, 2), tx_id="T2", rowcount=1)
    tracer.commit_transaction("T2")

    result = ObservedConflictDetector().analyze(tracer.get_trace())
    assert result.has_confirmed_anomaly is False
    assert result.graph.edges == []
    assert result.potential_conflicts == []


def test_unit_serialized_same_account_no_anomaly():
    tracer = Tracer()
    with tracer.transaction("T1"):
        tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), rows_preview=[(100,)])
        tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (150, 1), rowcount=1)
    with tracer.transaction("T2"):
        tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), rows_preview=[(150,)])
        tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (130, 1), rowcount=1)

    result = ObservedConflictDetector().analyze(tracer.get_trace())
    assert result.has_confirmed_anomaly is False
    assert result.cycles == []
    assert all(p.conflict_kind == "SEQUENTIAL_ACCESS" for p in result.potential_conflicts)


def test_unit_concurrent_inventory_deductions_detects_overselling():
    tracer = Tracer()
    tracer.start_transaction("T1_Order")
    tracer.start_transaction("T2_Order")

    tracer.record_query("SELECT stock FROM products WHERE id = %s;", (1,), tx_id="T1_Order", rows_preview=[(1,)])
    tracer.record_query("SELECT stock FROM products WHERE id = %s;", (1,), tx_id="T2_Order", rows_preview=[(1,)])
    tracer.record_query("UPDATE products SET stock = stock - 1 WHERE id = %s;", (1,), tx_id="T2_Order", rowcount=1)
    tracer.commit_transaction("T2_Order")
    tracer.record_query("UPDATE products SET stock = stock - 1 WHERE id = %s;", (1,), tx_id="T1_Order", rowcount=1)
    tracer.commit_transaction("T1_Order")

    result = ObservedConflictDetector().analyze(tracer.get_trace())
    assert result.has_confirmed_anomaly is True
    assert result.confirmed_anomalies[0].anomaly_type == AnomalyType.INVENTORY_OVERSELLING
    assert "products:id=1" in result.confirmed_anomalies[0].conflicting_keys


def test_unit_select_for_update_no_false_positive():
    tracer = Tracer()
    tracer.start_transaction("T1_Locked")
    tracer.record_query("SELECT balance FROM accounts WHERE id = %s FOR UPDATE;", (1,), tx_id="T1_Locked", rows_preview=[(100,)])
    tracer.start_transaction("T2_Locked")
    # Even if T2 requested LOCK while T1 held it, T1 commits before T2 completes LOCK & WRITE
    tracer.record_query("SELECT balance FROM accounts WHERE id = %s FOR UPDATE;", (1,), tx_id="T2_Locked", rows_preview=[(150,)])
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (150, 1), tx_id="T1_Locked", rowcount=1)
    tracer.commit_transaction("T1_Locked")
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (130, 1), tx_id="T2_Locked", rowcount=1)
    tracer.commit_transaction("T2_Locked")

    result = ObservedConflictDetector().analyze(tracer.get_trace())
    assert result.has_confirmed_anomaly is False
    assert result.cycles == []
    assert any(p.conflict_kind == "LOCK_SERIALIZED" for p in result.potential_conflicts)


def test_unit_atomic_updates_and_blind_writes_not_lost_update():
    # Atomic relative updates
    tracer = Tracer()
    tracer.start_transaction("T1_Atomic")
    tracer.start_transaction("T2_Atomic")
    tracer.record_query("UPDATE accounts SET balance = balance + 50 WHERE id = %s;", (1,), tx_id="T1_Atomic", rowcount=1)
    tracer.commit_transaction("T1_Atomic")
    tracer.record_query("UPDATE accounts SET balance = balance - 20 WHERE id = %s;", (1,), tx_id="T2_Atomic", rowcount=1)
    tracer.commit_transaction("T2_Atomic")

    res_atomic = ObservedConflictDetector().analyze(tracer.get_trace())
    assert res_atomic.has_confirmed_anomaly is False
    assert any(p.conflict_kind == "ATOMIC_WW_CONTENTION" for p in res_atomic.potential_conflicts)

    # Blind non-atomic WW writes without prior READ must NOT be flagged as lost updates
    tracer_blind = Tracer()
    tracer_blind.start_transaction("T1_Blind")
    tracer_blind.start_transaction("T2_Blind")
    tracer_blind.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (150, 1), tx_id="T1_Blind", rowcount=1)
    tracer_blind.commit_transaction("T1_Blind")
    tracer_blind.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (80, 1), tx_id="T2_Blind", rowcount=1)
    tracer_blind.commit_transaction("T2_Blind")

    res_blind = ObservedConflictDetector().analyze(tracer_blind.get_trace())
    assert res_blind.has_confirmed_anomaly is False
    assert any(p.conflict_kind == "BLIND_WW_OVERWRITE" for p in res_blind.potential_conflicts)


def test_unit_rollback_and_read_only_interleaving_no_false_positive():
    # Rollback test
    tracer = Tracer()
    tracer.start_transaction("T1_Rollback")
    tracer.start_transaction("T2_Commit")
    tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), tx_id="T1_Rollback", rows_preview=[(100,)])
    tracer.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), tx_id="T2_Commit", rows_preview=[(100,)])
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (150, 1), tx_id="T1_Rollback", rowcount=1)
    tracer.rollback_transaction("T1_Rollback")
    tracer.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (80, 1), tx_id="T2_Commit", rowcount=1)
    tracer.commit_transaction("T2_Commit")

    res_rb = ObservedConflictDetector().analyze(tracer.get_trace())
    assert res_rb.has_confirmed_anomaly is False
    assert any(p.conflict_kind == "ROLLED_BACK_CONFLICT" for p in res_rb.potential_conflicts)

    # Read-only interleaved with single writer -> acyclic RW only, no false positive
    tracer_ro = Tracer()
    tracer_ro.start_transaction("T1_ReadOnly")
    tracer_ro.start_transaction("T2_Writer")
    tracer_ro.record_query("SELECT balance FROM accounts WHERE id = %s;", (1,), tx_id="T1_ReadOnly", rows_preview=[(100,)])
    tracer_ro.record_query("UPDATE accounts SET balance = %s WHERE id = %s;", (150, 1), tx_id="T2_Writer", rowcount=1)
    tracer_ro.commit_transaction("T2_Writer")
    tracer_ro.commit_transaction("T1_ReadOnly")

    res_ro = ObservedConflictDetector().analyze(tracer_ro.get_trace())
    assert res_ro.has_confirmed_anomaly is False
    assert res_ro.cycles == []


# ---------------------------------------------------------------------------
# Live PostgreSQL Integration Tests
# ---------------------------------------------------------------------------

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
def test_pg_live_lost_update_and_inventory_overselling_detected(pg_harness):
    scenarios = get_phase3_scenarios()
    detector = ObservedConflictDetector()

    for scenario_id, expected_type in [
        ("scenario_d_lost_update", AnomalyType.LOST_UPDATE),
        ("scenario_a_inventory_overselling", AnomalyType.INVENTORY_OVERSELLING),
    ]:
        spec = scenarios[scenario_id]
        pg_harness.reset_schema(spec.setup_sql)
        tracer = Tracer()
        recorder = TraceRecorder()
        gate = threading.Barrier(2)

        def worker(tx_id, fn):
            conn = pg_harness.open_traced_connection(tx_id, recorder, tracer=tracer)
            try:
                fn(conn, gate)
            finally:
                conn.close()

        t1 = threading.Thread(target=worker, args=(spec.tx1_id, spec.tx1_fn))
        t2 = threading.Thread(target=worker, args=(spec.tx2_id, spec.tx2_fn))
        t1.start()
        t2.start()
        t1.join(timeout=10.0)
        t2.join(timeout=10.0)

        with pg_harness.open_connection(autocommit=True) as eval_conn:
            inv_fails = spec.invariants.check_failed(db_connection=eval_conn)

        result = detector.analyze(tracer.get_trace(), invariant_failures=inv_fails)
        assert result.has_confirmed_anomaly is True
        assert len(result.confirmed_anomalies) == 1
        assert result.confirmed_anomalies[0].anomaly_type == expected_type
        assert len(result.confirmed_anomalies[0].evidence) >= 4
        assert len(inv_fails) > 0


@pytest.mark.postgres
def test_pg_live_serialized_and_disjoint_accounts_no_anomaly(pg_harness):
    pg_harness.reset_schema(
        "CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER); "
        "INSERT INTO accounts VALUES (1, 100), (2, 200);"
    )
    detector = ObservedConflictDetector()

    # 1. Serialized updates on the same account
    tracer_serial = Tracer()
    rec = TraceRecorder()
    for tx_id, delta in [("T1_Serial", 50), ("T2_Serial", -20)]:
        c = pg_harness.open_traced_connection(tx_id, rec, tracer=tracer_serial)
        c.begin(IsolationLevel.READ_COMMITTED)
        bal = c.execute("SELECT balance FROM accounts WHERE id = %s;", (1,), fetch=True)[0][0]
        c.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (bal + delta, 1))
        c.commit()
        c.close()

    res_serial = detector.analyze(tracer_serial.get_trace())
    assert res_serial.has_confirmed_anomaly is False
    assert res_serial.cycles == []

    # 2. Concurrent updates on disjoint accounts
    tracer_disjoint = Tracer()
    gate = threading.Barrier(2)

    def run_disjoint(tx_id, acc_id, delta):
        c = pg_harness.open_traced_connection(tx_id, rec, tracer=tracer_disjoint)
        c.begin(IsolationLevel.READ_COMMITTED)
        bal = c.execute("SELECT balance FROM accounts WHERE id = %s;", (acc_id,), fetch=True)[0][0]
        gate.wait(timeout=5.0)
        c.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (bal + delta, acc_id))
        c.commit()
        c.close()

    th1 = threading.Thread(target=run_disjoint, args=("T1_Acc1", 1, 10))
    th2 = threading.Thread(target=run_disjoint, args=("T2_Acc2", 2, 10))
    th1.start()
    th2.start()
    th1.join(timeout=10.0)
    th2.join(timeout=10.0)

    res_disjoint = detector.analyze(tracer_disjoint.get_trace())
    assert res_disjoint.has_confirmed_anomaly is False
    assert res_disjoint.graph.edges == []


@pytest.mark.postgres
def test_pg_live_select_for_update_protection_no_anomaly(pg_harness):
    pg_harness.reset_schema(
        "CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER); "
        "INSERT INTO accounts VALUES (1, 100);"
    )
    tracer = Tracer()
    rec = TraceRecorder()
    t1_locked = threading.Event()

    def run_t1():
        c = pg_harness.open_traced_connection("T1_ForUpdate", rec, tracer=tracer)
        c.begin(IsolationLevel.READ_COMMITTED)
        bal = c.execute("SELECT balance FROM accounts WHERE id = %s FOR UPDATE;", (1,), fetch=True)[0][0]
        t1_locked.set()
        time.sleep(0.05)  # Allow T2 to hit the PostgreSQL row lock
        c.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (bal + 50, 1))
        c.commit()
        c.close()

    def run_t2():
        assert t1_locked.wait(timeout=5.0)
        c = pg_harness.open_traced_connection("T2_ForUpdate", rec, tracer=tracer)
        c.begin(IsolationLevel.READ_COMMITTED)
        bal = c.execute("SELECT balance FROM accounts WHERE id = %s FOR UPDATE;", (1,), fetch=True)[0][0]
        c.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (bal - 20, 1))
        c.commit()
        c.close()

    th1 = threading.Thread(target=run_t1)
    th2 = threading.Thread(target=run_t2)
    th1.start()
    th2.start()
    th1.join(timeout=10.0)
    th2.join(timeout=10.0)

    with pg_harness.open_connection(autocommit=True) as eval_conn:
        with eval_conn.cursor() as cur:
            cur.execute("SELECT balance FROM accounts WHERE id = 1;")
            assert cur.fetchone()[0] == 130

    result = ObservedConflictDetector().analyze(tracer.get_trace())
    assert result.has_confirmed_anomaly is False
    assert [p.conflict_kind for p in result.potential_conflicts] == ["LOCK_SERIALIZED"]


@pytest.mark.postgres
def test_pg_live_atomic_updates_and_conditional_inventory_no_anomaly(pg_harness):
    pg_harness.reset_schema(
        "CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER); "
        "INSERT INTO accounts VALUES (1, 100); "
        "CREATE TABLE products (id INTEGER PRIMARY KEY, stock INTEGER); "
        "INSERT INTO products VALUES (1, 1);"
    )
    rec = TraceRecorder()

    # 1. Concurrent atomic banking updates
    tracer_bank = Tracer()
    start_gate = threading.Barrier(2)

    def run_atomic_bank(tx_id, expr_sql, amount):
        c = pg_harness.open_traced_connection(tx_id, rec, tracer=tracer_bank)
        c.begin(IsolationLevel.READ_COMMITTED)
        start_gate.wait(timeout=5.0)
        c.execute(expr_sql, (amount, 1))
        c.commit()
        c.close()

    th1 = threading.Thread(target=run_atomic_bank, args=("T1_Add50", "UPDATE accounts SET balance = balance + %s WHERE id = %s;", 50))
    th2 = threading.Thread(target=run_atomic_bank, args=("T2_Sub20", "UPDATE accounts SET balance = balance - %s WHERE id = %s;", 20))
    th1.start()
    th2.start()
    th1.join(timeout=10.0)
    th2.join(timeout=10.0)

    with pg_harness.open_connection(autocommit=True) as eval_conn:
        with eval_conn.cursor() as cur:
            cur.execute("SELECT balance FROM accounts WHERE id = 1;")
            assert cur.fetchone()[0] == 130

    res_bank = ObservedConflictDetector().analyze(tracer_bank.get_trace())
    assert res_bank.has_confirmed_anomaly is False

    # 2. Concurrent conditional inventory updates (second gets rowcount=0)
    tracer_inv = Tracer()
    inv_gate = threading.Barrier(2)

    def run_atomic_inv(tx_id):
        c = pg_harness.open_traced_connection(tx_id, rec, tracer=tracer_inv)
        c.begin(IsolationLevel.READ_COMMITTED)
        inv_gate.wait(timeout=5.0)
        c.execute("UPDATE products SET stock = stock - 1 WHERE id = %s AND stock >= 1;", (1,))
        c.commit()
        c.close()

    th3 = threading.Thread(target=run_atomic_inv, args=("T1_Buy",))
    th4 = threading.Thread(target=run_atomic_inv, args=("T2_Buy",))
    th3.start()
    th4.start()
    th3.join(timeout=10.0)
    th4.join(timeout=10.0)

    with pg_harness.open_connection(autocommit=True) as eval_conn:
        with eval_conn.cursor() as cur:
            cur.execute("SELECT stock FROM products WHERE id = 1;")
            assert cur.fetchone()[0] == 0

    res_inv = ObservedConflictDetector().analyze(tracer_inv.get_trace())
    assert res_inv.has_confirmed_anomaly is False


@pytest.mark.postgres
def test_pg_live_rollback_and_repeatable_read_abort_no_anomaly(pg_harness):
    pg_harness.reset_schema(
        "CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER); "
        "INSERT INTO accounts VALUES (1, 100);"
    )
    tracer = Tracer()
    rec = TraceRecorder()
    read_gate = threading.Barrier(2)
    t1_committed = threading.Event()

    def rr_commit():
        c = pg_harness.open_traced_connection("T1_RR_Commit", rec, tracer=tracer)
        c.begin(IsolationLevel.REPEATABLE_READ)
        bal = c.execute("SELECT balance FROM accounts WHERE id = %s;", (1,), fetch=True)[0][0]
        read_gate.wait(timeout=5.0)
        c.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (bal + 50, 1))
        c.commit()
        t1_committed.set()
        c.close()

    def rr_abort():
        c = pg_harness.open_traced_connection("T2_RR_Abort", rec, tracer=tracer)
        c.begin(IsolationLevel.REPEATABLE_READ)
        bal = c.execute("SELECT balance FROM accounts WHERE id = %s;", (1,), fetch=True)[0][0]
        read_gate.wait(timeout=5.0)
        assert t1_committed.wait(timeout=5.0)
        try:
            c.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (bal - 20, 1))
            c.commit()
        except Exception:
            c.rollback()
        finally:
            c.close()

    th1 = threading.Thread(target=rr_commit)
    th2 = threading.Thread(target=rr_abort)
    th1.start()
    th2.start()
    th1.join(timeout=10.0)
    th2.join(timeout=10.0)

    result = ObservedConflictDetector().analyze(tracer.get_trace())
    assert result.has_confirmed_anomaly is False
    assert any(
        p.conflict_kind == "SERIALIZATION_PREVENTED" and "40001" in p.sqlstates
        for p in result.potential_conflicts
    )
