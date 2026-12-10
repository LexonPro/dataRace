"""
Tests for Phase 4C: Lock-Aware PostgreSQL Replay, DPOR Bound Enforcement,
and Concurrency-Only Delta Debugging Minimization.
"""

import threading
import time
import pytest

from datarace.core.models import AnomalyType, IsolationLevel, OpType, Operation, Schedule, Transaction
from datarace.invariants.engine import InvariantEngine
from datarace.pg_env.config import load_test_config
from datarace.pg_env.db import IsolatedPostgresHarness
from datarace.reducer.delta_debugger import DeltaDebugger
from datarace.replay.barrier_controller import BarrierController
from datarace.replay.pg_sandbox import PostgresReplaySandbox, WorkloadStep, WorkloadTransaction
from datarace.scheduler.dpor import DPOScheduler


# ---------------------------------------------------------------------------
# Unit tests: Lock-aware BarrierController, DPOScheduler bounds, & ddmin
# ---------------------------------------------------------------------------

def test_barrier_controller_defers_blocked_step_without_deadlock():
    sched = Schedule(
        schedule_id="test_lock_defer",
        steps=[("T1", 0), ("T2", 0), ("T1", 1), ("T2", 1)],
        preemption_points=2,
    )
    ctrl = BarrierController(sched, timeout_sec=1.0)
    results = []

    def t1():
        assert ctrl.wait_for_step(0)
        ctrl.mark_step_done("T1", 0, expected_step_idx=0)
        assert ctrl.wait_for_step(2)
        ctrl.mark_step_done("T1", 1, expected_step_idx=2)
        results.append("T1_done")

    def t2():
        assert ctrl.wait_for_step(1)
        ctrl.register_step_pid(1, "T2", 12345)
        # Simulate PostgreSQL blocking until T1 finishes step 2
        while ctrl.step_states.get(2) != "COMPLETED":
            time.sleep(0.01)
        ctrl.mark_step_done("T2", 0, expected_step_idx=1)
        assert ctrl.wait_for_step(3)
        ctrl.mark_step_done("T2", 1, expected_step_idx=3)
        results.append("T2_done")

    th1 = threading.Thread(target=t1)
    th2 = threading.Thread(target=t2)
    th1.start()
    th2.start()

    # Simulate monitor detecting lock wait on step 1
    deadline = time.time() + 1.0
    while time.time() < deadline:
        running = ctrl.get_current_running_step()
        if running and running[0] == 1:
            assert ctrl.defer_step_on_lock(1, "T2", blocker_pid=999) is True
            break
        time.sleep(0.01)

    th1.join(timeout=2.0)
    th2.join(timeout=2.0)

    assert sorted(results) == ["T1_done", "T2_done"]
    assert ctrl.completed is True
    assert ctrl.aborted is False
    events = [e["event"] for e in ctrl.lock_events]
    assert events[0] == "LOCK_WAIT_DEFERRED"
    assert events[-1] == "LOCK_RESUMED"


def test_dpor_scheduler_enforces_max_preemptions_and_bounds_scaling():
    txs = []
    for i in range(6):
        txs.append(Transaction(
            tx_id=f"T{i}",
            operations=[
                Operation(f"o{i}_0", f"T{i}", OpType.BEGIN),
                Operation(f"o{i}_1", f"T{i}", OpType.READ, keys=["accounts:id=1"]),
                Operation(f"o{i}_2", f"T{i}", OpType.WRITE, keys=["accounts:id=1"]),
                Operation(f"o{i}_3", f"T{i}", OpType.COMMIT),
            ],
        ))

    scheds = DPOScheduler(txs, max_preemptions=2).generate_schedules()
    # Serial schedules must be bounded (not 6! = 720)
    serials = [s for s in scheds if s.preemption_points == 0]
    assert len(serials) <= 8
    assert all(s.preemption_points <= 2 for s in scheds)
    assert any(s.preemption_points == 2 for s in scheds)


