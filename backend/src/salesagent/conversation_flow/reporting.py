"""Read-only reporting over recorded lead, conversation and order events."""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta
from statistics import median
from typing import Any, Literal, TypedDict

from salesagent import lead_core
from salesagent.persistence import DbConnection

Period = Literal["today", "7d", "30d"]
STAGES = ("new", "contacted", "interested", "waiting", "confirmed")


class TeamMember(TypedDict):
    name: str
    open_leads: int
    handovers: int
    orders: int
    order_value: int


def _metrics(events: list[tuple[str, datetime, float]]) -> dict[str, int | float | None]:
    totals: Counter[str] = Counter()
    responses = []
    for kind, _, value in events:
        if kind == "response":
            responses.append(value)
        else:
            totals[kind] += int(value)
    return {
        "new_leads": totals["new_leads"],
        "contacted": totals["contacted"],
        "orders": totals["orders"],
        "order_value": totals["order_value"],
        "conversion": (
            100 * totals["converted"] / totals["new_leads"] if totals["new_leads"] else None
        ),
        "response": median(responses) if responses else None,
    }


def team_overview(
    conn: DbConnection, now: datetime, period: Period, salespeople: list[str]
) -> dict[str, Any]:
    start = now.replace(hour=0, minute=0, second=0, microsecond=0).astimezone(UTC)
    now = now.astimezone(UTC)
    if period != "today":
        start = now - timedelta(days=7 if period == "7d" else 30)
    elapsed = now - start
    before = start - elapsed
    bounds = (before.isoformat(), now.isoformat())
    events: list[tuple[str, datetime, float]] = []
    journey: Counter[str] = Counter()
    sources: Counter[str] = Counter()
    people: dict[str, TeamMember] = {
        name: {"name": name, "open_leads": 0, "handovers": 0, "orders": 0, "order_value": 0}
        for name in salespeople
    }
    intake = conn.execute(
        """
        SELECT l.id, l.created_at, l.status, l.first_channel,
               EXISTS (SELECT 1 FROM sales_order o WHERE o.lead_id = l.id
                   AND o.status = 'confirmed' AND julianday(o.confirmed_at) <= julianday(?))
                   AS converted,
               (SELECT MIN(julianday(m.created_at)) FROM conversation c
                   JOIN message m ON m.conversation_id = c.id
                   WHERE c.lead_id = l.id AND m.direction = 'in') AS inbound,
               (SELECT MIN(julianday(m.created_at)) FROM conversation c
                   JOIN message m ON m.conversation_id = c.id
                   WHERE c.lead_id = l.id AND m.direction = 'out' AND m.purpose = 'reply'
                   AND m.status IN ('sent', 'delivered', 'read', 'spoken')
                   AND julianday(m.created_at) <= julianday(?)) AS reply
        FROM lead l WHERE julianday(l.created_at) >= julianday(?)
            AND julianday(l.created_at) <= julianday(?)
        """,
        (now.isoformat(), now.isoformat(), *bounds),
    )
    for row in intake:
        at = datetime.fromisoformat(row["created_at"])
        events.append(("new_leads", at, 1))
        if row["converted"]:
            events.append(("converted", at, 1))
        inbound, reply = row["inbound"], row["reply"]
        if inbound is not None and reply is not None and reply >= inbound:
            events.append(("response", at, round((reply - inbound) * 86400, 2)))
        if at >= start:
            journey[row["status"] if row["status"] in STAGES else "other"] += 1
            sources[row["first_channel"] or "Unknown"] += 1

    split: Counter[str] = Counter()
    contacted: set[tuple[bool, int]] = set()
    for row in conn.execute(
        "SELECT lead_id, to_status, changed_at, changed_by FROM lead_status_change "
        "WHERE from_status IS NOT NULL AND from_status <> to_status "
        "AND julianday(changed_at) >= julianday(?) AND julianday(changed_at) <= julianday(?) "
        "ORDER BY julianday(changed_at), id",
        bounds,
    ):
        at = datetime.fromisoformat(row["changed_at"])
        selected = at >= start
        if selected:
            split["agent" if row["changed_by"] == "agent" else "staff"] += 1
        key = (selected, row["lead_id"])
        if row["to_status"] == "contacted" and key not in contacted:
            contacted.add(key)
            events.append(("contacted", at, 1))

    for row in conn.execute(
        "SELECT o.confirmed_at, o.total, l.assigned_to FROM sales_order o "
        "JOIN lead l ON l.id = o.lead_id WHERE o.status = 'confirmed' "
        "AND julianday(o.confirmed_at) >= julianday(?) "
        "AND julianday(o.confirmed_at) <= julianday(?)",
        bounds,
    ):
        at = datetime.fromisoformat(row["confirmed_at"])
        events.extend((("orders", at, 1), ("order_value", at, row["total"])))
        if at >= start and (person := people.get(row["assigned_to"])) is not None:
            person["orders"] += 1
            person["order_value"] += row["total"]

    for row in conn.execute(
        "SELECT l.assigned_to, l.status, EXISTS (SELECT 1 FROM task t "
        "WHERE t.lead_id = l.id AND t.status = 'open') AS handover FROM lead l "
        "WHERE l.assigned_to IS NOT NULL"
    ):
        if (person := people.get(row["assigned_to"])) is not None:
            person["open_leads"] += int(row["status"] in lead_core.OPEN_STATUSES)
            person["handovers"] += row["handover"]

    current: list[tuple[str, datetime, float]] = []
    previous: list[tuple[str, datetime, float]] = []
    buckets: list[list[tuple[str, datetime, float]]] = [[] for _ in range(12)]
    for event in events:
        _, at, _ = event
        if at >= start:
            current.append(event)
            index = min(11, int(12 * (at - start) / elapsed)) if elapsed else 0
            buckets[index].append(event)
        else:
            previous.append(event)
    return {
        "start": start.isoformat(),
        "end": now.isoformat(),
        "metrics": _metrics(current),
        "previous": _metrics(previous),
        "trend": [_metrics(bucket) for bucket in buckets],
        "journey": {status: journey[status] for status in (*STAGES, "other")},
        "sources": [{"label": label, "count": n} for label, n in sources.most_common()],
        "status_changes": {"agent": split["agent"], "staff": split["staff"]},
        "team": sorted(people.values(), key=lambda row: (-row["orders"], row["name"])),
    }
