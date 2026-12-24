"""A salesperson's working view: what to do now, who is approaching, what the agent did meanwhile.

Everything is derived from records the agent already keeps, so each line can be traced to a lead.
"""

from __future__ import annotations

import sqlite3
from collections import Counter
from datetime import datetime, timedelta
from typing import Any

from salesagent import lead_core
from salesagent.conversation_flow.leads import VISIBLE_TO
from salesagent.conversation_flow.reporting import STAGES
from salesagent.persistence import DbConnection

# A reply normally takes seconds. After this long, somebody should look.
UNANSWERED_AFTER = timedelta(minutes=2)
QUIET_AFTER = timedelta(hours=24)
MAX_ROWS = 50  # per section; the totals count everything

# Most urgent first.
_PRIORITY = {"handover": 0, "undelivered": 1, "unanswered": 1, "no_answer": 2, "quiet": 3}

_LEADS = """
SELECT l.id, l.phone, COALESCE(l.name, l.profile_name) AS name, l.status, l.assigned_to,
       l.first_channel, l.created_at, l.status_changed_at,
       t.id AS task_id, t.reason AS task_reason, t.created_at AS task_at,
       m.body AS last_body, m.direction AS last_direction, m.purpose AS last_purpose,
       m.status AS last_status, m.error AS last_error,
       m.created_at AS last_at,
       (SELECT channel FROM conversation WHERE id = m.conversation_id) AS last_channel,
       (SELECT x.body FROM message x JOIN conversation c ON c.id = x.conversation_id
           WHERE c.lead_id = l.id AND x.direction = 'in' ORDER BY x.id DESC LIMIT 1) AS inquiry,
       (SELECT MAX(changed_at) FROM lead_status_change
           WHERE lead_id = l.id AND changed_by != 'agent') AS staff_at,
       (SELECT owner FROM conversation WHERE lead_id = l.id LIMIT 1) AS owner,
       (SELECT owner_staff FROM conversation WHERE lead_id = l.id LIMIT 1) AS owner_staff
FROM lead l
LEFT JOIN message m ON m.id = (
    SELECT MAX(x.id) FROM message x JOIN conversation c ON c.id = x.conversation_id
    WHERE c.lead_id = l.id)
LEFT JOIN task t ON t.id = (SELECT MIN(id) FROM task WHERE lead_id = l.id AND status = 'open')
"""


def _need(row: sqlite3.Row, now: datetime) -> dict[str, Any] | None:
    """The one most urgent reason a person should act on this lead, or None.

    A status change or note by staff counts as acting: it settles what the customer had said so
    far, and rests a quiet lead for a day.
    """
    if row["task_id"] is not None:
        return {
            "kind": "handover",
            "detail": row["task_reason"],
            "since": row["task_at"],
            "task_id": row["task_id"],
        }
    if row["last_at"] is None or row["status"] == "opted_out":
        return None
    handled = row["staff_at"]
    silence = now - datetime.fromisoformat(row["last_at"])

    def need(kind: str, detail: str | None = None, since: str | None = None) -> dict[str, Any]:
        return {"kind": kind, "detail": detail, "since": since or row["last_at"], "task_id": None}

    if not (handled and handled > row["last_at"]):
        if row["last_direction"] == "in" and silence > UNANSWERED_AFTER:
            return need("unanswered")
        if row["last_purpose"] in ("reply", "staff") and row["last_status"] in ("failed", "denied"):
            return need("undelivered", row["last_error"])
    if handled and now - datetime.fromisoformat(handled) < QUIET_AFTER:
        return None
    if row["status"] == "waiting":
        return need("no_answer", since=row["status_changed_at"])
    if row["status"] == "interested" and silence > QUIET_AFTER:
        return need("quiet")
    return None


def _activity(
    conn: DbConnection, lead_ids: list[int], since: datetime
) -> dict[int, dict[str, Any]]:
    """What happened on each lead after ``since``. Leads with nothing new are left out."""
    wanted = set(lead_ids)
    found: dict[int, dict[str, Any]] = {}

    def of(lead_id: int, at: str) -> dict[str, Any]:
        entry = found.setdefault(
            lead_id,
            {
                "customer_messages": 0,
                "agent_replies": 0,
                "staff_replies": 0,
                "reminders": 0,
                "status_from": None,
                "status_to": None,
                "orders": 0,
                "order_value": 0,
                "asked_for_person": False,
                "last_at": at,
            },
        )
        entry["last_at"] = max(entry["last_at"], at)
        return entry

    after = (since.isoformat(timespec="microseconds"),)
    for row in conn.execute(
        "SELECT c.lead_id, m.direction, m.purpose, COUNT(*) AS n, MAX(m.created_at) AS at "
        "FROM message m JOIN conversation c ON c.id = m.conversation_id "
        "WHERE m.created_at > ? AND (m.direction = 'in' "
        "OR m.status IN ('sent', 'delivered', 'read', 'spoken')) "
        "GROUP BY c.lead_id, m.direction, m.purpose",
        after,
    ):
        if row["lead_id"] in wanted:
            key = (
                "customer_messages"
                if row["direction"] == "in"
                else "reminders"
                if row["purpose"] == "followup"
                else "staff_replies"
                if row["purpose"] == "staff"
                else "agent_replies"
            )
            of(row["lead_id"], row["at"])[key] += row["n"]
    for row in conn.execute(
        "SELECT lead_id, from_status, to_status, changed_at FROM lead_status_change "
        "WHERE changed_by = 'agent' AND changed_at > ? ORDER BY id",
        after,
    ):
        if row["lead_id"] in wanted:
            entry = of(row["lead_id"], row["changed_at"])
            entry["status_from"] = entry["status_from"] or lead_core.LABELS.get(row["from_status"])
            entry["status_to"] = lead_core.LABELS.get(row["to_status"])
    for row in conn.execute(
        "SELECT lead_id, COUNT(*) AS n, SUM(total) AS value, MAX(confirmed_at) AS at "
        "FROM sales_order WHERE status = 'confirmed' AND confirmed_at > ? GROUP BY lead_id",
        after,
    ):
        if row["lead_id"] in wanted:
            entry = of(row["lead_id"], row["at"])
            entry["orders"], entry["order_value"] = row["n"], row["value"] or 0
    for row in conn.execute("SELECT lead_id, created_at FROM task WHERE created_at > ?", after):
        if row["lead_id"] in wanted:
            of(row["lead_id"], row["created_at"])["asked_for_person"] = True
    return found


