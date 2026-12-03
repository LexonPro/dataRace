"""Environment configuration and isolation safety guards for PostgreSQL testing."""

from dataclasses import dataclass
import os
from pathlib import Path
import re
from typing import Dict
from urllib.parse import urlparse


@dataclass(frozen=True)
class PostgresTestConfig:
    """Connection settings for the isolated PostgreSQL test environment."""

    dsn: str
    database: str
    schema: str
    connect_timeout: int = 5


def _read_dotenv(env_path: Path) -> Dict[str, str]:
    """Reads simple KEY=VALUE lines from a local .env file without overwriting OS env."""
    parsed: Dict[str, str] = {}
    if not env_path.is_file():
        return parsed
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        parsed[key.strip()] = value.strip().strip('"').strip("'")
    return parsed


def validate_isolated_target(dsn: str, schema: str) -> str:
    """
    Ensures test runs only target an isolated test database and dedicated schema.
    Returns the extracted database name or raises ValueError on unsafe targets.
    """
    parsed = urlparse(dsn)
    if parsed.scheme not in ("postgresql", "postgres"):
        raise ValueError(f"Unsupported database scheme in DSN: {parsed.scheme!r}")

    db_name = parsed.path.lstrip("/")
    if not db_name:
        raise ValueError("PostgreSQL DSN must specify a database name.")

    if not (db_name.endswith("_test") or db_name == "test"):
        raise ValueError(
            f"Refusing to run destructive test setup on non-test database {db_name!r}. "
            "Database name must end with '_test' (e.g., 'datarace_test')."
        )

    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", schema):
        raise ValueError(f"Invalid PostgreSQL schema identifier: {schema!r}")

    if schema in ("public", "pg_catalog", "information_schema"):
        raise ValueError(
            f"Refusing to run in shared schema {schema!r}; use an isolated experiment schema."
        )

    return db_name


def load_test_config(env_file: Path | None = None) -> PostgresTestConfig:
    """Loads PostgreSQL test configuration from environment variables or .env."""
    project_root = Path(__file__).resolve().parent.parent
    dotenv_values = _read_dotenv(env_file or (project_root / ".env"))

    def get_var(name: str, default: str) -> str:
        return os.environ.get(name) or dotenv_values.get(name) or default

    schema = get_var("DATARACE_TEST_SCHEMA", "datarace_exp")
    dsn = os.environ.get("DATARACE_TEST_DATABASE_URL") or dotenv_values.get("DATARACE_TEST_DATABASE_URL")

    if not dsn:
        user = get_var("POSTGRES_USER", "datarace")
        password = get_var("POSTGRES_PASSWORD", "datarace_dev_pass")
        host = get_var("POSTGRES_HOST", "localhost")
        port = get_var("POSTGRES_PORT", "5432")
        test_db = get_var("POSTGRES_TEST_DB", "datarace_test")
        dsn = f"postgresql://{user}:{password}@{host}:{port}/{test_db}"

    db_name = validate_isolated_target(dsn, schema)
    return PostgresTestConfig(dsn=dsn, database=db_name, schema=schema)
