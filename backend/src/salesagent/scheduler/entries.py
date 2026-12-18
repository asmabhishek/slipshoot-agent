from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from salesagent.observability import current_id, new_id
from salesagent.outbox_queue import enqueue
from salesagent.persistence import Database

SCHEMA = """
CREATE TABLE IF NOT EXISTS schedule_entry (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    subject TEXT NOT NULL,
    dedupe_key TEXT NOT NULL UNIQUE,
    stage INTEGER NOT NULL,
    due_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    result TEXT,
    payload TEXT NOT NULL,
    released_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS schedule_due ON schedule_entry (status, due_at);
CREATE INDEX IF NOT EXISTS schedule_subject ON schedule_entry (kind, subject, status);
"""

DUE_JOB = "schedule.due"


@dataclass(frozen=True)
class Entry:
    id: int
    kind: str
    subject: str
    stage: int
    due_at: datetime
    status: str
    result: str | None
    payload: dict[str, Any]


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat(timespec="microseconds")


def _entry(row: sqlite3.Row) -> Entry:
    return Entry(
        row["id"],
        row["kind"],
        row["subject"],
        row["stage"],
        datetime.fromisoformat(row["due_at"]),
        row["status"],
        row["result"],
        json.loads(row["payload"]),
    )


def schedule(
    conn: sqlite3.Connection,
    kind: str,
    subject: str,
    dedupe_key: str,
    stage: int,
    due_at: datetime,
    payload: dict[str, Any],
    now: datetime,
) -> bool:
    """Records work for later. The same dedupe key is stored once, so a retried job is harmless.

    The request's correlation ID is kept so the follow-up can be traced back to the message
    that caused it, even though it runs hours later.
    """
    payload = {**payload, "correlation_id": current_id()}
    cursor = conn.execute(
        "INSERT OR IGNORE INTO schedule_entry (kind, subject, dedupe_key, stage, due_at, payload, "
        "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (kind, subject, dedupe_key, stage, _iso(due_at), json.dumps(payload), _iso(now), _iso(now)),
    )
    return cursor.rowcount == 1


def cancel_pending(
    conn: sqlite3.Connection, kind: str, subject: str, reason: str, now: datetime
) -> int:
    cursor = conn.execute(
        "UPDATE schedule_entry SET status = 'cancelled', result = ?, updated_at = ? "
        "WHERE kind = ? AND subject = ? AND status = 'pending'",
        (reason, _iso(now), kind, subject),
    )
    return cursor.rowcount


def get(conn: sqlite3.Connection, entry_id: int) -> Entry | None:
    row = conn.execute("SELECT * FROM schedule_entry WHERE id = ?", (entry_id,)).fetchone()
    return _entry(row) if row else None


def finish(
    conn: sqlite3.Connection, entry_id: int, status: str, result: str, now: datetime
) -> None:
    """status: done, skipped or cancelled; result says why."""
    conn.execute(
        "UPDATE schedule_entry SET status = ?, result = ?, updated_at = ? WHERE id = ?",
        (status, result[:200], _iso(now), entry_id),
    )


def reschedule(conn: sqlite3.Connection, entry_id: int, due_at: datetime, now: datetime) -> None:
    conn.execute(
        "UPDATE schedule_entry SET status = 'pending', due_at = ?, updated_at = ? WHERE id = ?",
        (_iso(due_at), _iso(now), entry_id),
    )


def tick(db: Database, now: datetime, max_per_minute: int) -> int:
    """Hands due entries to the job queue. Returns how many were released.

    Releases at most ``max_per_minute`` per rolling minute, so after an outage the backlog drains
    steadily instead of going out as one burst. The job runs through the normal retry, dead-letter
    and replay path.
    """
    with db.transaction() as conn:
        recent = conn.execute(
            "SELECT COUNT(*) AS n FROM schedule_entry WHERE released_at >= ?",
            (_iso(now - timedelta(minutes=1)),),
        ).fetchone()["n"]
        budget = max_per_minute - recent
        if budget <= 0:
            return 0
        rows = conn.execute(
            "SELECT * FROM schedule_entry WHERE status = 'pending' AND due_at <= ? "
            "ORDER BY due_at, id LIMIT ?",
            (_iso(now), budget),
        ).fetchall()
        for row in rows:
            entry = _entry(row)
            conn.execute(
                "UPDATE schedule_entry SET status = 'enqueued', released_at = ?, updated_at = ? "
                "WHERE id = ?",
                (_iso(now), _iso(now), entry.id),
            )
            enqueue(
                conn,
                DUE_JOB,
                f"schedule:{entry.id}:{row['due_at']}",
                {
                    "entry_id": entry.id,
                    "correlation_id": entry.payload.get("correlation_id") or new_id(),
                },
            )
        return len(rows)


def list_entries(
    conn: sqlite3.Connection, limit: int = 50, include_cancelled: bool = False
) -> list[dict[str, Any]]:
    """Entries still waiting come first, soonest due first; then outcomes, newest first.

    Cancelled entries are replaced plans, not events anyone acts on, and a busy customer produces
    many. They are filtered before the limit so they can never push a waiting entry off the list.
    """
    rows = conn.execute(
        "SELECT id, kind, subject, stage, due_at, status, result, updated_at FROM schedule_entry "
        "WHERE (? OR status != 'cancelled') "
        "ORDER BY status NOT IN ('pending', 'enqueued'), "
        "CASE WHEN status IN ('pending', 'enqueued') THEN due_at END, updated_at DESC, id DESC "
        "LIMIT ?",
        (include_cancelled, limit),
    ).fetchall()
    return [dict(row) for row in rows]


def status_counts(conn: sqlite3.Connection) -> dict[str, int]:
    rows = conn.execute(
        "SELECT status, COUNT(*) AS n FROM schedule_entry GROUP BY status"
    ).fetchall()
    return {row["status"]: row["n"] for row in rows}
