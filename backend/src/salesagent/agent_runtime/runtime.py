"""Single agent with a state machine and typed tools. No provider-specific code.

The model (see ``llm_gateway``) only classifies the message. This runtime decides what happens:
it applies tools to a draft order, moves the conversation through its steps, and composes the
reply from approved catalogue facts. An order is confirmed only after the customer has seen the
full summary and answered YES.

Owns: agent_state, agent_run, tool_call.
"""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Literal, cast

from salesagent import lead_core, orders
from salesagent.agent_runtime.replies import Replies
from salesagent.agent_runtime.state import (
    SCHEMA,
    AgentState,
    Step,
    finish_run,
    load_state,
    save_state,
    start_run,
)
from salesagent.agent_runtime.tools import ToolBox
from salesagent.knowledge import BusinessProfile, Catalogue, Product
from salesagent.llm_gateway import Field, Language, LlmGateway, Understanding, UnderstandRequest

__all__ = [
    "CART_STEPS",
    "SCHEMA",
    "AgentReply",
    "AgentRuntime",
    "FollowupContent",
    "conversation_step",
]

logger = logging.getLogger(__name__)


def conversation_step(conn: sqlite3.Connection, conversation_id: int) -> str:
    """Where the conversation is in the order flow, for read-only views."""
    return load_state(conn, conversation_id).step


_EXPECTING: dict[str, Field] = {"collecting_name": "name", "collecting_address": "address"}
_SHOPPING_INTENTS = {"add_item", "product_info", "browse", "other", "greeting"}
_MAX_OPTIONS = 6
# Steps where an order is open but unfinished: the cart is worth a reminder.
CART_STEPS = ("collecting_name", "collecting_address", "awaiting_confirmation", "review")


@dataclass(frozen=True)
class FollowupContent:
    """One reminder, prepared both ways: free text and the values for an approved template."""

    text: str
    template: str
    template_language: str
    params: tuple[str, ...]


@dataclass(frozen=True)
class AgentReply:
    text: str
    step: str
    handover_reason: str | None = None
    language: Language = "en"
    consent_change: Literal["opt_out", "opt_in"] | None = None
    order_confirmed: bool = False


@dataclass
class _Turn:
    text: str
    understanding: Understanding
    lang: Language
    state: AgentState
    tools: ToolBox
    lead_id: int
    conn: sqlite3.Connection
    step_before: Step
    pending_in: dict[str, Any] | None
    replies: Replies
    profile: BusinessProfile
    is_open: bool = True
    introduce: bool = False
    parts: list[str] = field(default_factory=list)
    handover: str | None = None
    consent_change: Literal["opt_out", "opt_in"] | None = None
    order_confirmed: bool = False

    def say(self, text: str) -> None:
        self.parts.append(text)


