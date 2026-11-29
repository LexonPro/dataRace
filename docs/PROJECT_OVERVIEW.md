# DataRace — Project Overview

> **Attribution & Scope Notice:** DataRace is an existing open-source project originally authored by Sivasakthi Vengatesan ([Sivasakthi-Vengatesan/Datarace](https://github.com/Sivasakthi-Vengatesan/Datarace)), distributed under the MIT License (as referenced in `README.md`, though no `LICENSE` file is currently present in the repository root). This document records the Phase 1 source audit of the unmodified upstream codebase in `/home/lexon/Project/txnHunt`.

---

## 1. Purpose of the Project

DataRace aims to detect **application-level database concurrency bugs** (such as lost updates, double bookings, inventory overselling, write skew, phantom reads, and deadlocks) that occur when an application runs multiple transactions concurrently under weak default isolation levels like `READ COMMITTED`.

Unlike database-engine fuzzers (e.g., Jepsen/Elle) that verify whether a database obeys its isolation guarantees, DataRace intends to:
1. Capture SQL traces from concurrent application transactions.
2. Build an Adya-style Direct Serialization Graph (DSG) to spot potential dependency cycles.
3. Use bounded schedule generation (`DPOScheduler`) to prioritize risky operation interleavings.
4. Deterministically replay those schedules across concurrent threads using synchronization barriers (`BarrierController` + `ReplaySandbox`).
5. Check domain invariants (`InvariantEngine`) and shrink failing schedules (`DeltaDebugger`) to a minimal counterexample with suggested remediation.

---

## 2. Repository Directory Structure

```text
txnHunt/
├── __init__.py                 # Package root exports (imports `datarace.*`)
├── check_env.py                # Prints Python, SQLite, pytest, and SQLAlchemy versions
├── conftest.py                 # Adds repo parent dir to sys.path for `datarace` imports
├── export_ui_data.py           # Runs engine on 10 benchmarks and dumps ui/src/data/benchmarksData.json
├── requirements.txt            # Minimal Python deps: pytest>=8.0.0, sqlalchemy>=2.0.0
├── Dockerfile                  # Multi-stage build (Node 22 UI build + Python 3.13 slim)
├── docker-compose.yml          # Defines `datarace` and `postgres:16-alpine` services
├── vercel.json                 # Vercel static deployment config for `ui/dist`
├── README.md                   # Project documentation, Mermaid diagrams, and benchmark claims
├── CONTRIBUTING.md             # Setup instructions and benchmark contribution guide
├── .github/workflows/ci.yml    # GitHub Actions CI: pytest, benchmark CLI, Vite UI build
├── core/
│   ├── __init__.py
│   └── models.py               # Dataclasses & Enums (OpType, Transaction, ConflictEdge, Schedule, AnomalyReport)
├── tracer/
│   ├── __init__.py
│   ├── sql_parser.py           # Regex-based SQL statement & WHERE-key extractor
│   ├── tracer.py               # Thread-safe singleton Tracer recording Operation objects
│   └── orm_hooks.py            # SQLAlchemy Engine event listeners (optional if sqlalchemy installed)
├── analyzer/
│   ├── __init__.py
│   └── conflict_graph.py       # Direct Serialization Graph (WW/WR/RW edges) & DFS cycle classifier
├── scheduler/
│   ├── __init__.py
│   └── dpor.py                 # DPOScheduler: serial permutations + conflict-directed interleavings
├── replay/
│   ├── __init__.py
│   ├── barrier_controller.py   # Thread Condition barrier forcing exact global step order
│   └── sandbox.py              # SQLite in-memory shared-cache multi-thread schedule replayer
├── invariants/
│   ├── __init__.py
│   └── engine.py               # Invariant & InvariantEngine (SQL check & Python callback check)
├── reducer/
│   ├── __init__.py
│   └── delta_debugger.py       # Single-step greedy schedule pruner (labelled ddmin)
├── benchmarks/
│   ├── __init__.py
│   └── suite.py                # 10 hardcoded concurrency benchmark scenarios
├── cli/
│   ├── __init__.py
│   └── main.py                 # CLI entry point (`benchmark` and `explore` subcommands)
├── tests/
│   ├── test_conflict_graph.py  # 2 unit tests for ConflictGraph
│   ├── test_benchmarks.py      # 2 tests for DPOScheduler & 10 benchmarks reproduction
│   └── test_reducer.py         # 1 unit test for DeltaDebugger minimization
└── ui/                         # Vite + React 19 Win95 Retro Workbench (static JSON consumer)
    ├── package.json
    └── src/
        ├── App.jsx             # Interactive Win95 tabs + simulated JS terminal
        └── data/benchmarksData.json  # Pre-exported static engine output (9,489 lines)
```

---

## 3. Programming Languages & Dependencies

### Backend / Engine
- **Language:** Python (runtime in workspace is `Python 3.12.3`; `README.md` and `CONTRIBUTING.md` state `3.10 | 3.11 | 3.12`, while `Dockerfile` and `.github/workflows/ci.yml` use `3.13`).
- **Standard Library Used:** `sqlite3` (3.45.1 in workspace), `threading`, `dataclasses`, `enum`, `re`, `argparse`, `json`, `time`, `uuid`, `itertools`, `collections`, `pathlib`, `typing`.
- **Declared Dependencies (`requirements.txt`):**
  - `pytest>=8.0.0` (test runner)
  - `sqlalchemy>=2.0.0` (optional at runtime; `tracer/orm_hooks.py` falls back to `HAS_SQLALCHEMY = False` if absent)
- **PostgreSQL Driver:** **None.** Although `docker-compose.yml` provisions `postgres:16-alpine` and sets `DATABASE_URL`, no PostgreSQL driver (`psycopg`, `psycopg2`, `asyncpg`) is listed in `requirements.txt` or imported anywhere in Python.

### Frontend (`ui/`)
- **Languages:** JavaScript (JSX), HTML, CSS.
- **Dependencies (`ui/package.json`):** `react@^19.2.8`, `react-dom@^19.2.8`, `lucide-react@^1.46.0`, `canvas-confetti@^1.9.4`, `vite@^8.3.0`, `oxlint@^1.81.0`.

---

## 4. Main Entry Points

| Entry Point | Command | Purpose |
|---|---|---|
| `cli/main.py` | `python3 cli/main.py benchmark` | Runs all 10 benchmarks in `benchmarks/suite.py`, prints `[BUG FOUND]` / `[NO BUG]`, timing, and minimized step count. |
| `cli/main.py` | `python3 cli/main.py explore <id>` | Prints DSG edges/cycles, DPOR schedule count, first failing schedule, minimized steps, and suggested fix for one benchmark. |
| `tests/` | `python3 -m pytest` | Executes the 5 pytest test functions across `test_conflict_graph.py`, `test_benchmarks.py`, and `test_reducer.py`. |
| `export_ui_data.py` | `python3 export_ui_data.py` | Evaluates all 10 benchmarks and writes `ui/src/data/benchmarksData.json`. |
| `check_env.py` | `python3 check_env.py` | Diagnostics script reporting Python, SQLite, pytest, and SQLAlchemy versions. |
| `ui/` | `npm run dev` / `npm run build` | Builds/serves the static Win95 React UI backed by `benchmarksData.json`. |

---

## 5. Setup & Execution Audit (Baseline Observations)

Running the original repository before any modifications revealed two immediate setup failures and several runtime discrepancies:

### 5.1 Observed Setup Failures
1. **Package Import Name Mismatch (`ModuleNotFoundError: No module named 'datarace'`):**
   - Every Python module imports via absolute package name `from datarace.<subpkg> import ...` (e.g., `cli/main.py:19`, `__init__.py:7`).
   - There is no `pyproject.toml` or `setup.py` to install the package as `datarace`.
   - Instead, `conftest.py:5` and `cli/main.py:10` append `root_dir.parent` to `sys.path`, assuming the repository directory itself is named strictly `datarace` (lowercase).
   - Because this workspace directory is named `txnHunt` (and even `git clone https://github.com/Sivasakthi-Vengatesan/Datarace` creates `Datarace/` with an uppercase `D` on case-sensitive Linux filesystems), running `python3 cli/main.py benchmark` directly fails with:
     ```text
     ModuleNotFoundError: No module named 'datarace'
     ```
2. **Missing Python & Node Dependencies in Current Environment:**
   - Running `python3 check_env.py` and `python3 -m pytest -v` produced:
     ```text
     Python: 3.12.3 (main, Nov 25 2026, 18:13:16) [GCC 13.3.0]
     SQLite: 3.45.1
     pytest: not installed
     sqlalchemy: not installed
     /usr/bin/python3: No module named pytest
     ```
   - `ui/node_modules` is absent and `npm` is not installed (`node` and `pnpm` exist in `~/.local/bin`, and the sandbox has no network access). `docker` and `psql` are also not installed in the current environment.
3. **Undocumented Python 3.12+ Dependency (`autocommit=True`):**
   - `replay/sandbox.py:52` calls `sqlite3.connect(db_uri, uri=is_shared_uri, check_same_thread=False, autocommit=True)`. The `autocommit` parameter to `sqlite3.connect` was introduced in Python 3.12, conflicting with the `3.10 | 3.11 | 3.12` badge in `README.md` and `CONTRIBUTING.md`.

### 5.2 Observed Runtime Behavior (Using a Read-Only `datarace` Path Alias)
To inspect actual runtime behavior without modifying any repository files, a temporary symlink `datarace -> /home/lexon/Project/txnHunt` was placed in the conversation scratch directory and passed via `PYTHONPATH`:

- **`cli/main.py benchmark`:** Exited `0` and reported `10/10 real-world concurrency bugs deterministically discovered & reproduced in 0.14s`.
- **All 5 test functions in `tests/`:** Executed directly via Python (stubbing `pytest` module since `pytest` only provides the import in those 3 files) and all 5 passed (`test_disjoint_transactions_no_cycle`, `test_lost_update_cycle_detection`, `test_all_10_benchmarks_reproduce`, `test_dpor_schedule_generation`, `test_delta_debugger_minimization`).
- **Closer inspection via `cli/main.py explore` & a diagnostic check across all schedules** revealed why 10/10 benchmarks "passed":
  - **9 of 10 benchmarks (`01`–`06`, `08`–`10`) already fail under purely SERIAL execution (`preemption_points == 0`)** because their SQL statements contain hardcoded literal results or unconditional writes instead of application-level check-then-act logic.
  - Because `cli/main.py` and `export_ui_data.py` test serial schedules first and `break` on the first failing schedule, **9 of 10 reported "failing schedules" (including those saved in `ui/src/data/benchmarksData.json`) are serial schedules (`sched_serial_1` or `sched_serial_2`), not concurrent interleavings.**
  - For `01_banking_lost_update` and `10_auction_bid_snooping`, `DeltaDebugger` stripped away all `SELECT` and `UPDATE` statements and reported a 4-step `BEGIN; COMMIT; BEGIN; COMMIT;` trace as the "minimal counterexample".
  - Even `fixed_transactions_fn()` failed in all 10 benchmarks when replayed through `ReplaySandbox`.

These findings are documented in detail in [ARCHITECTURE.md](ARCHITECTURE.md) and [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).
