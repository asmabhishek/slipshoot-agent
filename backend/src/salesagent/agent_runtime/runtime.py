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
from dataclasses import dataclass, field
from typing import Literal

from salesagent import lead_core, orders
from salesagent.agent_runtime.replies import Replies
from salesagent.agent_runtime.state import (
    SCHEMA,
    AgentState,
    NumberedOptions,
    Step,
    finish_run,
    load_state,
    save_state,
    start_run,
)
from salesagent.agent_runtime.tools import ToolBox
from salesagent.knowledge import Catalogue, Product, Variant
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
    pending_in: NumberedOptions | None
    introduce: bool = False
    parts: list[str] = field(default_factory=list)
    handover: str | None = None
    consent_change: Literal["opt_out", "opt_in"] | None = None

    def say(self, text: str) -> None:
        self.parts.append(text)


class AgentRuntime:
    def __init__(self, llm: LlmGateway, catalogue: Catalogue) -> None:
        self._llm = llm
        self._catalogue = catalogue
        self._replies = Replies(catalogue)

    def request_for(
        self, conn: sqlite3.Connection, conversation_id: int, text: str
    ) -> UnderstandRequest:
        """What the model needs to read this message: the text, plus what we last asked for."""
        return self._request(load_state(conn, conversation_id), text)

    @staticmethod
    def _request(state: AgentState, text: str) -> UnderstandRequest:
        pending = state.pending
        expecting = None if pending and pending["kind"] == "variant" else _EXPECTING.get(state.step)
        return UnderstandRequest(
            text, expecting, state.language, has_numbered_options=bool(pending)
        )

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
        lang = state.language or "en"
        text = self._replies.followup(
            cart, lead.name, bool(lead.address), bool(lead.pincode), state.step, stage, lang
        )
        return FollowupContent(
            text=text,
            template="cart_reminder",
            # Hinglish customers get the English template: there is no Latin-script Hindi code.
            template_language="hi" if lang == "hi" else "en",
            params=self._replies.followup_params(cart, lead.name, lang),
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
        image_sha256: str | None = None,
    ) -> AgentReply:
        """Runs one customer turn. ``text`` is None for non-text messages.

        ``introduced`` says whether the customer has actually received a reply from us. The caller
        knows (it owns message delivery); if omitted, a conversation past its first turn counts.
        """
        state = load_state(conn, conversation_id)
        step_before = state.step
        replies = self._replies
        lang: Language = state.language or "en"
        introduce = state.is_new if introduced is None else not introduced
        if image_sha256 is not None:
            return self._handle_image(
                conn, state, lead_id, conversation_id, text, image_sha256, introduce
            )
        if text is None:
            run_id = start_run(conn, conversation_id, "unsupported", step_before)
            parts = [replies.intro(lang)] if introduce else []
            parts.append(replies.unsupported(lang))
            if state.is_new:
                state.step = "browsing"
            save_state(conn, state)
            finish_run(conn, run_id, state.step)
            return AgentReply("\n\n".join(parts), state.step, language=lang)

        understanding = understanding or self.interpret(self._request(state, text))
        lang = lang if understanding.intent == "provide_details" else understanding.language or lang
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
            introduce=introduce,
        )
        if state.pending and state.pending["kind"] == "product" and state.pending["mode"] == "add":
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
            "\n\n".join(turn.parts), state.step, turn.handover, lang, turn.consent_change
        )

    def _handle_image(
        self,
        conn: sqlite3.Connection,
        state: AgentState,
        lead_id: int,
        conversation_id: int,
        caption: str | None,
        image_sha256: str,
        introduce: bool,
    ) -> AgentReply:
        lang = state.language or "en"
        step_before = state.step
        run_id = start_run(conn, conversation_id, "image_match", step_before)
        tools = ToolBox(conn, run_id, self._catalogue, lead_id)
        matches = tools.match_catalogue_demo_image(image_sha256)
        exact_sample = bool(matches)
        if not matches and caption:
            matches = tools.search_catalogue(caption)
        parts = [self._replies.intro(lang)] if introduce else []
        if matches:
            shown = matches[:_MAX_OPTIONS]
            state.pending = {
                "kind": "product",
                "mode": "info",
                "options": [product.id for product in shown],
            }
            parts.append(self._replies.image_matches(shown, exact_sample, lang))
        else:
            state.pending = None
            parts.append(self._replies.image_not_matched(lang))
        if state.step == "new":
            state.step = "browsing"
        save_state(conn, state)
        finish_run(conn, run_id, state.step)
        return AgentReply("\n\n".join(parts), state.step, language=lang)

    def _run(self, t: _Turn) -> None:
        u, s, r, lang = t.understanding, t.state, self._replies, t.lang
        intent = u.intent
        if t.introduce:
            t.say(r.intro(lang))

        if intent == "human":
            t.say(r.human(lang))
            t.handover = "Customer asked to speak to a person"
            s.step = "handover"
            s.pending = None
        elif intent == "opt_out":
            t.say(r.opt_out(lang))
            t.consent_change = "opt_out"
            s.pending = None
        elif intent == "opt_in":
            t.say(r.opt_in(lang))
            t.consent_change = "opt_in"
        elif intent == "cancel":
            t.tools.clear_cart()
            s.step, s.focus_product_id = "browsing", None
            s.pending = None
            t.say(r.cancelled(lang))
        elif intent == "change_details" and u.field:
            s.step = "collecting_name" if u.field == "name" else "collecting_address"
            t.say(r.ask_new(u.field, lang))
        elif intent == "confirm":
            self._confirm(t)
        elif intent == "decline":
            if s.pending and s.pending["kind"] == "variant":
                s.pending = None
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
        elif intent in _SHOPPING_INTENTS and self._shopping(t):
            pass
        elif intent == "thanks":
            t.say(r.thanks(lang))
        elif intent == "greeting":
            if s.is_new:
                self._show_catalogue(t)
            else:
                t.say(r.ask_need(lang))
                self._advance(t, summary=False)
        else:
            t.say(r.fallback(lang))
            self._advance(t, summary=False)

    def _advance(self, t: _Turn, summary: bool, summary_shown: bool = False) -> None:
        """Moves to the next missing piece of the order and asks for it."""
        r, lang, s = self._replies, t.lang, t.state
        if s.pending and s.pending["kind"] == "variant":
            product = self._catalogue.get(s.pending["product_id"])
            if product:
                t.say(r.choose_variant(product, lang))
                s.pending["options"] = [v.id for v in product.variants]
                return
            t.say(r.option_unavailable(lang))
            s.pending = None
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
        r, lang, s = self._replies, t.lang, t.state
        if s.pending and s.pending["kind"] == "variant":
            self._advance(t, summary=True)
            return
        cart = t.tools.cart()
        lead = lead_core.get_lead(t.conn, t.lead_id)
        ready = cart is not None and bool(cart.lines) and lead.details_complete
        if t.step_before == "awaiting_confirmation" and ready:
            order = t.tools.confirm_order()
            s.step, s.focus_product_id = "ordered", None
            s.pending = None
            t.say(r.confirmed(order, lead.name or "", lang))
        elif cart is not None and cart.lines:
            self._advance(t, summary=True)
        else:
            t.say(r.nothing_to_confirm(lang))
            t.say(r.ask_need(lang))

    def _show_catalogue(self, t: _Turn) -> None:
        t.say(self._replies.catalogue_list(t.lang))
        t.state.pending = {
            "kind": "product",
            "mode": "info",
            "options": [p.id for p in self._catalogue.products],
        }

    def _shopping(self, t: _Turn) -> bool:
        """Product questions, catalogue browsing and adding to the cart. False if not applicable."""
        u, s, r, lang = t.understanding, t.state, self._replies, t.lang
        pending = t.pending_in
        numbers = u.option_numbers or ((u.bare_number,) if u.bare_number is not None else ())
        if pending and numbers:
            self._choose_numbered(t, pending, numbers)
            return True

        matches = t.tools.search_catalogue(t.text)
        if u.intent == "browse" and not matches:
            self._show_catalogue(t)
            return True

        quantity = u.quantity or (pending.get("quantity") if pending else None) or 1
        mode: Literal["add", "info"] = "add" if u.intent == "add_item" else "info"
        if pending and pending["kind"] == "product":
            matches = [p for p in matches if p.id in pending["options"]] or matches
            if pending["mode"] == "add":
                mode = "add"

        if len(matches) > 1:
            shown = matches[:_MAX_OPTIONS]
            t.say(r.choose_product(shown, lang))
            s.pending = {
                "kind": "product", "options": [p.id for p in shown], "mode": mode,
                "quantity": quantity,
            }  # fmt: skip
            return True

        variant_menu = pending if pending and pending["kind"] == "variant" else None
        product: Product | None
        if matches:
            product = matches[0]
        elif variant_menu:
            product = self._catalogue.get(variant_menu["product_id"])
        elif u.intent == "add_item" and s.focus_product_id:
            product = self._catalogue.get(s.focus_product_id)
        else:
            product = None

        if product is None:
            if u.intent == "add_item":
                t.say(r.which_product(lang))
                return True
            return False
        s.focus_product_id = product.id

        if variant_menu and product.id != variant_menu["product_id"]:
            variant_menu = None
        if mode == "add" or variant_menu:
            remaining = variant_menu.get("remaining", []) if variant_menu else []
            self._add_products(t, [product.id, *remaining], quantity, product.match_variant(t.text))
        else:
            t.say(r.product_info(product, lang))
        return True

    def _choose_numbered(
        self, t: _Turn, pending: NumberedOptions, numbers: tuple[int, ...]
    ) -> None:
        r, lang = self._replies, t.lang
        options = pending["options"]
        t.state.pending = pending
        if any(not 1 <= n <= len(options) for n in numbers) or (
            pending["kind"] == "variant" and len(numbers) != 1
        ):
            t.say(r.invalid_option(len(options), lang))
            return

        if pending["kind"] == "variant":
            product = self._catalogue.get(pending["product_id"])
            variant = product.variant(options[numbers[0] - 1]) if product else None
            if variant is None:
                t.say(r.option_unavailable(lang))
                self._show_catalogue(t)
                return
            self._add_products(
                t, [pending["product_id"], *pending.get("remaining", [])],
                pending["quantity"] or 1, variant,
            )  # fmt: skip
            return

        selected_ids = list(dict.fromkeys(options[n - 1] for n in numbers))
        adding = t.understanding.intent == "add_item"
        if pending["mode"] == "add":
            t.state.pending = None
        if adding or pending["mode"] == "add":
            quantity = 1 if adding else pending.get("quantity") or 1
            self._add_products(t, selected_ids, quantity)
        else:
            for product_id in selected_ids:
                if (product := self._catalogue.get(product_id)) is None:
                    t.say(r.option_unavailable(lang))
                    self._show_catalogue(t)
                    return
                t.state.focus_product_id = product.id
                t.say(r.product_info(product, lang))

    def _add_products(
        self, t: _Turn, product_ids: list[str], quantity: int, first_variant: Variant | None = None
    ) -> None:
        r, lang, s = self._replies, t.lang, t.state
        if s.pending and s.pending["kind"] == "variant":
            s.pending = None
        added = False
        for i, product_id in enumerate(product_ids):
            product = self._catalogue.get(product_id)
            if product is None:
                t.say(r.option_unavailable(lang))
                continue
            s.focus_product_id = product.id
            variant = first_variant if i == 0 else None
            if variant is None and len(product.variants) == 1:
                variant = product.variants[0]
            if variant is None:
                t.say(r.choose_variant(product, lang))
                if added and s.step == "awaiting_confirmation":
                    s.step = "review"
                s.pending = {
                    "kind": "variant",
                    "product_id": product.id,
                    "options": [v.id for v in product.variants],
                    "quantity": quantity,
                    "remaining": product_ids[i + 1 :],
                }
                return
            result = t.tools.add_to_cart(product, variant, quantity)
            if not result.added:
                t.say(r.low_stock(product, variant, result.available, lang))
                continue
            added = True
            if (cart := t.tools.cart()) is not None:
                t.say(r.added(product, variant, quantity, cart, lang))
        self._advance(t, summary=added)
