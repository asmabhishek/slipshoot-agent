"""Read views of leads for the portal: one list with filters, and one lead in detail.

Lives here rather than in ``lead_core`` because it joins conversations and orders.
Phone numbers are always masked; search may use digits from the full number.
"""

from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

from salesagent import handover_tasks, lead_core
from salesagent.persistence import DbConnection

UNASSIGNED = "__none__"
_CLOSED = ("confirmed", "rejected", "opted_out")


@dataclass(frozen=True)
class LeadFilter:
    statuses: tuple[str, ...] = ()
    source: str | None = None
    channel: str | None = None
    assigned: str | None = None
    created_from: date | None = None
    created_to: date | None = None
    search: str | None = None
    visible_to: str | None = None  # a salesperson's name; None means no restriction


_BASE = """
SELECT l.id, l.phone, l.name, l.profile_name, l.customer_id, l.status,
       l.status_changed_at, l.assigned_to,
       l.first_channel, l.source_type, l.created_at, c.id AS conversation_id, c.channel,
       m.body AS last_body, m.direction AS last_direction, m.created_at AS last_at,
       (SELECT MAX(created_at) FROM message WHERE conversation_id = c.id AND direction = 'in')
           AS last_inbound_at,
       (SELECT COUNT(*) FROM sales_order WHERE lead_id = l.id AND status = 'confirmed') AS orders,
       (SELECT COALESCE(SUM(total), 0) FROM sales_order
           WHERE lead_id = l.id AND status = 'confirmed') AS order_value
FROM lead l
LEFT JOIN conversation c ON c.lead_id = l.id
LEFT JOIN message m ON m.id = (SELECT MAX(id) FROM message WHERE conversation_id = c.id)
"""


# What a salesperson may see: their own leads, and customers nobody has yet who still need
# someone (an open lead, or a request for a person on any lead). Only fixed statuses are joined in.
_OPEN = ", ".join(f"'{s}'" for s in lead_core.OPEN_STATUSES)
VISIBLE_TO = f"""(l.assigned_to = ? OR (l.assigned_to IS NULL AND (
    l.status IN ({_OPEN})
    OR EXISTS (SELECT 1 FROM task t WHERE t.lead_id = l.id AND t.status = 'open'))))"""  # noqa: S608


def can_see_lead(conn: DbConnection, lead_id: int, visible_to: str | None) -> bool:
    if visible_to is None:
        return True
    row = conn.execute(
        f"SELECT 1 FROM lead l WHERE l.id = ? AND {VISIBLE_TO}",  # noqa: S608 - fixed SQL
        (lead_id, visible_to),
    ).fetchone()
    return row is not None