def workday(
    conn: DbConnection, visible_to: str | None, since: datetime, now: datetime
) -> dict[str, Any]:
    """``visible_to`` limits the view to one salesperson's leads plus customers nobody has yet."""
    where, params = (f" WHERE {VISIBLE_TO}", (visible_to,)) if visible_to else ("", ())
    rows = conn.execute(f"{_LEADS}{where}", params).fetchall()

    def summary(row: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": row["id"],
            "name": row["name"],
            "phone": lead_core.mask_phone(row["phone"]),
            "status": row["status"],
            "status_label": lead_core.LABELS.get(row["status"], row["status"]),
            "assigned_to": row["assigned_to"],
            "source": row["first_channel"],
            "last_channel": row["last_channel"],
            "created_at": row["created_at"],
            "last_at": row["last_at"] or row["created_at"],
            "last_message": (row["last_body"] or "")[:80],
            "inquiry": (row["inquiry"] or "")[:120],
            "last_direction": row["last_direction"],
            "owner": row["owner"] or "agent",
            "owner_staff": row["owner_staff"],
            "is_new": datetime.fromisoformat(row["created_at"]) > since,
            "need": _need(row, now),
        }

    leads = {row["id"]: summary(row) for row in rows}

    def urgency(lead: dict[str, Any]) -> tuple[int, str]:
        need = lead["need"]
        return (_PRIORITY[need["kind"]], need["since"]) if need else (len(_PRIORITY), "")

    taken = [lead for lead in leads.values() if lead["assigned_to"] and lead["need"]]
    approaching = [
        lead
        for lead in leads.values()
        if not lead["assigned_to"] and (lead["status"] in lead_core.OPEN_STATUSES or lead["need"])
    ]
    approaching.sort(key=lambda lead: str(lead["last_at"]), reverse=True)
    approaching.sort(key=lambda lead: 0 if (lead["need"] or {}).get("kind") == "handover" else 1)

    activity = _activity(conn, list(leads), since)
    recent = sorted(activity.items(), key=lambda item: str(item[1]["last_at"]), reverse=True)
    totals = {
        key: sum(int(entry[key]) for entry in activity.values())
        for key in (
            "customer_messages",
            "agent_replies",
            "staff_replies",
            "reminders",
            "orders",
            "order_value",
        )  # fmt: skip
    }
    view = {
        "todo": sorted(taken, key=urgency)[:MAX_ROWS],
        "todo_total": len(taken),
        "approaching": approaching[:MAX_ROWS],
        "approaching_total": len(approaching),
        "activity": [{"lead": leads[i], **entry} for i, entry in recent[:MAX_ROWS]],
        "totals": {
            **totals,
            "leads": len(activity),
            "new_customers": sum(1 for lead in leads.values() if lead["is_new"]),
        },
        "open_leads": sum(
            1
            for lead in leads.values()
            if lead["assigned_to"] and lead["status"] in lead_core.OPEN_STATUSES
        ),
    }
    if visible_to:
        own = [lead for lead in leads.values() if lead["assigned_to"] == visible_to]
        stages = Counter(lead["status"] for lead in own)
        month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        sales = conn.execute(
            "SELECT COUNT(CASE WHEN julianday(o.confirmed_at) >= julianday(?) THEN 1 END) "
            "AS orders_7d, COALESCE(SUM(CASE WHEN julianday(o.confirmed_at) >= julianday(?) "
            "THEN o.total END), 0) AS month_value FROM sales_order o "
            "JOIN lead l ON l.id = o.lead_id WHERE o.status = 'confirmed' AND l.assigned_to = ? "
            "AND julianday(o.confirmed_at) <= julianday(?)",
            ((now - timedelta(days=7)).isoformat(), month.isoformat(), visible_to, now.isoformat()),
        ).fetchone()
        view["personal"] = {
            **dict(sales),
            "pipeline": {status: stages[status] for status in STAGES},
            "recent": sorted(
                (lead for lead in own if lead["last_channel"]),
                key=lambda lead: datetime.fromisoformat(lead["last_at"]),
                reverse=True,
            )[:5],
            "customers_wrote": sum(
                bool(activity.get(lead["id"], {}).get("customer_messages")) for lead in own
            ),
        }
    return view
