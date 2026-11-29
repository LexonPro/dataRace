# DataRace — Existing Features Inventory

This document catalogs every feature currently implemented in DataRace, distinguishing between **verified working**, **partially implemented / flawed**, and **documented-only** functionality based on code inspection and runtime execution.

---

## 1. Summary Matrix

| Feature | Implementation File(s) | Status | Notes |
|---|---|---|---|
| Core transaction/operation models | `core/models.py` | **Working** | Clean dataclasses & JSON serialization (`AnomalyReport` unused). |
| Thread-safe manual `Tracer` | `tracer/tracer.py` | **Implemented, Untested, Unwired** | Works as an API, not called by CLI/benchmarks/tests. |
| Regex `SQLParser` | `tracer/sql_parser.py` | **Partial** | Handles simple `SELECT`/`UPDATE`/`INSERT`/`DELETE`; weak on params/complex SQL. |
| SQLAlchemy event hooks | `tracer/orm_hooks.py` | **Implemented, Untested, Unwired** | Degrades gracefully if SQLAlchemy missing; positional params mismatch `SQLParser`. |
| Static DSG `ConflictGraph` | `analyzer/conflict_graph.py` | **Flawed** | Builds bidirectional static edges; produces false-positive cycles on safe workloads. |
| `DPOScheduler` | `scheduler/dpor.py` | **Partial** | Generates `n!` serial + 2-tx conflict-pair interleavings; not true DPOR, ignores `max_preemptions`. |
| `BarrierController` | `replay/barrier_controller.py` | **Working (for non-blocking steps)** | Deterministic `threading.Condition` step gate; aborts on timeout (`0.5s`/`1.0s`). |
| `ReplaySandbox` (SQLite) | `replay/sandbox.py` | **Partial / Flawed** | Runs SQLite threads via shared-cache URI; swallows SQL errors and ignores isolation levels. |
| `ReplaySandbox` (PostgreSQL) | — | **Not Implemented** | Mentioned in README & `docker-compose.yml`, zero PG code in repo. |
| `InvariantEngine` | `invariants/engine.py` | **Working (with edge-case bug)** | Evaluates SQL scalar checks; mishandles SQL `NULL` and `float`/`Decimal` `0.0`. |
| `DeltaDebugger` | `reducer/delta_debugger.py` | **Flawed** | Greedy 1-by-1 pruner; produces invalid/empty minimal traces when invariants fail trivially. |
| 10 Canonical Benchmarks | `benchmarks/suite.py` | **Flawed** | 9/10 fail even serially; 8/10 `fixed_transactions_fn` are unimplemented copies. |
| Fix Verification Workflow | `benchmarks/suite.py` | **Not Wired / Failing** | `fixed_transactions_fn` exists on `BenchmarkCase` but is never invoked by CLI or tests and fails when run. |
| CLI (`benchmark`, `explore`) | `cli/main.py` | **Working (on benchmarks only)** | Displays analysis and timing; stops at first failing (serial) schedule. |
| Win95 Web UI | `ui/src/App.jsx` | **Static Demo Only** | Reads pre-generated `benchmarksData.json`; terminal is simulated in JS. |

---

## 2. How Key Mechanisms Currently Work

### 2.1 How SQL Statements Are Captured
1. **Manual / Direct API (`Tracer`):** Calling `tracer.start_transaction()`, `tracer.record_query(sql, params)`, `tracer.commit_transaction()`, or `tracer.rollback_transaction()` invokes `SQLParser.parse_statement(sql, params)` and appends an `Operation` to the `Transaction` bound to `threading.local().current_tx_id`.
2. **SQLAlchemy Interception (`attach_sqlalchemy_tracer`):** Registers four listeners (`before_cursor_execute`, `begin`, `commit`, `rollback`) on a SQLAlchemy `Engine`. `before_cursor_execute` normalizes tuple/list params to `{"p_0": ...}` and forwards the SQL string to `Tracer.record_query()`.
3. **Current Reality:** None of the benchmarks or CLI commands use `Tracer` or `attach_sqlalchemy_tracer`; `benchmarks/suite.py` instantiates `Transaction` and `Operation` objects manually.

