"""
Canonical Fix Verification Scenarios for DataRace (Phase 5).

Defines vulnerable workloads and candidate PostgreSQL fixes across Scenarios A-D:
- SELECT ... FOR UPDATE
- Atomic conditional / relative UPDATE statements
- UNIQUE constraints
- REPEATABLE READ / SERIALIZABLE isolation (both without and with 40001 retry)
"""

from dataclasses import dataclass
from typing import Callable, Dict, List, Optional

from datarace.core.models import IsolationLevel, OpType
from datarace.invariants.engine import InvariantEngine
from datarace.pg_env.config import PostgresTestConfig
from datarace.replay.pg_sandbox import WorkloadStep, WorkloadTransaction
from datarace.verifier.fix_verifier import (
    FixCandidate,
    FixComparisonResult,
    FixStrategy,
    FixVerifier,
)


@dataclass
class VerificationScenarioSpec:
    """Bundle pairing a vulnerable PostgreSQL scenario with candidate fixes."""

    scenario_id: str
    title: str
    description: str
    setup_sql: str
    snapshot_queries: Dict[str, str]
    invariants: InvariantEngine
    vulnerable_workloads_fn: Callable[[], List[WorkloadTransaction]]
    vulnerable_explanation: str
    vulnerable_sql_example: str
    candidates_fn: Callable[[], List[FixCandidate]]


# ---------------------------------------------------------------------------
# Scenario A: Inventory Overselling
# ---------------------------------------------------------------------------

