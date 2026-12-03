"""
Canonical Phase 3 PostgreSQL concurrency scenarios (Scenarios A, B, C, D).

Every scenario models genuine application-level read-decide-write logic:
- Serial execution (T1 -> T2 and T2 -> T1) MUST satisfy all invariants.
- Concurrent execution under PostgreSQL READ COMMITTED reproduces the race.
"""

from dataclasses import dataclass
import threading
from typing import Callable, Dict, Optional

from datarace.core.models import IsolationLevel
from datarace.invariants.engine import InvariantEngine
from datarace.pg_env.db import TracedConnection


TxCallable = Callable[[TracedConnection, Optional[threading.Barrier]], Dict[str, object]]


@dataclass
class ScenarioSpec:
    """Definition of a reproducible PostgreSQL concurrency scenario."""

    scenario_id: str
    code: str
    title: str
    description: str
    initial_state_desc: str
    expected_outcome: str
    setup_sql: str
    snapshot_queries: Dict[str, str]
    invariants: InvariantEngine
    tx1_id: str
    tx1_fn: TxCallable
    tx2_id: str
    tx2_fn: TxCallable


def _wait_gate(gate: Optional[threading.Barrier]) -> None:
    if gate is not None:
        gate.wait(timeout=5.0)


def _build_scenario_a() -> ScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql(
        "stock_non_negative",
        "SELECT stock >= 0 FROM products WHERE id = 1;",
        description="Inventory stock must never become negative.",
        expected="stock >= 0",
    )
    inv.register_sql(
        "orders_within_stock",
        "SELECT COUNT(*) <= 1 FROM orders WHERE product_id = 1;",
        description="At most 1 order can be fulfilled for 1 unit of stock.",
        expected="orders_count <= 1",
    )

    def purchase_tx(customer: str) -> TxCallable:
        def _run(conn: TracedConnection, gate: Optional[threading.Barrier]) -> Dict[str, object]:
            conn.begin(IsolationLevel.READ_COMMITTED)
            try:
                rows = conn.execute("SELECT stock FROM products WHERE id = 1;", fetch=True)
                stock = rows[0][0]
                _wait_gate(gate)
                if stock >= 1:
                    conn.execute(
                        "UPDATE products SET stock = stock - 1 WHERE id = 1;"
                    )
                    conn.execute(
                        "INSERT INTO orders (product_id, customer) VALUES (%s, %s);",
                        (1, customer),
                    )
                    conn.commit()
                    return {"outcome": "purchased", "observed_stock": stock}
                conn.commit()
                return {"outcome": "out_of_stock", "observed_stock": stock}
            except Exception:
                conn.rollback()
                raise

        return _run

    return ScenarioSpec(
        scenario_id="scenario_a_inventory_overselling",
        code="A",
        title="Inventory Overselling",
        description="Two concurrent customers read stock=1 and both purchase the last available product.",
        initial_state_desc="products(id=1, name='Limited GPU', stock=1); orders empty",
        expected_outcome="Only one customer succeeds; stock ends at 0 (never negative) and orders count <= 1.",
        setup_sql="""
            CREATE TABLE products (
                id INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                stock INTEGER NOT NULL
            );
            CREATE TABLE orders (
                id SERIAL PRIMARY KEY,
                product_id INTEGER NOT NULL,
                customer TEXT NOT NULL
            );
            INSERT INTO products (id, name, stock) VALUES (1, 'Limited GPU', 1);
        """,
        snapshot_queries={
            "products": "SELECT id, name, stock FROM products ORDER BY id;",
            "orders": "SELECT id, product_id, customer FROM orders ORDER BY id;",
        },
        invariants=inv,
        tx1_id="T1_CustomerA",
        tx1_fn=purchase_tx("Customer_A"),
        tx2_id="T2_CustomerB",
        tx2_fn=purchase_tx("Customer_B"),
    )


