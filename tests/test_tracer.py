"""Tests for Phase 4A: SQLParser, Tracer, SQLAlchemy hooks, InvariantEngine, and PostgreSQL trace capture."""

from decimal import Decimal
import sqlite3
import threading
import pytest
from sqlalchemy import create_engine, text

from datarace.core.models import IsolationLevel, OpType
from datarace.invariants.engine import Invariant, InvariantEngine
from datarace.pg_env.config import load_test_config
from datarace.pg_env.db import IsolatedPostgresHarness, TraceRecorder
from datarace.pg_env.scenarios import get_phase3_scenarios
from datarace.tracer.orm_hooks import attach_sqlalchemy_tracer
from datarace.tracer.sql_parser import SQLParser
from datarace.tracer.tracer import Tracer


def test_sql_parser_postgresql_and_sqlalchemy_placeholders():
    op, tbl, cols, keys = SQLParser.parse_statement(
        "UPDATE accounts SET balance = %s WHERE id = %s;",
        {"p_0": 150, "p_1": 1},
    )
    assert op == OpType.WRITE
    assert tbl == "accounts"
    assert cols == ["balance"]
    assert keys == ["accounts:id=1"]

    op, tbl, cols, keys = SQLParser.parse_statement(
        "SELECT stock FROM products WHERE id = %(pid)s;",
        {"pid": 10},
    )
    assert op == OpType.READ
    assert tbl == "products"
    assert keys == ["products:id=10"]

    op, tbl, cols, keys = SQLParser.parse_statement(
        "SELECT stock FROM products WHERE id = $1;",
        {"1": 42},
    )
    assert op == OpType.READ
    assert keys == ["products:id=42"]

    op, tbl, cols, keys = SQLParser.parse_statement(
        "SELECT stock FROM products WHERE id = ?;",
        {"p_0": 7},
    )
    assert op == OpType.READ
    assert keys == ["products:id=7"]


def test_sql_parser_for_update_insert_cte_and_joins():
    op, tbl, cols, keys = SQLParser.parse_statement(
        "SELECT balance FROM accounts WHERE id = 1 FOR UPDATE;"
    )
    assert op == OpType.LOCK
    assert tbl == "accounts"
    assert keys == ["accounts:id=1"]

    op, tbl, cols, keys = SQLParser.parse_statement(
        "INSERT INTO orders (product_id, customer) VALUES (%s, %s);",
        {"p_0": 1, "p_1": "Alice"},
    )
    assert op == OpType.WRITE
    assert tbl == "orders"
    assert "orders:insert" in keys
    assert "orders:product_id=1" in keys

    op, tbl, cols, keys = SQLParser.parse_statement(
        "WITH cte AS (SELECT id FROM users WHERE id = %s) UPDATE accounts SET balance = %s WHERE id = %s;",
        {"p_0": 99, "p_1": 130, "p_2": 1},
    )
    assert op == OpType.WRITE
    assert tbl == "accounts"
    assert keys == ["accounts:id=1"]

    op, tbl, cols, keys = SQLParser.parse_statement(
        "SELECT a.balance FROM accounts a JOIN users u ON a.user_id = u.id WHERE u.id = 5;"
    )
    assert op == OpType.READ
    assert tbl == "accounts"
    assert keys == ["users:id=5"]


def test_sql_parser_isolation_and_atomic_update_helpers():
    assert SQLParser.extract_isolation_level("BEGIN ISOLATION LEVEL REPEATABLE READ;") == IsolationLevel.REPEATABLE_READ
    assert SQLParser.extract_isolation_level("BEGIN ISOLATION LEVEL SERIALIZABLE;") == IsolationLevel.SERIALIZABLE
    assert SQLParser.extract_isolation_level("BEGIN;") is None

    assert SQLParser.is_atomic_relative_update("UPDATE accounts SET balance = balance + 50 WHERE id = 1;") is True
    assert SQLParser.is_atomic_relative_update("UPDATE products SET stock = stock - 1 WHERE id = 1 AND stock >= 1;") is True
    assert SQLParser.is_atomic_relative_update("UPDATE accounts SET balance = 150 WHERE id = 1;") is False


def test_invariant_evaluate_numeric_and_null_precision():
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE t (v REAL);")
    conn.execute("INSERT INTO t VALUES (0.0);")

    assert Invariant("zero_float", "SELECT v FROM t;").evaluate(conn)[0] is False
    assert Invariant("null_sum", "SELECT SUM(v) FROM t WHERE v > 10;").evaluate(conn)[0] is False
    assert Invariant("true_check", "SELECT 1;").evaluate(conn)[0] is True

    engine = InvariantEngine()
    engine.register_sql("decimal_zero", "SELECT 0;", expected="non-zero")
    assert len(engine.check_failed(conn)) == 1
    assert Decimal("0") == Decimal("0.0")
    conn.close()


