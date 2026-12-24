"""Lead status: set by the agent as the conversation moves on, and changeable by sales staff.

Every change is kept in ``lead_status_change`` with who made it. The agent never reopens a
confirmed, rejected or opted-out lead (only opting back in reopens an opted-out one), so a decision
made by a person is not silently undone.
"""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from typing import Literal, get_args

from salesagent import audit
from salesagent.persistence import Migration

LeadStatus = Literal[
    "new",
    "contacted",
    "interested",
    "waiting",
    "confirmed",
    "rejected",
    "not_reachable",
    "opted_out",
]
STATUSES: tuple[str, ...] = get_args(LeadStatus)
OPEN_STATUSES = ("new", "contacted", "interested", "waiting", "not_reachable")
LABELS = {
    "new": "New",
    "contacted": "Contacted",
    "interested": "Interested",
    "waiting": "Waiting for customer",
    "confirmed": "Confirmed (order placed)",
    "rejected": "Rejected / lost",
    "not_reachable": "Not reachable",
    "opted_out": "Opted out",
}
MAX_NOTE = 500
MAX_ASSIGNEE = 80

MIGRATIONS = (
    Migration(
        2,
        "lead status, assignee, first channel and status history",
        """
ALTER TABLE lead ADD COLUMN status TEXT NOT NULL DEFAULT 'new';
ALTER TABLE lead ADD COLUMN status_changed_at TEXT;
ALTER TABLE lead ADD COLUMN assigned_to TEXT;
ALTER TABLE lead ADD COLUMN first_channel TEXT NOT NULL DEFAULT 'whatsapp';
CREATE INDEX IF NOT EXISTS lead_status_idx ON lead (status);
CREATE TABLE IF NOT EXISTS lead_status_change (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES lead (id),
    from_status TEXT,
    to_status TEXT NOT NULL,
    changed_by TEXT NOT NULL,
    note TEXT,
    changed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lead_status_change_lead_idx ON lead_status_change (lead_id, id);
""",
    ),
    Migration(
        3,
        "customer records, channel identities and multiple leads per customer",
        """
CREATE TABLE customer (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    merged_into INTEGER REFERENCES customer (id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
INSERT INTO customer (id, created_at, updated_at)
    SELECT id, created_at, updated_at FROM lead;
CREATE TABLE customer_identity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_id INTEGER NOT NULL REFERENCES customer (id),
    identity_type TEXT NOT NULL,
    channel TEXT NOT NULL,
    normalized_value TEXT NOT NULL,
    display_value TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE (identity_type, channel, normalized_value)
);
CREATE TABLE lead_v3 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT NOT NULL,
    profile_name TEXT,
    name TEXT,
    address TEXT,
    pincode TEXT,
    source_type TEXT,
    source_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new',
    status_changed_at TEXT,
    assigned_to TEXT,
    first_channel TEXT NOT NULL DEFAULT 'whatsapp',
    customer_id INTEGER NOT NULL REFERENCES customer (id)
);
INSERT INTO lead_v3 (
    id, phone, profile_name, name, address, pincode, source_type, source_id,
    created_at, updated_at, status, status_changed_at, assigned_to, first_channel, customer_id
)
SELECT
    id, phone, profile_name, name, address, pincode, source_type, source_id,
    created_at, updated_at, status, status_changed_at, assigned_to, first_channel, id
FROM lead;
DROP TABLE lead;
ALTER TABLE lead_v3 RENAME TO lead;
CREATE INDEX lead_status_idx ON lead (status);
CREATE INDEX lead_customer_idx ON lead (customer_id, id);
CREATE INDEX lead_phone_idx ON lead (phone);
INSERT INTO customer_identity (
    customer_id, identity_type, channel, normalized_value, display_value, created_at
)
SELECT id, 'phone', first_channel, phone, phone, created_at FROM lead;
CREATE TABLE identity_match_review (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES lead (id),
    candidate_customer_id INTEGER NOT NULL REFERENCES customer (id),
    identity_type TEXT NOT NULL,
    channel TEXT NOT NULL,
    normalized_value TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by TEXT,
    UNIQUE (lead_id, candidate_customer_id)
);
CREATE INDEX identity_match_review_status_idx
    ON identity_match_review (status, created_at);
CREATE TABLE customer_merge (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_customer_id INTEGER NOT NULL REFERENCES customer (id),
    target_customer_id INTEGER NOT NULL REFERENCES customer (id),
    review_id INTEGER NOT NULL REFERENCES identity_match_review (id),
    merged_by TEXT NOT NULL,
    merged_at TEXT NOT NULL,
    split_by TEXT,
    split_at TEXT
);
CREATE INDEX customer_merge_source_idx ON customer_merge (source_customer_id, split_at);
INSERT INTO identity_match_review (
    lead_id, candidate_customer_id, identity_type, channel, normalized_value, created_at
)
SELECT l.id, ci.customer_id, 'phone', l.first_channel, l.phone, l.created_at
FROM lead l
JOIN customer_identity ci
    ON ci.identity_type = 'phone'
    AND ci.normalized_value = l.phone
    AND ci.channel != l.first_channel
WHERE ci.customer_id != l.customer_id;
""",
    ),
)

