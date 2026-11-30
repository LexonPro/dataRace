# DataRace — System Architecture

This document describes the architecture of DataRace as **documented** versus as **actually implemented** in the repository, tracing every subsystem's responsibilities, algorithms, files, dependencies, and verified gaps.

---

## 1. Intended vs. Actual Data Flow

### Documented Pipeline (`README.md`)
```text
App Tests / Workload
  ──▶ Tracer (SQLParser + SQLAlchemy hooks)
  ──▶ ConflictGraph (Adya DSG + Cycle Classification)
  ──▶ DPOScheduler (Bounded k <= 2 Schedule Generation)
  ──▶ ReplaySandbox + BarrierController (SQLite / PG Execution)
  ──▶ InvariantEngine (Domain Assertions)
  ──▶ DeltaDebugger (ddmin Minimization)
  ──▶ CLI & Win95 UI
```

### Actual Runtime Pipeline (`cli/main.py`, `export_ui_data.py`, `tests/test_benchmarks.py`)
```text
benchmarks/suite.py (Hardcoded List[Transaction] + setup_sql + InvariantEngine)
  ├──▶ ConflictGraph(txs)        [Only used for display in `explore` & JSON export]
  ├──▶ DPOScheduler(txs)         [Generates serial + conflict-pair interleavings]
  └──▶ ReplaySandbox(setup_db, txs, invariants)
         ├──▶ BarrierController  [Forces SQLite worker threads step-by-step]
         └──▶ InvariantEngine    [Runs SQL check on SQLite post-replay]
                └──▶ DeltaDebugger (if failed) [Greedy 1-by-1 op removal]
```

**Key Architectural Observation:**
1. The `tracer/` subsystem (`Tracer`, `SQLParser`, `orm_hooks.py`) is **not wired into** `cli/main.py`, `export_ui_data.py`, `benchmarks/suite.py`, or any test in `tests/`.
2. `ConflictGraph` cycle detection is informational only; `cli/main.py` does not pass cycles to `DPOScheduler` (though `DPOScheduler` constructs its own `ConflictGraph` internally to iterate over `self.conflict_graph.edges`).
3. `ui/` does not communicate with a backend server; it reads static JSON generated offline by `export_ui_data.py`.

---

## 2. Subsystem Breakdown

### 2.1 Core Data Models (`core/`)
- **Files:** `core/models.py`, `core/__init__.py`
- **Dependencies:** Python stdlib (`dataclasses`, `enum`, `typing`, `json`, `time`).
- **What it does:** Defines the shared domain types across all modules:
  - Enums: `OpType` (`BEGIN`, `COMMIT`, `ABORT`, `READ`, `WRITE`, `LOCK`), `IsolationLevel` (`READ UNCOMMITTED`, `READ COMMITTED`, `REPEATABLE READ`, `SERIALIZABLE`), `DependencyType` (`WW`, `WR`, `RW`), `AnomalyType` (`LOST_UPDATE`, `DIRTY_READ`, `NON_REPEATABLE_READ`, `INCONSISTENT_READ`, `WRITE_SKEW`, `PHANTOM_READ`, `DEADLOCK`, `INVARIANT_VIOLATION`).
  - Dataclasses: `Operation`, `Transaction` (with `read_set` and `write_set` properties), `ConflictEdge`, `Schedule` (a list of `(tx_id, op_index)` pairs), and `AnomalyReport`.
- **How it works:** Pure data containers with `.to_dict()` JSON serializers for `export_ui_data.py`.
- **Incomplete / Potentially Incorrect:**
  - `Transaction.read_set` (`core/models.py:86-91`) only collects `OpType.READ` keys and omits `OpType.LOCK`, whereas `ConflictGraph` treats `LOCK` as a read when building edges.
  - `Transaction.isolation_level` defaults to `READ_COMMITTED`, but no engine component (`ReplaySandbox`, `ConflictGraph`, `DPOScheduler`) reads or enforces it.
  - `AnomalyReport` (`core/models.py:152`) is imported in `cli/main.py` and `__init__.py` but never constructed anywhere.

---

