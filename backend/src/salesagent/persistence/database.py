"""Database engine, sessions and migrations. Portable across SQLite (now) and PostgreSQL (later).

Each module owns its tables as a ``ModuleSchema`` (a frozen baseline plus numbered migrations);
the composition root passes them to ``Database.migrate``. Persistence never imports a module that
uses it. See ``migrations.py`` for the rules.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from pathlib import Path

from salesagent.persistence.migrations import ModuleSchema, migrate, status

SQLITE_PREFIX = "sqlite:///"


class Database:
    def __init__(self, url: str) -> None:
        if not url.startswith(SQLITE_PREFIX):
            raise ValueError("Only sqlite:/// URLs are supported until PostgreSQL is introduced")
        self._path = url.removeprefix(SQLITE_PREFIX)
        if self._path != ":memory:":
            Path(self._path).parent.mkdir(parents=True, exist_ok=True)

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        """One connection per unit of work: commits on success, rolls back on any error."""
        conn = sqlite3.connect(self._path, timeout=10, isolation_level=None)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA journal_mode = WAL")
        try:
            conn.execute("BEGIN IMMEDIATE")
            yield conn
            conn.execute("COMMIT")
        except BaseException:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
            raise
        finally:
            conn.close()

    def migrate(self, schemas: Iterable[str | ModuleSchema]) -> list[str]:
        """Brings the database up to date. Returns what was applied (empty if already current).

        A plain string is an untracked, idempotent (IF NOT EXISTS) script, kept for tests and
        throwaway databases. Real modules pass a ``ModuleSchema`` so changes are versioned.
        """
        items = list(schemas)
        modules = [s for s in items if isinstance(s, ModuleSchema)]
        scripts = [s for s in items if isinstance(s, str)]
        if scripts:
            conn = sqlite3.connect(self._path, timeout=10)
            try:
                conn.executescript("\n".join(scripts))
            finally:
                conn.close()
        return migrate(self._path, modules) if modules else []

    def migration_status(self, modules: Iterable[ModuleSchema]) -> list[dict[str, object]]:
        return status(self._path, modules)
