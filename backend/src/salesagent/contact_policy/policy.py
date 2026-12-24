from __future__ import annotations

import hashlib
import hmac
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from salesagent.contact_policy.consent import CONSENT_SCHEMA
from salesagent.contact_policy.suppression import (
    SUPPRESSION_SCHEMA,
    contacts_since,
    is_suppressed,
)
from salesagent.contact_policy.switches import SWITCH_SCHEMA, engaged_scope
from salesagent.contact_policy.templates import TemplateRegistry, TemplateUse
from salesagent.persistence import DbConnection

SCHEMA = (
    """
CREATE TABLE IF NOT EXISTS policy_decision (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel TEXT NOT NULL,
    recipient_tail TEXT NOT NULL,
    kind TEXT NOT NULL,
    allowed INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""
    + SWITCH_SCHEMA
    + SUPPRESSION_SCHEMA
    + CONSENT_SCHEMA
)

SESSION_WINDOW = timedelta(hours=24)
APPROVAL_TTL = timedelta(seconds=60)


@dataclass(frozen=True)
class ApprovedAction:
    """Permission to send one message. Only PolicyEngine.decide creates it; the dispatcher
    refuses anything that is unsigned, altered or expired.

    ``kind`` is "text" (free-form, inside the 24-hour window) or "template" (an approved template
    with its values, usable any time). The template fields are covered by the signature.
    """

    action_id: str
    channel: str
    to: str
    kind: str
    body: str
    expires_at: datetime
    signature: str
    template: str = ""
    language: str = ""
    params: tuple[str, ...] = ()


@dataclass(frozen=True)
class Denied:
    reason: str
    # For "come back later" denials such as contact hours: the earliest time that could work.
    retry_at: datetime | None = None


def _sign(key: bytes, action: ApprovedAction) -> str:
    body_hash = hashlib.sha256(action.body.encode()).hexdigest()
    material = "|".join(
        (
            action.action_id, action.channel, action.to, action.kind, body_hash,
            action.expires_at.isoformat(), action.template, action.language,
            "\x1f".join(action.params),
        )
    )  # fmt: skip
    return hmac.new(key, material.encode(), hashlib.sha256).hexdigest()


def verify_action(action: ApprovedAction, key: bytes, now: datetime | None = None) -> bool:
    if (now or datetime.now(UTC)) >= action.expires_at:
        return False
    return hmac.compare_digest(_sign(key, action), action.signature)


@dataclass(frozen=True)
class ContactRules:
    """Approved rules for proactive contact. Anything not enabled here stays disabled."""

    followups_enabled: bool = False
    # The named person who approved these rules (FR-CON-3). Follow-ups stay off while blank.
    approved_by: str = ""
    hours_start: int = 9
    hours_end: int = 21
    timezone: str = "Asia/Kolkata"
    max_followups_per_day: int = 1


class PolicyEngine:
    """Default deny. Replies to a customer who just wrote are allowed while their 24-hour window
    is open. Proactive follow-ups also need approved rules, contact hours, the daily cap and no
    opt-out; once the window has closed they may go only as an approved template. A channel
    switch or kill switch stops everything."""

    def __init__(
        self,
        outbound_allowed: Callable[[str], bool],
        key: bytes,
        rules: ContactRules | None = None,
        templates: TemplateRegistry | None = None,
    ) -> None:
        self._outbound_allowed = outbound_allowed
        self._key = key
        self._rules = rules or ContactRules()
        self._templates = templates or TemplateRegistry([])

    def evaluate(
        self,
        conn: DbConnection,
        channel: str,
        to: str,
        last_inbound_at: datetime | None,
        purpose: str = "reply",
        now: datetime | None = None,
        template: TemplateUse | None = None,
    ) -> Denied | None:
        """Why this message may not be sent now, or None. Read-only: logs nothing.

        Passing ``template`` says "if the window is closed, this approved template is what I would
        send"; only follow-ups may do that, and only if the template is approved.
        """
        now = now or datetime.now(UTC)
        if not self._outbound_allowed(channel):
            return Denied("outbound_disabled")
        if (scope := engaged_scope(conn, channel)) is not None:
            return Denied(f"kill_switch:{scope}")
        if purpose == "followup":
            rules = self._rules
            if not rules.followups_enabled:
                return Denied("followups_disabled")
            if not rules.approved_by:
                return Denied("rules_not_approved")
            if is_suppressed(conn, to):
                return Denied("suppressed")
            local = now.astimezone(ZoneInfo(rules.timezone))
            if not rules.hours_start <= local.hour < rules.hours_end:
                return Denied("outside_contact_hours", self._next_contact_time(local))
            sent_today = contacts_since(conn, to, "followup", now - timedelta(hours=24))
            if sent_today >= rules.max_followups_per_day:
                return Denied("frequency_cap")
        if self._window_open(last_inbound_at, now):
            return None
        if purpose == "followup" and template and self._templates.approved(template):
            return None  # the window is closed, but an approved template may still go
        return Denied("session_window_closed")

    @staticmethod
    def _window_open(last_inbound_at: datetime | None, now: datetime) -> bool:
        return last_inbound_at is not None and now - last_inbound_at < SESSION_WINDOW

    def _next_contact_time(self, local: datetime) -> datetime:
        start = local.replace(hour=self._rules.hours_start, minute=0, second=0, microsecond=0)
        if local.hour >= self._rules.hours_end:
            start += timedelta(days=1)
        return start.astimezone(UTC)

    def decide(
        self,
        conn: DbConnection,
        channel: str,
        to: str,
        body: str,
        last_inbound_at: datetime | None,
        now: datetime | None = None,
        purpose: str = "reply",
        template: TemplateUse | None = None,
    ) -> ApprovedAction | Denied:
        """Approves one message as free text (window open) or as the approved template (closed)."""
        now = now or datetime.now(UTC)
        denied = self.evaluate(conn, channel, to, last_inbound_at, purpose, now, template)
        use_template = (
            denied is None and template is not None and not self._window_open(last_inbound_at, now)
        )
        conn.execute(
            "INSERT INTO policy_decision (channel, recipient_tail, kind, allowed, reason, "
            "created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (
                channel,
                to[-4:],
                "template" if use_template else "text",
                denied is None,
                denied.reason if denied else "allowed",
                now.isoformat(),
            ),
        )
        if denied:
            return denied
        if use_template and template is not None:
            found = self._templates.approved(template)
            if found is None:  # evaluate() just checked; kept so this can never send unvetted text
                return Denied("template_not_approved")
            unsigned = ApprovedAction(
                str(uuid.uuid4()), channel, to, "template",
                self._templates.render(found, template.params), now + APPROVAL_TTL, "",
                template.name, template.language, template.params,
            )  # fmt: skip
        else:
            unsigned = ApprovedAction(
                str(uuid.uuid4()), channel, to, "text", body, now + APPROVAL_TTL, ""
            )
        return replace(unsigned, signature=_sign(self._key, unsigned))
