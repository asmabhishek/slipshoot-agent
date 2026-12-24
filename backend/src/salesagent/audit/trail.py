from __future__ import annotations

from datetime import UTC, datetime

from salesagent.persistence import DbConnection

SCHEMA = """
CREATE TABLE IF NOT EXISTS audit_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    subject TEXT NOT NULL,
    detail TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS audit_event_no_update BEFORE UPDATE ON audit_event
BEGIN SELECT RAISE(ABORT, 'audit_event is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_event_no_delete BEFORE DELETE ON audit_event
BEGIN SELECT RAISE(ABORT, 'audit_event is append-only'); END;
"""


def record(
    conn: DbConnection, actor: str, action: str, subject: str, detail: str = ""
) -> None:
    """Who did what to which subject. Never put message text or contact details in ``detail``."""
    conn.execute(
        "INSERT INTO audit_event (at, actor, action, subject, detail) VALUES (?, ?, ?, ?, ?)",
        (datetime.now(UTC).isoformat(), actor, action, subject, detail),
    )


def recent(conn: DbConnection, limit: int = 50) -> list[dict[str, str]]:
    rows = conn.execute(
        "SELECT at, actor, action, subject, detail FROM audit_event ORDER BY id DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return [dict(row) for row in rows]
