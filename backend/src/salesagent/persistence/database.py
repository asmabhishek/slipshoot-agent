"""Database engine, sessions and migrations. Portable across SQLite and PostgreSQL.

Each module owns its tables as a ``ModuleSchema`` (a frozen baseline plus numbered migrations);
the composition root passes them to ``Database.migrate``. Persistence never imports a module that
uses it. See ``migrations.py`` for the rules.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Iterator, Sequence
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Literal, Protocol
from urllib.parse import urlsplit, urlunsplit

import psycopg
from psycopg_pool import ConnectionPool

from salesagent.persistence.dialect import (
    extract_insert_table,
    is_postgres_url,
    translate_ddl,
    translate_dml,
)
from salesagent.persistence.migrations import (
    ModuleSchema,
    migrate,
    migrate_postgres,
    statements,
    status,
    status_connection,
)

SQLITE_PREFIX = "sqlite:///"
POSTGRES_ENTRA_SCOPE = "https://ossrdbms-aad.database.windows.net/.default"


class DbCursor(Protocol):
    @property
    def lastrowid(self) -> int | None: ...

    @property
    def rowcount(self) -> int: ...

    def fetchone(self) -> Any: ...

    def fetchall(self) -> list[Any]: ...

    def __iter__(self) -> Iterator[Any]: ...


class DbConnection(Protocol):
    def execute(self, sql: str, parameters: Sequence[Any] = (), /) -> DbCursor: ...

    def executescript(self, sql_script: str, /) -> Any: ...


class PostgresRow:
    """Row wrapper matching ``sqlite3.Row``: supports both ``row['col']`` and ``row[0]``."""

    __slots__ = ("_columns", "_values", "_index")

    def __init__(self, columns: tuple[str, ...], values: tuple[Any, ...]) -> None:
        self._columns = columns
        self._values = values
        self._index = {name: i for i, name in enumerate(columns)}

    def __getitem__(self, key: str | int) -> Any:
        if isinstance(key, int):
            return self._values[key]
        return self._values[self._index[key]]

    def keys(self) -> tuple[str, ...]:
        return self._columns

    def __len__(self) -> int:
        return len(self._values)

    def __iter__(self) -> Iterator[Any]:
        return iter(self._values)

    def __repr__(self) -> str:
        pairs = ", ".join(f"{k}={v!r}" for k, v in zip(self._columns, self._values, strict=True))
        return f"PostgresRow({pairs})"


class PostgresCursor:
    """Cursor wrapper matching ``sqlite3.Cursor`` semantics for ``rowcount`` and ``lastrowid``."""

    def __init__(
        self,
        rows: list[PostgresRow],
        rowcount: int,
        lastrowid: int | None = None,
    ) -> None:
        self._rows = rows
        self._pos = 0
        self._rowcount = rowcount
        self._lastrowid = lastrowid

    @property
    def lastrowid(self) -> int | None:
        return self._lastrowid

    @property
    def rowcount(self) -> int:
        return self._rowcount

    def fetchone(self) -> PostgresRow | None:
        if self._pos >= len(self._rows):
            return None
        row = self._rows[self._pos]
        self._pos += 1
        return row

    def fetchall(self) -> list[PostgresRow]:
        remaining = self._rows[self._pos :]
        self._pos = len(self._rows)
        return remaining

    def __iter__(self) -> Iterator[PostgresRow]:
        while self._pos < len(self._rows):
            row = self._rows[self._pos]
            self._pos += 1
            yield row


class PostgresConnection:
    """Wraps a ``psycopg.Connection`` with SQLite-compatible ``execute`` / ``executescript``."""

    def __init__(
        self,
        raw: psycopg.Connection[tuple[Any, ...]],
        tables_with_id: set[str],
    ) -> None:
        self._raw = raw
        self._tables_with_id = tables_with_id

    def execute(self, sql: str, parameters: Sequence[Any] = (), /) -> PostgresCursor:
        insert_table = extract_insert_table(sql)
        wants_id = insert_table is not None and insert_table in self._tables_with_id
        pg_sql = translate_dml(sql, returning_id=wants_id)
        params = tuple(parameters) if parameters else None
        with self._raw.cursor() as cur:
            cur.execute(pg_sql, params)
            rowcount = cur.rowcount
            if cur.description is None:
                return PostgresCursor([], rowcount, lastrowid=None)
            columns = tuple(col.name for col in cur.description)
            raw_rows = cur.fetchall()
            rows = [PostgresRow(columns, tuple(r)) for r in raw_rows]
            lastrowid: int | None = None
            if wants_id and rows:
                first_id = rows[0][0]
                lastrowid = int(first_id) if first_id is not None else None
            return PostgresCursor(rows, rowcount, lastrowid=lastrowid)

    def executescript(self, sql_script: str, /) -> None:
        for stmt in statements(sql_script):
            for pg_stmt in translate_ddl(stmt):
                self.execute(pg_stmt)


class _EntraPostgresConnection(psycopg.Connection[tuple[Any, ...]]):
    """psycopg Connection subclass that injects a fresh Entra ID access token as password."""

    @classmethod
    def connect(cls, conninfo: str = "", **kwargs: Any) -> _EntraPostgresConnection:
        from azure.identity import DefaultAzureCredential

        token = DefaultAzureCredential().get_token(POSTGRES_ENTRA_SCOPE).token
        kwargs["password"] = token
        return super().connect(conninfo, **kwargs)


def _strip_url_password(url: str) -> str:
    """Removes any static password from a PostgreSQL URL when Entra auth supplies the token."""
    parts = urlsplit(url)
    if "@" not in parts.netloc:
        return url
    userinfo, hostport = parts.netloc.rsplit("@", 1)
    user = userinfo.split(":", 1)[0]
    return urlunsplit((parts.scheme, f"{user}@{hostport}", parts.path, parts.query, parts.fragment))


class Database:
    def __init__(self, url: str, auth: Literal["password", "entra"] = "password") -> None:
        self._url = url
        self._auth = auth
        self._is_postgres = is_postgres_url(url)
        self._pool: ConnectionPool[Any] | None = None
        self._tables_with_id: set[str] | None = None

        if self._is_postgres:
            self._path = ""
        elif url.startswith(SQLITE_PREFIX):
            self._path = url.removeprefix(SQLITE_PREFIX)
            if self._path != ":memory:":
                Path(self._path).parent.mkdir(parents=True, exist_ok=True)
        else:
            raise ValueError(
                "Unsupported database URL: expected sqlite:///..., postgresql://..., or postgres://..."
            )

    @property
    def is_postgres(self) -> bool:
        return self._is_postgres

    def _get_pool(self) -> ConnectionPool[Any]:
        if self._pool is None:
            if self._auth == "entra":
                conninfo = _strip_url_password(self._url)
                self._pool = ConnectionPool(
                    conninfo=conninfo,
                    connection_class=_EntraPostgresConnection,
                    min_size=1,
                    max_size=10,
                    open=True,
                )
            else:
                self._pool = ConnectionPool(
                    conninfo=self._url,
                    min_size=1,
                    max_size=10,
                    open=True,
                )
        return self._pool

    def _load_tables_with_id(self, raw: psycopg.Connection[tuple[Any, ...]]) -> set[str]:
        if self._tables_with_id is None:
            with raw.cursor() as cur:
                cur.execute(
                    "SELECT table_name FROM information_schema.columns "
                    "WHERE table_schema = current_schema() AND column_name = 'id'"
                )
                self._tables_with_id = {str(r[0]).lower() for r in cur.fetchall()}
        return self._tables_with_id

    @contextmanager
    def transaction(self) -> Iterator[DbConnection]:
        """One connection per unit of work: commits on success, rolls back on any error."""
        if self._is_postgres:
            pool = self._get_pool()
            with pool.connection() as raw:
                tables = self._load_tables_with_id(raw)
                conn = PostgresConnection(raw, tables)
                try:
                    yield conn
                    raw.commit()
                except BaseException:
                    raw.rollback()
                    raise
            return

        sqlite_conn = sqlite3.connect(self._path, timeout=10, isolation_level=None)
        sqlite_conn.row_factory = sqlite3.Row
        sqlite_conn.execute("PRAGMA foreign_keys = ON")
        sqlite_conn.execute("PRAGMA journal_mode = WAL")
        try:
            sqlite_conn.execute("BEGIN IMMEDIATE")
            yield sqlite_conn
            sqlite_conn.execute("COMMIT")
        except BaseException:
            if sqlite_conn.in_transaction:
                sqlite_conn.execute("ROLLBACK")
            raise
        finally:
            sqlite_conn.close()

    @contextmanager
    def read(self) -> Iterator[DbConnection]:
        """Read-only connection: never takes a SQLite write lock (safe alongside an active
        ``transaction()`` in WAL mode)."""
        if self._is_postgres:
            pool = self._get_pool()
            with pool.connection() as raw:
                tables = self._load_tables_with_id(raw)
                yield PostgresConnection(raw, tables)
                raw.rollback()
            return

        sqlite_conn = sqlite3.connect(self._path, timeout=10)
        sqlite_conn.row_factory = sqlite3.Row
        try:
            yield sqlite_conn
        finally:
            sqlite_conn.close()

    def migrate(self, schemas: Iterable[str | ModuleSchema]) -> list[str]:
        """Brings the database up to date. Returns what was applied (empty if already current).

        A plain string is an untracked, idempotent (IF NOT EXISTS) script, kept for tests and
        throwaway databases. Real modules pass a ``ModuleSchema`` so changes are versioned.
        """
        items = list(schemas)
        modules = [s for s in items if isinstance(s, ModuleSchema)]
        scripts = [s for s in items if isinstance(s, str)]

        if self._is_postgres:
            if scripts:
                with self.transaction() as conn:
                    conn.executescript("\n".join(scripts))
            applied = migrate_postgres(self.transaction, modules) if modules else []
            # Refresh cached id-column metadata after any schema creation/migration.
            self._tables_with_id = None
            return applied

        if scripts:
            conn = sqlite3.connect(self._path, timeout=10)
            try:
                conn.executescript("\n".join(scripts))
            finally:
                conn.close()
        return migrate(self._path, modules) if modules else []

    def migration_status(self, modules: Iterable[ModuleSchema]) -> list[dict[str, object]]:
        if self._is_postgres:
            with self.transaction() as conn:
                return status_connection(conn, modules)
        return status(self._path, modules)

    def close(self) -> None:
        if self._pool is not None:
            self._pool.close()
            self._pool = None