### 2.2 Transaction Tracer & SQL Parser (`tracer/`)
- **Files:** `tracer/tracer.py`, `tracer/sql_parser.py`, `tracer/orm_hooks.py`, `tracer/__init__.py`
- **Dependencies:** `core.models`, Python stdlib (`re`, `threading`, `time`, `uuid`), and optionally `sqlalchemy` (`event`, `Engine`).
- **What it does:** Intended to intercept SQL statements executed by an application, parse them into structured `Operation` objects (`OpType`, table, columns, row keys), and group them into `Transaction` objects.
- **How it works:**
  - `Tracer` (`tracer/tracer.py:14-131`) is a thread-safe singleton (`_lock`, `_trace_lock`) tracking `transactions: Dict[str, Transaction]` and `self._thread_local.current_tx_id`.
  - `attach_sqlalchemy_tracer(engine, tracer)` (`tracer/orm_hooks.py:16-43`) attaches SQLAlchemy `Engine` listeners for `before_cursor_execute`, `begin`, `commit`, and `rollback`. List/tuple parameters are converted to `{"p_0": v0, ...}`.
  - `SQLParser.parse_statement(sql, params)` (`tracer/sql_parser.py:15-55`) uses string prefix matching (`BEGIN`, `COMMIT`, `ROLLBACK`/`ABORT`, `SELECT`, `UPDATE`, `INSERT`, `DELETE`) and regexes to extract table name, column names, and `WHERE col = val` keys (`"{table}:{col}={val}"`, falling back to `"{table}:*"`). `SELECT ... FOR UPDATE` / `FOR SHARE` is classified as `OpType.LOCK`.
- **Incomplete / Potentially Incorrect:**
  - **Unused in pipeline:** Zero callers in `cli/`, `benchmarks/`, `tests/`, or `export_ui_data.py`. Zero unit tests.
  - **Positional parameter bug:** `orm_hooks.py:29` stores positional args as `{"p_0": v}`, while `SQLParser._extract_where_keys` (`sql_parser.py:128`) looks up `params[col_clean]` for `?` placeholders — so positional `?` bindings never resolve.
  - **No PostgreSQL placeholder support:** Regex in `sql_parser.py:122` only matches `:name` and `?`, missing `%s`, `%(name)s`, and `$1`.
  - **Limited SQL grammar:** Fails on CTEs (`WITH ...`), subqueries, `JOIN`s, `IN (...)`, inequality predicates (`stock >= 1`), `INSERT` literals without `params["id"]`, and `SELECT` returning values (query results, row counts, and execution order are never captured).
  - **Silent query drops:** If a query executes without an active `current_tx_id` (e.g., autocommit or missed `begin` event), `record_query` (`tracer.py:81-82`) returns `None` silently.

---

### 2.3 Conflict Graph & Anomaly Classifier (`analyzer/`)
- **Files:** `analyzer/conflict_graph.py`, `analyzer/__init__.py`
- **Dependencies:** `core.models`, `collections.defaultdict`.
- **What it does:** Builds a Direct Serialization Graph (DSG) where nodes are `Transaction`s and directed edges are `WW`, `WR`, or `RW` conflicts, then searches for cycles and classifies them into Adya isolation anomalies.
- **How it works:**
  - `_build_graph()` (`conflict_graph.py:49-111`) iterates over all ordered pairs `(t1, t2)` (`t1 != t2`) and all non-control operations `(op1 in t1, op2 in t2)`.
  - `_keys_overlap(keys1, keys2)` (`conflict_graph.py:31-47`) returns `True` if key sets intersect or share a table with `*` or `insert`.
  - Adds directed edges `t1 -> t2`: `WRITE/WRITE -> WW`, `WRITE/(READ|LOCK) -> WR`, `(READ|LOCK)/WRITE -> RW`.
  - `find_cycles()` (`conflict_graph.py:123-160`) runs DFS to extract elementary cycles, deduplicating by sorted `(source_tx, target_tx, dep_type)` tuples.
  - `classify_cycle_anomaly(cycle)` (`conflict_graph.py:162-208`) maps edge types and distinct key counts to `LOST_UPDATE`, `WRITE_SKEW`, `INCONSISTENT_READ`, or `INVARIANT_VIOLATION`.
- **Incomplete / Potentially Incorrect:**
  - **Static bidirectional edges instead of dynamic history edges:** Because `_build_graph` checks *every* pair `(t1, t2)` and `(t2, t1)` statically without an observed execution history or version order, **any** two transactions touching the same key (even commutative atomic `UPDATE`s or `SELECT ... FOR UPDATE` transactions) generate symmetric edges `T1 -> T2` and `T2 -> T1`, producing guaranteed cycles (false positives).
  - **`OpType.LOCK` treated as unlocked `READ`:** Lines 87 and 100 group `OpType.LOCK` with `OpType.READ`, so `SELECT ... FOR UPDATE` still generates `RW`/`WR` cycles. Verified by running `ConflictGraph` on `SELECT ... FOR UPDATE` (produced 6 edges and 9 cycles) and on `01_banking_lost_update` atomic `fixed_transactions_fn` (produced 2 `WW` edges and 1 `LOST_UPDATE` cycle).
  - **Cycle deduplication ignores `item_key`:** `find_cycles()` line 148 keys visited cycles by `(source_tx, target_tx, dep_type)` without `item_key`.
  - **Sub-quadratic / fragile path reconstruction:** Lines 138-146 reconstruct `cycle_edges` by scanning `sub_path` for the first matching `(t, next_t)` edge rather than slicing `sub_path` directly.