def _scenario_a_spec() -> VerificationScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql("stock_non_negative", "SELECT stock >= 0 FROM products WHERE id = 1;", expected="stock >= 0")
    inv.register_sql("orders_within_stock", "SELECT COUNT(*) <= 1 FROM orders WHERE product_id = 1;", expected="orders_count <= 1")

    setup_sql = (
        "CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT NOT NULL, stock INTEGER NOT NULL); "
        "CREATE TABLE orders (id SERIAL PRIMARY KEY, product_id INTEGER NOT NULL, customer TEXT NOT NULL); "
        "INSERT INTO products (id, name, stock) VALUES (1, 'Limited GPU', 1);"
    )
    snapshots = {
        "products": "SELECT id, name, stock FROM products ORDER BY id;",
        "orders": "SELECT id, product_id, customer FROM orders ORDER BY id;",
    }

    def make_rmw(isolation: IsolationLevel = IsolationLevel.READ_COMMITTED, for_update: bool = False) -> List[WorkloadTransaction]:
        sel_sql = "SELECT stock FROM products WHERE id = %s FOR UPDATE;" if for_update else "SELECT stock FROM products WHERE id = %s;"
        sel_op = OpType.LOCK if for_update else OpType.READ

        def build(tx_id: str, customer: str) -> WorkloadTransaction:
            def r(conn, state):
                state["stock"] = conn.execute(sel_sql, (1,), fetch=True)[0][0]

            def w1(conn, state):
                if state["stock"] >= 1:
                    conn.execute("UPDATE products SET stock = stock - 1 WHERE id = %s;", (1,))

            def w2(conn, state):
                if state["stock"] >= 1:
                    conn.execute("INSERT INTO orders (product_id, customer) VALUES (%s, %s);", (1, customer))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=isolation,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_r", sel_op, "products", ["products:id=1"], sel_sql, r),
                    WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "products", ["products:id=1"], "UPDATE products SET stock = stock - 1 WHERE id = 1;", w1),
                    WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "orders", ["orders:insert", "orders:product_id=1"], "INSERT INTO orders (product_id, customer) VALUES (%s, %s);", w2),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_CustomerA", "Customer_A"), build("T2_CustomerB", "Customer_B")]

    def make_atomic() -> List[WorkloadTransaction]:
        def build(tx_id: str, customer: str) -> WorkloadTransaction:
            def w1(conn, state):
                rows = conn.execute(
                    "UPDATE products SET stock = stock - 1 WHERE id = %s AND stock >= 1 RETURNING id;",
                    (1,),
                    fetch=True,
                )
                state["purchased"] = len(rows) == 1

            def w2(conn, state):
                if state.get("purchased"):
                    conn.execute("INSERT INTO orders (product_id, customer) VALUES (%s, %s);", (1, customer))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=IsolationLevel.READ_COMMITTED,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "products", ["products:id=1"], "UPDATE products SET stock = stock - 1 WHERE id = 1 AND stock >= 1 RETURNING id;", w1),
                    WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "orders", ["orders:insert", "orders:product_id=1"], "INSERT INTO orders (product_id, customer) VALUES (%s, %s);", w2),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_CustomerA", "Customer_A"), build("T2_CustomerB", "Customer_B")]

    def candidates() -> List[FixCandidate]:
        return [
            FixCandidate(
                fix_id="select_for_update",
                strategy=FixStrategy.SELECT_FOR_UPDATE,
                title="Pessimistic Row Lock (SELECT ... FOR UPDATE)",
                explanation=(
                    "Acquires an exclusive row lock on products(id=1) during SELECT. The second customer blocks "
                    "until the first commits, then reads stock=0 and skips purchasing."
                ),
                sql_example="SELECT stock FROM products WHERE id = 1 FOR UPDATE;",
                setup_sql=setup_sql,
                workloads=make_rmw(for_update=True),
            ),
            FixCandidate(
                fix_id="atomic_conditional_update",
                strategy=FixStrategy.ATOMIC_UPDATE,
                title="Atomic Conditional UPDATE (WHERE stock >= 1 RETURNING id)",
                explanation=(
                    "Eliminates the check-then-act window completely. PostgreSQL locks the row, re-evaluates "
                    "WHERE stock >= 1 after the first commit, and returns 0 rows to the second customer."
                ),
                sql_example="UPDATE products SET stock = stock - 1 WHERE id = 1 AND stock >= 1 RETURNING id;",
                setup_sql=setup_sql,
                workloads=make_atomic(),
            ),
            FixCandidate(
                fix_id="serializable_with_retry",
                strategy=FixStrategy.ISOLATION_LEVEL,
                title="SERIALIZABLE Isolation + Retry on SQLSTATE 40001",
                explanation=(
                    "Runs under PostgreSQL Serializable Snapshot Isolation (SSI). When T2 conflicts with T1's "
                    "committed update, PostgreSQL raises SQLSTATE 40001; retrying T2 observes stock=0."
                ),
                sql_example="BEGIN ISOLATION LEVEL SERIALIZABLE; -- retry on SQLSTATE 40001",
                setup_sql=setup_sql,
                workloads=make_rmw(isolation=IsolationLevel.SERIALIZABLE),
                retry_on_serialization_failure=True,
            ),
        ]

    return VerificationScenarioSpec(
        scenario_id="scenario_a_inventory_overselling",
        title="Inventory Overselling",
        description="Two concurrent customers read stock=1 and both decrement inventory below zero.",
        setup_sql=setup_sql,
        snapshot_queries=snapshots,
        invariants=inv,
        vulnerable_workloads_fn=make_rmw,
        vulnerable_explanation="Unlocked SELECT stock followed by unconditional stock = stock - 1 allows both customers to read stock=1.",
        vulnerable_sql_example="SELECT stock FROM products WHERE id = 1; -- then UPDATE products SET stock = stock - 1 WHERE id = 1;",
        candidates_fn=candidates,
    )


# ---------------------------------------------------------------------------
# Scenario B: Double Withdrawal
# ---------------------------------------------------------------------------

