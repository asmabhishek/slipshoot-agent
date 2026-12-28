from __future__ import annotations

import hashlib
import json
import logging
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from salesagent import agent_runtime, audit, handover_tasks, ingestion, lead_core, scheduler
from salesagent.agent_runtime import AgentRuntime, Cover
from salesagent.contact_policy import (
    SERVICE,
    Denied,
    PolicyEngine,
    TemplateUse,
    consent_history,
    current_consent,
    record_consent,
    record_contact,
)
from salesagent.conversation_flow import ownership
from salesagent.conversation_flow.followups import (
    CART_FOLLOWUP,
    FOLLOWUP_SCHEMA,
    FollowupConfig,
    plan_followups,
)
from salesagent.dispatcher import Dispatcher
from salesagent.llm_gateway import SpokenAudio, VoiceGateway, spoken_text
from salesagent.persistence import Database, DbConnection, Migration

SCHEMA = (
    """
CREATE TABLE IF NOT EXISTS conversation (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL UNIQUE,
    channel TEXT NOT NULL,
    last_inbound_at TEXT,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS message (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL REFERENCES conversation (id),
    direction TEXT NOT NULL,
    provider_message_id TEXT UNIQUE,
    in_reply_to INTEGER UNIQUE,
    body TEXT NOT NULL,
    status TEXT NOT NULL,
    error TEXT,
    created_at TEXT NOT NULL
);
"""
    + FOLLOWUP_SCHEMA
    + """
CREATE TABLE IF NOT EXISTS message_template (
    message_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    language TEXT NOT NULL,
    params TEXT NOT NULL
);
"""
)

MIGRATIONS = (
    Migration(
        2,
        "message.purpose: record what each message is for instead of guessing",
        """
ALTER TABLE message ADD COLUMN purpose TEXT NOT NULL DEFAULT 'reply';
UPDATE message SET purpose = 'followup' WHERE direction = 'out' AND in_reply_to IS NULL;
""",
    ),
    Migration(
        3,
        "conversation.owner: a salesperson can take a chat over; the agent covers when they can't",
        ownership.MIGRATION_SQL,
    ),
)

CHANNEL = "whatsapp"

logger = logging.getLogger(__name__)

# Delivery statuses only move forward; a late or replayed webhook cannot move one backward.
_RANK = {"pending": 0, "denied": 0, "sent": 1, "delivered": 2, "read": 3}
_FINAL = {"failed"}


class DeliveryRetry(Exception):
    """The provider could not take the message right now. The job is retried with backoff."""


class VoiceUnavailable(Exception):
    """Voice is not configured for the current model provider."""


@dataclass(frozen=True)
class VoiceTurnResult:
    transcript: str
    reply_text: str
    spoken_text: str
    audio: SpokenAudio


@dataclass(frozen=True)
class DirectTurnResult:
    reply: str
    step: str
    language: str
    handover_reason: str | None
    order_confirmed: bool
    lead_id: int
    conversation_id: int


def _session_key(session_id: str) -> str:
    """Maps an arbitrary Foundry session_id into a deterministic numeric channel key."""
    digest = int(hashlib.sha256(session_id.encode("utf-8")).hexdigest()[:10], 16)
    return f"99{digest % 10_000_000_000:010d}"


def _ensure_conversation(conn: DbConnection, lead_id: int, channel: str, now: str) -> int:
    conn.execute(
        "INSERT OR IGNORE INTO conversation (lead_id, channel, created_at) VALUES (?, ?, ?)",
        (lead_id, channel, now),
    )
    row = conn.execute("SELECT id FROM conversation WHERE lead_id = ?", (lead_id,)).fetchone()
    return int(row["id"])


def _customer_has_been_answered(conn: DbConnection, conversation_id: int) -> bool:
    """True once at least one of our replies has really reached the customer."""
    row = conn.execute(
        "SELECT 1 FROM message WHERE conversation_id = ? AND direction = 'out' "
        "AND status IN ('sent', 'delivered', 'read', 'spoken') LIMIT 1",
        (conversation_id,),
    ).fetchone()
    return row is not None


