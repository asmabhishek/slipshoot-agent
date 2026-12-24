"""Unit tests for the PostgreSQL persistence adapter and dual-backend dialect translator."""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Any

import pytest

from salesagent.main import MODULES
from salesagent.persistence import Database, PostgresConnection, PostgresRow
from salesagent.persistence.database import _strip_url_password
from salesagent.persistence.dialect import (
    extract_insert_table,
    is_postgres_url,
    translate_ddl,
    translate_dml,
    translate_params,
)
from salesagent.persistence.migrations import statements


def test_translate_params_preserves_literals_comments_and_escapes_percent() -> None:
    sql = (
        "SELECT * FROM lead "
        "WHERE name LIKE '%foo?bar%' "
        "AND note = 'it''s ?' "
        "-- comment with ? and 50%\n"
        "AND id = ? AND status = ?"
    )
    translated = translate_params(sql)
    assert translated == (
        "SELECT * FROM lead "
        "WHERE name LIKE '%%foo?bar%%' "
        "AND note = 'it''s ?' "
        "-- comment with ? and 50%%\n"
        "AND id = %s AND status = %s"
    )


def test_translate_dml_handles_insert_or_ignore_and_returning_id() -> None:
    assert (
        translate_dml(
            "INSERT OR IGNORE INTO conversation (lead_id, channel) VALUES (?, ?)",
            returning_id=True,
        )
        == "INSERT INTO conversation (lead_id, channel) VALUES (%s, %s) "
        "ON CONFLICT DO NOTHING RETURNING id"
    )
    assert (
        translate_dml("INSERT INTO lead (phone) VALUES (?) RETURNING id", returning_id=True)
        == "INSERT INTO lead (phone) VALUES (%s) RETURNING id"
    )
    assert (
        translate_dml("UPDATE lead SET name = ? WHERE id = ?", returning_id=True)
        == "UPDATE lead SET name = %s WHERE id = %s"
    )
    assert extract_insert_table("INSERT OR IGNORE INTO raw_event (a) VALUES (?)") == "raw_event"
    assert extract_insert_table("SELECT * FROM raw_event") is None


def test_translate_ddl_converts_all_real_module_schemas_cleanly() -> None:
    assert translate_ddl("PRAGMA foreign_keys = ON") == []
    assert translate_ddl("DROP TABLE lead;") == ["DROP TABLE lead CASCADE;"]

    for module in MODULES:
        for step in module.steps():
            for stmt in statements(step.sql):
                translated = translate_ddl(stmt)
                assert translated, f"Empty DDL translation in {module.name} v{step.version}"
                joined = "\n".join(translated)
                assert "AUTOINCREMENT" not in joined.upper()
                assert "RAISE(ABORT" not in joined.upper()
                assert "INSERT OR IGNORE" not in joined.upper()

    audit_statements = [
        pg for stmt in statements(MODULES[0].baseline) for pg in translate_ddl(stmt)
    ]
    assert any(
        "CREATE OR REPLACE FUNCTION audit_event_no_update_fn()" in s for s in audit_statements
    )
    assert any(
        "CREATE TRIGGER audit_event_no_delete BEFORE DELETE ON audit_event" in s
        for s in audit_statements
    )


@dataclass
class _Col:
    name: str


_FakeResponse = tuple[list[str] | None, list[tuple[Any, ...]], int]


class _FakeRawCursor:
    def __init__(self, log: list[tuple[str, Any]], responses: list[_FakeResponse]) -> None:
        self._log = log
        self._responses = responses
        self.description: list[_Col] | None = None
        self.rowcount: int = 0
        self._rows: list[tuple[Any, ...]] = []

    def __enter__(self) -> _FakeRawCursor:
        return self

    def __exit__(self, *args: object) -> None:
        return None

    def execute(self, sql: str, params: Any = None) -> None:
        self._log.append((sql, params))
        cols, rows, rowcount = self._responses.pop(0)
        self.description = [_Col(c) for c in cols] if cols is not None else None
        self._rows = rows
        self.rowcount = rowcount

    def fetchall(self) -> list[tuple[Any, ...]]:
        return self._rows