def _build_scenario_b() -> ScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql(
        "balance_non_negative",
        "SELECT balance >= 0 FROM accounts WHERE id = 1;",
        description="Account balance must remain >= 0.",
        expected="balance >= 0",
    )
    inv.register_sql(
        "ledger_balance_consistent",
        (
            "SELECT a.balance = (100 - COALESCE(SUM(w.amount), 0)) "
            "FROM accounts a LEFT JOIN withdrawals w ON w.account_id = a.id "
            "WHERE a.id = 1 GROUP BY a.balance;"
        ),
        description="Final balance must equal initial $100 minus sum of recorded withdrawals.",
        expected="balance == 100 - sum(withdrawals)",
    )

    def withdraw_tx(amount: int, channel: str) -> TxCallable:
        def _run(conn: TracedConnection, gate: Optional[threading.Barrier]) -> Dict[str, object]:
            conn.begin(IsolationLevel.READ_COMMITTED)
            try:
                rows = conn.execute("SELECT balance FROM accounts WHERE id = 1;", fetch=True)
                balance = rows[0][0]
                _wait_gate(gate)
                if balance >= amount:
                    new_balance = balance - amount
                    conn.execute(
                        "UPDATE accounts SET balance = %s WHERE id = 1;",
                        (new_balance,),
                    )
                    conn.execute(
                        "INSERT INTO withdrawals (account_id, amount, channel) VALUES (%s, %s, %s);",
                        (1, amount, channel),
                    )
                    conn.commit()
                    return {"outcome": "withdrawn", "observed_balance": balance, "new_balance": new_balance}
                conn.commit()
                return {"outcome": "insufficient_funds", "observed_balance": balance}
            except Exception:
                conn.rollback()
                raise

        return _run

    return ScenarioSpec(
        scenario_id="scenario_b_double_withdrawal",
        code="B",
        title="Double Withdrawal",
        description="Two concurrent $60 withdrawal requests read balance=$100 and both pass the balance check.",
        initial_state_desc="accounts(id=1, owner='Alice', balance=100); withdrawals empty",
        expected_outcome="At most one $60 withdrawal succeeds; final balance is $40 matching the ledger.",
        setup_sql="""
            CREATE TABLE accounts (
                id INTEGER PRIMARY KEY,
                owner TEXT NOT NULL,
                balance INTEGER NOT NULL
            );
            CREATE TABLE withdrawals (
                id SERIAL PRIMARY KEY,
                account_id INTEGER NOT NULL,
                amount INTEGER NOT NULL,
                channel TEXT NOT NULL
            );
            INSERT INTO accounts (id, owner, balance) VALUES (1, 'Alice', 100);
        """,
        snapshot_queries={
            "accounts": "SELECT id, owner, balance FROM accounts ORDER BY id;",
            "withdrawals": "SELECT id, account_id, amount, channel FROM withdrawals ORDER BY id;",
        },
        invariants=inv,
        tx1_id="T1_WithdrawATM",
        tx1_fn=withdraw_tx(60, "ATM"),
        tx2_id="T2_WithdrawWeb",
        tx2_fn=withdraw_tx(60, "Web"),
    )


