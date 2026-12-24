from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from salesagent.lead_core.validation import (
    contains_abuse,
    plausible_address,
    valid_indian_pincode,
)
from salesagent.persistence import DbConnection

SCHEMA = """
CREATE TABLE IF NOT EXISTS lead (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    phone TEXT NOT NULL UNIQUE,
    profile_name TEXT,
    name TEXT,
    address TEXT,
    pincode TEXT,
    source_type TEXT,
    source_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


@dataclass(frozen=True)
class Lead:
    id: int
    phone: str
    customer_id: int
    profile_name: str | None
    name: str | None
    address: str | None
    pincode: str | None
    source_type: str | None
    source_id: str | None

    @property
    def details_complete(self) -> bool:
        return bool(
            self.name
            and not contains_abuse(self.name)
            and valid_indian_pincode(self.pincode)
            and plausible_address(self.address, self.pincode)
        )


def _lead(row: sqlite3.Row) -> Lead:
    return Lead(
        id=row["id"],
        phone=row["phone"],
        customer_id=row["customer_id"],
        profile_name=row["profile_name"],
        name=row["name"],
        address=row["address"],
        pincode=row["pincode"],
        source_type=row["source_type"],
        source_id=row["source_id"],
    )


def normalise_phone(value: str) -> str:
    return "".join(ch for ch in value if ch.isdigit())


def mask_phone(phone: str) -> str:
    """For screens and lists: hides all but the last four digits."""
    return f"******{phone[-4:]}"


def upsert_whatsapp_lead(
    conn: DbConnection,
    phone: str,
    profile_name: str | None,
    referral: dict[str, Any] | None,
    channel: str = "whatsapp",
) -> tuple[Lead, bool]:
    """Continue an open lead for this channel identity, or create a new lead for a new enquiry."""
    phone = normalise_phone(phone)
    now = datetime.now(UTC).isoformat()
    source_type = str(referral["source_type"]) if referral and referral.get("source_type") else None
    source_id = str(referral["source_id"]) if referral and referral.get("source_id") else None
    identity = conn.execute(
        "SELECT customer_id FROM customer_identity WHERE identity_type = 'phone' "
        "AND channel = ? AND normalized_value = ?",
        (channel, phone),
    ).fetchone()
    new_identity = identity is None
    if new_identity:
        customer = conn.execute(
            "INSERT INTO customer (created_at, updated_at) VALUES (?, ?)", (now, now)
        )
        customer_id = int(customer.lastrowid or 0)
        conn.execute(
            "INSERT INTO customer_identity (customer_id, identity_type, channel, "
            "normalized_value, display_value, created_at) VALUES (?, 'phone', ?, ?, ?, ?)",
            (customer_id, channel, phone, phone, now),
        )
    else:
        customer_id = int(identity["customer_id"])

    active = conn.execute(
        "SELECT * FROM lead WHERE customer_id = ? AND first_channel = ? "
        "AND status IN ('new', 'contacted', 'interested', 'waiting', 'not_reachable') "
        "ORDER BY id DESC LIMIT 1",
        (customer_id, channel),
    ).fetchone()
    if active is not None:
        if source_type:
            conn.execute(
                "UPDATE lead SET source_type = ?, source_id = ? "
                "WHERE id = ? AND source_type IS NULL",
                (source_type, source_id, active["id"]),
            )
        lead = conn.execute("SELECT * FROM lead WHERE id = ?", (active["id"],)).fetchone()
        return _lead(lead), False

    cursor = conn.execute(
        "INSERT INTO lead (phone, profile_name, source_type, source_id, first_channel, "
        "customer_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (phone, profile_name, source_type, source_id, channel, customer_id, now, now),
    )
    lead_id = int(cursor.lastrowid or 0)
    if new_identity:
        from salesagent.lead_core.identity import customer_root_id

        candidates = conn.execute(
            "SELECT DISTINCT customer_id FROM customer_identity WHERE identity_type = 'phone' "
            "AND normalized_value = ? AND customer_id != ?",
            (phone, customer_id),
        ).fetchall()
        candidate_ids = {
            customer_root_id(conn, int(candidate["customer_id"])) for candidate in candidates
        }
        for candidate_id in sorted(candidate_ids):
            conn.execute(
                "INSERT OR IGNORE INTO identity_match_review "
                "(lead_id, candidate_customer_id, identity_type, channel, normalized_value, "
                "created_at) VALUES (?, ?, 'phone', ?, ?, ?)",
                (lead_id, candidate_id, channel, phone, now),
            )
    return _lead(conn.execute("SELECT * FROM lead WHERE id = ?", (lead_id,)).fetchone()), True


def get_lead(conn: DbConnection, lead_id: int) -> Lead:
    return _lead(conn.execute("SELECT * FROM lead WHERE id = ?", (lead_id,)).fetchone())


def update_details(
    conn: DbConnection,
    lead_id: int,
    name: str | None = None,
    address: str | None = None,
    pincode: str | None = None,
) -> None:
    conn.execute(
        "UPDATE lead SET name = COALESCE(?, name), address = COALESCE(?, address), "
        "pincode = COALESCE(?, CASE WHEN ? IS NULL THEN pincode END), "
        "updated_at = ? WHERE id = ?",
        (name, address, pincode, address, datetime.now(UTC).isoformat(), lead_id),
    )
