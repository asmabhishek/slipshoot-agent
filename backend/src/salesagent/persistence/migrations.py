"""Versioned, repeatable database changes.

Each module owns its tables: a frozen *baseline* (version 1) plus numbered *migrations*. The runner
records what has been applied in ``schema_migration`` and only ever applies what is missing.

Rules that keep it safe:

* Never edit the baseline or an applied migration. Add a new migration. (Edits are detected.)
* A migration runs as one transaction: it applies completely or not at all.
* A backup is taken before anything is changed.
* A database newer than the code is refused, so old code can't damage migrated data.
"""

from __future__ import annotations

import hashlib
import sqlite3
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from salesagent.persistence.dialect import POSTGRES_COMPAT_SQL, translate_ddl

BOOKKEEPING = """
CREATE TABLE IF NOT EXISTS schema_migration (
    module TEXT NOT NULL,
    version INTEGER NOT NULL,
    description TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    PRIMARY KEY (module, version)
);
"""


class MigrationError(Exception):
    pass


class SchemaTooNew(MigrationError):
    """The database has migrations this version of the code does not know."""


class MigrationChanged(MigrationError):
    """An already-applied migration was edited. Add a new migration instead."""


@dataclass(frozen=True)
class Migration:
    version: int
    description: str
    sql: str


@dataclass(frozen=True)
class ModuleSchema:
    """A module's tables: ``baseline`` is version 1 and must stay frozen once released."""

    name: str
    baseline: str
    migrations: tuple[Migration, ...] = ()

    def steps(self) -> list[Migration]:
        steps = [Migration(1, "baseline", self.baseline), *self.migrations]
        if [m.version for m in steps] != list(range(1, len(steps) + 1)):
            raise MigrationError(f"{self.name}: migration versions must run 2, 3, 4... in order")
        return steps


def _checksum(sql: str) -> str:
    return hashlib.sha256(sql.encode()).hexdigest()


def statements(sql: str) -> list[str]:
    """Splits a script into statements. SQLite itself decides where a statement ends, so triggers
    (BEGIN ... END;) stay in one piece and several statements on one line are still separated."""
    found: list[str] = []
    start = 0
    for index, char in enumerate(sql):
        if char == ";" and sqlite3.complete_statement(sql[start : index + 1]):
            found.append(sql[start : index + 1].strip())
            start = index + 1
    if sql[start:].strip():
        found.append(sql[start:].strip())
    return found


def _applied(conn: Any, module: str) -> dict[int, str]:
    rows = conn.execute(
        "SELECT version, checksum FROM schema_migration WHERE module = ?", (module,)
    ).fetchall()
    return {int(r["version"]): str(r["checksum"]) for r in rows}


def _pending(conn: Any, modules: list[ModuleSchema]) -> list[tuple[str, Migration]]:
    pending: list[tuple[str, Migration]] = []
    for module in modules:
        steps = module.steps()
        applied = _applied(conn, module.name)
        if applied and max(applied) > len(steps):
            raise SchemaTooNew(
                f"{module.name}: the database is at version {max(applied)} but this code only "
                f"knows {len(steps)}. Upgrade the code; do not run old code on a newer database."
            )
        for step in steps:
            if step.version in applied:
                if applied[step.version] != _checksum(step.sql):
                    raise MigrationChanged(
                        f"{module.name} migration {step.version} was edited after it was applied"
                    )
            else:
                pending.append((module.name, step))
    return pending


def migrate(path: str, modules: Iterable[ModuleSchema]) -> list[str]:
    """Applies what is missing. Returns a line per applied migration (empty when up to date)."""
    wanted = list(modules)
    conn = sqlite3.connect(path, timeout=10, isolation_level=None)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute(BOOKKEEPING)
        pending = _pending(conn, wanted)
        if not pending:
            return []
        if path != ":memory:" and any(_applied(conn, m.name) for m in wanted):
            _backup(conn, path)  # only worth keeping if there is existing data to protect
        done: list[str] = []
        for module_name, step in pending:
            _apply(conn, module_name, step)
            done.append(f"{module_name} v{step.version}: {step.description}")
        return done
    finally:
        conn.close()


def _apply(conn: sqlite3.Connection, module: str, step: Migration) -> None:
    conn.execute("BEGIN IMMEDIATE")
    try:
        for statement in statements(step.sql):
            conn.execute(statement)
        conn.execute(
            "INSERT INTO schema_migration (module, version, description, checksum, applied_at) "
            "VALUES (?, ?, ?, ?, ?)",
            (module, step.version, step.description, _checksum(step.sql), _now()),
        )
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def _backup(conn: sqlite3.Connection, path: str) -> Path:
    folder = Path(path).parent / "backups"
    folder.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%f")
    target = folder / f"{Path(path).stem}-{stamp}-before-migration.db"
    copy = sqlite3.connect(target)
    try:
        conn.backup(copy)  # a consistent snapshot, safe even if the file is in use
    finally:
        copy.close()
    return target


def status(path: str, modules: Iterable[ModuleSchema]) -> list[dict[str, object]]:
    """One row per module: the version in the database, the version the code expects."""
    conn = sqlite3.connect(path, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        return status_connection(conn, modules)
    finally:
        conn.close()


def migrate_postgres(
    transaction_factory: Callable[[], Any], modules: Iterable[ModuleSchema]
) -> list[str]:
    """Applies missing migrations on PostgreSQL, one transaction per migration step."""
    wanted = list(modules)
    with transaction_factory() as conn:
        conn.execute(POSTGRES_COMPAT_SQL)
        for stmt in statements(BOOKKEEPING):
            conn.execute(stmt)
        pending = _pending(conn, wanted)
    if not pending:
        return []
    done: list[str] = []
    for module_name, step in pending:
        with transaction_factory() as conn:
            for statement in statements(step.sql):
                for pg_stmt in translate_ddl(statement):
                    conn.execute(pg_stmt)
            conn.execute(
                "INSERT INTO schema_migration (module, version, description, checksum, applied_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (module_name, step.version, step.description, _checksum(step.sql), _now()),
            )
        done.append(f"{module_name} v{step.version}: {step.description}")
    return done


def status_connection(conn: Any, modules: Iterable[ModuleSchema]) -> list[dict[str, object]]:
    """One row per module using an already-open SQLite or PostgreSQL connection."""
    for stmt in statements(BOOKKEEPING):
        conn.execute(stmt)
    rows: list[dict[str, object]] = []
    for module in modules:
        applied = _applied(conn, module.name)
        rows.append(
            {
                "module": module.name,
                "database": max(applied, default=0),
                "code": len(module.steps()),
            }
        )
    return rows


def _now() -> str:
    return datetime.now(UTC).isoformat()