def _build_scenario_c() -> ScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql(
        "single_booking_per_seat",
        "SELECT COUNT(*) <= 1 FROM bookings WHERE seat_id = 42;",
        description="Seat #42 must have at most one booking.",
        expected="bookings_count <= 1",
    )
    inv.register_sql(
        "seat_marked_booked",
        "SELECT is_booked = TRUE FROM seats WHERE id = 42;",
        description="Seat #42 must be marked booked once reserved.",
        expected="is_booked == True",
    )

    def book_seat_tx(passenger: str) -> TxCallable:
        def _run(conn: TracedConnection, gate: Optional[threading.Barrier]) -> Dict[str, object]:
            conn.begin(IsolationLevel.READ_COMMITTED)
            try:
                rows = conn.execute("SELECT is_booked FROM seats WHERE id = 42;", fetch=True)
                is_booked = rows[0][0]
                _wait_gate(gate)
                if not is_booked:
                    conn.execute(
                        "INSERT INTO bookings (seat_id, passenger) VALUES (%s, %s);",
                        (42, passenger),
                    )
                    conn.execute(
                        "UPDATE seats SET is_booked = TRUE WHERE id = 42;"
                    )
                    conn.commit()
                    return {"outcome": "booked", "observed_is_booked": is_booked}
                conn.commit()
                return {"outcome": "already_booked", "observed_is_booked": is_booked}
            except Exception:
                conn.rollback()
                raise

        return _run

    return ScenarioSpec(
        scenario_id="scenario_c_double_booking",
        code="C",
        title="Double Booking",
        description="Two users concurrently check seat #42, observe is_booked=FALSE, and both insert a booking.",
        initial_state_desc="seats(id=42, seat_label='A1', is_booked=FALSE); bookings empty",
        expected_outcome="Only one reservation succeeds; bookings count for seat #42 must be 1.",
        setup_sql="""
            CREATE TABLE seats (
                id INTEGER PRIMARY KEY,
                seat_label TEXT NOT NULL,
                is_booked BOOLEAN NOT NULL
            );
            CREATE TABLE bookings (
                id SERIAL PRIMARY KEY,
                seat_id INTEGER NOT NULL,
                passenger TEXT NOT NULL
            );
            INSERT INTO seats (id, seat_label, is_booked) VALUES (42, 'A1', FALSE);
        """,
        snapshot_queries={
            "seats": "SELECT id, seat_label, is_booked FROM seats ORDER BY id;",
            "bookings": "SELECT id, seat_id, passenger FROM bookings ORDER BY id;",
        },
        invariants=inv,
        tx1_id="T1_PassengerA",
        tx1_fn=book_seat_tx("Alice"),
        tx2_id="T2_PassengerB",
        tx2_fn=book_seat_tx("Bob"),
    )


def _build_scenario_d() -> ScenarioSpec:
    inv = InvariantEngine()
    inv.register_sql(
        "balance_equals_130",
        "SELECT balance = 130 FROM accounts WHERE id = 1;",
        description="Initial $100 + $50 deposit - $20 withdrawal must equal $130.",
        expected="balance == 130",
    )

    def adjust_balance_tx(delta: int) -> TxCallable:
        def _run(conn: TracedConnection, gate: Optional[threading.Barrier]) -> Dict[str, object]:
            conn.begin(IsolationLevel.READ_COMMITTED)
            try:
                rows = conn.execute("SELECT balance FROM accounts WHERE id = 1;", fetch=True)
                balance = rows[0][0]
                _wait_gate(gate)
                new_balance = balance + delta
                conn.execute(
                    "UPDATE accounts SET balance = %s WHERE id = 1;",
                    (new_balance,),
                )
                conn.commit()
                return {"outcome": "updated", "observed_balance": balance, "new_balance": new_balance}
            except Exception:
                conn.rollback()
                raise

        return _run

    return ScenarioSpec(
        scenario_id="scenario_d_lost_update",
        code="D",
        title="Lost Update",
        description="T1 deposits +$50 and T2 withdraws -$20 concurrently using stale reads of initial $100 balance.",
        initial_state_desc="accounts(id=1, owner='Alice', balance=100)",
        expected_outcome="Final balance equals $130 (no lost deposit or withdrawal).",
        setup_sql="""
            CREATE TABLE accounts (
                id INTEGER PRIMARY KEY,
                owner TEXT NOT NULL,
                balance INTEGER NOT NULL
            );
            INSERT INTO accounts (id, owner, balance) VALUES (1, 'Alice', 100);
        """,
        snapshot_queries={
            "accounts": "SELECT id, owner, balance FROM accounts ORDER BY id;",
        },
        invariants=inv,
        tx1_id="T1_Deposit50",
        tx1_fn=adjust_balance_tx(50),
        tx2_id="T2_Withdraw20",
        tx2_fn=adjust_balance_tx(-20),
    )


def get_phase3_scenarios() -> Dict[str, ScenarioSpec]:
    """Returns all four Phase 3 PostgreSQL test scenarios keyed by scenario_id."""
    specs = [
        _build_scenario_a(),
        _build_scenario_b(),
        _build_scenario_c(),
        _build_scenario_d(),
    ]
    return {s.scenario_id: s for s in specs}