def test_delta_debugger_concurrency_only_oracle_with_mock_sandbox():
    """Verifies DeltaDebugger drops irrelevant txs/ops without collapsing to BEGIN/COMMIT."""
    class MockConcurrencySandbox:
        def __init__(self):
            self.transactions = {
                "T1": Transaction("T1", operations=[
                    Operation("1_0", "T1", OpType.BEGIN, sql="BEGIN;"),
                    Operation("1_1", "T1", OpType.READ, keys=["logs:id=1"], sql="SELECT 1;"),
                    Operation("1_2", "T1", OpType.READ, keys=["acc:id=1"], sql="SELECT bal;"),
                    Operation("1_3", "T1", OpType.WRITE, keys=["acc:id=1"], sql="UPDATE bal;"),
                    Operation("1_4", "T1", OpType.COMMIT, sql="COMMIT;"),
                ]),
                "T2": Transaction("T2", operations=[
                    Operation("2_0", "T2", OpType.BEGIN, sql="BEGIN;"),
                    Operation("2_1", "T2", OpType.READ, keys=["acc:id=1"], sql="SELECT bal;"),
                    Operation("2_2", "T2", OpType.WRITE, keys=["acc:id=1"], sql="UPDATE bal;"),
                    Operation("2_3", "T2", OpType.COMMIT, sql="COMMIT;"),
                ]),
                "T3_Unrelated": Transaction("T3_Unrelated", operations=[
                    Operation("3_0", "T3_Unrelated", OpType.BEGIN, sql="BEGIN;"),
                    Operation("3_1", "T3_Unrelated", OpType.READ, keys=["users:id=9"], sql="SELECT user;"),
                    Operation("3_2", "T3_Unrelated", OpType.COMMIT, sql="COMMIT;"),
                ]),
            }

        def replay_schedule(self, schedule: Schedule):
            # Fails ONLY when T1.READ(1_2) and T2.READ(2_1) both execute BEFORE either WRITE(1_3 / 2_2)
            pos = {step: idx for idx, step in enumerate(schedule.steps)}
            needed = [("T1", 2), ("T1", 3), ("T2", 1), ("T2", 2)]
            if not all(k in pos for k in needed):
                return False, [], {}
            interleaved_lost_update = pos[("T1", 2)] < pos[("T2", 2)] and pos[("T2", 1)] < pos[("T1", 3)]
            if interleaved_lost_update:
                return True, ["balance_invariant_failed"], {}
            return False, [], {}

    sb = MockConcurrencySandbox()
    failing = Schedule(
        schedule_id="raw_12_steps",
        steps=[
            ("T3_Unrelated", 0), ("T3_Unrelated", 1), ("T3_Unrelated", 2),
            ("T1", 0), ("T1", 1), ("T1", 2),
            ("T2", 0), ("T2", 1),
            ("T1", 3), ("T1", 4),
            ("T2", 2), ("T2", 3),
        ],
        preemption_points=2,
    )
    min_sched = DeltaDebugger(sb).minimize_schedule(failing)
    # T3_Unrelated and T1's irrelevant READ (1_1) must be pruned; core RMW 8 steps remain
    assert all(tid != "T3_Unrelated" for tid, _ in min_sched.steps)
    assert ("T1", 1) not in min_sched.steps
    assert len(min_sched.steps) == 8
    assert sb.replay_schedule(min_sched)[0] is True


# ---------------------------------------------------------------------------
# Live PostgreSQL Replay Tests
# ---------------------------------------------------------------------------

def _skip_if_no_pg():
    cfg = load_test_config()
    h = IsolatedPostgresHarness(cfg)
    ok, msg = h.check_health()
    if not ok:
        pytest.skip(f"PostgreSQL test database unavailable: {msg}")
    return cfg