def _scenario_b_spec() -> VerificationScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql("balance_non_negative", "SELECT balance >= 0 FROM accounts WHERE id = 1;", expected="balance >= 0")
    inv.register_sql(
        "ledger_balance_consistent",
        (
            "SELECT a.balance = (100 - COALESCE(SUM(w.amount), 0)) "
            "FROM accounts a LEFT JOIN withdrawals w ON w.account_id = a.id "
            "WHERE a.id = 1 GROUP BY a.balance;"
        ),
        expected="balance == 100 - sum(withdrawals)",
    )
    setup_sql = (
        "CREATE TABLE accounts (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, balance INTEGER NOT NULL); "
        "CREATE TABLE withdrawals (id SERIAL PRIMARY KEY, account_id INTEGER NOT NULL, amount INTEGER NOT NULL, channel TEXT NOT NULL); "
        "INSERT INTO accounts (id, owner, balance) VALUES (1, 'Alice', 100);"
    )
    snapshots = {
        "accounts": "SELECT id, owner, balance FROM accounts ORDER BY id;",
        "withdrawals": "SELECT id, account_id, amount, channel FROM withdrawals ORDER BY id;",
    }

    def make_rmw(isolation: IsolationLevel = IsolationLevel.READ_COMMITTED, for_update: bool = False) -> List[WorkloadTransaction]:
        sel_sql = "SELECT balance FROM accounts WHERE id = %s FOR UPDATE;" if for_update else "SELECT balance FROM accounts WHERE id = %s;"
        sel_op = OpType.LOCK if for_update else OpType.READ

        def build(tx_id: str, channel: str) -> WorkloadTransaction:
            def r(conn, state):
                state["bal"] = conn.execute(sel_sql, (1,), fetch=True)[0][0]

            def w1(conn, state):
                if state["bal"] >= 60:
                    conn.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (state["bal"] - 60, 1))

            def w2(conn, state):
                if state["bal"] >= 60:
                    conn.execute("INSERT INTO withdrawals (account_id, amount, channel) VALUES (%s, %s, %s);", (1, 60, channel))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=isolation,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_r", sel_op, "accounts", ["accounts:id=1"], sel_sql, r),
                    WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = %s WHERE id = 1;", w1),
                    WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "withdrawals", ["withdrawals:insert", "withdrawals:account_id=1"], "INSERT INTO withdrawals ...", w2),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_WithdrawATM", "ATM"), build("T2_WithdrawWeb", "Web")]

    def make_atomic() -> List[WorkloadTransaction]:
        def build(tx_id: str, channel: str) -> WorkloadTransaction:
            def w1(conn, state):
                rows = conn.execute(
                    "UPDATE accounts SET balance = balance - 60 WHERE id = %s AND balance >= 60 RETURNING balance;",
                    (1,),
                    fetch=True,
                )
                state["ok"] = len(rows) == 1

            def w2(conn, state):
                if state.get("ok"):
                    conn.execute("INSERT INTO withdrawals (account_id, amount, channel) VALUES (%s, %s, %s);", (1, 60, channel))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=IsolationLevel.READ_COMMITTED,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = balance - 60 WHERE id = 1 AND balance >= 60 RETURNING balance;", w1),
                    WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "withdrawals", ["withdrawals:insert", "withdrawals:account_id=1"], "INSERT INTO withdrawals ...", w2),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_WithdrawATM", "ATM"), build("T2_WithdrawWeb", "Web")]

    def candidates() -> List[FixCandidate]:
        return [
            FixCandidate(
                fix_id="select_for_update",
                strategy=FixStrategy.SELECT_FOR_UPDATE,
                title="Pessimistic Row Lock (SELECT ... FOR UPDATE)",
                explanation="Serializes balance checks so the second withdrawal sees balance=40 (< 60) and declines.",
                sql_example="SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;",
                setup_sql=setup_sql,
                workloads=make_rmw(for_update=True),
            ),
            FixCandidate(
                fix_id="atomic_conditional_update",
                strategy=FixStrategy.ATOMIC_UPDATE,
                title="Atomic Conditional Debit (WHERE balance >= 60 RETURNING balance)",
                explanation="Atomically checks and debits balance in one locked statement; second request gets 0 rows.",
                sql_example="UPDATE accounts SET balance = balance - 60 WHERE id = 1 AND balance >= 60 RETURNING balance;",
                setup_sql=setup_sql,
                workloads=make_atomic(),
            ),
            FixCandidate(
                fix_id="repeatable_read_with_retry",
                strategy=FixStrategy.ISOLATION_LEVEL,
                title="REPEATABLE READ + Retry on SQLSTATE 40001",
                explanation="First-Updater-Wins raises 40001 on the second writer; retrying sees balance=40 and declines.",
                sql_example="BEGIN ISOLATION LEVEL REPEATABLE READ; -- retry on SQLSTATE 40001",
                setup_sql=setup_sql,
                workloads=make_rmw(isolation=IsolationLevel.REPEATABLE_READ),
                retry_on_serialization_failure=True,
            ),
        ]

    return VerificationScenarioSpec(
        scenario_id="scenario_b_double_withdrawal",
        title="Double Withdrawal",
        description="Two concurrent $60 withdrawals read balance=$100, both insert ledger entries, and leave balance=$40.",
        setup_sql=setup_sql,
        snapshot_queries=snapshots,
        invariants=inv,
        vulnerable_workloads_fn=make_rmw,
        vulnerable_explanation="Unlocked SELECT balance allows both $60 withdrawals to pass balance >= 60 and overwrite balance to $40.",
        vulnerable_sql_example="SELECT balance FROM accounts WHERE id = 1; -- then UPDATE accounts SET balance = new_balance WHERE id = 1;",
        candidates_fn=candidates,
    )


