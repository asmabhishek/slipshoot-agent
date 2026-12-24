"""Database engine, sessions and migrations. Portable across SQLite and PostgreSQL."""

from salesagent.persistence.database import (
    Database,
    DbConnection,
    DbCursor,
    PostgresConnection,
    PostgresCursor,
    PostgresRow,
)
from salesagent.persistence.migrations import (
    Migration,
    MigrationChanged,
    MigrationError,
    ModuleSchema,
    SchemaTooNew,
)

__all__ = [
    "Database",
    "DbConnection",
    "DbCursor",
    "Migration",
    "MigrationChanged",
    "MigrationError",
    "ModuleSchema",
    "PostgresConnection",
    "PostgresCursor",
    "PostgresRow",
    "SchemaTooNew",
]