---

### 2.4 Conflict-Directed DPOR Scheduler (`scheduler/`)
- **Files:** `scheduler/dpor.py`, `scheduler/__init__.py`
- **Dependencies:** `core.models`, `analyzer.conflict_graph.ConflictGraph`, `itertools`, `uuid`.
- **What it does:** Generates a deduplicated list of `Schedule` objects to test against the replay sandbox.
- **How it works:**
  1. Generates all `n!` serial permutations of `tx_ids` (`scheduler/dpor.py:41-55`).
  2. For each `ConflictEdge` `(t1, op1) -> (t2, op2)` in `self.conflict_graph.edges`:
     - Builds `_build_interleaved_schedule(t1, t2, op1_idx, op2_idx)`: `t1[0..op1] -> t2[0..op2] -> t1[op1+1..] -> t2[op2+1..] -> other txs`.
     - Builds `_build_interleaved_schedule(t2, t1, op2_idx, op1_idx)`.
     - Builds `_build_rmw_interleaved_schedule(t1, t2)`: `t1[0..first_write-1] -> t2[0..first_write-1] -> t1[first_write..] -> t2[first_write..]`.
  3. Deduplicates schedules by step-sequence string signature.
- **Incomplete / Potentially Incorrect:**
  - **Not actually Dynamic Partial-Order Reduction (DPOR):** There is no dynamic execution feedback, sleep sets, backtrack sets, or wakeup trees; it statically generates a fixed set of templates from `ConflictGraph.edges`.
  - **`max_preemptions` parameter is dead code:** `__init__` accepts `max_preemptions: int = 2` (`dpor.py:24`), which is never referenced again. The generated interleaved schedules actually have up to **3** context switches (`T1 -> T2 -> T1 -> T2`).
  - **Combinatorial blowup on $n$ transactions:** `itertools.permutations(tx_ids)` generates $n!$ serial schedules (unusable for $n \ge 8$).
  - **Only interleaves 2 transactions at a time:** Any 3+ transaction concurrency bug requiring interleaving across 3 transactions is not explored (the remaining transactions are appended serially at the end, `dpor.py:121-124`).
  - **Naming typo:** Class is named `DPOScheduler` (missing `R`).

---

### 2.5 Deterministic Replay Sandbox & Barrier Controller (`replay/`)
- **Files:** `replay/barrier_controller.py`, `replay/sandbox.py`, `replay/__init__.py`
- **Dependencies:** `core.models`, `invariants.engine.InvariantEngine`, Python stdlib (`sqlite3`, `threading`, `time`).
- **What it does:** Spawns one thread per transaction, opens one SQLite connection per thread, steps threads one operation at a time according to `Schedule.steps`, and runs `InvariantEngine.check_all()` at the end.
- **How it works:**
  - `BarrierController` (`barrier_controller.py:12-58`) holds `current_step`, a `threading.Condition`, and `timeout_sec`. Each worker thread calls `wait_for_step(global_step_idx)` before executing an operation and `mark_step_done(tx_id, op_idx)` after executing it.
  - `ReplaySandbox.replay_schedule` (`sandbox.py:37-136`) creates a unique shared-cache in-memory SQLite URI (`file:memdb_<ns>?mode=memory&cache=shared`), runs `setup_fn(init_conn)` (`autocommit=True`), starts worker threads with `isolation_level=None` (manual `BEGIN;`/`COMMIT;`/`ROLLBACK;`), joins threads with `timeout=2.0`, and evaluates invariants on a fresh connection `eval_conn`.
- **Incomplete / Potentially Incorrect:**
  - **SQLite only (no PostgreSQL):** Hardcoded `sqlite3` throughout (`sandbox.py:6,29,52,69,117`).
  - **Swallows SQL errors silently:** Lines 94-95 catch `except Exception as sql_err: pass`. SQLite `OperationalError: database is locked`, constraint violations, and syntax errors are discarded without logging or reporting.
  - **Lock-blocking deadlocks the barrier:** Under real row-level locking (e.g., PostgreSQL `UPDATE` or `SELECT FOR UPDATE`), a transaction blocked waiting for another transaction's lock cannot finish `cursor.execute()` to call `mark_step_done()`. `BarrierController` then times out after `0.5s`, sets `aborted = True`, and returns `False` from `wait_for_step`, exiting the other threads without recording an error.
  - **No `IsolationLevel` support:** Never issues `PRAGMA read_uncommitted` or `SET TRANSACTION ISOLATION LEVEL ...`.
  - **No application-level branching:** Executes pre-recorded static SQL strings verbatim; cannot re-compute `new_val = read_val + delta` or skip a write if a `SELECT` returned `is_booked == 1`.
  - **Python 3.12+ requirement:** `autocommit=True` (`sandbox.py:52`) fails on Python 3.10/3.11.