def _lost_update_workloads(for_update: bool = False, atomic: bool = False):
    inv = InvariantEngine()
    inv.register_sql(
        "balance_equals_130",
        "SELECT balance = 130 FROM accounts WHERE id = 1;",
        expected="balance == 130",
    )
    setup_sql = "CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER); INSERT INTO accounts VALUES (1, 100);"

    if atomic:
        def make_atomic_tx(tx_id: str, delta: int) -> WorkloadTransaction:
            def w(conn, state):
                conn.execute("UPDATE accounts SET balance = balance + %s WHERE id = %s;", (delta, 1))
            return WorkloadTransaction(tx_id=tx_id, steps=[
                WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                WorkloadStep(f"{tx_id}_w", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = balance + %s WHERE id = 1;", w),
                WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
            ])
        return setup_sql, [make_atomic_tx("T1_Deposit", 50), make_atomic_tx("T2_Withdraw", -20)], inv

    read_sql = "SELECT balance FROM accounts WHERE id = %s FOR UPDATE;" if for_update else "SELECT balance FROM accounts WHERE id = %s;"
    read_op = OpType.LOCK if for_update else OpType.READ

    def make_rmw_tx(tx_id: str, delta: int, with_noise: bool = False) -> WorkloadTransaction:
        def r_noise(conn, state):
            conn.execute("SELECT 1;", fetch=True)

        def r(conn, state):
            state["bal"] = conn.execute(read_sql, (1,), fetch=True)[0][0]

        def w(conn, state):
            conn.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (state["bal"] + delta, 1))

        steps = [WorkloadStep(f"{tx_id}_b", OpType.BEGIN)]
        if with_noise:
            steps.append(WorkloadStep(f"{tx_id}_n", OpType.READ, "accounts", ["accounts:noise"], "SELECT 1;", r_noise))
        steps.extend([
            WorkloadStep(f"{tx_id}_r", read_op, "accounts", ["accounts:id=1"], read_sql, r),
            WorkloadStep(f"{tx_id}_w", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = %s WHERE id = 1;", w),
            WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
        ])
        return WorkloadTransaction(tx_id=tx_id, steps=steps)

    return setup_sql, [make_rmw_tx("T1_Deposit", 50), make_rmw_tx("T2_Withdraw", -20)], inv


def _inventory_workloads(atomic_conditional: bool = False):
    inv = InvariantEngine()
    inv.register_sql("stock_non_negative", "SELECT stock >= 0 FROM products WHERE id = 1;", expected="stock >= 0")
    inv.register_sql("orders_within_stock", "SELECT COUNT(*) <= 1 FROM orders WHERE product_id = 1;", expected="orders <= 1")
    setup_sql = (
        "CREATE TABLE products (id INTEGER PRIMARY KEY, stock INTEGER); "
        "CREATE TABLE orders (id SERIAL PRIMARY KEY, product_id INTEGER, customer TEXT); "
        "INSERT INTO products VALUES (1, 1);"
    )

    if atomic_conditional:
        def make_safe(tx_id: str, customer: str) -> WorkloadTransaction:
            def dec(conn, state):
                rows = conn.execute(
                    "UPDATE products SET stock = stock - 1 WHERE id = %s AND stock >= 1 RETURNING id;",
                    (1,),
                    fetch=True,
                )
                state["purchased"] = len(rows) == 1
            def ins(conn, state):
                if state.get("purchased"):
                    conn.execute(
                        "INSERT INTO orders (product_id, customer) VALUES (%s, %s);",
                        (1, customer),
                    )
            return WorkloadTransaction(tx_id=tx_id, steps=[
                WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "products", ["products:id=1"], "UPDATE products SET stock = stock - 1 WHERE id = 1 AND stock >= 1 RETURNING id;", dec),
                WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "orders", ["orders:insert", "orders:product_id=1"], "INSERT INTO orders (product_id, customer) VALUES (%s, %s);", ins),
                WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
            ])
        return setup_sql, [make_safe("T1_Buy", "A"), make_safe("T2_Buy", "B")], inv

    def make_vuln(tx_id: str, customer: str) -> WorkloadTransaction:
        def r(conn, state):
            state["stock"] = conn.execute("SELECT stock FROM products WHERE id = %s;", (1,), fetch=True)[0][0]
        def w1(conn, state):
            if state["stock"] >= 1:
                conn.execute("UPDATE products SET stock = stock - 1 WHERE id = %s;", (1,))
        def w2(conn, state):
            if state["stock"] >= 1:
                conn.execute("INSERT INTO orders (product_id, customer) VALUES (%s, %s);", (1, customer))
        return WorkloadTransaction(tx_id=tx_id, steps=[
            WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
            WorkloadStep(f"{tx_id}_r", OpType.READ, "products", ["products:id=1"], "SELECT stock FROM products WHERE id = 1;", r),
            WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "products", ["products:id=1"], "UPDATE products SET stock = stock - 1 WHERE id = 1;", w1),
            WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "orders", ["orders:insert", "orders:product_id=1"], "INSERT INTO orders ...", w2),
            WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
        ])
    return setup_sql, [make_vuln("T1_CustomerA", "A"), make_vuln("T2_CustomerB", "B")], inv