def _parse(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value else None


_INTEREST_INTENTS = {"add_item", "product_info", "browse", "view_cart", "confirm"}


def _status_events(
    reply: agent_runtime.AgentReply, intent: str | None
) -> list[lead_core.AgentEvent]:
    """What one answered turn tells us about the lead, for its status."""
    events: list[lead_core.AgentEvent] = ["replied"]
    if intent in _INTEREST_INTENTS or reply.step in agent_runtime.CART_STEPS:
        events.append("showed_interest")
    if reply.order_confirmed:
        events.append("order_confirmed")
    if reply.consent_change == "opt_out":
        events.append("opted_out")
    elif reply.consent_change == "opt_in":
        events.append("opted_in")
    return events


class ConversationFlow:
    def __init__(
        self,
        db: Database,
        agent: AgentRuntime,
        policy: PolicyEngine,
        dispatcher: Dispatcher,
        voice: VoiceGateway | None = None,
        followups: FollowupConfig | None = None,
        clock: Callable[[], datetime] | None = None,
        handover: ownership.HandoverConfig | None = None,
    ) -> None:
        self._db = db
        self._agent = agent
        self._policy = policy
        self._dispatcher = dispatcher
        self._voice = voice
        self._followups = followups or FollowupConfig()
        self._clock = clock or (lambda: datetime.now(UTC))
        self._handover = handover or ownership.HandoverConfig()

    @property
    def handover(self) -> ownership.HandoverConfig:
        return self._handover

    def handle_whatsapp_event(self, payload: dict[str, Any]) -> None:
        """Job handler for one captured WhatsApp event. Safe to run again after a failure."""
        with self._db.transaction() as conn:
            event = ingestion.get_raw_event(conn, int(payload["raw_event_id"]))
        if event["kind"] == "message":
            self._handle_message(event)
        else:
            self._apply_status(event["status"])

    def _handle_message(self, event: dict[str, Any]) -> None:
        message = event["message"]
        phone = str(message["from"])
        profile = next(
            (
                c.get("profile", {}).get("name")
                for c in event.get("contacts", [])
                if c.get("wa_id") == phone
            ),
            None,
        )
        sent_at = datetime.fromtimestamp(int(message["timestamp"]), UTC)
        message_type = message.get("type")
        image = message.get("image") if message_type == "image" else None
        image_sha256 = image.get("sha256") if isinstance(image, dict) else None
        if message_type == "text":
            text = str(message["text"]["body"])
        elif isinstance(image, dict) and image.get("caption"):
            text = str(image["caption"])
        else:
            text = None
        message_body = (
            f"[image] {text}" if image_sha256 is not None and text else text or f"[{message_type}]"
        )
        moment = self._clock()
        now = moment.isoformat()

        # Phase 1 (short transaction): record the inbound message and see what the model must read.
        with self._db.transaction() as conn:
            lead, _ = lead_core.upsert_whatsapp_lead(conn, phone, profile, message.get("referral"))
            conversation_id = _ensure_conversation(conn, lead.id, CHANNEL, now)
            conn.execute(
                "UPDATE conversation SET last_inbound_at = ? WHERE id = ? "
                "AND (last_inbound_at IS NULL OR last_inbound_at < ?)",
                (sent_at.isoformat(), conversation_id, sent_at.isoformat()),
            )
            conn.execute(
                "INSERT OR IGNORE INTO message (conversation_id, direction, provider_message_id, "
                "body, status, created_at) VALUES (?, 'in', ?, ?, 'received', ?)",
                (conversation_id, message["id"], message_body, now),
            )
            inbound_id = conn.execute(
                "SELECT id FROM message WHERE provider_message_id = ?", (message["id"],)
            ).fetchone()["id"]
            if current_consent(conn, phone, SERVICE) is None:
                # A message from the customer is permission to answer it, and nothing broader.
                record_consent(
                    conn, phone, CHANNEL, SERVICE, "granted", "inbound_message",
                    f"message:{message['id']}", moment,
                )  # fmt: skip
        self._answer(
            conversation_id,
            inbound_id,
            text,
            waited=False,
            image_sha256=image_sha256 if isinstance(image_sha256, str) else None,
        )

    def _answer(
        self,
        conversation_id: int,
        inbound_id: int,
        text: str | None,
        waited: bool,
        image_sha256: str | None = None,
    ) -> str | None:
        """Answers one customer message, or waits for the salesperson who owns the chat.

        Returns the delivery outcome, or None when nothing was sent (already answered, or silent).
        """
        moment = self._clock()
        now = moment.isoformat()
        # Phase 1 (short transaction): decide who answers and what the model must read.
        with self._db.transaction() as conn:
            replied = conn.execute(
                "SELECT id FROM message WHERE in_reply_to = ?", (inbound_id,)
            ).fetchone()
            own = ownership.load(conn, conversation_id)
            mode = ownership.decide(conn, own, self._handover, moment, waited)
            if not replied and mode.kind == "cover" and own.owner == "staff" and own.staff:
                manager = ownership.escalate_to_manager(conn, own.staff, self._handover, moment)
                if manager:
                    conn.execute(
                        "UPDATE conversation SET owner = 'staff', owner_staff = ?, "
                        "owner_since = ?, notice_at = NULL, notice_reason = NULL WHERE id = ?",
                        (manager, now, conversation_id),
                    )
                    audit.record(
                        conn,
                        "system",
                        "conversation.escalate",
                        f"conversation:{conversation_id}",
                        f"manager:{manager} (from {own.staff})",
                    )
                    own = ownership.load(conn, conversation_id)
                    mode = ownership.decide(conn, own, self._handover, moment, waited=False)
            if not replied and mode.kind == "silent":
                self._wait_for_staff(conn, conversation_id, inbound_id, mode, moment)
                return None
            request = (
                None
                if replied or text is None or image_sha256 is not None
                else self._agent.request_for(
                    conn,
                    conversation_id,
                    text,
                    ownership.history(conn, conversation_id, inbound_id),
                )
            )

        # The model call can take seconds, so it runs with no database transaction open.
        understanding = self._agent.interpret(request) if request else None

        # Phase 2: apply the turn and store the reply atomically.
        with self._db.transaction() as conn:
            existing = conn.execute(
                "SELECT id FROM message WHERE in_reply_to = ?", (inbound_id,)
            ).fetchone()
            if existing:
                outbound_id = int(existing["id"])
            else:
                head = conn.execute(
                    "SELECT c.lead_id, l.phone FROM conversation c JOIN lead l ON l.id = c.lead_id "
                    "WHERE c.id = ?",
                    (conversation_id,),
                ).fetchone()
                own = ownership.load(conn, conversation_id)
                mode = ownership.decide(conn, own, self._handover, moment, waited)
                if mode.kind == "silent":  # the salesperson took over while the model was reading
                    self._wait_for_staff(conn, conversation_id, inbound_id, mode, moment)
                    return None
                reply = self._agent.handle(
                    conn,
                    conversation_id=conversation_id,
                    lead_id=head["lead_id"],
                    text=text,
                    understanding=understanding,
                    introduced=_customer_has_been_answered(conn, conversation_id),
                    image_sha256=image_sha256 if isinstance(image_sha256, str) else None,
                    channel="whatsapp",
                    hold=mode.kind == "hold",
                    cover=Cover(mode.staff, mode.back)
                    if mode.kind == "cover" and mode.staff
                    else None,
                )
                body = reply.text
                if mode.notice:
                    notice = self._agent.cover_notice(
                        mode.notice,
                        mode.staff or "our team",
                        mode.back,
                        reply.language,
                        "whatsapp",
                    )
                    body = f"{notice}\n\n{body}"
                    conn.execute(
                        "UPDATE conversation SET notice_at = ?, notice_reason = ? WHERE id = ?",
                        (now, mode.notice, conversation_id),
                    )
                    audit.record(
                        conn, "agent", "conversation.cover", f"conversation:{conversation_id}",
                        f"{mode.notice} for {mode.staff or 'pending handover'}",
                    )  # fmt: skip
                routed_staff: str | None = None
                if reply.wants_person and own.owner == "agent":
                    audit.record(
                        conn, "customer", "conversation.request", f"conversation:{conversation_id}"
                    )
                    team = ownership.roster(conn, self._handover)
                    has_roster = bool(team.sales or team.managers)
                    if has_roster:
                        target, role = ownership.route_handover(
                            conn, head["lead_id"], self._handover, moment
                        )
                        if target and role:
                            routed_staff = target
                            lead_core.assign(conn, head["lead_id"], target, "system")
                            conn.execute(
                                "UPDATE conversation SET owner = 'staff', owner_staff = ?, "
                                "owner_since = ?, notice_at = NULL, notice_reason = NULL "
                                "WHERE id = ?",
                                (target, now, conversation_id),
                            )
                            scheduler.cancel_pending(
                                conn,
                                CART_FOLLOWUP,
                                f"conversation:{conversation_id}",
                                "staff_owns_chat",
                                moment,
                            )
                            audit.record(
                                conn,
                                "system",
                                "conversation.handover",
                                f"conversation:{conversation_id}",
                                f"auto:{role}:{target}",
                            )
                            notice = self._agent.handover_notice(target, reply.language, "whatsapp")
                            if not lead_core.contains_abuse(text):
                                body = notice
                            else:
                                body = f"{body}\n\n{notice}"
                        else:
                            # Nobody available (neither salesperson nor manager): keep with agent.
                            conn.execute(
                                "UPDATE conversation SET owner = 'agent', owner_staff = NULL, "
                                "owner_since = ?, notice_at = NULL, notice_reason = NULL "
                                "WHERE id = ?",
                                (now, conversation_id),
                            )
                            audit.record(
                                conn,
                                "system",
                                "conversation.handover",
                                f"conversation:{conversation_id}",
                                "auto:agent:team_unavailable",
                            )
                            notice = self._agent.handover_notice(None, reply.language, "whatsapp")
                            body = f"{body}\n\n{notice}"
                    else:
                        conn.execute(
                            "UPDATE conversation SET owner = 'pending', owner_since = ? "
                            "WHERE id = ?",
                            (now, conversation_id),
                        )
                outbound_id = int(
                    conn.execute(
                        "INSERT INTO message (conversation_id, direction, in_reply_to, body, "
                        "status, created_at) VALUES (?, 'out', ?, ?, 'pending', ?)",
                        (conversation_id, inbound_id, body, now),
                    ).lastrowid
                    or 0
                )
                if reply.handover_reason:
                    handover_tasks.create_task(
                        conn, head["lead_id"], "handover", reply.handover_reason
                    )
                lead_core.agent_update(
                    conn,
                    head["lead_id"],
                    _status_events(reply, understanding.intent if understanding else None),
                    moment,
                )
                team = ownership.roster(conn, self._handover)
                allow_reminders = (
                    own.owner == "agent"
                    and not routed_staff
                    and not (reply.wants_person and not (team.sales or team.managers))
                )
                plan_followups(
                    conn,
                    self._followups,
                    conversation_id,
                    head["phone"],
                    inbound_id,
                    reply,
                    moment,
                    allow_reminders=allow_reminders,
                )
        return self._deliver(outbound_id)

    def _wait_for_staff(
        self,
        conn: DbConnection,
        conversation_id: int,
        inbound_id: int,
        mode: ownership.Mode,
        moment: datetime,
    ) -> None:
        """The salesperson owns the chat and is available: give them time to answer first."""
        subject = f"conversation:{conversation_id}"
        # Reminders would talk over the salesperson; replace any older idle timer for this chat.
        scheduler.cancel_pending(conn, CART_FOLLOWUP, subject, "staff_owns_chat", moment)
        scheduler.cancel_pending(conn, ownership.STAFF_IDLE, subject, "new_inbound", moment)
        scheduler.schedule(
            conn,
            ownership.STAFF_IDLE,
            subject,
            f"idle:{conversation_id}:{inbound_id}",
            1,
            mode.wait_until or moment,
            {"conversation_id": conversation_id, "inbound_id": inbound_id},
            moment,
        )

    def take_over(self, conversation_id: int, staff: str, by: str) -> None:
        """A person answers this chat from now on; the agent only covers when they cannot."""
        moment = self._clock()
        with self._db.transaction() as conn:
            lead_id = self._lead_of(conn, conversation_id)
            conn.execute(
                "UPDATE conversation SET owner = 'staff', owner_staff = ?, owner_since = ? "
                "WHERE id = ?",
                (staff, moment.isoformat(), conversation_id),
            )
            handover_tasks.finish_open(conn, lead_id, "handover", by)
            scheduler.cancel_pending(
                conn, CART_FOLLOWUP, f"conversation:{conversation_id}", "staff_owns_chat", moment
            )
            audit.record(
                conn, by, "conversation.takeover", f"conversation:{conversation_id}", staff
            )

    def hand_back(self, conversation_id: int, by: str) -> bool:
        """The agent owns the chat again. Returns True if it will answer a waiting customer."""
        moment = self._clock()
        with self._db.transaction() as conn:
            self._lead_of(conn, conversation_id)
            conn.execute(
                "UPDATE conversation SET owner = 'agent', owner_staff = NULL, owner_since = ?, "
                "notice_at = NULL, notice_reason = NULL WHERE id = ?",
                (moment.isoformat(), conversation_id),
            )
            subject = f"conversation:{conversation_id}"
            scheduler.cancel_pending(conn, ownership.STAFF_IDLE, subject, "handed_back", moment)
            audit.record(conn, by, "conversation.handback", subject, "agent")
            last = conn.execute(
                "SELECT id, direction, body FROM message WHERE conversation_id = ? "
                "ORDER BY id DESC LIMIT 1",
                (conversation_id,),
            ).fetchone()
            if last is None or last["direction"] != "in":
                return False
            scheduler.schedule(
                conn,
                ownership.STAFF_IDLE,
                subject,
                f"handback:{conversation_id}:{last['id']}:{moment.isoformat()}",
                1,
                moment,
                {"conversation_id": conversation_id, "inbound_id": int(last["id"])},
                moment,
            )
            return True

    def staff_send(self, conversation_id: int, staff: str, body: str, by: str) -> str:
        """A salesperson writes to the customer. Writing takes the chat over."""
        body = body.strip()
        if not body or len(body) > 1000:
            raise ValueError("A message must be 1 to 1000 characters")
        moment = self._clock()
        with self._db.transaction() as conn:
            own = ownership.load(conn, conversation_id)
            if own.owner != "staff" or own.staff != staff:
                lead_id = self._lead_of(conn, conversation_id)
                conn.execute(
                    "UPDATE conversation SET owner = 'staff', owner_staff = ?, owner_since = ? "
                    "WHERE id = ?",
                    (staff, moment.isoformat(), conversation_id),
                )
                handover_tasks.finish_open(conn, lead_id, "handover", by)
                audit.record(
                    conn, by, "conversation.takeover", f"conversation:{conversation_id}", staff
                )
            subject = f"conversation:{conversation_id}"
            scheduler.cancel_pending(conn, ownership.STAFF_IDLE, subject, "staff_replied", moment)
            scheduler.cancel_pending(conn, CART_FOLLOWUP, subject, "staff_owns_chat", moment)
            message_id = int(
                conn.execute(
                    "INSERT INTO message (conversation_id, direction, body, status, purpose, "
                    "author, created_at) VALUES (?, 'out', ?, 'pending', 'staff', ?, ?)",
                    (conversation_id, body, staff, moment.isoformat()),
                ).lastrowid
                or 0
            )
        return self._deliver(message_id)

    @staticmethod
    def _lead_of(conn: DbConnection, conversation_id: int) -> int:
        row = conn.execute(
            "SELECT lead_id FROM conversation WHERE id = ?", (conversation_id,)
        ).fetchone()
        if row is None:
            raise LookupError(f"No conversation {conversation_id}")
        return int(row["lead_id"])

    def voice_turn(
        self, phone: str, audio: bytes, filename: str, content_type: str
    ) -> VoiceTurnResult:
        """One spoken exchange: speech to text, the same agent as chat, then text to speech.

        Replies to a customer who is on the line, so there is no outbound send to approve.
        """
        if self._voice is None:
            raise VoiceUnavailable("Voice needs SALESAGENT_LLM_PROVIDER=azure_foundry")
        transcript = self._voice.transcribe(audio, filename, content_type)
        if not transcript:
            raise ValueError("No speech was recognised in the audio")
        now = datetime.now(UTC).isoformat()
        with self._db.transaction() as conn:
            lead, _ = lead_core.upsert_whatsapp_lead(conn, phone, None, None, channel="voice")
            conversation_id = _ensure_conversation(conn, lead.id, "voice", now)
            request = self._agent.request_for(conn, conversation_id, transcript)
        understanding = self._agent.interpret(request)
        with self._db.transaction() as conn:
            inbound_id = int(
                conn.execute(
                    "INSERT INTO message (conversation_id, direction, body, status, created_at) "
                    "VALUES (?, 'in', ?, 'received', ?)",
                    (conversation_id, transcript, now),
                ).lastrowid
                or 0
            )
            reply = self._agent.handle(
                conn,
                conversation_id=conversation_id,
                lead_id=lead.id,
                text=transcript,
                understanding=understanding,
                introduced=_customer_has_been_answered(conn, conversation_id),
                channel="voice",
            )
            conn.execute(
                "INSERT INTO message (conversation_id, direction, in_reply_to, body, status, "
                "created_at) VALUES (?, 'out', ?, ?, 'spoken', ?)",
                (conversation_id, inbound_id, reply.text, now),
            )
            if reply.handover_reason:
                handover_tasks.create_task(conn, lead.id, "handover", reply.handover_reason)
            lead_core.agent_update(
                conn, lead.id, _status_events(reply, understanding.intent), datetime.now(UTC)
            )
        spoken = spoken_text(reply.text, reply.language)
        return VoiceTurnResult(transcript, reply.text, spoken, self._voice.synthesize(spoken))

    def direct_turn(
        self, session_id: str, message: str, channel: str = "foundry"
    ) -> DirectTurnResult:
        """One synchronous text exchange (for Microsoft Foundry Hosted Agent Invocations).

        Uses the exact same deterministic ``AgentRuntime``, shared DB, Business Profile,
        handover routing, and lead lifecycle as WhatsApp so Sales UI state stays in sync.
        """
        cleaned = message.strip()
        if not cleaned:
            raise ValueError("Message cannot be empty")
        moment = self._clock()
        now = moment.isoformat()
        session_phone = _session_key(session_id)
        with self._db.transaction() as conn:
            lead, _ = lead_core.upsert_whatsapp_lead(
                conn, session_phone, None, None, channel=channel
            )
            conversation_id = _ensure_conversation(conn, lead.id, channel, now)
            conn.execute(
                "UPDATE conversation SET last_inbound_at = ? WHERE id = ?",
                (now, conversation_id),
            )
            request = self._agent.request_for(conn, conversation_id, cleaned)
        understanding = self._agent.interpret(request)
        with self._db.transaction() as conn:
            inbound_id = int(
                conn.execute(
                    "INSERT INTO message (conversation_id, direction, body, status, created_at) "
                    "VALUES (?, 'in', ?, 'received', ?)",
                    (conversation_id, cleaned, now),
                ).lastrowid
                or 0
            )
            reply = self._agent.handle(
                conn,
                conversation_id=conversation_id,
                lead_id=lead.id,
                text=cleaned,
                understanding=understanding,
                introduced=_customer_has_been_answered(conn, conversation_id),
                channel=channel,
            )
            body = reply.text
            if reply.handover_reason:
                target, _role = ownership.route_handover(conn, lead.id, self._handover, moment)
                if target:
                    lead_core.assign(conn, lead.id, target, "agent")
                if reply.wants_person:
                    notice = self._agent.handover_notice(target, reply.language, channel)
                    body = f"{body}\n\n{notice}"
                handover_tasks.create_task(conn, lead.id, "handover", reply.handover_reason)
            conn.execute(
                "INSERT INTO message (conversation_id, direction, in_reply_to, body, status, "
                "created_at) VALUES (?, 'out', ?, ?, 'sent', ?)",
                (conversation_id, inbound_id, body, now),
            )
            lead_core.agent_update(
                conn, lead.id, _status_events(reply, understanding.intent), moment
            )
        return DirectTurnResult(
            reply=body,
            step=reply.step,
            language=reply.language,
            handover_reason=reply.handover_reason,
            order_confirmed=reply.order_confirmed,
            lead_id=lead.id,
            conversation_id=conversation_id,
        )

    def _deliver(self, outbound_id: int, purpose: str = "reply") -> str:
        """Asks policy, then sends. Returns 'sent', 'failed', 'denied:<why>' or 'already:<status>'.

        Raises DeliveryRetry when the provider is temporarily unavailable.
        """
        with self._db.transaction() as conn:
            row = conn.execute(
                "SELECT m.body, m.status, c.last_inbound_at, l.phone FROM message m "
                "JOIN conversation c ON c.id = m.conversation_id JOIN lead l ON l.id = c.lead_id "
                "WHERE m.id = ?",
                (outbound_id,),
            ).fetchone()
            if row["status"] != "pending":
                return f"already:{row['status']}"
            recipient = str(row["phone"])
            last_inbound = (
                datetime.fromisoformat(row["last_inbound_at"]) if row["last_inbound_at"] else None
            )
            template_row = conn.execute(
                "SELECT name, language, params FROM message_template WHERE message_id = ?",
                (outbound_id,),
            ).fetchone()
            template = (
                TemplateUse(
                    template_row["name"],
                    template_row["language"],
                    tuple(json.loads(template_row["params"])),
                )
                if template_row
                else None
            )
            decision = self._policy.decide(
                conn,
                CHANNEL,
                row["phone"],
                row["body"],
                last_inbound,
                self._clock(),
                purpose,
                template,
            )
            if isinstance(decision, Denied):
                conn.execute(
                    "UPDATE message SET status = 'denied', error = ? WHERE id = ?",
                    (decision.reason, outbound_id),
                )
                audit.record(
                    conn, "policy", "outbound.denied", f"message:{outbound_id}", decision.reason
                )
                logger.warning("outbound denied message=%s reason=%s", outbound_id, decision.reason)
                return f"denied:{decision.reason}"
            if decision.kind == "template":  # show what the customer will actually receive
                conn.execute(
                    "UPDATE message SET body = ? WHERE id = ?", (decision.body, outbound_id)
                )
        result = self._dispatcher.dispatch(decision)
        if not result.ok and result.retryable:
            logger.warning("outbound will retry message=%s error=%s", outbound_id, result.error)
            raise DeliveryRetry(result.error or "Provider unavailable")
        with self._db.transaction() as conn:
            if result.ok:
                conn.execute(
                    "UPDATE message SET status = 'sent', provider_message_id = ? WHERE id = ?",
                    (result.provider_message_id, outbound_id),
                )
                logger.info("outbound sent message=%s purpose=%s", outbound_id, purpose)
                record_contact(conn, recipient, purpose, self._clock())
                return "sent"
            conn.execute(
                "UPDATE message SET status = 'failed', error = ? WHERE id = ?",
                (result.error, outbound_id),
            )
            logger.warning("outbound failed message=%s error=%s", outbound_id, result.error)
            return "failed"

    def handle_schedule_due(self, payload: dict[str, Any]) -> None:
        """Job handler for a scheduled entry that has come due. Safe to run again."""
        with self._db.transaction() as conn:
            entry = scheduler.get(conn, int(payload["entry_id"]))
        if entry is None or entry.status != "enqueued":
            return
        if entry.kind == ownership.STAFF_IDLE:
            self._staff_idle(entry)
            return
        if entry.kind != CART_FOLLOWUP:
            with self._db.transaction() as conn:
                scheduler.finish(conn, entry.id, "skipped", "unknown_kind", self._clock())
            return
        self._cart_followup(entry)

    def _staff_idle(self, entry: scheduler.Entry) -> None:
        """The salesperson had time to answer a waiting customer. If nobody has, the agent does."""
        moment = self._clock()
        conversation_id = int(entry.payload["conversation_id"])
        inbound_id = int(entry.payload["inbound_id"])
        with self._db.transaction() as conn:
            message = conn.execute(
                "SELECT body, direction FROM message WHERE id = ? AND conversation_id = ?",
                (inbound_id, conversation_id),
            ).fetchone()
            later = conn.execute(
                "SELECT direction FROM message WHERE conversation_id = ? AND id > ? "
                "ORDER BY id LIMIT 1",
                (conversation_id, inbound_id),
            ).fetchone()
            if message is None or message["direction"] != "in":
                scheduler.finish(conn, entry.id, "cancelled", "no_message", moment)
                return
            if later is not None:
                reason = "customer_wrote_again" if later["direction"] == "in" else "answered"
                scheduler.finish(conn, entry.id, "cancelled", reason, moment)
                return
            body = str(message["body"])
        # Non-text messages are stored as "[image]" and the like; the agent sees them as such.
        text = None if body.startswith("[") and body.endswith("]") else body
        outcome = self._answer(conversation_id, inbound_id, text, waited=True)
        with self._db.transaction() as conn:
            scheduler.finish(conn, entry.id, "done", outcome or "nothing_sent", self._clock())

    def _cart_followup(self, entry: scheduler.Entry) -> None:
        """Sends one reminder, but only if everything is still true *now*: nothing planned earlier
        is trusted (FR-FU-4, FND-PLT-5)."""
        moment = self._clock()
        conversation_id = int(entry.payload["conversation_id"])
        with self._db.transaction() as conn:
            row = conn.execute(
                "SELECT c.lead_id, c.last_inbound_at, l.phone FROM conversation c "
                "JOIN lead l ON l.id = c.lead_id WHERE c.id = ?",
                (conversation_id,),
            ).fetchone()
            attempt = conn.execute(
                "SELECT message_id FROM followup_attempt WHERE entry_id = ?", (entry.id,)
            ).fetchone()
            if attempt:  # a retry after a provider hiccup: resume, never send a second reminder
                message_id = int(attempt["message_id"])
            else:
                latest = conn.execute(
                    "SELECT MAX(id) AS id FROM message "
                    "WHERE conversation_id = ? AND direction = 'in'",
                    (conversation_id,),
                ).fetchone()["id"]
                skip = self._followup_skip_reason(conn, entry, row, latest, moment)
                if skip is not None:
                    status, reason = skip
                    scheduler.finish(conn, entry.id, status, reason, moment)
                    logger.info("followup %s entry=%s reason=%s", status, entry.id, reason)
                    return
                content = self._agent.followup_text(
                    conn, conversation_id, row["lead_id"], entry.stage
                )
                if content is None:
                    scheduler.finish(conn, entry.id, "skipped", "no_open_cart", moment)
                    return
                use = TemplateUse(content.template, content.template_language, content.params)
                denied = self._policy.evaluate(
                    conn,
                    CHANNEL,
                    row["phone"],
                    _parse(row["last_inbound_at"]),
                    "followup",
                    moment,
                    use,
                )
                if denied and denied.retry_at:  # e.g. night time: try again when contact hours open
                    scheduler.reschedule(conn, entry.id, denied.retry_at, moment)
                    logger.info("followup rescheduled entry=%s reason=%s", entry.id, denied.reason)
                    return
                if denied:
                    scheduler.finish(conn, entry.id, "skipped", denied.reason, moment)
                    audit.record(
                        conn, "policy", "followup.skipped", f"entry:{entry.id}", denied.reason
                    )
                    logger.info("followup skipped entry=%s reason=%s", entry.id, denied.reason)
                    return
                message_id = int(
                    conn.execute(
                        "INSERT INTO message (conversation_id, direction, body, status, "
                        "purpose, created_at) VALUES (?, 'out', ?, 'pending', 'followup', ?)",
                        (conversation_id, content.text, moment.isoformat()),
                    ).lastrowid
                    or 0
                )
                # Kept so a retry can still fall back to the template if the window has closed.
                conn.execute(
                    "INSERT INTO message_template (message_id, name, language, params) "
                    "VALUES (?, ?, ?, ?)",
                    (message_id, use.name, use.language, json.dumps(use.params)),
                )
                conn.execute(
                    "INSERT INTO followup_attempt (entry_id, message_id) VALUES (?, ?)",
                    (entry.id, message_id),
                )
        outcome = self._deliver(message_id, purpose="followup")
        with self._db.transaction() as conn:
            if outcome in ("sent",) or outcome.startswith("already:"):
                scheduler.finish(conn, entry.id, "done", f"message:{message_id}", self._clock())
                if outcome == "sent":
                    lead_core.agent_update(conn, row["lead_id"], ["reminder_sent"], self._clock())
            else:
                scheduler.finish(conn, entry.id, "skipped", outcome, self._clock())

    def _followup_skip_reason(
        self,
        conn: DbConnection,
        entry: scheduler.Entry,
        row: sqlite3.Row | None,
        latest_inbound: int | None,
        moment: datetime,
    ) -> tuple[str, str] | None:
        if row is None:
            return ("cancelled", "no_conversation")
        if latest_inbound != entry.payload.get("inbound_id"):
            return ("cancelled", "customer_replied")  # they wrote after this was planned
        if moment - entry.due_at > self._followups.max_late:
            return ("skipped", "stale")  # found long after it was due, e.g. after an outage
        return None

    def _apply_status(self, status: dict[str, Any]) -> None:
        new = str(status["status"])
        with self._db.transaction() as conn:
            row = conn.execute(
                "SELECT id, status FROM message "
                "WHERE provider_message_id = ? AND direction = 'out'",
                (status["id"],),
            ).fetchone()
            if row is None or row["status"] in _FINAL:
                return
            current = row["status"]
            if new == "failed":
                allowed = _RANK.get(current, 0) < _RANK["delivered"]
            else:
                allowed = _RANK.get(new, -1) > _RANK.get(current, 0)
            if allowed:
                errors = status.get("errors") or [{}]
                conn.execute(
                    "UPDATE message SET status = ?, error = ? WHERE id = ?",
                    (new, errors[0].get("title") if new == "failed" else None, row["id"]),
                )


def list_conversations(conn: DbConnection, limit: int = 50) -> list[dict[str, Any]]:
    """Newest activity first. Phone numbers are masked; the last message is cut short."""
    rows = conn.execute(
        "SELECT c.id, c.channel, l.phone, l.name, "
        "(SELECT COUNT(*) FROM message WHERE conversation_id = c.id) AS messages, "
        "m.body AS last_body, m.status AS last_status, m.created_at AS last_at "
        "FROM conversation c JOIN lead l ON l.id = c.lead_id "
        "LEFT JOIN message m ON m.id = (SELECT MAX(id) FROM message WHERE conversation_id = c.id) "
        "ORDER BY m.id DESC LIMIT ?",
        (limit,),
    ).fetchall()
    return [
        {
            "id": row["id"],
            "channel": row["channel"],
            "phone": lead_core.mask_phone(row["phone"]),
            "name": row["name"],
            "step": agent_runtime.conversation_step(conn, row["id"]),
            "messages": row["messages"],
            "last_message": (row["last_body"] or "")[:80],
            "last_status": row["last_status"],
            "last_at": row["last_at"],
        }
        for row in rows
    ]


def conversation_detail(conn: DbConnection, conversation_id: int) -> dict[str, Any] | None:
    head = conn.execute(
        "SELECT c.id, c.lead_id, c.channel, c.owner, c.owner_staff, c.owner_since, l.phone, "
        "l.name FROM conversation c JOIN lead l ON l.id = c.lead_id WHERE c.id = ?",
        (conversation_id,),
    ).fetchone()
    if head is None:
        return None
    messages = conn.execute(
        "SELECT direction, purpose, author, body, status, error, created_at FROM message "
        "WHERE conversation_id = ? ORDER BY id",
        (conversation_id,),
    ).fetchall()
    return {
        "id": head["id"],
        "lead_id": head["lead_id"],
        "channel": head["channel"],
        "phone": lead_core.mask_phone(head["phone"]),
        "name": head["name"],
        "step": agent_runtime.conversation_step(conn, conversation_id),
        "owner": head["owner"],
        "owner_staff": head["owner_staff"],
        "owner_since": head["owner_since"],
        "consent": consent_history(conn, head["phone"]),
        "messages": [dict(m) for m in messages],
    }
