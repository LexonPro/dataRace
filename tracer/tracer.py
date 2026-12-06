"""
Transaction Tracer and Hook Collector for DataRace.
Captures thread-local and connection-level execution traces with query metadata,
read values, rowcounts, execution order, and SQLSTATE error codes.
"""

from contextlib import contextmanager
import threading
import time
import uuid
from typing import Any, Dict, Iterator, List, Optional, Sequence, Union
from datarace.core.models import IsolationLevel, OpType, Operation, Transaction
from datarace.tracer.sql_parser import SQLParser


def _normalize_params(params: Optional[Union[Dict[str, Any], Sequence[Any]]]) -> Dict[str, Any]:
    if params is None:
        return {}
    if isinstance(params, dict):
        return dict(params)
    if isinstance(params, (list, tuple)):
        return {f"p_{i}": v for i, v in enumerate(params)}
    return {"value": params}


class Tracer:
    """Thread-safe transaction trace recorder."""

    _instance = None
    _lock = threading.Lock()

    def __init__(self):
        self.transactions: Dict[str, Transaction] = {}
        self._thread_local = threading.local()
        self._op_counter = 0
        self._seq_counter = 0
        self._trace_lock = threading.Lock()
        self.enabled = True

    @classmethod
    def get_instance(cls) -> "Tracer":
        with cls._lock:
            if cls._instance is None:
                cls._instance = Tracer()
            return cls._instance

    def clear(self) -> None:
        with self._trace_lock:
            self.transactions.clear()
            self._op_counter = 0
            self._seq_counter = 0
            if hasattr(self._thread_local, "current_tx_id"):
                self._thread_local.current_tx_id = None

    def start_transaction(
        self,
        tx_id: Optional[str] = None,
        name: str = "",
        isolation_level: IsolationLevel = IsolationLevel.READ_COMMITTED,
        emit_begin: bool = True,
    ) -> Transaction:
        if not tx_id:
            tx_id = f"T_{uuid.uuid4().hex[:6]}"
        now = time.time()
        tx = Transaction(
            tx_id=tx_id,
            name=name or tx_id,
            isolation_level=isolation_level,
            status="ACTIVE",
            start_time=now,
        )

        with self._trace_lock:
            if emit_begin:
                self._op_counter += 1
                self._seq_counter += 1
                begin_op = Operation(
                    op_id=f"op_{self._op_counter}",
                    tx_id=tx_id,
                    op_type=OpType.BEGIN,
                    sql="BEGIN;",
                    timestamp=now,
                    seq=self._seq_counter,
                    status="OK",
                    metadata={"thread": threading.current_thread().name},
                )
                tx.operations.append(begin_op)
            self.transactions[tx_id] = tx
            self._thread_local.current_tx_id = tx_id
        return tx

    def get_current_tx_id(self) -> Optional[str]:
        return getattr(self._thread_local, "current_tx_id", None)

    @contextmanager
    def transaction(
        self,
        tx_id: Optional[str] = None,
        name: str = "",
        isolation_level: IsolationLevel = IsolationLevel.READ_COMMITTED,
        emit_begin: bool = True,
    ) -> Iterator[Transaction]:
        """Context manager that automatically commits or rolls back the traced transaction."""
        tx = self.start_transaction(
            tx_id=tx_id,
            name=name,
            isolation_level=isolation_level,
            emit_begin=emit_begin,
        )
        try:
            yield tx
            if tx.status == "ACTIVE":
                self.commit_transaction(tx.tx_id)
        except Exception:
            if tx.status == "ACTIVE":
                self.rollback_transaction(tx.tx_id)
            raise

    def record_query(
        self,
        sql: str,
        params: Optional[Union[Dict[str, Any], Sequence[Any]]] = None,
        tx_id: Optional[str] = None,
        rowcount: Optional[int] = None,
        rows_preview: Optional[List[Any]] = None,
        duration_ms: float = 0.0,
        status: str = "OK",
        error_code: Optional[str] = None,
        error_message: Optional[str] = None,
        auto_create_tx: bool = False,
    ) -> Optional[Operation]:
        if not self.enabled:
            return None

        active_tx_id = tx_id or self.get_current_tx_id()
        if not active_tx_id:
            if not auto_create_tx:
                return None
            op_peek, _, _, _ = SQLParser.parse_statement(sql)
            iso_peek = SQLParser.extract_isolation_level(sql) or IsolationLevel.READ_COMMITTED
            tx = self.start_transaction(
                isolation_level=iso_peek,
                emit_begin=(op_peek != OpType.BEGIN),
            )
            active_tx_id = tx.tx_id

        normalized_params = _normalize_params(params)
        op_type, table, cols, keys = SQLParser.parse_statement(sql, normalized_params)
        preview = [list(r) if isinstance(r, tuple) else r for r in (rows_preview or [])[:10]]

        meta: Dict[str, Any] = {"thread": threading.current_thread().name}
        if op_type == OpType.WRITE and SQLParser.is_atomic_relative_update(sql):
            meta["atomic_relative_update"] = True

        with self._trace_lock:
            self._op_counter += 1
            self._seq_counter += 1
            now = time.time()
            op = Operation(
                op_id=f"op_{self._op_counter}",
                tx_id=active_tx_id,
                op_type=op_type,
                table=table,
                columns=cols,
                keys=keys,
                sql=sql.strip(),
                params=normalized_params,
                timestamp=now,
                metadata=meta,
                seq=self._seq_counter,
                duration_ms=round(duration_ms, 3),
                rowcount=rowcount,
                rows_preview=preview,
                status=status,
                error_code=error_code,
                error_message=error_message,
            )

            tx = self.transactions.get(active_tx_id)
            if tx is None:
                tx = Transaction(
                    tx_id=active_tx_id,
                    name=active_tx_id,
                    status="ACTIVE",
                    start_time=now,
                )
                self.transactions[active_tx_id] = tx

            if op_type == OpType.BEGIN:
                detected_iso = SQLParser.extract_isolation_level(sql)
                if detected_iso is not None:
                    tx.isolation_level = detected_iso

            tx.operations.append(op)
            if op_type == OpType.COMMIT and status == "OK":
                tx.status = "COMMITTED"
                tx.end_time = now
                if getattr(self._thread_local, "current_tx_id", None) == active_tx_id:
                    self._thread_local.current_tx_id = None
            elif op_type == OpType.ABORT or (op_type == OpType.COMMIT and status == "ERROR"):
                tx.status = "ABORTED"
                tx.end_time = now
                if getattr(self._thread_local, "current_tx_id", None) == active_tx_id:
                    self._thread_local.current_tx_id = None
        return op

    def commit_transaction(self, tx_id: Optional[str] = None) -> None:
        active_tx_id = tx_id or self.get_current_tx_id()
        if active_tx_id:
            self.record_query("COMMIT;", tx_id=active_tx_id)
            if getattr(self._thread_local, "current_tx_id", None) == active_tx_id:
                self._thread_local.current_tx_id = None

    def rollback_transaction(self, tx_id: Optional[str] = None) -> None:
        active_tx_id = tx_id or self.get_current_tx_id()
        if active_tx_id:
            self.record_query("ROLLBACK;", tx_id=active_tx_id)
            if getattr(self._thread_local, "current_tx_id", None) == active_tx_id:
                self._thread_local.current_tx_id = None

    def get_trace(self) -> List[Transaction]:
        with self._trace_lock:
            return list(self.transactions.values())

    def get_ordered_operations(self) -> List[Operation]:
        """Returns all captured operations across all transactions sorted by execution sequence."""
        with self._trace_lock:
            ops = [op for tx in self.transactions.values() for op in tx.operations]
        ops.sort(key=lambda o: (o.seq, o.timestamp))
        return ops

    def _next_op_id(self) -> int:
        with self._trace_lock:
            self._op_counter += 1
            return self._op_counter
