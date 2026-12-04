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

