"""Who answers the customer: the agent, or the salesperson who took the chat over.

A chat's ``owner`` is ``agent`` (the default), ``pending`` (the customer asked for a person and
nobody has taken it yet) or ``staff`` (a salesperson took it over). The agent steps in for a
salesperson who is in a meeting, outside working hours, or silent for too long, and steps back
by itself once they are available again. It never needs a hand back to cover; a hand back only
makes the agent the owner again.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal

from salesagent import handover_tasks, staff_accounts
from salesagent.llm_gateway import Speaker
from salesagent.persistence import DbConnection

STAFF_IDLE = "staff_idle"

Owner = Literal["agent", "pending", "staff"]
# normal: the agent sells as usual. hold: answers questions only, a person is on the way.
# cover: the agent stands in for the salesperson. silent: the salesperson answers; we wait.
Kind = Literal["normal", "hold", "cover", "silent"]
CoverReason = Literal["meeting", "off_hours", "idle", "handover_late"]

MIGRATION_SQL = """
ALTER TABLE conversation ADD COLUMN owner TEXT NOT NULL DEFAULT 'agent';
ALTER TABLE conversation ADD COLUMN owner_staff TEXT;
ALTER TABLE conversation ADD COLUMN owner_since TEXT;
ALTER TABLE conversation ADD COLUMN notice_at TEXT;
ALTER TABLE conversation ADD COLUMN notice_reason TEXT;
ALTER TABLE message ADD COLUMN author TEXT;
"""

HISTORY_TURNS = 10
HISTORY_CHARS = 300


@dataclass(frozen=True)
class HandoverConfig:
    # How long a customer who asked for a person gets holding replies before the agent sells again.
    wait: timedelta = timedelta(minutes=15)
    # How long an available salesperson may leave a customer unanswered before the agent steps in.
    idle: timedelta = timedelta(minutes=15)
    timezone: str = "Asia/Kolkata"
    # Automatic handover routing tiers: available sales staff first, then managers, else agent.
    # Used only until the first staff account exists; afterwards the active accounts decide.
    sales_staff: tuple[str, ...] = ()
    managers: tuple[str, ...] = ()


def roster(conn: DbConnection, config: HandoverConfig) -> staff_accounts.Roster:
    """Who handover routing may choose: the active Sales and Manager accounts (FR-AGT-4c)."""
    accounts = staff_accounts.roster(conn)
    if accounts is not None:
        return accounts
    return staff_accounts.Roster(sales=config.sales_staff, managers=config.managers)


def _pick_available(
    conn: DbConnection,
    candidates: tuple[str, ...],
    timezone: str,
    now: datetime,
    preferred: str | None = None,
) -> str | None:
    """Pick an available staff member from ``candidates``, preferring ``preferred`` if available,
    otherwise choosing the person with the fewest active staff-owned conversations."""
    if (
        preferred
        and preferred in candidates
        and handover_tasks.get_presence(conn, preferred, timezone).availability(now).available
    ):
        return preferred
    available = [
        name
        for name in candidates
        if handover_tasks.get_presence(conn, name, timezone).availability(now).available
    ]
    if not available:
        return None
    counts = {
        row["owner_staff"]: int(row["n"])
        for row in conn.execute(
            "SELECT owner_staff, COUNT(*) AS n FROM conversation "
            "WHERE owner = 'staff' AND owner_staff IS NOT NULL GROUP BY owner_staff"
        ).fetchall()
    }
    return min(available, key=lambda name: counts.get(name, 0))


def route_handover(
    conn: DbConnection,
    lead_id: int,
    config: HandoverConfig,
    now: datetime,
) -> tuple[str | None, Literal["sales", "manager"] | None]:
    """Automatic handover routing hierarchy:
    1. Available salesperson (keeping the lead's current assignee when available).
    2. Available manager (when no salesperson is available).
    3. ``(None, None)`` so the conversation stays with / returns to the AI agent.
    """
    row = conn.execute("SELECT assigned_to FROM lead WHERE id = ?", (lead_id,)).fetchone()
    assigned = str(row["assigned_to"]) if row and row["assigned_to"] else None
    team = roster(conn, config)
    sales = _pick_available(conn, team.sales, config.timezone, now, preferred=assigned)
    if sales:
        return sales, "sales"
    manager = _pick_available(conn, team.managers, config.timezone, now)
    if manager:
        return manager, "manager"
    return None, None


def escalate_to_manager(
    conn: DbConnection,
    current_staff: str,
    config: HandoverConfig,
    now: datetime,
) -> str | None:
    """When a salesperson is unavailable or idle, escalate to an available manager if one exists."""
    team = roster(conn, config)
    if current_staff not in team.sales:
        return None
    return _pick_available(conn, team.managers, config.timezone, now)


@dataclass(frozen=True)
class Mode:
    kind: Kind
    # Set when the customer should be told, once, why the agent is answering.
    notice: CoverReason | None = None
    staff: str | None = None
    back: datetime | None = None  # when the salesperson is expected back
    wait_until: datetime | None = None  # silent: when to check again


@dataclass(frozen=True)
class Ownership:
    owner: Owner
    staff: str | None
    since: datetime | None
    notice_at: datetime | None
    notice_reason: str | None
    last_staff_at: datetime | None

    def episode_start(self) -> datetime | None:
        """Start of the current stretch of ownership: a take over or the last staff message."""
        moments = [m for m in (self.since, self.last_staff_at) if m is not None]
        return max(moments) if moments else None

    def noticed(self, reason: str | None = None) -> bool:
        """True if the customer was already told, in this stretch, why the agent is answering.
        With ``reason``, only a notice for that same reason counts."""
        start = self.episode_start()
        told = self.notice_at is not None and (start is None or self.notice_at >= start)
        return told and (reason is None or self.notice_reason == reason)


def _dt(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


def load(conn: DbConnection, conversation_id: int) -> Ownership:
    row = conn.execute(
        "SELECT owner, owner_staff, owner_since, notice_at, notice_reason, "
        "(SELECT MAX(created_at) FROM message WHERE conversation_id = c.id "
        " AND purpose = 'staff') AS last_staff "
        "FROM conversation c WHERE id = ?",
        (conversation_id,),
    ).fetchone()
    return Ownership(
        row["owner"],
        row["owner_staff"],
        _dt(row["owner_since"]),
        _dt(row["notice_at"]),
        row["notice_reason"],
        _dt(row["last_staff"]),
    )


def decide(
    conn: DbConnection,
    own: Ownership,
    config: HandoverConfig,
    now: datetime,
    waited: bool,
) -> Mode:
    """How to treat a customer message right now. ``waited`` means the idle wait has passed."""
    if own.owner == "pending":
        if own.since is None or now - own.since < config.wait:
            return Mode("hold")
        return Mode("normal", None if own.noticed("handover_late") else "handover_late")
    if own.owner != "staff" or not own.staff:
        return Mode("normal")
    presence = handover_tasks.get_presence(conn, own.staff, config.timezone)
    state = presence.availability(now)
    if not state.available:
        notice = None if own.noticed(state.reason) else state.reason
        return Mode("cover", notice, own.staff, state.until)
    if waited or own.noticed("idle"):
        return Mode("cover", None if own.noticed("idle") else "idle", own.staff)
    wait_until = now + config.idle
    if state.until is not None:
        wait_until = min(wait_until, state.until)
    return Mode("silent", staff=own.staff, wait_until=wait_until)


def status(
    conn: DbConnection, conversation_id: int, config: HandoverConfig, now: datetime
) -> dict[str, object]:
    """Who is answering this chat right now, for people to see."""
    own = load(conn, conversation_id)
    mode = decide(conn, own, config, now, waited=False)
    reason: str | None = None
    if own.owner == "staff" and own.staff:
        state = handover_tasks.get_presence(conn, own.staff, config.timezone).availability(now)
        if not state.available:
            reason = state.reason
        elif mode.kind == "cover":
            reason = "idle"
    elif own.owner == "pending" and mode.kind == "normal":
        reason = "handover_late"
    answering = {"normal": "agent", "hold": "holding", "silent": "staff", "cover": "covering"}[
        mode.kind
    ]
    if own.owner == "pending" and mode.kind == "normal":
        answering = "covering"
    return {
        "owner": own.owner,
        "staff": own.staff,
        "since": own.since.isoformat() if own.since else None,
        "answering": answering,  # agent | holding | staff | covering
        "reason": reason,
        "back": mode.back.isoformat() if mode.back else None,
    }


def history(
    conn: DbConnection, conversation_id: int, before_id: int
) -> tuple[tuple[Speaker, str], ...]:
    """The last few messages before ``before_id``, oldest first, as the model should read them."""
    rows = conn.execute(
        "SELECT direction, purpose, body FROM message WHERE conversation_id = ? AND id < ? "
        "AND status NOT IN ('denied', 'failed') ORDER BY id DESC LIMIT ?",
        (conversation_id, before_id, HISTORY_TURNS),
    ).fetchall()
    turns: list[tuple[Speaker, str]] = []
    for row in reversed(rows):
        speaker: Speaker = (
            "customer"
            if row["direction"] == "in"
            else "salesperson"
            if row["purpose"] == "staff"
            else "agent"
        )
        turns.append((speaker, str(row["body"])[:HISTORY_CHARS]))
    return tuple(turns)