AgentEvent = Literal["replied", "showed_interest", "order_confirmed", "opted_out", "opted_in",
                     "reminder_sent"]  # fmt: skip


def current_status(conn: sqlite3.Connection, lead_id: int) -> str:
    row = conn.execute("SELECT status FROM lead WHERE id = ?", (lead_id,)).fetchone()
    if row is None:
        raise LookupError(f"No lead {lead_id}")
    return str(row["status"])


def _next_for_agent(current: str, event: AgentEvent) -> str:
    if event == "opted_out":
        return "opted_out"
    if event == "opted_in":
        return "contacted" if current == "opted_out" else current
    if current in ("confirmed", "rejected", "opted_out"):
        return current  # closed: only a person, or the customer's consent, reopens it
    if event == "order_confirmed":
        return "confirmed"
    if event == "showed_interest":
        return "interested"
    if event == "reminder_sent":
        return "waiting" if current in ("contacted", "interested") else current
    # The customer wrote and got an answer.
    return "contacted" if current in ("new", "waiting", "not_reachable") else current


def _change(
    conn: sqlite3.Connection,
    lead_id: int,
    before: str,
    after: str,
    by: str,
    note: str | None,
    now: datetime,
) -> None:
    stamp = now.isoformat()
    conn.execute(
        "UPDATE lead SET status = ?, status_changed_at = ?, updated_at = ? WHERE id = ?",
        (after, stamp, stamp, lead_id),
    )
    conn.execute(
        "INSERT INTO lead_status_change (lead_id, from_status, to_status, changed_by, note, "
        "changed_at) VALUES (?, ?, ?, ?, ?, ?)",
        (lead_id, before, after, by, note, stamp),
    )


def agent_update(
    conn: sqlite3.Connection, lead_id: int, events: list[AgentEvent], now: datetime | None = None
) -> str:
    """Applies what happened in one agent turn. Returns the status afterwards."""
    before = current_status(conn, lead_id)
    after = before
    for event in events:
        after = _next_for_agent(after, event)
    if after != before:
        _change(conn, lead_id, before, after, "agent", None, now or datetime.now(UTC))
    return after


def staff_update(
    conn: sqlite3.Connection,
    lead_id: int,
    status: str,
    by: str,
    note: str | None = None,
    now: datetime | None = None,
) -> str:
    """A person sets the status. Any status may be chosen; the change is audited."""
    if status not in STATUSES:
        raise ValueError(f"Unknown status {status!r}")
    note = (note or "").strip()[:MAX_NOTE] or None
    before = current_status(conn, lead_id)
    if status == before and note is None:
        return before
    _change(conn, lead_id, before, status, by, note, now or datetime.now(UTC))
    audit.record(conn, by, "lead.status", f"lead:{lead_id}", f"{before} -> {status}")
    return status


def assign(conn: sqlite3.Connection, lead_id: int, assignee: str | None, by: str) -> str | None:
    current_status(conn, lead_id)  # raises LookupError for an unknown lead
    name = (assignee or "").strip()[:MAX_ASSIGNEE] or None
    conn.execute(
        "UPDATE lead SET assigned_to = ?, updated_at = ? WHERE id = ?",
        (name, datetime.now(UTC).isoformat(), lead_id),
    )
    audit.record(conn, by, "lead.assign", f"lead:{lead_id}", name or "unassigned")
    return name


def status_history(conn: sqlite3.Connection, lead_id: int) -> list[dict[str, str | None]]:
    rows = conn.execute(
        "SELECT from_status, to_status, changed_by, note, changed_at FROM lead_status_change "
        "WHERE lead_id = ? ORDER BY id DESC",
        (lead_id,),
    ).fetchall()
    return [dict(r) for r in rows]
