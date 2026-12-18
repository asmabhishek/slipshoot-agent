"""Database engine, sessions and migrations. Portable across SQLite (now) and PostgreSQL (later)."""

from salesagent.persistence.database import Database
from salesagent.persistence.migrations import (
    Migration,
    MigrationChanged,
    MigrationError,
    ModuleSchema,
    SchemaTooNew,
)

__all__ = [
    "Database",
    "Migration",
    "MigrationChanged",
    "MigrationError",
    "ModuleSchema",
    "SchemaTooNew",
]