---

### 2.6 Invariant Engine (`invariants/`)
- **Files:** `invariants/engine.py`, `invariants/__init__.py`
- **Dependencies:** `sqlite3` (imported, though unused at runtime), `typing`.
- **What it does:** Evaluates registered SQL boolean/numeric checks or Python callables against post-replay state.
- **How it works:** `Invariant.evaluate(db_connection, app_state)` executes `sql_check`, fetches `row[0]`, and determines pass/fail.
- **Incomplete / Potentially Incorrect:**
  - **Truthiness bug (`engine.py:39`):**
    ```python
    passed = bool(res_val) if isinstance(res_val, (bool, int)) else (res_val is not None)
    ```
    - If a SQL aggregate like `SELECT SUM(amount) <= 1000 FROM expenses` runs on an empty table, SQLite/PostgreSQL returns `NULL` (`None`). `None` fails both `isinstance` and `is not None`, reporting a spurious failure (`Got: Query result: None`, observed in benchmark `06_phantom_read_budget`).
    - If `res_val` is `float` or `Decimal` (`0.0`), `res_val is not None` evaluates to `True`, silently passing a failing `0.0` check.
  - **`python_check` is never exercised:** `ReplaySandbox` passes `db_connection=eval_conn` and never passes `app_state`.

---

### 2.7 Delta Debugger (`reducer/`)
- **Files:** `reducer/delta_debugger.py`, `reducer/__init__.py`
- **Dependencies:** `core.models`, `replay.sandbox.ReplaySandbox`.
- **What it does:** Attempts to shrink a failing `Schedule` to a minimal failing counterexample.
- **How it works:** Verifies baseline fails, then loops `while improved and len(current_steps) > 4:` trying to remove one non-`BEGIN`/`COMMIT` step at a time (`candidate_steps = current_steps[:i] + current_steps[i+1:]`), keeping the removal if `replay_schedule` still reports failure.
- **Incomplete / Potentially Incorrect:**
  - **Not Zeller's `ddmin`:** Does greedy single-element deletion (O(n^2) replays), not binary/n-way chunk partitioning.
  - **Removes essential operations (unsound minimization):** Because it only checks `if fails:` without verifying (a) that the reduced trace is still a *concurrency* failure (passes when run serially) or (b) that transactions remain semantically intact, it strips all `SELECT`/`UPDATE` statements from Case `01_banking_lost_update` and Case `10_auction_bid_snooping` (leaving `BEGIN; COMMIT; BEGIN; COMMIT;`) and deletes half of a money transfer in Case `07_transfer_deadlock` (leaving only `balance + 50`).
  - **Hardcoded floor `> 4`:** Stops unconditionally at 4 operations, assuming 2 transactions × (`BEGIN` + `COMMIT`).

---

### 2.8 Canonical Benchmark Suite (`benchmarks/`)
- **Files:** `benchmarks/suite.py`, `benchmarks/__init__.py`
- **Dependencies:** `core.models`, `invariants.engine.InvariantEngine`, `sqlite3`.
- **What it does:** Defines 10 `BenchmarkCase` objects (`01_banking_lost_update` through `10_auction_bid_snooping`), each with `setup_sql`, `invariants`, `transactions_fn`, `fixed_transactions_fn`, and `suggested_fix`.
- **Incomplete / Potentially Incorrect:**
  - **9/10 benchmarks fail serially** due to hardcoded values / missing conditional checks (see `KNOWN_LIMITATIONS.md`).
  - **8/10 `fixed_transactions_fn` are stubs** returning the exact buggy `transactions_fn` (`03`–`10`).
  - **Even `01` and `02` `fixed_transactions_fn` fail under `ReplaySandbox`** due to SQLite lock swallowing (`01`) and missing `UNIQUE` constraint (`02`).

---

### 2.9 CLI, Exporter, Tests & Web UI (`cli/`, `export_ui_data.py`, `tests/`, `ui/`)
- **`cli/main.py`:** Runs `DPOScheduler` -> `ReplaySandbox` -> `DeltaDebugger` on benchmarks. `break`s on the first failing schedule, which is `sched_serial_1` or `sched_serial_2` for 9/10 cases.
- **`export_ui_data.py`:** Runs the same loop and writes `ui/src/data/benchmarksData.json`.
- **`tests/`:** 5 tests total (`test_conflict_graph.py`: 2, `test_benchmarks.py`: 2, `test_reducer.py`: 1). Zero tests for `tracer/`, `invariants/`, `barrier_controller.py`, false positives, or `fixed_transactions_fn`.
- **`ui/`:** React 19 + Vite Win95 aesthetic workbench reading static `benchmarksData.json`. Its "MS-DOS Web CLI" tab (`App.jsx:79-124`) is a client-side JavaScript string matcher, not connected to `cli/main.py`.