class _FakeRawConnection:
    def __init__(self, responses: list[_FakeResponse]) -> None:
        self.log: list[tuple[str, Any]] = []
        self._responses = responses

    def cursor(self) -> _FakeRawCursor:
        return _FakeRawCursor(self.log, self._responses)


def test_postgres_connection_supports_sqlite_row_and_lastrowid_semantics() -> None:
    raw = _FakeRawConnection(
        [
            (["id"], [(42,)], 1),  # INSERT into table with `id`
            (["id"], [], 0),  # Duplicate INSERT OR IGNORE
            (None, [], 1),  # INSERT into id-less table
            (["count", "name"], [(3, "Riya")], 1),  # SELECT with both key and index access
        ]
    )
    conn = PostgresConnection(raw, {"lead", "raw_event"})  # type: ignore[arg-type]

    inserted = conn.execute("INSERT INTO lead (phone) VALUES (?)", ("+919876543210",))
    assert inserted.lastrowid == 42
    assert inserted.rowcount == 1
    assert raw.log[0] == ("INSERT INTO lead (phone) VALUES (%s) RETURNING id", ("+919876543210",))

    ignored = conn.execute("INSERT OR IGNORE INTO raw_event (provider) VALUES (?)", ("whatsapp",))
    assert ignored.rowcount == 0
    assert ignored.lastrowid is None
    assert raw.log[1][0].endswith("ON CONFLICT DO NOTHING RETURNING id")

    no_id = conn.execute("INSERT INTO kill_switch (scope) VALUES (?)", ("global",))
    assert no_id.lastrowid is None
    assert "RETURNING id" not in raw.log[2][0]

    row = conn.execute("SELECT COUNT(*) AS count, name FROM lead WHERE id = ?", (42,)).fetchone()
    assert isinstance(row, PostgresRow)
    assert row["count"] == 3 and row[0] == 3
    assert row["name"] == "Riya" and row[1] == "Riya"


def test_database_url_validation_and_entra_password_stripping() -> None:
    assert is_postgres_url("postgresql://user:pass@host:5432/db")
    assert is_postgres_url("postgres://user@host/db")
    assert not is_postgres_url("sqlite:///./data/test.db")

    pg = Database(
        "postgresql://salesagent@psql-salesagent-dev.postgres.database.azure.com:5432/app",
        auth="entra",
    )
    assert pg.is_postgres is True

    with pytest.raises(ValueError, match="Unsupported database URL"):
        Database("mysql://user:pass@localhost/db")

    assert (
        _strip_url_password(
            "postgresql://salesagent:secret@host.postgres.database.azure.com:5432/app?sslmode=require"
        )
        == "postgresql://salesagent@host.postgres.database.azure.com:5432/app?sslmode=require"
    )


@pytest.mark.skipif(
    not os.environ.get("SALESAGENT_TEST_POSTGRES_URL"),
    reason="Set SALESAGENT_TEST_POSTGRES_URL to run live PostgreSQL migration test",
)
def test_live_postgres_migrations_and_rollback() -> None:
    db = Database(os.environ["SALESAGENT_TEST_POSTGRES_URL"])
    try:
        db.migrate(MODULES)
        assert db.migrate(MODULES) == []
        with pytest.raises(RuntimeError), db.transaction() as conn:
            conn.execute(
                "INSERT INTO kill_switch (scope, engaged, reason, updated_by, updated_at) "
                "VALUES (?, 1, 't', 't', '2026-01-01T00:00:00Z')",
                ("rollback-test",),
            )
            raise RuntimeError("force rollback")
        with db.transaction() as conn:
            row = conn.execute(
                "SELECT scope FROM kill_switch WHERE scope = ?", ("rollback-test",)
            ).fetchone()
            assert row is None
    finally:
        db.close()
