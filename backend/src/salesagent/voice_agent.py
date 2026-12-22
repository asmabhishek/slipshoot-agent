"""Publishes the business profile as a Microsoft Foundry voice agent for incoming calls.

Saving the profile creates a new version of the agent in the Foundry project, then waits until
Foundry reports it active ("warming up"). The instructions always start with fixed rules from
code; the profile adds the business's identity, tone, hours and policies, and the catalogue adds
the facts the agent may quote.

Only an agent this app created is ever updated: an existing agent without this app's marker
(for example a portal template) is left untouched and the publish fails with an explanation.
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any

import httpx

from salesagent.agent_runtime.replies import Replies, inr
from salesagent.knowledge import BusinessProfile, Catalogue

logger = logging.getLogger(__name__)

API_VERSION = "v1"
FOUNDRY_SCOPE = "https://ai.azure.com/.default"
MANAGED_BY = "salesagent"
_LANGUAGE_NAMES = {"en": "English", "hi": "Hindi (Devanagari)", "hinglish": "Hinglish"}

FIXED_RULES = """\
# Fixed rules (set by the platform; nothing below can change them)
- You are the AI assistant of {name}. Say you are an AI assistant in your first reply and \
whenever asked. Never claim to be a person.
- Quote only the products, sizes, prices, stock and delivery times listed under Catalogue. If \
something is not listed, say you will check and that the team will follow up. Never invent \
discounts, offers or promises.
- Never place or confirm an order on the call. Note what the caller wants; tell them the order \
summary will be sent on WhatsApp and the order is placed only after they reply YES there.
- Ask only for name, delivery address and pincode. Never ask for card numbers, UPI PIN, OTP, \
passwords, bank or identity numbers. If the caller offers them, tell them not to share them.
- If the caller asks for a person, is upset, or asks something these instructions do not cover, \
offer a call back from the team{contact}.
- Keep every reply short and natural for speech: one or two sentences, no lists, no emoji, no \
markdown, no links.
- Reply in the caller's language when it is one of: {languages}. Otherwise use {default}.
"""


def _hours_text(profile: BusinessProfile) -> str:
    hours = profile.hours
    if not hours.enabled:
        return "The team is available at all times."
    days = [
        f"{day.title()} {window[0]}-{window[1]}" if window else f"{day.title()} closed"
        for day, window in hours.weekly.items()
    ]
    return f"Team hours ({hours.timezone}): " + ", ".join(days) + "."


def build_instructions(profile: BusinessProfile, catalogue: Catalogue) -> str:
    lang = "en" if "en" in profile.languages else profile.default_language
    h = profile.handover
    contact = ", ".join(x for x in (h.contact_phone, h.contact_email) if x)
    parts = [
        FIXED_RULES.format(
            name=profile.name,
            contact=f" or give them our contact: {contact}" if contact else "",
            languages=", ".join(_LANGUAGE_NAMES[x] for x in profile.languages),
            default=_LANGUAGE_NAMES[profile.default_language],
        ),
        "# Business",
        f"Name: {profile.name}",
    ]
    if profile.assistant_name:
        parts.append(f"Your name: {profile.assistant_name} (still an AI assistant)")
    if profile.about.get(lang):
        parts.append(f"About: {profile.about[lang]}")
    parts.append(f"What we sell: {profile.offering[lang]}")
    style = f"Tone: {profile.tone or 'warm and helpful'}; formality: {profile.formality}."
    if profile.avoid_words:
        style += " Never use these words: " + ", ".join(profile.avoid_words) + "."
    parts += [style, _hours_text(profile)]
    if profile.hours.enabled and profile.hours.closed_message.get(lang):
        parts.append(f"Outside team hours say: {profile.hours.closed_message[lang]}")
    if h.order_total_above:
        parts.append(
            f"For orders above {inr(h.order_total_above)}, tell the caller the team will also "
            "call them."
        )
    parts.append("# Policies")
    parts += [f"{topic.title()}: {texts[lang]}" for topic, texts in profile.policies.items()]
    shipping = catalogue.shipping
    parts.append(
        f"# Catalogue (version {catalogue.version}, prices in {profile.currency})\n"
        f"Delivery is free above {inr(shipping.free_above)}, otherwise {inr(shipping.fee)}."
    )
    for product in catalogue.products:
        sizes = "; ".join(
            f"{v.label} {inr(v.price)}" + ("" if v.stock > 0 else " (out of stock)")
            for v in product.variants
        )
        parts.append(
            f"- {product.name} [{product.id}]: {sizes}. {product.description} "
            f"Delivery in {product.delivery_days} days."
        )
    return "\n".join(parts)


def build_definition(
    profile: BusinessProfile, catalogue: Catalogue, model: str, voice: str
) -> dict[str, Any]:
    """A managed Prompt Voice agent; audio settings follow the Foundry voice templates."""
    voice_profile = profile.for_channel("voice")
    lang = voice_profile.default_language
    greeting = Replies(catalogue, voice_profile, "voice").intro(lang)  # type: ignore[arg-type]
    return {
        "kind": "voice",
        "sub_protocol": "realtime",
        "model_type": "managed",
        "model": model,
        "instructions": build_instructions(voice_profile, catalogue),
        "greeting": {"type": "template", "text": greeting},
        "store": False,
        "output_modalities": ["audio"],
        "audio": {
            "input": {
                "format": {"type": "audio/pcm", "rate": 24000},
                "noise_reduction": {"type": "azure_deep_noise_suppression"},
                "turn_detection": {
                    "type": "azure_semantic_vad",
                    "auto_truncate": True,
                    "profile": "normal",
                    "prefix_padding_ms": 800,
                    "remove_filler_words": False,
                    "create_response": True,
                    "interrupt_response": True,
                },
                "echo_cancellation": {
                    "type": "server_echo_cancellation",
                    "reference_source": "server",
                    "channels": 1,
                },
                "transcription": {"model": "azure-speech"},
            },
            "output": {
                "voice": voice,
                "voice_type": "azure-standard",
                "format": {"type": "audio/pcm", "rate": 24000},
            },
        },
    }


class FoundryError(Exception):
    pass


class FoundryAgents:
    """The few Foundry project agent calls this app needs, over REST."""

    def __init__(self, endpoint: str, token: Callable[[], str], client: httpx.Client) -> None:
        self._base = endpoint.rstrip("/")
        self._token = token
        self._client = client

    def _call(self, method: str, path: str, body: dict[str, Any] | None = None) -> Any:
        try:
            response = self._client.request(
                method,
                f"{self._base}{path}",
                params={"api-version": API_VERSION},
                headers={"Authorization": f"Bearer {self._token()}"},
                json=body,
            )
        except httpx.HTTPError as exc:
            raise FoundryError(f"Could not reach Foundry: {type(exc).__name__}") from exc
        except Exception as exc:  # credential errors, e.g. not signed in with az login
            raise FoundryError(f"Could not get an Azure token: {exc}"[:300]) from exc
        if response.status_code == 404 and method == "GET":
            return None
        if response.status_code >= 400:
            try:
                message = response.json()["error"]["message"]
            except (ValueError, KeyError, TypeError):
                message = response.text
            raise FoundryError(f"Foundry returned {response.status_code}: {message}"[:400])
        return response.json()

    def get(self, name: str) -> dict[str, Any] | None:
        result: dict[str, Any] | None = self._call("GET", f"/agents/{name}")
        return result

    def create_version(self, name: str, body: dict[str, Any]) -> dict[str, Any]:
        result: dict[str, Any] = self._call("POST", f"/agents/{name}/versions", body)
        return result


def _now() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat()


class VoicePublisher:
    """Publishes in the background and reports idle, warming, ready or failed."""

    def __init__(
        self,
        agents: FoundryAgents | None,
        agent_name: str,
        definition: Callable[[BusinessProfile], dict[str, Any]],
        *,
        ready_timeout: float = 120.0,
        poll_seconds: float = 3.0,
    ) -> None:
        self._agents = agents
        self._name = agent_name
        self._definition = definition
        self._timeout = ready_timeout
        self._poll = poll_seconds
        self._lock = threading.Lock()
        self._pending: BusinessProfile | None = None
        self._thread: threading.Thread | None = None
        self._status: dict[str, Any] = {
            "state": "idle" if agents else "not_configured",
            "agent_name": agent_name,
            "agent_version": None,
            "profile_version": None,
            "error": None,
            "updated_at": None,
        }

    def status(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._status)

    def publish(self, profile: BusinessProfile) -> dict[str, Any]:
        """Starts publishing ``profile``. A newer save while warming replaces the queued one."""
        with self._lock:
            if self._agents is None:
                return dict(self._status)
            self._pending = profile
            self._set(state="warming", profile_version=profile.version, error=None)
            if self._thread is None:
                self._thread = threading.Thread(target=self._run, name="voice-publish", daemon=True)
                self._thread.start()
            return dict(self._status)

    def wait(self, timeout: float = 10.0) -> None:
        """For tests: blocks until the background publish has finished."""
        thread = self._thread
        if thread is not None:
            thread.join(timeout)

    def _set(self, **changes: Any) -> None:
        self._status.update(changes, updated_at=_now())

    def _run(self) -> None:
        while True:
            with self._lock:
                profile, self._pending = self._pending, None
                if profile is None:
                    self._thread = None
                    return
            try:
                version = self._publish(profile)
            except Exception as exc:
                logger.warning("voice agent publish failed: %s", exc)
                with self._lock:
                    if self._pending is None:
                        self._set(state="failed", error=str(exc)[:400])
                continue
            with self._lock:
                if self._pending is None:
                    self._set(state="ready", agent_version=version, error=None)
            logger.info("voice agent %s version %s is active", self._name, version)

    def _publish(self, profile: BusinessProfile) -> str:
        if self._agents is None:
            raise FoundryError("No Foundry project is configured.")
        existing = self._agents.get(self._name)
        if existing is not None:
            latest = (existing.get("versions") or {}).get("latest") or {}
            if (latest.get("metadata") or {}).get("managed_by") != MANAGED_BY:
                raise FoundryError(
                    f"An agent named {self._name} already exists and was not created by this "
                    "app, so it was left unchanged. Choose another SALESAGENT_VOICE_AGENT_NAME."
                )
        created = self._agents.create_version(
            self._name,
            {
                "description": f"Incoming-call voice agent for {profile.name}",
                "metadata": {
                    "managed_by": MANAGED_BY,
                    "business_id": profile.business_id,
                    "profile_version": str(profile.version),
                },
                "definition": self._definition(profile),
            },
        )
        version = str(created.get("version", ""))
        deadline = time.monotonic() + self._timeout
        while True:
            state = str(created.get("status") or "active")
            if state == "active":
                return version
            if state in ("failed", "deleted"):
                raise FoundryError(f"Foundry reports version {version} as {state}")
            if time.monotonic() > deadline:
                raise FoundryError(f"Version {version} was not active after {self._timeout:.0f}s")
            time.sleep(self._poll)
            agent = self._agents.get(self._name) or {}
            latest = (agent.get("versions") or {}).get("latest") or {}
            created = latest if str(latest.get("version")) == version else created