# ---------------------------------------------------------------------------
# Scenario C: Double Booking
# ---------------------------------------------------------------------------

def _scenario_c_spec() -> VerificationScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql("single_booking_per_seat", "SELECT COUNT(*) <= 1 FROM bookings WHERE seat_id = 42;", expected="bookings_count <= 1")
    inv.register_sql("seat_marked_booked", "SELECT is_booked = TRUE FROM seats WHERE id = 42;", expected="is_booked == True")

    base_setup = (
        "CREATE TABLE seats (id INTEGER PRIMARY KEY, seat_label TEXT NOT NULL, is_booked BOOLEAN NOT NULL); "
        "CREATE TABLE bookings (id SERIAL PRIMARY KEY, seat_id INTEGER NOT NULL, passenger TEXT NOT NULL); "
        "INSERT INTO seats (id, seat_label, is_booked) VALUES (42, 'A1', FALSE);"
    )
    unique_setup = (
        "CREATE TABLE seats (id INTEGER PRIMARY KEY, seat_label TEXT NOT NULL, is_booked BOOLEAN NOT NULL); "
        "CREATE TABLE bookings (id SERIAL PRIMARY KEY, seat_id INTEGER NOT NULL UNIQUE, passenger TEXT NOT NULL); "
        "INSERT INTO seats (id, seat_label, is_booked) VALUES (42, 'A1', FALSE);"
    )
    snapshots = {
        "seats": "SELECT id, seat_label, is_booked FROM seats ORDER BY id;",
        "bookings": "SELECT id, seat_id, passenger FROM bookings ORDER BY id;",
    }

    def make_rmw(isolation: IsolationLevel = IsolationLevel.READ_COMMITTED, for_update: bool = False) -> List[WorkloadTransaction]:
        sel_sql = "SELECT is_booked FROM seats WHERE id = %s FOR UPDATE;" if for_update else "SELECT is_booked FROM seats WHERE id = %s;"
        sel_op = OpType.LOCK if for_update else OpType.READ

        def build(tx_id: str, passenger: str) -> WorkloadTransaction:
            def r(conn, state):
                state["booked"] = conn.execute(sel_sql, (42,), fetch=True)[0][0]

            def w1(conn, state):
                if not state["booked"]:
                    conn.execute("INSERT INTO bookings (seat_id, passenger) VALUES (%s, %s);", (42, passenger))

            def w2(conn, state):
                if not state["booked"]:
                    conn.execute("UPDATE seats SET is_booked = TRUE WHERE id = %s;", (42,))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=isolation,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_r", sel_op, "seats", ["seats:id=42"], sel_sql, r),
                    WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "bookings", ["bookings:insert", "bookings:seat_id=42"], "INSERT INTO bookings (seat_id, passenger) VALUES (%s, %s);", w1),
                    WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "seats", ["seats:id=42"], "UPDATE seats SET is_booked = TRUE WHERE id = 42;", w2),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_PassengerA", "Alice"), build("T2_PassengerB", "Bob")]

    def make_atomic() -> List[WorkloadTransaction]:
        def build(tx_id: str, passenger: str) -> WorkloadTransaction:
            def w1(conn, state):
                rows = conn.execute(
                    "UPDATE seats SET is_booked = TRUE WHERE id = %s AND is_booked = FALSE RETURNING id;",
                    (42,),
                    fetch=True,
                )
                state["claimed"] = len(rows) == 1

            def w2(conn, state):
                if state.get("claimed"):
                    conn.execute("INSERT INTO bookings (seat_id, passenger) VALUES (%s, %s);", (42, passenger))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=IsolationLevel.READ_COMMITTED,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_w1", OpType.WRITE, "seats", ["seats:id=42"], "UPDATE seats SET is_booked = TRUE WHERE id = 42 AND is_booked = FALSE RETURNING id;", w1),
                    WorkloadStep(f"{tx_id}_w2", OpType.WRITE, "bookings", ["bookings:insert", "bookings:seat_id=42"], "INSERT INTO bookings (seat_id, passenger) VALUES (%s, %s);", w2),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_PassengerA", "Alice"), build("T2_PassengerB", "Bob")]

    def candidates() -> List[FixCandidate]:
        return [
            FixCandidate(
                fix_id="select_for_update",
                strategy=FixStrategy.SELECT_FOR_UPDATE,
                title="Pessimistic Row Lock (SELECT ... FOR UPDATE)",
                explanation="Locks seats(id=42); the second passenger blocks until commit and reads is_booked=TRUE.",
                sql_example="SELECT is_booked FROM seats WHERE id = 42 FOR UPDATE;",
                setup_sql=base_setup,
                workloads=make_rmw(for_update=True),
            ),
            FixCandidate(
                fix_id="atomic_conditional_update",
                strategy=FixStrategy.ATOMIC_UPDATE,
                title="Atomic Conditional Claim (WHERE is_booked = FALSE RETURNING id)",
                explanation="Only the first transaction flips is_booked from FALSE to TRUE and receives a RETURNING row.",
                sql_example="UPDATE seats SET is_booked = TRUE WHERE id = 42 AND is_booked = FALSE RETURNING id;",
                setup_sql=base_setup,
                workloads=make_atomic(),
            ),
            FixCandidate(
                fix_id="unique_constraint",
                strategy=FixStrategy.UNIQUE_CONSTRAINT,
                title="Database UNIQUE Constraint on bookings(seat_id)",
                explanation=(
                    "Enforces single-seat uniqueness inside PostgreSQL. The second concurrent INSERT blocks on the "
                    "first's index entry and is rejected with SQLSTATE 23505 (UniqueViolation) and rolled back."
                ),
                sql_example="ALTER TABLE bookings ADD CONSTRAINT uq_bookings_seat UNIQUE (seat_id);",
                setup_sql=unique_setup,
                workloads=make_rmw(isolation=IsolationLevel.READ_COMMITTED),
            ),
            FixCandidate(
                fix_id="serializable_with_retry",
                strategy=FixStrategy.ISOLATION_LEVEL,
                title="SERIALIZABLE Isolation + Retry on SQLSTATE 40001",
                explanation="Detects the RW conflict on seats(id=42), rolls back T2 with 40001, and on retry sees is_booked=TRUE.",
                sql_example="BEGIN ISOLATION LEVEL SERIALIZABLE; -- retry on SQLSTATE 40001",
                setup_sql=base_setup,
                workloads=make_rmw(isolation=IsolationLevel.SERIALIZABLE),
                retry_on_serialization_failure=True,
            ),
        ]

    return VerificationScenarioSpec(
        scenario_id="scenario_c_double_booking",
        title="Double Booking",
        description="Two users check seat #42 simultaneously and both insert confirmed bookings.",
        setup_sql=base_setup,
        snapshot_queries=snapshots,
        invariants=inv,
        vulnerable_workloads_fn=make_rmw,
        vulnerable_explanation="Unlocked SELECT is_booked allows both transactions to see FALSE and insert duplicate bookings.",
        vulnerable_sql_example="SELECT is_booked FROM seats WHERE id = 42; -- then INSERT INTO bookings ...",
        candidates_fn=candidates,
    )


