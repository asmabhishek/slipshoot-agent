from __future__ import annotations

import sqlite3
from datetime import UTC, datetime

SCHEMA = """
CREATE TABLE IF NOT EXISTS task (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL
);
"""


def create_task(conn: sqlite3.Connection, lead_id: int, kind: str, reason: str) -> int:
    """Opens a task for a person, unless one of the same kind is already open for the lead."""
    existing = conn.execute(
        "SELECT id FROM task WHERE lead_id = ? AND kind = ? AND status = 'open'", (lead_id, kind)
    ).fetchone()
    if existing:
        return int(existing["id"])
    cursor = conn.execute(
        "INSERT INTO task (lead_id, kind, reason, created_at) VALUES (?, ?, ?, ?)",
        (lead_id, kind, reason, datetime.now(UTC).isoformat()),
    )
    return int(cursor.lastrowid or 0)