class AgentRuntime:
    def __init__(
        self,
        llm: LlmGateway,
        catalogue: Catalogue,
        profile: Callable[[], BusinessProfile],
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        """``profile`` returns the current business profile, so edits apply from the next turn."""
        self._llm = llm
        self._catalogue = catalogue
        self._profile = profile
        self._clock = clock or (lambda: datetime.now(UTC))

    def _replies_for(self, channel: str) -> tuple[BusinessProfile, Replies]:
        profile = self._profile().for_channel(channel)
        return profile, Replies(self._catalogue, profile, channel)

    def request_for(
        self, conn: sqlite3.Connection, conversation_id: int, text: str
    ) -> UnderstandRequest:
        """What the model needs to read this message: the text, plus what we last asked for."""
        state = load_state(conn, conversation_id)
        return UnderstandRequest(text, _EXPECTING.get(state.step), state.language)

    def interpret(self, request: UnderstandRequest) -> Understanding:
        """Calls the model. Slow for a network model, so callers do it outside a transaction."""
        return self._llm.understand(request)

    def followup_text(
        self, conn: sqlite3.Connection, conversation_id: int, lead_id: int, stage: int
    ) -> FollowupContent | None:
        """A cart reminder in the customer's language, or None if there is nothing to remind about.

        Returns the free-text wording (for inside the 24-hour window) and the values for the
        approved template (for outside it). Which one is sent is the policy engine's decision at
        send time. Sending changes no state: the customer's reply continues from where they were.
        """
        state = load_state(conn, conversation_id)
        cart = orders.get_draft(conn, lead_id)
        if cart is None or not cart.lines or state.step not in CART_STEPS:
            return None
        lead = lead_core.get_lead(conn, lead_id)
        profile, replies = self._replies_for("whatsapp")
        lang = cast(Language, profile.language(state.language))
        text = replies.followup(
            cart, lead.name, bool(lead.address), bool(lead.pincode), state.step, stage, lang
        )
        return FollowupContent(
            text=text,
            template="cart_reminder",
            # Hinglish customers get the English template: there is no Latin-script Hindi code.
            template_language="hi" if lang == "hi" else "en",
            params=replies.followup_params(cart, lead.name, lang),
        )

    def handle(
        self,
        conn: sqlite3.Connection,
        *,
        conversation_id: int,
        lead_id: int,
        text: str | None,
        understanding: Understanding | None = None,
        introduced: bool | None = None,
        channel: str = "whatsapp",
    ) -> AgentReply:
        """Runs one customer turn. ``text`` is None for non-text messages.

        ``introduced`` says whether the customer has actually received a reply from us. The caller
        knows (it owns message delivery); if omitted, a conversation past its first turn counts.
        """
        state = load_state(conn, conversation_id)
        step_before = state.step
        profile, replies = self._replies_for(channel)
        lang = cast(Language, profile.language(state.language))
        introduce = state.is_new if introduced is None else not introduced
        if text is None:
            run_id = start_run(conn, conversation_id, "unsupported", step_before)
            parts = [replies.intro(lang)] if introduce else []
            parts.append(replies.unsupported(lang))
            if state.is_new:
                state.step = "browsing"
            save_state(conn, state)
            finish_run(conn, run_id, state.step)
            return AgentReply("\n\n".join(parts), state.step, language=lang)

        understanding = understanding or self._llm.understand(
            UnderstandRequest(text, _EXPECTING.get(state.step), state.language)
        )
        if understanding.intent != "provide_details":
            lang = cast(Language, profile.language(understanding.language or lang))
        state.language = lang
        run_id = start_run(conn, conversation_id, understanding.intent, step_before)
        turn = _Turn(
            text=text,
            understanding=understanding,
            lang=lang,
            state=state,
            tools=ToolBox(conn, run_id, self._catalogue, lead_id),
            lead_id=lead_id,
            conn=conn,
            step_before=step_before,
            pending_in=state.pending,
            replies=replies,
            profile=profile,
            is_open=profile.hours.is_open(self._clock()),
            introduce=introduce,
        )
        state.pending = None
        self._run(turn)
        if state.step == "new":
            state.step = "browsing"
        save_state(conn, state)
        finish_run(conn, run_id, state.step)
        logger.info(
            "agent turn run=%s intent=%s step=%s->%s language=%s handover=%s",
            run_id, understanding.intent, step_before, state.step, lang, bool(turn.handover),
        )  # fmt: skip
        return AgentReply(
            "\n\n".join(turn.parts),
            state.step,
            turn.handover,
            lang,
            turn.consent_change,
            turn.order_confirmed,
        )

    def _run(self, t: _Turn) -> None:
        u, s, r, lang = t.understanding, t.state, t.replies, t.lang
        intent = u.intent
        if t.introduce:
            t.say(r.intro(lang))
            if not t.is_open:
                t.say(r.closed(lang))

        if intent == "human":
            t.say(r.human(lang))
            if not t.is_open and not t.introduce:
                t.say(r.closed(lang))
            t.handover = "Customer asked to speak to a person"
            s.step = "handover"
        elif intent == "opt_out":
            t.say(r.opt_out(lang))
            t.consent_change = "opt_out"
        elif intent == "opt_in":
            t.say(r.opt_in(lang))
            t.consent_change = "opt_in"
        elif intent == "cancel":
            t.tools.clear_cart()
            s.step, s.focus_product_id = "browsing", None
            t.say(r.cancelled(lang))
        elif intent == "change_details" and u.field:
            s.step = "collecting_name" if u.field == "name" else "collecting_address"
            t.say(r.ask_new(u.field, lang))
        elif intent == "confirm":
            self._confirm(t)
        elif intent == "decline":
            if t.step_before == "awaiting_confirmation":
                s.step = "review"
                t.say(r.ask_change(lang))
            else:
                t.say(r.declined(lang))
                self._advance(t, summary=False)
        elif intent == "remove_item":
            named = t.tools.search_catalogue(t.text)
            focus = self._catalogue.get(s.focus_product_id) if s.focus_product_id else None
            targets = named or ([focus] if focus else [])
            removed = sum(t.tools.remove_from_cart(p.id) for p in targets)
            t.say(r.removed(removed, lang))
            self._advance(t, summary=True)
        elif intent == "provide_details" and (u.name or u.address or u.pincode):
            t.tools.save_details(u.name, u.address, u.pincode)
            self._advance(t, summary=True)
            if not t.tools.cart():
                t.say(r.ask_need(lang))
        elif intent == "view_cart":
            cart = t.tools.cart()
            if cart and cart.lines:
                lead = lead_core.get_lead(t.conn, t.lead_id)
                t.say(r.summary(cart, lead.name, lead.address, lead.pincode, lang))
                self._advance(t, summary=False, summary_shown=True)
            else:
                t.say(r.cart_empty(lang))
                t.say(r.ask_need(lang))
        elif intent == "policy" and u.topic:
            t.say(r.policy(u.topic, lang))
            self._advance(t, summary=False)
        elif (intent in _SHOPPING_INTENTS or t.pending_in) and self._shopping(t):
            pass
        elif intent == "thanks":
            t.say(r.thanks(lang))
        elif intent == "greeting":
            t.say(r.ask_need(lang))
            self._advance(t, summary=False)
        else:
            t.say(r.fallback(lang))
            self._advance(t, summary=False)

    def _advance(self, t: _Turn, summary: bool, summary_shown: bool = False) -> None:
        """Moves to the next missing piece of the order and asks for it."""
        r, lang, s = t.replies, t.lang, t.state
        cart = t.tools.cart()
        if cart is None or not cart.lines:
            s.step = "browsing"
            return
        lead = lead_core.get_lead(t.conn, t.lead_id)
        if not lead.name:
            s.step = "collecting_name"
            t.say(r.ask_name(lang))
        elif not lead.address:
            s.step = "collecting_address"
            t.say(r.ask_address(lead.name, lang))
        elif not lead.pincode:
            s.step = "collecting_address"
            t.say(r.ask_pincode(lang))
        else:
            # The customer must have seen the current summary before they can confirm.
            show = (summary or t.step_before != "awaiting_confirmation") and not summary_shown
            s.step = "awaiting_confirmation"
            if show:
                t.say(r.summary(cart, lead.name, lead.address, lead.pincode, lang))
            t.say(r.ask_confirm(lang))

    def _confirm(self, t: _Turn) -> None:
        r, lang, s = t.replies, t.lang, t.state
        cart = t.tools.cart()
        lead = lead_core.get_lead(t.conn, t.lead_id)
        ready = cart is not None and bool(cart.lines) and lead.details_complete
        if t.step_before == "awaiting_confirmation" and ready:
            order = t.tools.confirm_order()
            s.step, s.focus_product_id = "ordered", None
            t.order_confirmed = True
            t.say(r.confirmed(order, lead.name or "", lang))
            limit = t.profile.handover.order_total_above
            shipping = self._catalogue.shipping
            total = orders.totals(order.lines, shipping.free_above, shipping.fee).total
            if limit and total > limit:
                t.say(r.high_value(lang))
                t.handover = f"High-value order {order.id} (total {total}) above {limit}"
        elif cart is not None and cart.lines:
            self._advance(t, summary=True)
        else:
            t.say(r.nothing_to_confirm(lang))
            t.say(r.ask_need(lang))

    def _shopping(self, t: _Turn) -> bool:
        """Product questions, catalogue browsing and adding to the cart. False if not applicable."""
        u, s, r, lang = t.understanding, t.state, t.replies, t.lang
        pending = t.pending_in
        options: list[str] = pending["options"] if pending else []
        mode: str | None = pending["mode"] if pending else None
        quantity = u.quantity or (pending.get("quantity") if pending else None)
        matches = t.tools.search_catalogue(t.text)
        product: Product | None = None
        variant = None

        if pending and u.bare_number is not None:
            index = u.bare_number - 1
            if not 0 <= index < len(options):
                t.say(r.invalid_option(len(options), lang))
                t.state.pending = pending
                return True
            if pending["kind"] == "product":
                product = self._catalogue.get(options[index])
            else:
                product = self._catalogue.get(pending["product_id"])
                variant = product.variant(options[index]) if product else None
        else:
            narrowed = matches
            if pending and pending["kind"] == "product":
                narrowed = [p for p in matches if p.id in options] or matches
            if pending and pending["kind"] == "variant" and not matches:
                product = self._catalogue.get(pending["product_id"])
            elif len(narrowed) > 1:
                mode = "add" if u.intent == "add_item" or mode == "add" else "info"
                shown = narrowed[:_MAX_OPTIONS]
                t.say(r.choose_product(shown, lang))
                s.pending = {"kind": "product", "options": [p.id for p in shown], "mode": mode,
                             "quantity": quantity}  # fmt: skip
                return True
            elif narrowed:
                product = narrowed[0]
            elif u.intent == "add_item" and s.focus_product_id:
                product = self._catalogue.get(s.focus_product_id)
            elif u.intent == "browse":
                t.say(r.catalogue_list(lang))
                s.pending = {"kind": "product", "mode": "info",
                             "options": [p.id for p in self._catalogue.products]}  # fmt: skip
                return True
            if product is None:
                if u.intent == "add_item":
                    t.say(r.which_product(lang))
                    return True
                return False

        if product is None:
            return False
        if variant is None:
            variant = product.match_variant(t.text)
        s.focus_product_id = product.id

        if u.intent != "add_item" and mode != "add":
            t.say(r.product_info(product, lang))
            return True
        if variant is None:
            t.say(r.choose_variant(product, lang))
            s.pending = {
                "kind": "variant",
                "product_id": product.id,
                "mode": "add",
                "options": [v.id for v in product.variants],
                "quantity": quantity,
            }
            return True

        result = t.tools.add_to_cart(product, variant, quantity or 1)
        if not result.added:
            t.say(r.low_stock(product, variant, result.available, lang))
            self._advance(t, summary=False)
            return True
        cart = t.tools.cart()
        if cart is not None:
            t.say(r.added(product, variant, quantity or 1, cart, lang))
        self._advance(t, summary=True)
        return True
