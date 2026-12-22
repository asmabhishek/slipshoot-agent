"""Database migrations: ordered, atomic, backed up, and safe against edits and downgrades."""

from __future__ import annotations

import sqlite3
from pathlib import Path

import pytest

from salesagent import lead_core
from salesagent.main import MODULES
from salesagent.persistence import (
    Database,
    Migration,
    MigrationChanged,
    MigrationError,
    ModuleSchema,
    SchemaTooNew,
)

BASELINE = "CREATE TABLE IF NOT EXISTS note (id INTEGER PRIMARY KEY, body TEXT NOT NULL);"
ADD_COLUMN = Migration(
    2,
    "note.pinned",
    "ALTER TABLE note ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;"
    "UPDATE note SET pinned = 1 WHERE body LIKE 'IMPORTANT%';",
)


def toy(*migrations: Migration) -> list[ModuleSchema]:
    return [ModuleSchema("notes", BASELINE, migrations)]


def columns(db: Database, table: str) -> list[str]:
    with db.transaction() as conn:
        return [r["name"] for r in conn.execute(f"PRAGMA table_info({table})")]  # noqa: S608


def test_a_new_database_gets_every_module_at_its_latest_version(tmp_path: Path) -> None:
    db = Database(f"sqlite:///{tmp_path / 'new.db'}")
    applied = db.migrate(MODULES)
    assert len(applied) == len(MODULES) + 3  # baselines, message.purpose, lead status, customer
    assert "purpose" in columns(db, "message")
    assert "status" in columns(db, "lead")
    assert "customer_id" in columns(db, "lead")
    assert columns(db, "lead").count("phone") == 1
    assert db.migrate(MODULES) == []  # running it again changes nothing
    status = {r["module"]: (r["database"], r["code"]) for r in db.migration_status(MODULES)}
    assert status["conversation_flow"] == (2, 2) and status["audit"] == (1, 1)


def test_lead_v3_backfills_customers_and_allows_multiple_leads_per_phone(
    tmp_path: Path,
) -> None:
    db = Database(f"sqlite:///{tmp_path / 'lead-v2.db'}")
    old_schema = ModuleSchema("lead_core", lead_core.SCHEMA, lead_core.MIGRATIONS[:1])
    db.migrate([old_schema])
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO lead (phone, profile_name, created_at, updated_at, status, first_channel) "
            "VALUES (?, ?, ?, ?, 'rejected', 'whatsapp')",
            ("919876543210", "Asha", "2026-12-01", "2026-12-02"),
        )
        conn.execute(
            "INSERT INTO lead_status_change "
            "(lead_id, from_status, to_status, changed_by, changed_at) "
            "VALUES (1, 'new', 'rejected', 'portal', '2026-12-02')"
        )

    db.migrate(MODULES)

    with db.transaction() as conn:
        existing = conn.execute("SELECT id, customer_id FROM lead WHERE id = 1").fetchone()
        assert existing["customer_id"] == 1
        conn.execute(
            "INSERT INTO lead (phone, customer_id, created_at, updated_at, first_channel) "
            "VALUES (?, ?, ?, ?, 'whatsapp')",
            ("919876543210", existing["customer_id"], "2026-12-03", "2026-12-03"),
        )
        assert conn.execute(
            "SELECT COUNT(*) FROM lead WHERE phone = ?", ("919876543210",)
        ).fetchone()[0] == 2
        assert conn.execute("PRAGMA foreign_key_check").fetchall() == []
        assert conn.execute(
            "SELECT COUNT(*) FROM customer_identity WHERE customer_id = 1"
        ).fetchone()[0] == 1
        assert conn.execute(
            "SELECT COUNT(*) FROM lead_status_change WHERE lead_id = 1"
        ).fetchone()[0] == 1