### 2.2 How Transaction Dependencies Are Represented
- Represented by `ConflictEdge(source_tx, target_tx, source_op_id, target_op_id, dep_type, item_key, description)` inside `ConflictGraph`.
- Key matching checks exact equality in `op.keys` (e.g., `"accounts:id=1"`) or table-level wildcard overlap (`*` or `insert` on the same table).
- `ConflictGraph.find_cycles()` performs DFS over `self.adjacency` to return lists of `ConflictEdge` forming elementary cycles, which `classify_cycle_anomaly()` labels using counts of `RW`, `WW`, `WR` edges and distinct `item_key`s.

### 2.3 How Schedules Are Generated
- `DPOScheduler.generate_schedules()` emits:
  1. All `itertools.permutations(tx_ids)` as 0-preemption serial `Schedule` objects (`steps = [(tx_id, 0), (tx_id, 1), ...]`).
  2. For every `ConflictEdge` between distinct transactions `t1` and `t2`:
     - Split-interleaving starting with `t1` up to `edge.source_op_id`, then `t2` up to `edge.target_op_id`, then remainder of `t1`, then remainder of `t2`.
     - Symmetric split-interleaving starting with `t2`.
     - Read-Modify-Write interleaving: all reads/locks of `t1` before `t1`'s first write -> all reads/locks of `t2` before `t2`'s first write -> `t1` writes+commit -> `t2` writes+commit.
- Duplicates are filtered via string signatures `",".join(f"{tid}:{idx}" ...)`.

### 2.4 How Deterministic Replay Works
1. `ReplaySandbox.replay_schedule(schedule)` creates a fresh shared-cache in-memory SQLite database URI (`file:memdb_<timestamp_ns>?mode=memory&cache=shared`) and executes `setup_fn(init_conn)`.
2. A `BarrierController(schedule, timeout_sec=0.5)` is initialized with `current_step = 0`.
3. For each transaction present in `schedule.steps`, a Python `threading.Thread` opens its own `sqlite3` connection (`isolation_level=None`).
4. Before executing `tx.operations[op_idx]`, the worker calls `controller.wait_for_step(global_step_idx)`, blocking on a `threading.Condition` until `controller.current_step == global_step_idx`.
5. After `cursor.execute(...)`, the worker calls `controller.mark_step_done()`, incrementing `current_step` and waking all threads via `notify_all()`.
6. Once all threads join (2.0s timeout), a new SQLite connection runs `invariants.check_all(db_connection=eval_conn)`.

### 2.5 How Bug Reproduction and Minimization Work
- **Reproduction:** `cli/main.py` and `tests/test_benchmarks.py` loop through `schedules` from `DPOScheduler` in list order (serial schedules first) and stop at the first schedule returning `has_anomaly and failed_invs`.
- **Minimization:** `DeltaDebugger.minimize_schedule(failing_schedule)` tries removing individual non-`BEGIN`/non-`COMMIT` steps from `current_steps` left-to-right, replaying each candidate in `ReplaySandbox`, and keeping any deletion that still fails an invariant until no single deletion fails or `len(current_steps) <= 4`.

### 2.6 Existing Tests & Benchmarks
- `tests/test_conflict_graph.py`:
  - `test_lost_update_cycle_detection`: Verifies 2 R+W transactions on `accounts:id=1` produce edges, a cycle, and `AnomalyType.LOST_UPDATE`.
  - `test_disjoint_transactions_no_cycle`: Verifies `accounts:id=1` vs `accounts:id=2` yields 0 edges and 0 cycles.
- `tests/test_benchmarks.py`:
  - `test_dpor_schedule_generation`: Verifies benchmark 01 produces >= 2 schedules and at least 1 schedule with `preemption_points > 0`.
  - `test_all_10_benchmarks_reproduce`: Verifies each of the 10 benchmarks has at least 1 schedule (including serial ones) that triggers `has_anomaly and inv_fails`.
- `tests/test_reducer.py`:
  - `test_delta_debugger_minimization`: Verifies `DeltaDebugger` returns a schedule with `len <= original` that still fails on benchmark 01.