# ---------------------------------------------------------------------------
# Scenario D: Lost Update
# ---------------------------------------------------------------------------

def _scenario_d_spec() -> VerificationScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql("balance_equals_130", "SELECT balance = 130 FROM accounts WHERE id = 1;", expected="balance == 130")
    setup_sql = (
        "CREATE TABLE accounts (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, balance INTEGER NOT NULL); "
        "INSERT INTO accounts (id, owner, balance) VALUES (1, 'Alice', 100);"
    )
    snapshots = {"accounts": "SELECT id, owner, balance FROM accounts ORDER BY id;"}

    def make_rmw(isolation: IsolationLevel = IsolationLevel.READ_COMMITTED, for_update: bool = False) -> List[WorkloadTransaction]:
        sel_sql = "SELECT balance FROM accounts WHERE id = %s FOR UPDATE;" if for_update else "SELECT balance FROM accounts WHERE id = %s;"
        sel_op = OpType.LOCK if for_update else OpType.READ

        def build(tx_id: str, delta: int) -> WorkloadTransaction:
            def r(conn, state):
                state["bal"] = conn.execute(sel_sql, (1,), fetch=True)[0][0]

            def w(conn, state):
                conn.execute("UPDATE accounts SET balance = %s WHERE id = %s;", (state["bal"] + delta, 1))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=isolation,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_r", sel_op, "accounts", ["accounts:id=1"], sel_sql, r),
                    WorkloadStep(f"{tx_id}_w", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = %s WHERE id = 1;", w),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_Deposit50", 50), build("T2_Withdraw20", -20)]

    def make_atomic() -> List[WorkloadTransaction]:
        def build(tx_id: str, delta: int) -> WorkloadTransaction:
            def w(conn, state):
                conn.execute("UPDATE accounts SET balance = balance + %s WHERE id = %s;", (delta, 1))

            return WorkloadTransaction(
                tx_id=tx_id,
                isolation_level=IsolationLevel.READ_COMMITTED,
                steps=[
                    WorkloadStep(f"{tx_id}_b", OpType.BEGIN),
                    WorkloadStep(f"{tx_id}_w", OpType.WRITE, "accounts", ["accounts:id=1"], "UPDATE accounts SET balance = balance + %s WHERE id = 1;", w),
                    WorkloadStep(f"{tx_id}_c", OpType.COMMIT),
                ],
            )
        return [build("T1_Deposit50", 50), build("T2_Withdraw20", -20)]

    def candidates() -> List[FixCandidate]:
        return [
            FixCandidate(
                fix_id="select_for_update",
                strategy=FixStrategy.SELECT_FOR_UPDATE,
                title="Pessimistic Row Lock (SELECT ... FOR UPDATE)",
                explanation="Forces the second transaction to wait for the first commit before reading balance (150 - 20 = 130).",
                sql_example="SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;",
                setup_sql=setup_sql,
                workloads=make_rmw(for_update=True),
            ),
            FixCandidate(
                fix_id="atomic_relative_update",
                strategy=FixStrategy.ATOMIC_UPDATE,
                title="Atomic Relative UPDATE (balance = balance + delta)",
                explanation="PostgreSQL READ COMMITTED locks the row and re-evaluates balance + delta against the latest committed value.",
                sql_example="UPDATE accounts SET balance = balance + %s WHERE id = 1;",
                setup_sql=setup_sql,
                workloads=make_atomic(),
            ),
            FixCandidate(
                fix_id="repeatable_read_without_retry",
                strategy=FixStrategy.ISOLATION_LEVEL,
                title="REPEATABLE READ Without Retry Handler (Demonstrates 40001 Drop)",
                explanation=(
                    "PostgreSQL prevents the silent overwrite by aborting T2 with SQLSTATE 40001, "
                    "but without retrying T2 the withdrawal never applies (balance remains 150 != 130)."
                ),
                sql_example="BEGIN ISOLATION LEVEL REPEATABLE READ; -- no retry handler!",
                setup_sql=setup_sql,
                workloads=make_rmw(isolation=IsolationLevel.REPEATABLE_READ),
                retry_on_serialization_failure=False,
            ),
            FixCandidate(
                fix_id="repeatable_read_with_retry",
                strategy=FixStrategy.ISOLATION_LEVEL,
                title="REPEATABLE READ + Retry on SQLSTATE 40001",
                explanation=(
                    "First-Updater-Wins aborts T2 with SQLSTATE 40001; retrying T2 reads the committed balance (150) "
                    "and writes 130 cleanly."
                ),
                sql_example="BEGIN ISOLATION LEVEL REPEATABLE READ; -- retry on SQLSTATE 40001",
                setup_sql=setup_sql,
                workloads=make_rmw(isolation=IsolationLevel.REPEATABLE_READ),
                retry_on_serialization_failure=True,
            ),
        ]

    return VerificationScenarioSpec(
        scenario_id="scenario_d_lost_update",
        title="Lost Update",
        description="T1 deposits +$50 and T2 withdraws -$20 from stale $100 reads, overwriting one update.",
        setup_sql=setup_sql,
        snapshot_queries=snapshots,
        invariants=inv,
        vulnerable_workloads_fn=make_rmw,
        vulnerable_explanation="Both transactions compute new_balance from stale $100 reads and overwrite the row without locks.",
        vulnerable_sql_example="SELECT balance FROM accounts WHERE id = 1; -- then UPDATE accounts SET balance = <computed>;",
        candidates_fn=candidates,
    )


def get_verification_scenarios() -> Dict[str, VerificationScenarioSpec]:
    specs = [_scenario_a_spec(), _scenario_b_spec(), _scenario_c_spec(), _scenario_d_spec()]
    return {s.scenario_id: s for s in specs}


def verify_scenario_by_id(
    scenario_id: str,
    config: Optional[PostgresTestConfig] = None,
) -> FixComparisonResult:
    specs = get_verification_scenarios()
    if scenario_id not in specs:
        raise KeyError(f"Unknown scenario_id {scenario_id!r}. Available: {list(specs.keys())}")
    spec = specs[scenario_id]
    verifier = FixVerifier(config=config)
    return verifier.verify(
        scenario_id=spec.scenario_id,
        title=spec.title,
        description=spec.description,
        setup_sql=spec.setup_sql,
        vulnerable_workloads=spec.vulnerable_workloads_fn(),
        invariants=spec.invariants,
        candidates=spec.candidates_fn(),
        snapshot_queries=spec.snapshot_queries,
        vulnerable_explanation=spec.vulnerable_explanation,
        vulnerable_sql_example=spec.vulnerable_sql_example,
    )