def test_an_existing_database_is_upgraded_in_place_with_its_data_and_a_backup(
    tmp_path: Path,
) -> None:
    path = tmp_path / "live.db"
    db = Database(f"sqlite:///{path}")
    db.migrate(toy())  # the database as the previous release created it
    with db.transaction() as conn:
        conn.execute("INSERT INTO note (body) VALUES ('IMPORTANT: call back'), ('just a note')")

    assert db.migrate(toy(ADD_COLUMN)) == ["notes v2: note.pinned"]

    with db.transaction() as conn:
        rows = conn.execute("SELECT body, pinned FROM note ORDER BY id").fetchall()
    assert [(r["body"], r["pinned"]) for r in rows] == [
        ("IMPORTANT: call back", 1),
        ("just a note", 0),
    ]
    [backup] = (tmp_path / "backups").glob("live-*-before-migration.db")
    old = sqlite3.connect(backup)  # the backup is the database exactly as it was before
    assert [c[1] for c in old.execute("PRAGMA table_info(note)")] == ["id", "body"]
    assert old.execute("SELECT COUNT(*) FROM note").fetchone()[0] == 2
    old.close()
    assert db.migrate(toy(ADD_COLUMN)) == []
    assert len(list((tmp_path / "backups").glob("*.db"))) == 1  # nothing to do, no new backup


def test_a_database_created_before_migrations_existed_adopts_them_without_losing_data(
    tmp_path: Path,
) -> None:
    db = Database(f"sqlite:///{tmp_path / 'old.db'}")
    db.migrate([BASELINE])  # the old way: an untracked IF NOT EXISTS script
    with db.transaction() as conn:
        conn.execute("INSERT INTO note (body) VALUES ('kept')")
    db.migrate(toy(ADD_COLUMN))
    with db.transaction() as conn:
        assert conn.execute("SELECT body FROM note").fetchone()["body"] == "kept"
    assert "pinned" in columns(db, "note")


def test_a_database_newer_than_the_code_is_refused(tmp_path: Path) -> None:
    db = Database(f"sqlite:///{tmp_path / 'newer.db'}")
    db.migrate(toy(ADD_COLUMN))
    with pytest.raises(SchemaTooNew, match="Upgrade the code"):
        db.migrate(toy())  # an older release against a newer database


def test_editing_an_applied_migration_is_detected(tmp_path: Path) -> None:
    db = Database(f"sqlite:///{tmp_path / 'edited.db'}")
    db.migrate(toy(ADD_COLUMN))
    edited = Migration(2, "note.pinned", "ALTER TABLE note ADD COLUMN pinned INTEGER DEFAULT 5;")
    with pytest.raises(MigrationChanged, match="edited after it was applied"):
        db.migrate(toy(edited))


def test_a_failing_migration_changes_nothing(tmp_path: Path) -> None:
    db = Database(f"sqlite:///{tmp_path / 'fail.db'}")
    db.migrate(toy())
    broken = Migration(
        2,
        "half done",
        "ALTER TABLE note ADD COLUMN pinned INTEGER; INSERT INTO nowhere VALUES (1);",
    )
    with pytest.raises(sqlite3.OperationalError):
        db.migrate(toy(broken))
    assert "pinned" not in columns(db, "note")  # the first statement was rolled back too
    assert db.migration_status(toy(broken))[0]["database"] == 1  # and it is not recorded
    assert db.migrate(toy(ADD_COLUMN)) == ["notes v2: note.pinned"]  # a fixed version applies


def test_migration_numbers_must_run_in_order() -> None:
    with pytest.raises(MigrationError, match="2, 3, 4"):
        ModuleSchema("notes", BASELINE, (Migration(3, "skipped 2", "SELECT 1;"),)).steps()


def test_triggers_survive_statement_splitting(tmp_path: Path) -> None:
    from salesagent import audit

    db = Database(f"sqlite:///{tmp_path / 'audit.db'}")
    db.migrate([ModuleSchema("audit", audit.SCHEMA)])
    with db.transaction() as conn:
        audit.record(conn, "tester", "x", "y")
        with pytest.raises(sqlite3.IntegrityError, match="append-only"):
            conn.execute("DELETE FROM audit_event")
