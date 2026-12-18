"""Job table operations.

A job is enqueued in the same transaction that persists the event it refers to, so work is never
lost. Failed jobs retry with backoff and end up ``dead`` (the dead-letter state) after the limit.
"""

from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from salesagent import audit
from salesagent.persistence import Database

SCHEMA = """
CREATE TABLE IF NOT EXISTS job (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    dedupe_key TEXT NOT NULL UNIQUE,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    available_at TEXT NOT NULL,
    locked_at TEXT,
    last_error TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_status_available ON job (status, available_at);
"""

MAX_ATTEMPTS = 5
LOCK_TIMEOUT = timedelta(seconds=60)


@dataclass(frozen=True)
class Job:
    id: int
    kind: str
    payload: dict[str, Any]
    attempts: int


def _now() -> datetime:
    return datetime.now(UTC)


def enqueue(conn: sqlite3.Connection, kind: str, dedupe_key: str, payload: dict[str, Any]) -> bool:
    """Returns False when a job with the same dedupe key already exists."""
    now = _now().isoformat()
    cursor = conn.execute(
        "INSERT OR IGNORE INTO job (kind, dedupe_key, payload, available_at, created_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (kind, dedupe_key, json.dumps(payload), now, now),
    )
    return cursor.rowcount == 1


def claim_next(db: Database) -> Job | None:
    now = _now()
    with db.transaction() as conn:
        row = conn.execute(
            "SELECT id, kind, payload, attempts FROM job "
            "WHERE (status = 'pending' AND available_at <= ?) "
            "OR (status = 'running' AND locked_at <= ?) ORDER BY id LIMIT 1",
            (now.isoformat(), (now - LOCK_TIMEOUT).isoformat()),
        ).fetchone()
        if row is None:
            return None
        conn.execute(
            "UPDATE job SET status = 'running', attempts = attempts + 1, locked_at = ? "
            "WHERE id = ?",
            (now.isoformat(), row["id"]),
        )
        return Job(row["id"], row["kind"], json.loads(row["payload"]), row["attempts"] + 1)


def complete(db: Database, job: Job) -> None:
    with db.transaction() as conn:
        conn.execute("UPDATE job SET status = 'done', locked_at = NULL WHERE id = ?", (job.id,))


def fail(db: Database, job: Job, error: str) -> str:
    """Schedules a retry with backoff, or dead-letters the job. Returns the new status."""
    status = "dead" if job.attempts >= MAX_ATTEMPTS else "pending"
    retry_at = _now() + timedelta(seconds=min(2**job.attempts, 60))
    with db.transaction() as conn:
        conn.execute(
            "UPDATE job SET status = ?, available_at = ?, locked_at = NULL, last_error = ? "
            "WHERE id = ?",
            (status, retry_at.isoformat(), error[:500], job.id),
        )
    return status


def count_by_status(db: Database) -> dict[str, int]:
    with db.transaction() as conn:
        rows = conn.execute("SELECT status, COUNT(*) AS n FROM job GROUP BY status").fetchall()
    return {row["status"]: row["n"] for row in rows}


def list_dead(db: Database, limit: int = 50) -> list[dict[str, Any]]:
    """Jobs that ran out of retries (the dead-letter state), newest first."""
    with db.transaction() as conn:
        rows = conn.execute(
            "SELECT id, kind, attempts, last_error, created_at FROM job "
            "WHERE status = 'dead' ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
    return [dict(row) for row in rows]


def requeue_dead(db: Database, actor: str, job_id: int | None = None) -> int:
    """Sends dead jobs (one, or all) back to the queue. Handlers are idempotent, so this is safe."""
    with db.transaction() as conn:
        cursor = conn.execute(
            "UPDATE job SET status = 'pending', attempts = 0, available_at = ?, locked_at = NULL "
            "WHERE status = 'dead' AND (? IS NULL OR id = ?)",
            (_now().isoformat(), job_id, job_id),
        )
        if cursor.rowcount:
            audit.record(
                conn,
                actor,
                "job.replayed",
                f"job:{job_id if job_id else 'all'}",
                f"count={cursor.rowcount}",
            )
        return cursor.rowcount