def _where(f: LeadFilter, with_status: bool) -> tuple[str, list[Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if f.visible_to is not None:
        clauses.append(VISIBLE_TO)
        params.append(f.visible_to)
    if with_status and f.statuses:
        clauses.append(f"l.status IN ({', '.join('?' for _ in f.statuses)})")
        params.extend(f.statuses)
    if f.source:
        clauses.append("l.first_channel = ?")
        params.append(f.source)
    if f.channel:
        clauses.append("c.channel = ?")
        params.append(f.channel)
    if f.assigned == UNASSIGNED:
        clauses.append("l.assigned_to IS NULL")
    elif f.assigned:
        clauses.append("l.assigned_to = ?")
        params.append(f.assigned)
    if f.created_from:
        clauses.append("l.created_at >= ?")
        params.append(f.created_from.isoformat())
    if f.created_to:  # inclusive: everything before the start of the next day
        clauses.append("l.created_at < ?")
        params.append((f.created_to + timedelta(days=1)).isoformat())
    text = (f.search or "").strip()
    if text:
        digits = lead_core.normalise_phone(text)
        like = f"%{text.lower()}%"
        search = "lower(COALESCE(l.name, '')) LIKE ? OR lower(COALESCE(l.profile_name, '')) LIKE ?"
        params.extend([like, like])
        if len(digits) >= 3:
            search += " OR l.phone LIKE ?"
            params.append(f"%{digits}%")
        clauses.append(f"({search})")
    return (" WHERE " + " AND ".join(clauses)) if clauses else "", params


def _row(row: sqlite3.Row) -> dict[str, Any]:
    status = row["status"]
    # A closed lead the customer has written to since: staff should look (it is not reopened).
    new_message = bool(
        status in _CLOSED
        and row["last_inbound_at"]
        and row["status_changed_at"]
        and row["last_inbound_at"] > row["status_changed_at"]
    )
    return {
        "id": row["id"],
        "customer_id": row["customer_id"],
        "name": row["name"] or row["profile_name"],
        "phone": lead_core.mask_phone(row["phone"]),
        "status": status,
        "status_label": lead_core.LABELS.get(status, status),
        "status_changed_at": row["status_changed_at"],
        "assigned_to": row["assigned_to"],
        "source": row["first_channel"],
        "source_detail": row["source_type"],
        "channel": row["channel"],
        "conversation_id": row["conversation_id"],
        "created_at": row["created_at"],
        "last_at": row["last_at"] or row["created_at"],
        "last_message": (row["last_body"] or "")[:80],
        "last_direction": row["last_direction"],
        "orders": row["orders"],
        "order_value": row["order_value"],
        "new_message": new_message,
    }


def list_leads(conn: DbConnection, f: LeadFilter, limit: int = 100) -> dict[str, Any]:
    """Matching leads, most recent activity first, with a count per status for the tabs.

    The counts apply every filter except status, so each tab shows what it would contain.
    """
    where, params = _where(f, with_status=True)
    rows = conn.execute(
        f"{_BASE}{where} ORDER BY COALESCE(m.id, 0) DESC, l.id DESC LIMIT ?",
        (*params, limit),
    ).fetchall()
    count_where, count_params = _where(f, with_status=False)
    counts = {s: 0 for s in lead_core.STATUSES}
    # Only fixed SQL and "?" placeholders are joined in; every value is a bound parameter.
    count_sql = (
        "SELECT l.status, COUNT(*) AS n FROM lead l LEFT JOIN conversation c ON c.lead_id = l.id"
    )
    for row in conn.execute(f"{count_sql}{count_where} GROUP BY l.status", count_params):
        counts[row["status"]] = row["n"]
    assignees = [
        r["assigned_to"]
        for r in conn.execute(
            "SELECT DISTINCT assigned_to FROM lead WHERE assigned_to IS NOT NULL "
            "ORDER BY assigned_to"
        )
    ]
    sources = [r["v"] for r in conn.execute("SELECT DISTINCT first_channel AS v FROM lead")]
    channels = [r["v"] for r in conn.execute("SELECT DISTINCT channel AS v FROM conversation")]
    return {
        "items": [_row(r) for r in rows],
        "counts": counts,
        "statuses": [{"id": s, "label": lead_core.LABELS[s]} for s in lead_core.STATUSES],
        "options": {
            "assignees": assignees,
            "sources": sorted(sources),
            "channels": sorted(channels),
        },
    }


def lead_detail(
    conn: DbConnection, lead_id: int, visible_to: str | None = None
) -> dict[str, Any] | None:
    """None when there is no such lead or ``visible_to`` may not see it."""
    row = conn.execute(f"{_BASE} WHERE l.id = ?", (lead_id,)).fetchone()
    if row is None or not can_see_lead(conn, lead_id, visible_to):
        return None
    detail = _row(row)
    detail["history"] = lead_core.status_history(conn, lead_id)
    detail["tasks"] = handover_tasks.open_tasks(conn, lead_id)
    customer_root_id = lead_core.customer_root_id(conn, int(row["customer_id"]))
    customer_leads = conn.execute(
        """
        WITH RECURSIVE customer_group(id) AS (
            SELECT ?
            UNION ALL
            SELECT c.id FROM customer c JOIN customer_group g ON c.merged_into = g.id
        )
        SELECT l.id, COALESCE(l.name, l.profile_name) AS name, l.phone, l.status,
               l.first_channel, l.created_at
        FROM lead l
        WHERE l.customer_id IN (SELECT id FROM customer_group) AND l.id != ?
        ORDER BY l.created_at DESC, l.id DESC
        LIMIT 20
        """,
        (customer_root_id, lead_id),
    ).fetchall()
    detail["customer_leads"] = [
        {
            "id": lead["id"],
            "name": lead["name"],
            "phone": lead_core.mask_phone(lead["phone"]),
            "status": lead["status"],
            "status_label": lead_core.LABELS[lead["status"]],
            "channel": lead["first_channel"],
            "created_at": lead["created_at"],
        }
        for lead in customer_leads
        if can_see_lead(conn, lead["id"], visible_to)
    ]
    # Merging and splitting customers is a manager's job.
    detail["customer_merges"] = (
        lead_core.list_customer_merges(conn, customer_root_id) if visible_to is None else []
    )
    return detail
