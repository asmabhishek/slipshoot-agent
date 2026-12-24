"""Consent evidence (FR-CON-1): what permission exists for whom, for which purpose, and why.

An append-only history. The do-not-contact list in ``suppression.py`` is what is *enforced*; this
is the evidence behind it. An enquiry is evidence for answering that enquiry, nothing broader.
"""

from __future__ import annotations

from datetime import datetime

from salesagent.persistence import DbConnection

CONSENT_SCHEMA = """
CREATE TABLE IF NOT EXISTS consent_event (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient TEXT NOT NULL,
    channel TEXT NOT NULL,
    purpose TEXT NOT NULL,
    status TEXT NOT NULL,
    source TEXT NOT NULL,
    evidence TEXT NOT NULL,
    at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS consent_recipient ON consent_event (recipient, purpose, id);
"""

SERVICE = "service"  # answering a message the customer just sent
ORDER_REMINDER = "order_reminder"  # reminding them about an order they started


def _digits(phone: str) -> str:
    return "".join(ch for ch in phone if ch.isdigit())


def record_consent(
    conn: DbConnection,
    phone: str,
    channel: str,
    purpose: str,
    status: str,
    source: str,
    evidence: str,
    at: datetime,
) -> None:
    """status is 'granted' or 'withdrawn'. ``evidence`` is a pointer (e.g. a message id), never
    message text."""
    conn.execute(
        "INSERT INTO consent_event (recipient, channel, purpose, status, source, evidence, at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?)",
        (_digits(phone), channel, purpose, status, source, evidence[:200], at.isoformat()),
    )


def current_consent(conn: DbConnection, phone: str, purpose: str) -> str | None:
    row = conn.execute(
        "SELECT status FROM consent_event WHERE recipient = ? AND purpose = ? "
        "ORDER BY id DESC LIMIT 1",
        (_digits(phone), purpose),
    ).fetchone()
    return str(row["status"]) if row else None


def consent_history(conn: DbConnection, phone: str) -> list[dict[str, str]]:
    rows = conn.execute(
        "SELECT channel, purpose, status, source, evidence, at FROM consent_event "
        "WHERE recipient = ? ORDER BY id",
        (_digits(phone),),
    ).fetchall()
    return [dict(row) for row in rows]
