from __future__ import annotations

import hashlib
import hmac
import json
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Literal

from salesagent import audit
from salesagent.observability import current_id
from salesagent.outbox_queue import enqueue

SCHEMA = """
CREATE TABLE IF NOT EXISTS raw_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    payload TEXT NOT NULL,
    received_at TEXT NOT NULL,
    UNIQUE (provider, idempotency_key)
);
CREATE TABLE IF NOT EXISTS quarantine (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    provider TEXT NOT NULL,
    reason TEXT NOT NULL,
    body_sha256 TEXT NOT NULL,
    body_size INTEGER NOT NULL,
    payload TEXT,
    received_at TEXT NOT NULL
);
"""

WHATSAPP = "whatsapp"
WHATSAPP_JOB = "whatsapp.event"


class MalformedEvent(Exception):
    """Internal: raised while splitting a payload, converted to a quarantine record."""


@dataclass(frozen=True)
class CaptureResult:
    accepted: int = 0
    duplicates: int = 0
    # None when authentic and well-formed; otherwise why the request was quarantined.
    rejected: Literal["invalid_signature", "malformed"] | None = None


def verify_signature(secret: str, body: bytes, header: str | None) -> bool:
    if not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.removeprefix("sha256="))


def _quarantine(conn: sqlite3.Connection, reason: str, body: bytes, keep_payload: bool) -> None:
    # Unauthenticated bodies are never stored: only a hash and size, for diagnosis.
    conn.execute(
        "INSERT INTO quarantine (provider, reason, body_sha256, body_size, payload, received_at) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (
            WHATSAPP,
            reason,
            hashlib.sha256(body).hexdigest(),
            len(body),
            body.decode("utf-8", "replace") if keep_payload else None,
            datetime.now(UTC).isoformat(),
        ),
    )


def _events(payload: Any) -> list[tuple[str, dict[str, Any]]]:
    """Splits a WhatsApp webhook into one (idempotency key, event) pair per message or status."""
    if not isinstance(payload, dict) or payload.get("object") != "whatsapp_business_account":
        raise MalformedEvent("Not a WhatsApp Business Account payload")
    found: list[tuple[str, dict[str, Any]]] = []
    for entry in payload.get("entry") or []:
        for change in (entry.get("changes") or []) if isinstance(entry, dict) else []:
            value = change.get("value") if isinstance(change, dict) else None
            if not isinstance(value, dict) or not isinstance(value.get("metadata"), dict):
                raise MalformedEvent("Change has no value or metadata")
            metadata = value["metadata"]
            contacts = value.get("contacts") or []
            for message in value.get("messages") or []:
                if not isinstance(message, dict) or not isinstance(message.get("id"), str):
                    raise MalformedEvent("Message has no id")
                event = {
                    "kind": "message",
                    "metadata": metadata,
                    "contacts": contacts,
                    "message": message,
                }
                found.append((message["id"], event))
            for status in value.get("statuses") or []:
                if not isinstance(status, dict) or not isinstance(status.get("id"), str):
                    raise MalformedEvent("Status has no id")
                key = f"{status['id']}:{status.get('status')}:{status.get('timestamp')}"
                found.append((key, {"kind": "status", "metadata": metadata, "status": status}))
    return found


def capture_whatsapp(
    conn: sqlite3.Connection, body: bytes, signature: str | None, app_secret: str
) -> CaptureResult:
    """Verifies, persists and enqueues. Rejected requests are quarantined, never raised, so the
    caller can commit the quarantine record and still answer with an error."""
    if not verify_signature(app_secret, body, signature):
        _quarantine(conn, "invalid_signature", body, keep_payload=False)
        return CaptureResult(rejected="invalid_signature")
    try:
        events = _events(json.loads(body))
    except (ValueError, AttributeError, TypeError, MalformedEvent) as exc:
        _quarantine(conn, f"malformed: {exc}", body, keep_payload=True)
        return CaptureResult(rejected="malformed")
    return _store(conn, events)


def _store(conn: sqlite3.Connection, events: list[tuple[str, dict[str, Any]]]) -> CaptureResult:
    """Persists events and enqueues one job per new event, in the caller's transaction."""
    accepted = 0
    for key, event in events:
        cursor = conn.execute(
            "INSERT OR IGNORE INTO raw_event (provider, idempotency_key, payload, received_at) "
            "VALUES (?, ?, ?, ?)",
            (WHATSAPP, key, json.dumps(event), datetime.now(UTC).isoformat()),
        )
        if cursor.rowcount == 1:
            accepted += 1
            payload = {"raw_event_id": cursor.lastrowid, "correlation_id": current_id()}
            enqueue(conn, WHATSAPP_JOB, f"{WHATSAPP}:{key}", payload)
    return CaptureResult(accepted=accepted, duplicates=len(events) - accepted)


def list_quarantine(conn: sqlite3.Connection, limit: int = 50) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT id, reason, body_size, received_at, payload IS NOT NULL AS has_body "
        "FROM quarantine ORDER BY id DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return [
        {
            "id": r["id"],
            "reason": r["reason"],
            "size": r["body_size"],
            "received_at": r["received_at"],
            "replayable": bool(r["has_body"]) and r["reason"].startswith("malformed"),
        }
        for r in rows
    ]


def replay_quarantined(conn: sqlite3.Connection, quarantine_id: int, actor: str) -> CaptureResult:
    """Re-parses an authentic but malformed event, e.g. after a parser fix.

    Events rejected for a bad signature were never stored, so they cannot be replayed.
    """
    row = conn.execute(
        "SELECT reason, payload FROM quarantine WHERE id = ?", (quarantine_id,)
    ).fetchone()
    if row is None:
        raise LookupError(f"quarantine {quarantine_id} not found")
    if row["payload"] is None or not row["reason"].startswith("malformed"):
        raise ValueError("Only an authentic but malformed event can be replayed")
    try:
        events = _events(json.loads(row["payload"]))
    except (ValueError, AttributeError, TypeError, MalformedEvent) as exc:
        raise ValueError(f"Still malformed: {exc}") from exc
    result = _store(conn, events)
    conn.execute(
        "UPDATE quarantine SET reason = ? WHERE id = ?",
        (f"replayed (was {row['reason']})", quarantine_id),
    )
    audit.record(
        conn,
        actor,
        "quarantine.replayed",
        f"quarantine:{quarantine_id}",
        f"accepted={result.accepted}",
    )
    return result


def get_raw_event(conn: sqlite3.Connection, raw_event_id: int) -> dict[str, Any]:
    row = conn.execute("SELECT payload FROM raw_event WHERE id = ?", (raw_event_id,)).fetchone()
    if row is None:
        raise LookupError(f"raw_event {raw_event_id} not found")
    event: dict[str, Any] = json.loads(row["payload"])
    return event
