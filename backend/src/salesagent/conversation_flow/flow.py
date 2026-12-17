from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from salesagent import audit, handover_tasks, ingestion, lead_core
from salesagent.agent_runtime import AgentRuntime
from salesagent.contact_policy import Denied, PolicyEngine
from salesagent.dispatcher import Dispatcher
from salesagent.llm_gateway import SpokenAudio, VoiceGateway, spoken_text
from salesagent.persistence import Database

SCHEMA = """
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

CHANNEL = "whatsapp"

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


def _ensure_conversation(conn: sqlite3.Connection, lead_id: int, channel: str, now: str) -> int:
    conn.execute(
        "INSERT OR IGNORE INTO conversation (lead_id, channel, created_at) VALUES (?, ?, ?)",
        (lead_id, channel, now),
    )
    row = conn.execute("SELECT id FROM conversation WHERE lead_id = ?", (lead_id,)).fetchone()
    return int(row["id"])


class ConversationFlow:
    def __init__(
        self,
        db: Database,
        agent: AgentRuntime,
        policy: PolicyEngine,
        dispatcher: Dispatcher,
        voice: VoiceGateway | None = None,
    ) -> None:
        self._db = db
        self._agent = agent
        self._policy = policy
        self._dispatcher = dispatcher
        self._voice = voice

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
        is_text = message.get("type") == "text"
        text = str(message["text"]["body"]) if is_text else None
        now = datetime.now(UTC).isoformat()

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
                (conversation_id, message["id"], text or f"[{message.get('type')}]", now),
            )
            inbound_id = conn.execute(
                "SELECT id FROM message WHERE provider_message_id = ?", (message["id"],)
            ).fetchone()["id"]
            replied = conn.execute(
                "SELECT id FROM message WHERE in_reply_to = ?", (inbound_id,)
            ).fetchone()
            request = (
                None
                if replied or text is None
                else self._agent.request_for(conn, conversation_id, text)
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
                reply = self._agent.handle(
                    conn,
                    conversation_id=conversation_id,
                    lead_id=lead.id,
                    text=text,
                    understanding=understanding,
                )
                outbound_id = int(
                    conn.execute(
                        "INSERT INTO message (conversation_id, direction, in_reply_to, body, "
                        "status, created_at) VALUES (?, 'out', ?, ?, 'pending', ?)",
                        (conversation_id, inbound_id, reply.text, now),
                    ).lastrowid
                    or 0
                )
                if reply.handover_reason:
                    handover_tasks.create_task(conn, lead.id, "handover", reply.handover_reason)
        self._deliver(outbound_id)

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
            lead, _ = lead_core.upsert_whatsapp_lead(conn, phone, None, None)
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
            )
            conn.execute(
                "INSERT INTO message (conversation_id, direction, in_reply_to, body, status, "
                "created_at) VALUES (?, 'out', ?, ?, 'spoken', ?)",
                (conversation_id, inbound_id, reply.text, now),
            )
            if reply.handover_reason:
                handover_tasks.create_task(conn, lead.id, "handover", reply.handover_reason)
        spoken = spoken_text(reply.text, reply.language)
        return VoiceTurnResult(transcript, reply.text, spoken, self._voice.synthesize(spoken))

    def _deliver(self, outbound_id: int) -> None:
        with self._db.transaction() as conn:
            row = conn.execute(
                "SELECT m.body, m.status, c.last_inbound_at, l.phone FROM message m "
                "JOIN conversation c ON c.id = m.conversation_id JOIN lead l ON l.id = c.lead_id "
                "WHERE m.id = ?",
                (outbound_id,),
            ).fetchone()
            if row["status"] != "pending":
                return
            last_inbound = (
                datetime.fromisoformat(row["last_inbound_at"]) if row["last_inbound_at"] else None
            )
            decision = self._policy.decide(conn, CHANNEL, row["phone"], row["body"], last_inbound)
            if isinstance(decision, Denied):
                conn.execute(
                    "UPDATE message SET status = 'denied', error = ? WHERE id = ?",
                    (decision.reason, outbound_id),
                )
                audit.record(
                    conn, "policy", "outbound.denied", f"message:{outbound_id}", decision.reason
                )
                return
        result = self._dispatcher.dispatch(decision)
        if not result.ok and result.retryable:
            raise DeliveryRetry(result.error or "Provider unavailable")
        with self._db.transaction() as conn:
            if result.ok:
                conn.execute(
                    "UPDATE message SET status = 'sent', provider_message_id = ? WHERE id = ?",
                    (result.provider_message_id, outbound_id),
                )
            else:
                conn.execute(
                    "UPDATE message SET status = 'failed', error = ? WHERE id = ?",
                    (result.error, outbound_id),
                )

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


def transcript(conn: sqlite3.Connection, phone: str) -> list[dict[str, Any]]:
    rows = conn.execute(
        "SELECT m.direction, m.body, m.status, m.error, m.created_at FROM message m "
        "JOIN conversation c ON c.id = m.conversation_id JOIN lead l ON l.id = c.lead_id "
        "WHERE l.phone = ? ORDER BY m.id",
        (lead_core.normalise_phone(phone),),
    ).fetchall()
    return [dict(row) for row in rows]