@pytest.mark.postgres
def test_pg_replay_reproduces_lost_update_and_minimizes_soundly():
    cfg = _skip_if_no_pg()
    setup_sql, _, inv = _lost_update_workloads()

    # Add an extra noise read + unrelated T3 to verify ddmin trims them while keeping core 8 steps
    def mk_extra_t1():
        def r_noise(conn, state):
            conn.execute("SELECT 1;", fetch=True)
        def r(conn, state):
            state["bal"] = conn.execute("SELECT balance FROM accounts WHERE id = %s;", (1,), fetch=True)[0][0]
        def w(conn, state):
            conn.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (state["bal"] + 50, 1))
        return WorkloadTransaction("T1_Deposit", steps=[
            WorkloadStep("T1_b", OpType.BEGIN),
            WorkloadStep("T1_noise", OpType.READ, "accounts", ["accounts:noise"], "SELECT 1;", r_noise),
            WorkloadStep("T1_r", OpType.READ, "accounts", ["accounts:id=1"], "SELECT balance FROM accounts WHERE id = 1;", r),
            WorkloadStep("T1_w", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = %s WHERE id = 1;", w),
            WorkloadStep("T1_c", OpType.COMMIT),
        ])

    _, base_txs, _ = _lost_update_workloads()
    t2_withdraw = base_txs[1]
    t3_unrelated = WorkloadTransaction("T3_Audit", steps=[
        WorkloadStep("T3_b", OpType.BEGIN),
        WorkloadStep("T3_r", OpType.READ, "accounts", ["accounts:id=99"], "SELECT COUNT(*) FROM accounts;", lambda c, s: c.execute("SELECT COUNT(*) FROM accounts;", fetch=True)),
        WorkloadStep("T3_c", OpType.COMMIT),
    ])

    sandbox = PostgresReplaySandbox(
        setup_sql,
        [mk_extra_t1(), t2_withdraw, t3_unrelated],
        inv,
        config=cfg,
        snapshot_queries={"accounts": "SELECT id, balance FROM accounts ORDER BY id;"},
    )
    try:
        schedules = DPOScheduler([mk_extra_t1(), t2_withdraw, t3_unrelated]).generate_schedules()
        report, fail_res, _ = sandbox.find_concurrency_bug(schedules, require_serial_pass=True)

        assert report is not None
        assert fail_res is not None
        assert report.anomaly_type == AnomalyType.LOST_UPDATE
        assert report.reproduced is True
        assert fail_res.sql_errors == []

        min_sched = DeltaDebugger(sandbox).minimize_schedule(report.counterexample_schedule)
        # Must prune T3_Audit and T1_noise, keeping the exact 8-step concurrent core
        assert all(tid != "T3_Audit" for tid, _ in min_sched.steps)
        assert ("T1_Deposit", 1) not in min_sched.steps
        assert len(min_sched.steps) == 8
        assert sandbox.replay_schedule(min_sched)[0] is True
    finally:
        sandbox.cleanup()


@pytest.mark.postgres
def test_pg_replay_reproduces_inventory_overselling():
    cfg = _skip_if_no_pg()
    setup_sql, workloads, inv = _inventory_workloads(atomic_conditional=False)
    sandbox = PostgresReplaySandbox(
        setup_sql,
        workloads,
        inv,
        config=cfg,
        snapshot_queries={
            "products": "SELECT id, stock FROM products ORDER BY id;",
            "orders": "SELECT id, product_id, customer FROM orders ORDER BY id;",
        },
    )
    try:
        schedules = DPOScheduler(workloads).generate_schedules()
        report, fail_res, _ = sandbox.find_concurrency_bug(schedules, require_serial_pass=True)

        assert report is not None
        assert fail_res is not None
        assert report.anomaly_type == AnomalyType.INVENTORY_OVERSELLING
        assert fail_res.db_snapshot["products"] == [[1, -1]]
        assert len(fail_res.db_snapshot["orders"]) == 2
    finally:
        sandbox.cleanup()


@pytest.mark.postgres
def test_pg_replay_lock_aware_select_for_update_and_atomic_no_false_positive():
    cfg = _skip_if_no_pg()

    # 1. SELECT ... FOR UPDATE under interleaved RMW schedule
    setup_sql, fu_workloads, inv = _lost_update_workloads(for_update=True)
    sb_fu = PostgresReplaySandbox(setup_sql, fu_workloads, inv, config=cfg)
    try:
        scheds = DPOScheduler(fu_workloads).generate_schedules()
        report, _, all_results = sb_fu.find_concurrency_bug(scheds, require_serial_pass=True)
        assert report is None
        assert all(r.completed and not r.aborted for r in all_results)
        # At least one interleaved schedule hit PostgreSQL row lock and deferred cleanly!
        assert any(any(ev["event"] == "LOCK_WAIT_DEFERRED" for ev in r.lock_events) for r in all_results)
    finally:
        sb_fu.cleanup()

    # 2. Atomic banking updates under all schedules
    setup_sql, atomic_workloads, inv = _lost_update_workloads(atomic=True)
    sb_atom = PostgresReplaySandbox(setup_sql, atomic_workloads, inv, config=cfg)
    try:
        scheds = DPOScheduler(atomic_workloads).generate_schedules()
        report, _, all_results = sb_atom.find_concurrency_bug(scheds, require_serial_pass=True)
        assert report is None
        assert all(r.completed and not r.has_anomaly for r in all_results)
    finally:
        sb_atom.cleanup()

    # 3. Atomic conditional inventory updates (RETURNING / rowcount == 0 on loser)
    setup_inv, inv_safe, inv_eng = _inventory_workloads(atomic_conditional=True)
    sb_inv_safe = PostgresReplaySandbox(setup_inv, inv_safe, inv_eng, config=cfg)
    try:
        scheds = DPOScheduler(inv_safe).generate_schedules()
        report, _, all_results = sb_inv_safe.find_concurrency_bug(scheds, require_serial_pass=True)
        assert report is None
        assert all(r.completed and not r.has_anomaly for r in all_results)
    finally:
        sb_inv_safe.cleanup()


@pytest.mark.postgres
def test_pg_replay_captures_real_deadlock_sqlstate_40p01():
    cfg = _skip_if_no_pg()
    inv = InvariantEngine()
    inv.register_sql(
        "accounts_sum_200",
        "SELECT (SELECT balance FROM accounts WHERE id = 1) + (SELECT balance FROM accounts WHERE id = 2) = 200;",
        expected="sum == 200",
    )
    setup_sql = "CREATE TABLE accounts (id INTEGER PRIMARY KEY, balance INTEGER); INSERT INTO accounts VALUES (1, 100), (2, 100);"

    t1 = WorkloadTransaction("T1_1to2", steps=[
        WorkloadStep("1_b", OpType.BEGIN),
        WorkloadStep("1_w1", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = balance - 50 WHERE id = 1;",
                     lambda c, s: c.execute("UPDATE accounts SET balance = balance - 50 WHERE id = %s;", (1,))),
        WorkloadStep("1_w2", OpType.WRITE, "accounts", ["accounts:id=2"], "UPDATE accounts SET balance = balance + 50 WHERE id = 2;",
                     lambda c, s: c.execute("UPDATE accounts SET balance = balance + 50 WHERE id = %s;", (2,))),
        WorkloadStep("1_c", OpType.COMMIT),
    ])
    t2 = WorkloadTransaction("T2_2to1", steps=[
        WorkloadStep("2_b", OpType.BEGIN),
        WorkloadStep("2_w1", OpType.WRITE, "accounts", ["accounts:id=2"], "UPDATE accounts SET balance = balance - 30 WHERE id = 2;",
                     lambda c, s: c.execute("UPDATE accounts SET balance = balance - 30 WHERE id = %s;", (2,))),
        WorkloadStep("2_w2", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = balance + 30 WHERE id = 1;",
                     lambda c, s: c.execute("UPDATE accounts SET balance = balance + 30 WHERE id = %s;", (1,))),
        WorkloadStep("2_c", OpType.COMMIT),
    ])

    sb = PostgresReplaySandbox(setup_sql, [t1, t2], inv, config=cfg, step_timeout_sec=5.0)
    try:
        deadlock_sched = Schedule(
            schedule_id="deadlock_ab_ba",
            steps=[
                ("T1_1to2", 0), ("T1_1to2", 1),
                ("T2_2to1", 0), ("T2_2to1", 1),
                ("T1_1to2", 2), ("T2_2to1", 2),
                ("T1_1to2", 3), ("T2_2to1", 3),
            ],
            preemption_points=2,
        )
        res = sb.replay_schedule_detailed(deadlock_sched)
        assert res.has_anomaly is True
        assert any(err["sqlstate"] == "40P01" for err in res.sql_errors)
        assert res.completed is True
    finally:
        sb.cleanup()
