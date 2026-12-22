from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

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
    profile_name: str | None
    name: str | None
    address: str | None
    pincode: str | None
    source_type: str | None
    source_id: str | None

    @property
    def details_complete(self) -> bool:
        return bool(self.name and self.address and self.pincode)


def _lead(row: sqlite3.Row) -> Lead:
    return Lead(
        id=row["id"],
        phone=row["phone"],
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
    conn: sqlite3.Connection,
    phone: str,
    profile_name: str | None,
    referral: dict[str, Any] | None,
    channel: str = "whatsapp",
) -> tuple[Lead, bool]:
    """One lead per normalised phone number. Acquisition source and first channel are kept from
    first touch."""
    phone = normalise_phone(phone)
    now = datetime.now(UTC).isoformat()
    source_type = str(referral["source_type"]) if referral and referral.get("source_type") else None
    source_id = str(referral["source_id"]) if referral and referral.get("source_id") else None
    cursor = conn.execute(
        "INSERT OR IGNORE INTO lead (phone, profile_name, source_type, source_id, first_channel, "
        "created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (phone, profile_name, source_type, source_id, channel, now, now),
    )
    created = cursor.rowcount == 1
    if not created and source_type:
        conn.execute(
            "UPDATE lead SET source_type = ?, source_id = ? "
            "WHERE phone = ? AND source_type IS NULL",
            (source_type, source_id, phone),
        )
    return _lead(conn.execute("SELECT * FROM lead WHERE phone = ?", (phone,)).fetchone()), created


def get_lead(conn: sqlite3.Connection, lead_id: int) -> Lead:
    return _lead(conn.execute("SELECT * FROM lead WHERE id = ?", (lead_id,)).fetchone())


def update_details(
    conn: sqlite3.Connection,
    lead_id: int,
    name: str | None = None,
    address: str | None = None,
    pincode: str | None = None,
) -> None:
    conn.execute(
        "UPDATE lead SET name = COALESCE(?, name), address = COALESCE(?, address), "
        "pincode = COALESCE(?, pincode), updated_at = ? WHERE id = ?",
        (name, address, pincode, datetime.now(UTC).isoformat(), lead_id),
    )
