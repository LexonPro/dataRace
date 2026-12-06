"""
SQLAlchemy & DB-API Connection Event Hooks for DataRace.
Automatically intercepts cursor execution, timing, rowcount, and SQL errors and routes them to Tracer.
"""

import time
from typing import Any, Dict, Optional

from datarace.tracer.tracer import Tracer

try:
    from sqlalchemy import event
    HAS_SQLALCHEMY = True
except ImportError:
    HAS_SQLALCHEMY = False


def _normalize_sa_params(parameters: Any) -> Dict[str, Any]:
    if isinstance(parameters, dict):
        return dict(parameters)
    if isinstance(parameters, (list, tuple)):
        return {f"p_{i}": v for i, v in enumerate(parameters)}
    return {}


def attach_sqlalchemy_tracer(engine: Any, tracer: Optional[Tracer] = None) -> None:
    """Hooks into a SQLAlchemy Engine to record queries, rowcounts, and SQL errors automatically."""
    if not HAS_SQLALCHEMY:
        return

    active_tracer = tracer or Tracer.get_instance()

    @event.listens_for(engine, "begin")
    def receive_begin(conn):
        tx = active_tracer.start_transaction(emit_begin=True)
        conn.info["datarace_tx_id"] = tx.tx_id

    @event.listens_for(engine, "before_cursor_execute")
    def receive_before_cursor_execute(conn, cursor, statement, parameters, context, executemany):
        if "datarace_tx_id" not in conn.info:
            tx = active_tracer.start_transaction(emit_begin=True)
            conn.info["datarace_tx_id"] = tx.tx_id
        conn.info["datarace_exec_t0"] = time.perf_counter()

    @event.listens_for(engine, "after_cursor_execute")
    def receive_after_cursor_execute(conn, cursor, statement, parameters, context, executemany):
        t0 = conn.info.pop("datarace_exec_t0", None)
        dt_ms = ((time.perf_counter() - t0) * 1000.0) if t0 is not None else 0.0
        tx_id = conn.info.get("datarace_tx_id")
        active_tracer.record_query(
            statement,
            params=_normalize_sa_params(parameters),
            tx_id=tx_id,
            rowcount=getattr(cursor, "rowcount", None),
            duration_ms=dt_ms,
            status="OK",
        )

    @event.listens_for(engine, "handle_error")
    def receive_handle_error(exception_context):
        conn = exception_context.connection
        t0 = conn.info.pop("datarace_exec_t0", None) if conn is not None else None
        dt_ms = ((time.perf_counter() - t0) * 1000.0) if t0 is not None else 0.0
        tx_id = conn.info.get("datarace_tx_id") if conn is not None else None
        orig_exc = exception_context.original_exception
        sqlstate = getattr(orig_exc, "sqlstate", None) or getattr(orig_exc, "pgcode", None)
        if exception_context.statement:
            active_tracer.record_query(
                exception_context.statement,
                params=_normalize_sa_params(exception_context.parameters),
                tx_id=tx_id,
                duration_ms=dt_ms,
                status="ERROR",
                error_code=sqlstate,
                error_message=str(orig_exc).strip(),
                auto_create_tx=(tx_id is None),
            )

    @event.listens_for(engine, "commit")
    def receive_commit(conn):
        tx_id = conn.info.pop("datarace_tx_id", None)
        if tx_id:
            active_tracer.commit_transaction(tx_id=tx_id)

    @event.listens_for(engine, "rollback")
    def receive_rollback(conn):
        tx_id = conn.info.pop("datarace_tx_id", None)
        if tx_id:
            active_tracer.rollback_transaction(tx_id=tx_id)
