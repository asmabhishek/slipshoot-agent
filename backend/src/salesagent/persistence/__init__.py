"""Database engine, sessions and migrations. Portable across SQLite (now) and PostgreSQL (later)."""

from salesagent.persistence.database import Database

__all__ = ["Database"]
