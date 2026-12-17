# Changelog

All notable changes to this extension of [Sivasakthi-Vengatesan/Datarace](https://github.com/Sivasakthi-Vengatesan/Datarace) are documented in this file.

## [Unreleased]

### Phase 1 & Phase 2 — Repository Audit & Gap Analysis
- Added source-verified audit documentation in `docs/`:
  - `docs/PROJECT_OVERVIEW.md`
  - `docs/ARCHITECTURE.md`
  - `docs/EXISTING_FEATURES.md`
  - `docs/KNOWN_LIMITATIONS.md`
  - `docs/DEVELOPMENT_ROADMAP.md`
  - `docs/PHASE2_REPORT.md`

### Phase 3 — PostgreSQL Testing Environment & Scenarios A–D
- Added `pyproject.toml` so `datarace` installs cleanly regardless of clone directory name, plus package resolution fallbacks in `conftest.py` and `cli/main.py`.
- Added `psycopg[binary]` to `requirements.txt` and updated `Dockerfile`, `docker-compose.yml`, `.env.example`, and `docker/postgres/init/01_create_test_db.sql` for reproducible isolated PostgreSQL 16 testing (`datarace_test` DB + `datarace_exp` schema).
- Added `pg_env/` (`config.py`, `db.py`, `scenarios.py`, `runner.py`) with DB/schema isolation guards, live SQL trace recording, Scenarios A–D (Inventory Overselling, Double Withdrawal, Double Booking, Lost Update), and JSON/log output under `logs/phase3/`.
- Added `tests/test_pg_scenarios.py` covering isolation guards, trace recording, and PostgreSQL integration assertions.

### Phase 4A — PostgreSQL SQL Tracing, Transaction Association & Invariant Precision
- Extended `Operation` and `Transaction` in `core/models.py` with execution sequence (`seq`), duration, `rowcount`, `rows_preview`, `status`, `error_code` (`SQLSTATE`), `error_message`, and `Transaction.lock_set`.
- Upgraded `SQLParser` (`tracer/sql_parser.py`) to handle PostgreSQL placeholders (`%s`, `%(name)s`, `$1`), positional `?` offsets across `SET`/`WHERE`/`VALUES`, CTEs (`WITH ...`), `JOIN` aliases, `SELECT ... FOR UPDATE`, `INSERT` entity keys, `extract_isolation_level`, and `is_atomic_relative_update`.
- Enhanced `Tracer` (`tracer/tracer.py`) and `attach_sqlalchemy_tracer` (`tracer/orm_hooks.py`) to capture global sequence order, read rows, rowcounts, isolation levels, and SQL errors; added a `tracer` bridge to `TracedConnection` in `pg_env/db.py`.
- Fixed `Invariant.evaluate` (`invariants/engine.py`) handling of `float`/`Decimal` zero values and added `InvariantEngine.check_failed`.
- Added unit and live PostgreSQL tracer tests in `tests/test_tracer.py`.

### Phase 4B — Observed-Order Conflict Detection & False-Positive Elimination
- Added `AnomalyType.INVENTORY_OVERSELLING` to `core/models.py`.
- Extended `ConflictGraph` (`analyzer/conflict_graph.py`) with `mode="auto" | "static" | "observed"` so static planning mode stays preserved for `DPOScheduler` while observed traces respect execution order (`seq`), commit visibility, `REPEATABLE READ`/`SERIALIZABLE` snapshots, `ABORTED` rollbacks, `rowcount == 0` no-ops, and `SELECT ... FOR UPDATE` (`OpType.LOCK`) serialization.
- Added `ObservedConflictDetector`, `PotentialConflict`, `ConfirmedAnomaly`, and `ConflictAnalysisResult` in `analyzer/observed_detector.py` to distinguish potential/prevented conflicts from confirmed lost updates and inventory overselling with human-readable explanations and evidence.
- Added comprehensive unit and live PostgreSQL tests in `tests/test_observed_conflict_detection.py`.

### Phase 4C — Lock-Aware PostgreSQL Replay, Bounded DPOR & Sound Minimization
- Added lock-wait deferral tracking to `BarrierController` (`replay/barrier_controller.py`) so PostgreSQL row locks do not deadlock the Python step barrier.
- Updated `ReplaySandbox` (`replay/sandbox.py`) to surface `sql_errors` in metadata instead of swallowing them and replaced Python 3.12-only `autocommit=True` with `isolation_level=None`.
- Added `PostgresReplaySandbox`, `WorkloadTransaction`, `WorkloadStep`, and `ReplayResult` in `replay/pg_sandbox.py` with `pg_stat_activity` lock monitoring, serial-baseline gating (`find_concurrency_bug`), and full `AnomalyReport` generation.
- Updated `DPOScheduler` (`scheduler/dpor.py`) to enforce `max_preemptions` accurately and bound serial schedules for `n > 4`.
- Upgraded `DeltaDebugger` (`reducer/delta_debugger.py`) to Zeller `ddmin` chunking with a concurrency-only oracle (preventing degenerate `BEGIN; COMMIT;` reductions on concurrent workloads).
- Added unit and live PostgreSQL replay tests in `tests/test_pg_replay.py`.

### Phase 5 — Side-by-Side Fix Verification Workflow
- Added optional `retry_on_40001` handling to `PostgresReplaySandbox.replay_schedule_detailed` (`replay/pg_sandbox.py`) to test `REPEATABLE READ` and `SERIALIZABLE` fixes with application-level `SQLSTATE 40001` retry.
- Created `verifier/fix_verifier.py` (`FixVerifier`, `FixCandidate`, `ImplementationRunResult`, `FixComparisonResult`) and `verifier/catalog.py` evaluating `SELECT ... FOR UPDATE`, atomic `UPDATE` statements, `UNIQUE` constraints (`SQLSTATE 23505`), and `REPEATABLE READ` / `SERIALIZABLE` isolation levels across Scenarios A–D.
- Added `datarace verify <scenario_id|--all> [--json]` command to `cli/main.py` and registered `datarace.verifier` in `pyproject.toml`.
- Added unit and live PostgreSQL fix-verification tests in `tests/test_fix_verifier.py`.

### Phase 6 (Stage 1) — Developer Frontend Foundation & Layout
- Created `frontend/` using React 19, TypeScript (strict), Vite, Tailwind CSS v4, Radix UI primitives, Lucide React, Recharts, CodeMirror (`@codemirror/lang-sql`), and React Router.
- Defined dark design tokens (`#0B0F19`, `#101522`, `#151B29`, `#171F2E`, `#6366F1`), TypeScript domain models aligned with backend `core/models.py`, PostgreSQL-accurate mock traces/conflicts, client-side JSON/CSV/HTML exporters, and the async `dataraceService` abstraction.
- Built collapsible `Sidebar` (desktop + mobile drawer), `Topbar` (breadcrumb, live global search, notifications, profile menu), shared UI primitives, and initial interactive routes across Workspace, Analysis, Reports, and System sections.

### Phase 6 (Stage 2) — Interactive Trace SVG Links, Conflict Diagrams & Bundle Splitting
- Added measured SVG dependency connectors (`RW`, `WR`, `WW`) with arrowheads and clickable endpoint highlighting to `TransactionTimeline` (`frontend/src/components/TransactionTimeline.tsx`).
- Enhanced `TraceExplorerPage` with configurable playback speed (`0.5x`, `1x`, `2x`), step progress badge, keyboard shortcuts (`ArrowLeft`/`ArrowRight`, `Space`, `Home`/`End`, `Escape`), focused dependency callouts, and `SQLSTATE` error cards.
- Upgraded `ConflictExplorerPage` with live text search, severity filter, multi-actor lane sequence diagram (`ActorSequenceDiagram`), and fixed-run deep-link matching.
- Added `ErrorState` fallback component with retry handlers across data screens (`DashboardPage`, `TestRunsPage`, `TraceExplorerPage`, `ConflictExplorerPage`, `RunComparisonPage`, `ReportsPage`), wired `SettingsPage` preferences (`compactTables`, `showSampleBadge`, `playbackSpeedMs`), added side-by-side execution schedule comparison to `RunComparisonPage`, and configured route `React.lazy` + Vite `manualChunks`.
- Adjusted responsive breadcrumb sizing in `Topbar` at `768px`, removed duplicate `, Developer` suffix on `DashboardPage` greeting, and made Google Fonts loading non-blocking in `frontend/index.html`.

### Phase 6 (Stage 3) — Remaining Screen Polish & Light Theme Conversion
- Switched the full `frontend/` design system, HTML report exports, Recharts charts, and CodeMirror SQL editors from dark theme to a high-contrast light SaaS theme (`#F8FAFC` canvas, `#FFFFFF` cards/sidebar, `#F1F5F9` nested surfaces, `#4F46E5` primary accent, `#0F172A` / `#475569` slate typography).
- Added quick PostgreSQL scenario presets (`Double Withdrawal`, `Inventory Oversell`, `Write Skew`), default isolation loading, and submit error feedback to `CreateTestPage`.
- Polished `TestHistoryPage` (per-scenario pass/conflict summary badges), `ExportCenterPage` (`Select All` / `Clear` bulk controls + export feedback), `SettingsPage` (`Reset` to defaults), `DocumentationPage` (conflict taxonomy guide), and `TestRunDetailPage` (`ErrorState` + download banner).