def test_tracer_context_manager_and_sqlalchemy_hooks():
    tracer = Tracer()
    with tracer.transaction("T_ctx", isolation_level=IsolationLevel.REPEATABLE_READ):
        op = tracer.record_query(
            "SELECT stock FROM products WHERE id = %s;",
            params=(1,),
            rowcount=1,
            rows_preview=[(1,)],
        )
        assert op is not None
        assert op.keys == ["products:id=1"]
        assert op.rows_preview == [[1]]

    tx = tracer.transactions["T_ctx"]
    assert tx.status == "COMMITTED"
    assert tx.isolation_level == IsolationLevel.REPEATABLE_READ
    assert tx.read_set == {"products:id=1"}

    # SQLAlchemy hook capture including error
    sa_tracer = Tracer()
    engine = create_engine("sqlite:///:memory:")
    attach_sqlalchemy_tracer(engine, sa_tracer)

    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE items (id INTEGER PRIMARY KEY, qty INTEGER);"))
        conn.execute(text("INSERT INTO items (id, qty) VALUES (:id, :qty);"), {"id": 1, "qty": 5})

    try:
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO items (id, qty) VALUES (:id, :qty);"), {"id": 1, "qty": 5})
    except Exception:
        pass

    ordered = sa_tracer.get_ordered_operations()
    assert any(o.op_type == OpType.WRITE and o.status == "OK" and o.rowcount == 1 for o in ordered)
    assert any(o.status == "ERROR" and "UNIQUE constraint failed" in (o.error_message or "") for o in ordered)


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
    "scenario_id,expected_key,expected_read",
    [
        ("scenario_a_inventory_overselling", "products:id=1", [[1]]),
        ("scenario_d_lost_update", "accounts:id=1", [[100]]),
    ],
)
def test_live_postgres_tracer_captures_concurrent_scenario(pg_harness, scenario_id, expected_key, expected_read):
    spec = get_phase3_scenarios()[scenario_id]
    pg_harness.reset_schema(spec.setup_sql)

    tracer = Tracer()
    recorder = TraceRecorder()
    gate = threading.Barrier(2)
    errors = []

    def worker(tx_id, fn):
        conn = pg_harness.open_traced_connection(tx_id, recorder, tracer=tracer)
        try:
            fn(conn, gate)
        except Exception as exc:
            errors.append((tx_id, str(exc)))
        finally:
            conn.close()

    t1 = threading.Thread(target=worker, args=(spec.tx1_id, spec.tx1_fn))
    t2 = threading.Thread(target=worker, args=(spec.tx2_id, spec.tx2_fn))
    t1.start()
    t2.start()
    t1.join(timeout=10.0)
    t2.join(timeout=10.0)

    assert errors == []
    txs = tracer.get_trace()
    assert len(txs) == 2
    for tx in txs:
        assert tx.status == "COMMITTED"
        assert tx.isolation_level == IsolationLevel.READ_COMMITTED
        assert expected_key in tx.read_set
        assert expected_key in tx.write_set

    ordered = tracer.get_ordered_operations()
    seqs = [op.seq for op in ordered]
    assert seqs == sorted(seqs) and len(set(seqs)) == len(seqs)

    reads = [op for op in ordered if op.op_type == OpType.READ]
    assert len(reads) == 2
    assert all(r.rows_preview == expected_read for r in reads)


@pytest.mark.postgres
def test_live_postgres_tracer_captures_sqlstates_23505_and_40001(pg_harness):
    pg_harness.reset_schema("CREATE TABLE items (id INTEGER PRIMARY KEY, val INTEGER); INSERT INTO items VALUES (1, 100);")
    tracer = Tracer()
    recorder = TraceRecorder()

    # 1. Trigger UniqueViolation (SQLSTATE 23505)
    c1 = pg_harness.open_traced_connection("T_Dup", recorder, tracer=tracer)
    c1.begin(IsolationLevel.READ_COMMITTED)
    with pytest.raises(Exception):
        c1.execute("INSERT INTO items (id, val) VALUES (%s, %s);", (1, 999))
    c1.rollback()
    c1.close()

    dup_tx = tracer.transactions["T_Dup"]
    assert dup_tx.status == "ABORTED"
    assert any(op.status == "ERROR" and op.error_code == "23505" for op in dup_tx.operations)

    # 2. Trigger SerializationFailure (SQLSTATE 40001) under REPEATABLE READ
    read_gate = threading.Barrier(2)
    commit_gate = threading.Event()
    sqlstates = []

    def rr_t1():
        conn = pg_harness.open_traced_connection("T_RR1", recorder, tracer=tracer)
        conn.begin(IsolationLevel.REPEATABLE_READ)
        conn.execute("SELECT val FROM items WHERE id = 1;", fetch=True)
        read_gate.wait(timeout=5.0)
        conn.execute("UPDATE items SET val = 150 WHERE id = 1;")
        conn.commit()
        commit_gate.set()
        conn.close()

    def rr_t2():
        conn = pg_harness.open_traced_connection("T_RR2", recorder, tracer=tracer)
        conn.begin(IsolationLevel.REPEATABLE_READ)
        conn.execute("SELECT val FROM items WHERE id = 1;", fetch=True)
        read_gate.wait(timeout=5.0)
        assert commit_gate.wait(timeout=5.0)
        try:
            conn.execute("UPDATE items SET val = 80 WHERE id = 1;")
            conn.commit()
        except Exception as exc:
            sqlstates.append(getattr(exc, "sqlstate", None))
            conn.rollback()
        finally:
            conn.close()

    th1 = threading.Thread(target=rr_t1)
    th2 = threading.Thread(target=rr_t2)
    th1.start()
    th2.start()
    th1.join(timeout=10.0)
    th2.join(timeout=10.0)

    assert sqlstates == ["40001"]
    rr2_tx = tracer.transactions["T_RR2"]
    assert rr2_tx.isolation_level == IsolationLevel.REPEATABLE_READ
    assert rr2_tx.status == "ABORTED"
    assert any(op.status == "ERROR" and op.error_code == "40001" for op in rr2_tx.operations)
