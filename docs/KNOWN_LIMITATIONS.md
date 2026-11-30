# DataRace — Known Limitations (Source-Verified)

Every limitation listed below has been directly verified against the source code and/or observed by executing the repository in this environment.

---

## Critical Limitations

### 1. Benchmarks Fail Under Serial Execution (Not True Concurrency Bugs as Modeled)
- **Where:** `benchmarks/suite.py` (cases `01`–`06`, `08`–`10`), `cli/main.py:70-76`, `export_ui_data.py:49-62`, `ui/src/data/benchmarksData.json`.
- **Cause:** Benchmark transactions are static `Operation` lists with hardcoded write values or unconditional writes instead of application-level read-evaluate-write logic:
  - Case `01_banking_lost_update` (`suite.py:62,70`): `T1` hardcodes `SET balance = 150` and `T2` hardcodes `SET balance = 80`. Running `T1 -> T2` serially leaves `balance = 80 != 130`.
  - Case `05_ecommerce_overselling` (`suite.py:255,262`): Both transactions run `UPDATE products SET stock = stock - 1 WHERE id = 10` unconditionally without checking the result of `SELECT stock`. Running `T1 -> T2` serially drives `stock` from `1` to `-1`.
  - Cases `02`, `03`, `04`, `06`, `08`, `09`, `10` exhibit the same pattern: even serialized `T1 -> T2` violates the invariant.
- **Verified Effect:** Running all schedules across all 10 benchmarks showed **serial schedules (`preemption_points == 0`) fail in 9 out of 10 benchmarks**. Because `cli/main.py` and `export_ui_data.py` iterate `schedules` starting with `sched_serial_1`, **9 of 10 reported counterexamples in both CLI `explore` and `ui/src/data/benchmarksData.json` are purely serial executions**, not race conditions.

