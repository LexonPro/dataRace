"""PostgreSQL connection wrapper, SQL trace recorder, and isolated schema harness."""

from dataclasses import asdict, dataclass
import threading
import time
from typing import Any, Dict, List, Optional, Sequence, Tuple

try:
    import psycopg
    from psycopg import sql as pg_sql
    HAS_PSYCOPG = True
except ImportError:  # pragma: no cover - surfaced clearly on runtime checks
    psycopg = None
    pg_sql = None
    HAS_PSYCOPG = False

from datarace.core.models import IsolationLevel
from datarace.pg_env.config import PostgresTestConfig, validate_isolated_target
from datarace.tracer.tracer import Tracer


@dataclass
class SQLTraceEvent:
    """Single observed SQL operation executed against PostgreSQL."""

    seq: int
    tx_id: str
    thread_name: str
    timestamp: float
    duration_ms: float
    sql: str
    params: Tuple[Any, ...]
    rowcount: int
    rows: List[Tuple[Any, ...]]
    status: str  # OK, ERROR
    error_code: Optional[str] = None
    error_message: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        data = asdict(self)
        data["params"] = list(self.params)
        data["rows"] = [list(r) for r in self.rows]
        return data


class TraceRecorder:
    """Thread-safe collector for SQL execution events across concurrent connections."""

    def __init__(self):
        self._lock = threading.Lock()
        self._seq = 0
        self.events: List[SQLTraceEvent] = []

    def record(
        self,
        tx_id: str,
        sql_text: str,
        params: Sequence[Any],
        duration_ms: float,
        rowcount: int,
        rows: List[Tuple[Any, ...]],
        status: str,
        error_code: Optional[str] = None,
        error_message: Optional[str] = None,
    ) -> SQLTraceEvent:
        with self._lock:
            self._seq += 1
            event = SQLTraceEvent(
                seq=self._seq,
                tx_id=tx_id,
                thread_name=threading.current_thread().name,
                timestamp=time.time(),
                duration_ms=round(duration_ms, 3),
                sql=sql_text.strip(),
                params=tuple(params),
                rowcount=rowcount,
                rows=rows,
                status=status,
                error_code=error_code,
                error_message=error_message,
            )
            self.events.append(event)
            return event


class TracedConnection:
    """
    Wraps a psycopg connection bound to an isolated schema and records every SQL call
    including return rows, rowcounts, and SQLSTATE errors.
    """

    def __init__(
        self,
        conn: Any,
        tx_id: str,
        schema: str,
        recorder: TraceRecorder,
        tracer: Optional[Tracer] = None,
    ):
        self.conn = conn
        self.tx_id = tx_id
        self.schema = schema
        self.recorder = recorder
        self.tracer = tracer

    def begin(self, isolation: IsolationLevel = IsolationLevel.READ_COMMITTED) -> None:
        if self.tracer is not None:
            self.tracer.start_transaction(
                tx_id=self.tx_id,
                name=self.tx_id,
                isolation_level=isolation,
                emit_begin=False,
            )
        self.execute(f"BEGIN ISOLATION LEVEL {isolation.value};")

    def commit(self) -> None:
        self.execute("COMMIT;")

    def rollback(self) -> None:
        self.execute("ROLLBACK;")

    def execute(
        self,
        sql_text: str,
        params: Optional[Sequence[Any]] = None,
        fetch: bool = False,
    ) -> List[Tuple[Any, ...]]:
        bound_params = tuple(params) if params is not None else ()
        t0 = time.perf_counter()
        rows: List[Tuple[Any, ...]] = []
        rowcount = -1
        try:
            with self.conn.cursor() as cur:
                cur.execute(sql_text, bound_params if bound_params else None)
                rowcount = cur.rowcount
                if fetch and cur.description is not None:
                    rows = list(cur.fetchall())
            dt = (time.perf_counter() - t0) * 1000.0
            self.recorder.record(
                tx_id=self.tx_id,
                sql_text=sql_text,
                params=bound_params,
                duration_ms=dt,
                rowcount=rowcount,
                rows=rows,
                status="OK",
            )
            if self.tracer is not None:
                self.tracer.record_query(
                    sql_text,
                    params=bound_params,
                    tx_id=self.tx_id,
                    rowcount=rowcount,
                    rows_preview=rows,
                    duration_ms=dt,
                    status="OK",
                )
            return rows
        except Exception as exc:
            dt = (time.perf_counter() - t0) * 1000.0
            sqlstate = getattr(exc, "sqlstate", None)
            err_msg = str(exc).strip()
            self.recorder.record(
                tx_id=self.tx_id,
                sql_text=sql_text,
                params=bound_params,
                duration_ms=dt,
                rowcount=rowcount,
                rows=[],
                status="ERROR",
                error_code=sqlstate,
                error_message=err_msg,
            )
            if self.tracer is not None:
                self.tracer.record_query(
                    sql_text,
                    params=bound_params,
                    tx_id=self.tx_id,
                    rowcount=rowcount,
                    rows_preview=[],
                    duration_ms=dt,
                    status="ERROR",
                    error_code=sqlstate,
                    error_message=err_msg,
                )
            raise

    def close(self) -> None:
        self.conn.close()


