"""Planning of abandoned-cart follow-ups. Execution (with a fresh policy check) is in flow.py."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from salesagent import contact_policy, scheduler
from salesagent.agent_runtime import CART_STEPS, AgentReply
from salesagent.persistence import DbConnection

CART_FOLLOWUP = "cart_followup"

FOLLOWUP_SCHEMA = """
CREATE TABLE IF NOT EXISTS followup_attempt (
    entry_id INTEGER PRIMARY KEY,
    message_id INTEGER NOT NULL
);
"""


@dataclass(frozen=True)
class FollowupConfig:
    """Cadence as minutes after the customer's last message. Empty means follow-ups are off."""

    delays_minutes: tuple[int, ...] = ()
    max_late: timedelta = timedelta(hours=6)


def plan_followups(
    conn: DbConnection,
    config: FollowupConfig,
    conversation_id: int,
    phone: str,
    inbound_id: int,
    reply: AgentReply,
    moment: datetime,
    allow_reminders: bool = True,
) -> None:
    """Called after every customer turn: replaces any pending reminders with a fresh set.

    Any customer message cancels the old reminders, so a reply never races a reminder that was
    planned before it. Opt-outs and opt-ins are recorded here too. ``allow_reminders`` is False
    while a person owns or is about to own the chat: reminders would talk over them.
    """
    subject = f"conversation:{conversation_id}"
    scheduler.cancel_pending(conn, CART_FOLLOWUP, subject, "customer_active", moment)
    if reply.consent_change == "opt_out":
        contact_policy.suppress(conn, phone, "customer_message", "customer sent STOP", "customer")
        return
    if reply.consent_change == "opt_in":
        contact_policy.lift(conn, phone, "customer")
    if not allow_reminders:
        return
    if not config.delays_minutes or reply.step not in CART_STEPS or reply.handover_reason:
        return
    if contact_policy.is_suppressed(conn, phone):
        return
    for stage, minutes in enumerate(config.delays_minutes, start=1):
        scheduler.schedule(
            conn,
            CART_FOLLOWUP,
            subject,
            f"cart:{conversation_id}:{inbound_id}:{stage}",
            stage,
            moment + timedelta(minutes=minutes),
            {"conversation_id": conversation_id, "inbound_id": inbound_id},
            moment,
        )
