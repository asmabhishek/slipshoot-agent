"""The do-not-contact list. Proactive messages (follow-ups) never go to a suppressed recipient.

Replies to a message the customer just sent are not proactive and still go out. Phone numbers are
stored as normalised digits for now; hashing them is a data-protection decision (FND-SEC-4).
"""

from __future__ import annotations

from datetime import UTC, datetime

from salesagent import audit
from salesagent.contact_policy.consent import ORDER_REMINDER, record_consent
from salesagent.persistence import DbConnection

SUPPRESSION_SCHEMA = """
CREATE TABLE IF NOT EXISTS suppression (
    recipient TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL,
    lifted_at TEXT
);
CREATE TABLE IF NOT EXISTS contact_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient TEXT NOT NULL,
    purpose TEXT NOT NULL,
    at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS contact_log_recipient ON contact_log (recipient, purpose, at);
"""


def _digits(phone: str) -> str:
    return "".join(ch for ch in phone if ch.isdigit())


def suppress(conn: DbConnection, phone: str, source: str, reason: str, actor: str) -> None:
    """Adds the recipient to the do-not-contact list and records the withdrawal as evidence."""
    now = datetime.now(UTC)
    conn.execute(
        "INSERT INTO suppression (recipient, source, reason, created_at, lifted_at) "
        "VALUES (?, ?, ?, ?, NULL) ON CONFLICT (recipient) DO UPDATE SET source = excluded.source, "
        "reason = excluded.reason, created_at = excluded.created_at, lifted_at = NULL",
        (_digits(phone), source, reason, now.isoformat()),
    )
    record_consent(conn, phone, "whatsapp", ORDER_REMINDER, "withdrawn", source, reason, now)
    audit.record(conn, actor, "suppression.added", f"phone:******{_digits(phone)[-4:]}", reason)


def lift(conn: DbConnection, phone: str, actor: str) -> bool:
    now = datetime.now(UTC)
    cursor = conn.execute(
        "UPDATE suppression SET lifted_at = ? WHERE recipient = ? AND lifted_at IS NULL",
        (now.isoformat(), _digits(phone)),
    )
    if cursor.rowcount:
        record_consent(
            conn, phone, "whatsapp", ORDER_REMINDER, "granted", "customer_message", "START", now
        )
        audit.record(conn, actor, "suppression.lifted", f"phone:******{_digits(phone)[-4:]}")
    return cursor.rowcount > 0


def is_suppressed(conn: DbConnection, phone: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM suppression WHERE recipient = ? AND lifted_at IS NULL", (_digits(phone),)
    ).fetchone()
    return row is not None


def record_contact(conn: DbConnection, phone: str, purpose: str, at: datetime) -> None:
    """Notes a message that was actually sent. Frequency caps count these, not approvals, so a
    provider hiccup followed by a retry never uses up the allowance."""
    conn.execute(
        "INSERT INTO contact_log (recipient, purpose, at) VALUES (?, ?, ?)",
        (_digits(phone), purpose, at.isoformat()),
    )


def contacts_since(conn: DbConnection, phone: str, purpose: str, since: datetime) -> int:
    row = conn.execute(
        "SELECT COUNT(*) AS n FROM contact_log WHERE recipient = ? AND purpose = ? AND at >= ?",
        (_digits(phone), purpose, since.isoformat()),
    ).fetchone()
    return int(row["n"])
