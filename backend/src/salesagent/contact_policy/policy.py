from __future__ import annotations

import hashlib
import hmac
import sqlite3
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

SCHEMA = """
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

SESSION_WINDOW = timedelta(hours=24)
APPROVAL_TTL = timedelta(seconds=60)


@dataclass(frozen=True)
class ApprovedAction:
    """Permission to send one message. Only PolicyEngine.decide creates it; the dispatcher
    refuses anything that is unsigned, altered or expired."""

    action_id: str
    channel: str
    to: str
    kind: str
    body: str
    expires_at: datetime
    signature: str


@dataclass(frozen=True)
class Denied:
    reason: str


def _sign(key: bytes, action: ApprovedAction) -> str:
    body_hash = hashlib.sha256(action.body.encode()).hexdigest()
    material = "|".join(
        (action.action_id, action.channel, action.to, action.kind, body_hash,
         action.expires_at.isoformat())
    )  # fmt: skip
    return hmac.new(key, material.encode(), hashlib.sha256).hexdigest()


def verify_action(action: ApprovedAction, key: bytes, now: datetime | None = None) -> bool:
    if (now or datetime.now(UTC)) >= action.expires_at:
        return False
    return hmac.compare_digest(_sign(key, action), action.signature)


class PolicyEngine:
    """Default deny. Free-form text is allowed only while the customer's 24-hour window is open
    and the channel has not been switched off."""

    def __init__(self, outbound_allowed: Callable[[str], bool], key: bytes) -> None:
        self._outbound_allowed = outbound_allowed
        self._key = key

    def decide(
        self,
        conn: sqlite3.Connection,
        channel: str,
        to: str,
        body: str,
        last_inbound_at: datetime | None,
        now: datetime | None = None,
    ) -> ApprovedAction | Denied:
        now = now or datetime.now(UTC)
        reason: str | None = None
        if not self._outbound_allowed(channel):
            reason = "outbound_disabled"
        elif last_inbound_at is None or now - last_inbound_at >= SESSION_WINDOW:
            reason = "session_window_closed"
        conn.execute(
            "INSERT INTO policy_decision (channel, recipient_tail, kind, allowed, reason, "
            "created_at) VALUES (?, ?, 'text', ?, ?, ?)",
            (channel, to[-4:], reason is None, reason or "allowed", now.isoformat()),
        )
        if reason:
            return Denied(reason)
        unsigned = ApprovedAction(
            str(uuid.uuid4()), channel, to, "text", body, now + APPROVAL_TTL, ""
        )
        return ApprovedAction(
            unsigned.action_id, channel, to, "text", body, unsigned.expires_at,
            _sign(self._key, unsigned),
        )  # fmt: skip