class IsolatedPostgresHarness:
    """
    Manages isolated schemas in the test database so concurrent experiments can run
    repeatedly with clean state and zero risk to real application tables.
    """

    def __init__(self, config: PostgresTestConfig):
        validate_isolated_target(config.dsn, config.schema)
        self.config = config

    def _require_psycopg(self) -> None:
        if not HAS_PSYCOPG:
            raise RuntimeError(
                "psycopg is not installed. Install dependencies with `pip install -r requirements.txt`."
            )

    def check_health(self) -> Tuple[bool, str]:
        """Verifies connectivity to the isolated PostgreSQL test database."""
        if not HAS_PSYCOPG:
            return False, "psycopg driver not installed"
        try:
            with psycopg.connect(self.config.dsn, connect_timeout=self.config.connect_timeout) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT current_database(), version();")
                    db_name, ver = cur.fetchone()
                    return True, f"Connected to {db_name} ({ver.split(',')[0]})"
        except Exception as exc:
            return False, f"PostgreSQL connection failed: {exc}"

    def open_connection(self, autocommit: bool = True) -> Any:
        self._require_psycopg()
        conn = psycopg.connect(
            self.config.dsn,
            autocommit=autocommit,
            connect_timeout=self.config.connect_timeout,
        )
        with conn.cursor() as cur:
            cur.execute(
                pg_sql.SQL("SET search_path TO {}, public;").format(
                    pg_sql.Identifier(self.config.schema)
                )
            )
        return conn

    def reset_schema(self, setup_sql: str) -> None:
        """Drops and recreates the isolated experiment schema, then executes setup SQL."""
        self._require_psycopg()
        validate_isolated_target(self.config.dsn, self.config.schema)
        with psycopg.connect(
            self.config.dsn,
            autocommit=True,
            connect_timeout=self.config.connect_timeout,
        ) as conn:
            with conn.cursor() as cur:
                schema_ident = pg_sql.Identifier(self.config.schema)
                cur.execute(pg_sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE;").format(schema_ident))
                cur.execute(pg_sql.SQL("CREATE SCHEMA {};").format(schema_ident))
                cur.execute(pg_sql.SQL("SET search_path TO {}, public;").format(schema_ident))
                for stmt in [s.strip() for s in setup_sql.split(";") if s.strip()]:
                    cur.execute(stmt)

    def open_traced_connection(
        self,
        tx_id: str,
        recorder: TraceRecorder,
        tracer: Optional[Tracer] = None,
    ) -> TracedConnection:
        """Opens an autocommit=True connection ready for explicit BEGIN/COMMIT tracing."""
        raw_conn = self.open_connection(autocommit=True)
        return TracedConnection(
            conn=raw_conn,
            tx_id=tx_id,
            schema=self.config.schema,
            recorder=recorder,
            tracer=tracer,
        )

    def cleanup_schema(self) -> None:
        """Removes the isolated schema after an experiment finishes."""
        self._require_psycopg()
        validate_isolated_target(self.config.dsn, self.config.schema)
        with psycopg.connect(
            self.config.dsn,
            autocommit=True,
            connect_timeout=self.config.connect_timeout,
        ) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    pg_sql.SQL("DROP SCHEMA IF EXISTS {} CASCADE;").format(
                        pg_sql.Identifier(self.config.schema)
                    )
                )
