"""Customer identity matches and staff-reviewed customer merges."""

from __future__ import annotations

import sqlite3
from datetime import UTC, datetime
from typing import Any, Literal

from salesagent import audit
from salesagent.lead_core.leads import mask_phone

ReviewDecision = Literal["confirm", "separate"]


def _root_customer(conn: sqlite3.Connection, customer_id: int) -> int:
    current = customer_id
    seen: set[int] = set()
    while current not in seen:
        seen.add(current)
        row = conn.execute(
            "SELECT merged_into FROM customer WHERE id = ?", (current,)
        ).fetchone()
        if row is None:
            raise LookupError(f"No customer {customer_id}")
        if row["merged_into"] is None:
            return current
        current = int(row["merged_into"])
    raise ValueError("Customer merge cycle detected")


def customer_root_id(conn: sqlite3.Connection, customer_id: int) -> int:
    return _root_customer(conn, customer_id)


def list_identity_reviews(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    rows = conn.execute(
        """
        SELECT r.id, r.lead_id, r.identity_type, r.channel, r.normalized_value, r.created_at,
               l.customer_id AS incoming_customer_id, l.phone AS incoming_phone,
               COALESCE(l.name, l.profile_name) AS incoming_name, l.first_channel,
               r.candidate_customer_id,
               (SELECT COALESCE(c.name, c.profile_name) FROM lead c
                WHERE c.customer_id = r.candidate_customer_id
                ORDER BY c.id DESC LIMIT 1) AS candidate_name,
               (SELECT c.phone FROM lead c
                WHERE c.customer_id = r.candidate_customer_id
                ORDER BY c.id DESC LIMIT 1) AS candidate_phone,
               (SELECT c.first_channel FROM lead c
                WHERE c.customer_id = r.candidate_customer_id
                ORDER BY c.id DESC LIMIT 1) AS candidate_channel
        FROM identity_match_review r
        JOIN lead l ON l.id = r.lead_id
        WHERE r.status = 'pending'
        ORDER BY r.created_at, r.id
        """
    ).fetchall()
    return [
        {
            "id": row["id"],
            "lead_id": row["lead_id"],
            "identity_type": row["identity_type"],
            "channel": row["channel"],
            "matched_identity": mask_phone(str(row["normalized_value"]))
            if row["identity_type"] == "phone"
            else row["normalized_value"],
            "created_at": row["created_at"],
            "incoming": {
                "customer_id": row["incoming_customer_id"],
                "name": row["incoming_name"],
                "phone": mask_phone(row["incoming_phone"]),
                "channel": row["first_channel"],
            },
            "candidate": {
                "customer_id": row["candidate_customer_id"],
                "name": row["candidate_name"],
                "phone": mask_phone(row["candidate_phone"])
                if row["candidate_phone"]
                else None,
                "channel": row["candidate_channel"],
            },
        }
        for row in rows
    ]


def list_customer_merges(conn: sqlite3.Connection, customer_id: int) -> list[dict[str, Any]]:
    root_id = _root_customer(conn, customer_id)
    rows = conn.execute(
        """
        WITH RECURSIVE customer_group(id) AS (
            SELECT ?
            UNION ALL
            SELECT c.id FROM customer c JOIN customer_group g ON c.merged_into = g.id
        )
        SELECT id, source_customer_id, target_customer_id, merged_by, merged_at
        FROM customer_merge
        WHERE split_at IS NULL
          AND (source_customer_id IN (SELECT id FROM customer_group)
               OR target_customer_id IN (SELECT id FROM customer_group))
        ORDER BY id DESC
        """,
        (root_id,),
    ).fetchall()
    return [dict(row) for row in rows]


def decide_identity_review(
    conn: sqlite3.Connection,
    review_id: int,
    decision: ReviewDecision,
    by: str,
    now: datetime | None = None,
) -> dict[str, Any]:
    row = conn.execute(
        "SELECT r.*, l.customer_id AS incoming_customer_id FROM identity_match_review r "
        "JOIN lead l ON l.id = r.lead_id WHERE r.id = ?",
        (review_id,),
    ).fetchone()
    if row is None:
        raise LookupError(f"No identity review {review_id}")
    if row["status"] != "pending":
        raise ValueError("Identity review has already been decided")
    stamp = (now or datetime.now(UTC)).isoformat()
    if decision == "confirm":
        source_id = _root_customer(conn, int(row["incoming_customer_id"]))
        target_id = _root_customer(conn, int(row["candidate_customer_id"]))
        if source_id != target_id:
            conn.execute(
                "UPDATE customer SET merged_into = ?, updated_at = ? WHERE id = ?",
                (target_id, stamp, source_id),
            )
            cursor = conn.execute(
                "INSERT INTO customer_merge "
                "(source_customer_id, target_customer_id, review_id, merged_by, merged_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (source_id, target_id, review_id, by, stamp),
            )
            merge_id = int(cursor.lastrowid or 0)
        else:
            merge_id = None
        status = "confirmed"
        detail = f"confirmed match; merge:{merge_id}" if merge_id else "confirmed match"
    else:
        status = "separate"
        detail = "kept customers separate"
        merge_id = None
    conn.execute(
        "UPDATE identity_match_review SET status = ?, reviewed_at = ?, reviewed_by = ? "
        "WHERE id = ?",
        (status, stamp, by, review_id),
    )
    audit.record(conn, by, "identity.review", f"identity_review:{review_id}", detail)
    return {"id": review_id, "status": status, "merge_id": merge_id}


def split_customer_merge(
    conn: sqlite3.Connection,
    merge_id: int,
    by: str,
    now: datetime | None = None,
) -> None:
    row = conn.execute(
        "SELECT source_customer_id, target_customer_id FROM customer_merge "
        "WHERE id = ? AND split_at IS NULL",
        (merge_id,),
    ).fetchone()
    if row is None:
        raise LookupError(f"No active customer merge {merge_id}")
    source_id = int(row["source_customer_id"])
    current = conn.execute("SELECT merged_into FROM customer WHERE id = ?", (source_id,)).fetchone()
    if current is None or current["merged_into"] != row["target_customer_id"]:
        raise ValueError("Customer merge has changed and cannot be split safely")
    stamp = (now or datetime.now(UTC)).isoformat()
    conn.execute(
        "UPDATE customer SET merged_into = NULL, updated_at = ? WHERE id = ?",
        (stamp, source_id),
    )
    conn.execute(
        "UPDATE customer_merge SET split_by = ?, split_at = ? WHERE id = ?",
        (by, stamp, merge_id),
    )
    audit.record(
        conn, by, "identity.split", f"customer_merge:{merge_id}", f"restored customer:{source_id}"
    )
