# DataRace — Development Roadmap

This roadmap outlines the phased engineering plan for turning DataRace into a reliable, PostgreSQL-backed database concurrency bug detection and fix-verification tool while preserving the existing architecture and package boundaries.

---

## Phase 1 — Repository Audit (Current Phase)
- [x] Inspect complete repository, dependencies, entry points, tests, and UI.
- [x] Execute existing CLI benchmarks and tests; diagnose packaging/runtime issues.
- [x] Document findings in `docs/PROJECT_OVERVIEW.md`, `docs/ARCHITECTURE.md`, `docs/EXISTING_FEATURES.md`, `docs/KNOWN_LIMITATIONS.md`, and `docs/DEVELOPMENT_ROADMAP.md`.

---

## Phase 2 — Vulnerability & PostgreSQL Semantics Analysis (Next)
- Compare DataRace's current behavior against real PostgreSQL MVCC semantics (`READ COMMITTED`, `REPEATABLE READ`, `SERIALIZABLE`) for:
  - Lost updates ($G0$ / read-modify-write)
  - Write-write conflicts & row lock blocking (`First-Updater-Wins` vs `READ COMMITTED` re-evaluation)
  - Non-repeatable reads & write skew ($G2$)
  - Double booking / phantom inserts
- Select the highest-value, realistic core improvement without rewriting the codebase (targeting PostgreSQL-backed execution, live SQL/transaction tracing, and genuine concurrency-only failure detection & reproduction).
- Wait for user approval before beginning implementation.

---

## Phase 3 — Reliable PostgreSQL Testing Environment
- Establish a reproducible Docker Compose environment (`postgres` + Python test runner + isolated test DB/schema per run).
- Fix Python packaging (`pyproject.toml` / editable install) so `datarace` imports reliably regardless of directory name while keeping the original CLI runnable.
- Build and repeatedly execute four real application-level test scenarios (with genuine read-decide-write branching in Python, not hardcoded SQL literals):
  - **Scenario A:** Inventory overselling
  - **Scenario B:** Double withdrawal
  - **Scenario C:** Double booking
  - **Scenario D:** Lost update
- Record execution logs, SQL traces, and pass/failure rates across serial vs. concurrent runs.

---

## Phase 4 — Focused Core Engine Improvements
- Implement incrementally (one tested feature at a time):
  1. **PostgreSQL Execution Adapter & Error Capture** in `replay/` (proper `psycopg` connection handling, explicit isolation levels, deadlock/serialization/lock error capture instead of `pass`, barrier timeout / lock-wait handling).
  2. **Dynamic Workload & Transaction Tracing** in `tracer/` (associating SQL operations, parameters, and read results/rowcounts with transaction IDs; supporting `%s` / `%(name)s` / `$1` placeholders).
  3. **Concurrency-Aware Conflict Analysis & Reproduction** in `analyzer/` & `scheduler/` (distinguishing serial-safe workloads from concurrency-only failures, avoiding false-positive cycles on `SELECT FOR UPDATE` and atomic `UPDATE`s, and preserving semantic validity during minimization in `reducer/`).
  4. **Clear Conflict Explanation Reports** populating `AnomalyReport`.

---

## Phase 5 — Fix Verification Workflow
- Implement side-by-side verification comparing a vulnerable transaction implementation against candidate PostgreSQL fixes:
  - `SELECT ... FOR UPDATE`
  - Conditional / atomic `UPDATE ... WHERE ...`
  - `UNIQUE` constraints
  - `REPEATABLE READ` / `SERIALIZABLE` isolation levels (with retry awareness)
- Verify under the same concurrent schedules whether invariants hold and whether errors (e.g., serialization failures or unique violations) are properly surfaced.

---

## Phase 6 — Developer Interface (FastAPI + React/TypeScript)
- Build a minimal FastAPI + Pydantic backend wrapping the verified PostgreSQL engine.
- Build a clean React + TypeScript interface to configure a local test database, run scenarios, inspect live transaction traces and detected conflicts, compare vulnerable vs. fixed runs, and export reports.

---

## Phase 7 — Quality, Regression Testing & Benchmarking
- Comprehensive automated test suite covering true positives, false positives (atomic updates, `FOR UPDATE`), false negatives, deterministic reproduction, isolation levels, and regression checks.
- Reproducible benchmarks measuring detection accuracy, false-positive rate, reproduction rate, runtime, and scaling with transaction count.

---

## Phase 8 — Documentation & Portfolio Readiness
- Finalize `README.md`, `ARCHITECTURE.md`, `INSTALLATION.md`, `CONTRIBUTING.md`, `LIMITATIONS.md`, `BENCHMARKS.md`, and `CHANGELOG.md` with explicit attribution to the original `Sivasakthi-Vengatesan/Datarace` repository.