### 2. `ReplaySandbox` Silently Swallows SQL Errors and Does Not Support PostgreSQL
- **Where:** `replay/sandbox.py:6,37-136` (specifically lines `52`, `69`, `94-95`), `requirements.txt`.
- **Cause:**
  1. Only `sqlite3` is used; there is no PostgreSQL driver (`psycopg`/`psycopg2`) or PostgreSQL adapter anywhere, despite `README.md` and `docker-compose.yml` referencing PostgreSQL.
  2. In `ReplaySandbox.worker` (`sandbox.py:94-95`):
     ```python
     except Exception as sql_err:
         pass  # Record lock/conflict errors if any
     ```
     Every SQL exception (`OperationalError: database is locked`, constraint violations, syntax errors) is silently discarded.
  3. Under SQLite's shared-cache mode, concurrent writes across connections hit `database is locked` after SQLite's default 5s timeout (exceeding `BarrierController`'s `0.5s` step timeout, causing other threads to abort silently via `wait_for_step` returning `False`).
  4. `Transaction.isolation_level` is never applied to database connections.
- **Verified Effect:** In `07_transfer_deadlock`, interleaved replay did not detect a PostgreSQL deadlock; instead, one thread's `UPDATE` silently failed/dropped while the other committed, breaking `sum(balance) == 200` (`Got: Query result: 0`). In `01_banking_lost_update`'s atomic `fixed_transactions_fn()`, 2 out of 4 schedules failed because SQLite dropped one atomic `UPDATE` on lock contention while `pass` hid the error.

### 3. `ConflictGraph` Produces 100% False-Positive Cycles on Safe / Fixed Transactions
- **Where:** `analyzer/conflict_graph.py:49-111` (especially lines `87`, `100`, and bidirectional loop `53-58`).
- **Cause:**
  1. `_build_graph()` creates edges between **all ordered pairs** `(T_i, T_j)` and `(T_j, T_i)` purely from static key overlap without execution order or version tracking. Any two transactions that touch the same key generate bidirectional edges (`T1 -> T2` and `T2 -> T1`), forming immediate 2-cycles.
  2. `OpType.LOCK` (`SELECT ... FOR UPDATE`) is treated identically to `OpType.READ` (`lines 87, 100`).
  3. Commutative atomic updates (`UPDATE accounts SET balance = balance + 50` and `balance - 20`) generate bidirectional `WW` edges and are flagged as `LOST_UPDATE (G0)`.
- **Verified Effect:** Running `ConflictGraph` directly on:
  - `01_banking_lost_update` atomic `fixed_transactions_fn()` -> **2 edges, 1 `LOST_UPDATE` cycle**.
  - Two `SELECT ... FOR UPDATE` + `UPDATE` transactions -> **6 edges, 9 `LOST_UPDATE` cycles**.

### 4. `DeltaDebugger` Produces Invalid / Meaningless Minimal Counterexamples
- **Where:** `reducer/delta_debugger.py:25-75`.
- **Cause:** `minimize_schedule` deletes individual non-`BEGIN`/`COMMIT` steps as long as `replay_schedule` still fails an invariant, with no check that:
  - the failure disappears when run serially (i.e., is actually concurrency-induced), or
  - intra-transaction dependencies / transaction semantics remain valid.
- **Verified Effect (via `cli/main.py explore` & `benchmarksData.json`):**
  - `01_banking_lost_update` minimizes to 4 steps: `T1.BEGIN -> T1.COMMIT -> T2.BEGIN -> T2.COMMIT` (0 reads, 0 writes; initial balance `100 != 130` fails the invariant).
  - `10_auction_bid_snooping` minimizes to 4 steps: `T2.BEGIN -> T2.COMMIT -> T1.BEGIN -> T1.COMMIT`.
  - `07_transfer_deadlock` minimizes to 5 steps by deleting `T1`'s `- 50` debit and keeping only `UPDATE accounts SET balance = balance + 50 WHERE id = 2` (a single broken half-transfer).

---

## High-Severity Limitations

### 5. `fixed_transactions_fn()` Is Unimplemented in 8/10 Benchmarks and Fails in 10/10
- **Where:** `benchmarks/suite.py` (lines `185-186`, `238`, `275`, `312`, `349`, `388`, `425`, `462`), `tests/test_benchmarks.py`.
- **Cause:** Benchmarks `03`–`10` return the exact vulnerable `txs_N` function as `fixed_transactions_fn`. Benchmark `02`'s `setup_sql` lacks the `UNIQUE` constraint recommended in `suggested_fix`. No CLI command or pytest test runs `fixed_transactions_fn()`.
- **Verified Effect:** Testing `fixed_transactions_fn()` across all 10 benchmarks yielded failures in **10 out of 10** cases (`01`: 2/4 fail, `02`: 4/6 fail, `03`–`10`: 2–6 schedules fail).

### 6. `DPOScheduler` Is Not True DPOR and Ignores `max_preemptions`
- **Where:** `scheduler/dpor.py:24-169`.
- **Cause:** `self.max_preemptions` (`dpor.py:24`) is never read. The scheduler emits `n!` serial permutations plus fixed 2-transaction split templates (with up to 3 context switches). There are no sleep sets, dynamic conflict discovery during replay, or multi-transaction ($n \ge 3$) interleavings.
- **Impact:** Cannot scale past small transaction counts ($n!$ permutations) and misses 3-way races or dynamically branched SQL paths.

### 7. `Tracer`, `SQLParser`, and `orm_hooks` Are Unwired, Untested, and Fragile
- **Where:** `tracer/tracer.py`, `tracer/sql_parser.py`, `tracer/orm_hooks.py`.
- **Cause:**
  - Never invoked by CLI, benchmarks, or tests; 0% test coverage.
  - `orm_hooks.py:29` converts positional parameters to `{"p_0": v}` while `sql_parser.py:128` expects `{col_name: v}` for `?`.
  - `sql_parser.py:122` does not parse PostgreSQL placeholders (`%s`, `%(name)s`, `$1`), range predicates (`>=`, `<`, `IN`), joins, subqueries, or CTEs (`WITH`).
  - `Tracer` records SQL strings and parameters only — it never records query return values, affected row counts, or transaction isolation levels, making it impossible to reconstruct dynamic `READ`->`COMPUTE`->`WRITE` dependencies or `WR`/`RW` version chains from live runs.

---

## Medium-Severity Limitations

### 8. Packaging, Environment, and Documentation Mismatches
- **Where:** `__init__.py`, `conftest.py`, `cli/main.py`, `replay/sandbox.py:52`, `docker-compose.yml`, `README.md`.
- **Verified Issues:**
  - Missing `pyproject.toml`/`setup.py`; absolute imports `from datarace.*` fail unless parent folder is named `datarace` (fails in `txnHunt/` and on case-sensitive Linux for `git clone .../Datarace`).
  - `sqlite3.connect(..., autocommit=True)` (`sandbox.py:52`) requires Python 3.12+, contradicting the Python 3.10/3.11 compatibility claimed in `README.md` and `CONTRIBUTING.md`.
  - `docker-compose.yml` provisions `postgres:16-alpine` and `DATABASE_URL`, neither of which is used by the application.
  - `README.md:210` links to `LICENSE`, which does not exist in the repository.

### 9. `Invariant.evaluate` SQL Truthiness Bug on `NULL` and `float`/`Decimal`
- **Where:** `invariants/engine.py:39`.
- **Cause:** `passed = bool(res_val) if isinstance(res_val, (bool, int)) else (res_val is not None)` treats SQL `NULL` (e.g., `SUM(amount)` on an empty table in `06_phantom_read_budget`) as failure (`None`) and treats `float(0.0)` / `Decimal('0')` as `True` (`is not None`).

### 10. Web UI Is Static and Disconnected from the Detection Engine
- **Where:** `ui/src/App.jsx`, `ui/src/data/benchmarksData.json`.
- **Cause:** No backend API exists. The UI displays pre-baked JSON (including the broken `sched_serial_1` and empty 4-step `BEGIN/COMMIT` results) and simulates CLI commands in JavaScript (`App.jsx:79-124`).
