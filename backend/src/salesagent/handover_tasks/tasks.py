from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from salesagent import audit
from salesagent.persistence import DbConnection, Migration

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

MIGRATIONS = (
    Migration(
        2,
        "who finished a task, and how far each person has caught up",
        """
ALTER TABLE task ADD COLUMN finished_by TEXT;
ALTER TABLE task ADD COLUMN finished_at TEXT;
CREATE INDEX task_lead_idx ON task (lead_id, status);
CREATE TABLE staff_seen (
    user_id TEXT PRIMARY KEY,
    seen_at TEXT NOT NULL
);
""",
    ),
    Migration(
        3,
        "staff working hours and meetings, so the agent knows when to cover",
        """
CREATE TABLE staff_presence (
    staff TEXT PRIMARY KEY,
    days TEXT NOT NULL,
    work_start TEXT NOT NULL,
    work_end TEXT NOT NULL,
    meeting_until TEXT,
    updated_at TEXT NOT NULL
);
""",
    ),
)


def finish_open(conn: DbConnection, lead_id: int, kind: str, by: str) -> int:
    """Closes every open task of one kind for a lead, e.g. a handover once someone takes over."""
    rows = conn.execute(
        "SELECT id FROM task WHERE lead_id = ? AND kind = ? AND status = 'open'", (lead_id, kind)
    ).fetchall()
    for row in rows:
        finish_task(conn, int(row["id"]), by)
    return len(rows)


def create_task(conn: DbConnection, lead_id: int, kind: str, reason: str) -> int:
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


def open_tasks(conn: DbConnection, lead_id: int) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, kind, reason, created_at FROM task WHERE lead_id = ? AND status = 'open' "
        "ORDER BY id",
        (lead_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def task_lead_id(conn: DbConnection, task_id: int) -> int:
    row = conn.execute("SELECT lead_id FROM task WHERE id = ?", (task_id,)).fetchone()
    if row is None:
        raise LookupError(f"No task {task_id}")
    return int(row["lead_id"])


def finish_task(conn: DbConnection, task_id: int, by: str) -> None:
    """Closes a task. Finishing one that is already done changes nothing."""
    task_lead_id(conn, task_id)
    done = conn.execute(
        "UPDATE task SET status = 'done', finished_by = ?, finished_at = ? "
        "WHERE id = ? AND status = 'open'",
        (by, datetime.now(UTC).isoformat(), task_id),
    )
    if done.rowcount:
        audit.record(conn, by, "task.done", f"task:{task_id}")


def seen_at(conn: DbConnection, user_id: str) -> datetime | None:
    row = conn.execute("SELECT seen_at FROM staff_seen WHERE user_id = ?", (user_id,)).fetchone()
    return datetime.fromisoformat(row["seen_at"]) if row else None


def mark_seen(conn: DbConnection, user_id: str, up_to: datetime) -> None:
    """Remembers how far a person has read. It never moves backward."""
    conn.execute(
        "INSERT INTO staff_seen (user_id, seen_at) VALUES (?, ?) "
        "ON CONFLICT (user_id) DO UPDATE SET seen_at = "
        "CASE WHEN staff_seen.seen_at >= excluded.seen_at "
        "THEN staff_seen.seen_at ELSE excluded.seen_at END",
        (user_id, up_to.astimezone(UTC).isoformat(timespec="microseconds")),
    )
