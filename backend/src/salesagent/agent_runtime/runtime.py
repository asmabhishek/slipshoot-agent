"""Single agent with a state machine and typed tools. No provider-specific code.

The model (see ``llm_gateway``) only classifies the message. This runtime decides what happens:
it applies tools to a draft order, moves the conversation through its steps, and composes the
reply from approved catalogue facts. An order is confirmed only after the customer has seen the
full summary and answered YES.

Owns: agent_state, agent_run, tool_call.
"""

from __future__ import annotations

import logging
import re
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Literal, cast
from zoneinfo import ZoneInfo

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
from salesagent.knowledge import BusinessProfile, Catalogue, Product, Variant
from salesagent.llm_gateway import (
    Field,
    Language,
    LlmGateway,
    Speaker,
    Understanding,
    UnderstandRequest,
)

__all__ = [
    "CART_STEPS",
    "SCHEMA",
    "AgentReply",
    "AgentRuntime",
    "Cover",
    "FollowupContent",
    "cart_changed_by_staff",
    "conversation_step",
]

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class Cover:
    """The agent is standing in for the salesperson who owns the chat."""

    staff: str
    back: datetime | None = None  # when they are expected back, if known


def conversation_step(conn: sqlite3.Connection, conversation_id: int) -> str:
    """Where the conversation is in the order flow, for read-only views."""
    return load_state(conn, conversation_id).step


def cart_changed_by_staff(conn: sqlite3.Connection, conversation_id: int) -> None:
    """A person changed the cart: a YES must not confirm terms the customer has not seen."""
    state = load_state(conn, conversation_id)
    if state.step == "awaiting_confirmation":
        state.step = "review"
        save_state(conn, state)


_EXPECTING: dict[str, Field] = {"collecting_name": "name", "collecting_address": "address"}
_SHOPPING_INTENTS = {"add_item", "product_info", "browse", "other", "greeting"}
# While the customer waits for a person, the agent answers questions but does not move the sale.
_SELLING_INTENTS = {"add_item", "remove_item", "confirm", "provide_details", "change_details",
                    "cancel", "decline"}  # fmt: skip
_MAX_OPTIONS = 6
# A customer asking about money: with a recorded deal, the agent restates it.
_PRICE_WORDS = re.compile(
    r"discount|price|rate|offer|deal|cost|total|amount|kitn[ae]|daam|chhoot|%|₹|\brs\b|"
    r"छूट|कीमत|दाम|कितन",
    re.IGNORECASE,
)
# A salesperson's chat message that commits to a discount ("15% off on 25 sets").
_OFFER_WORDS = re.compile(
    r"\d+(?:\.\d+)?\s*%|discount|chhoot|छूट|(?:₹|\brs\.?)\s*\d[\d,]*\s*(?:off|less|kam)\b",
    re.IGNORECASE,
)
_OFFER_CHARS = 300


@dataclass(frozen=True)
class ChatOffer:
    """A discount a salesperson wrote in chat for the open order but did not record."""

    staff: str
    quote: str


def chat_offer(conn: sqlite3.Connection, conversation_id: int, lead_id: int) -> ChatOffer | None:
    """The latest salesperson message offering a discount since the customer's last confirmed
    order. Older offers belonged to that order."""
    row = conn.execute(
        "SELECT MAX(confirmed_at) AS at FROM sales_order WHERE lead_id = ? AND status != 'draft'",
        (lead_id,),
    ).fetchone()
    since = row["at"] if row and row["at"] else ""
    rows = conn.execute(
        "SELECT author, body FROM message WHERE conversation_id = ? AND direction = 'out' "
        "AND purpose = 'staff' AND status NOT IN ('denied', 'failed') AND created_at > ? "
        "ORDER BY id DESC LIMIT 20",
        (conversation_id, since),
    ).fetchall()
    for r in rows:
        body = str(r["body"]).strip()
        if r["author"] and _OFFER_WORDS.search(body):
            return ChatOffer(str(r["author"]), body[:_OFFER_CHARS])
    return None


_IDENTITY_RE = re.compile(
    r"\b(?:are you (?:an? )?(?:ai|agent|bot|chatbot|robot|human|person)|who are you)\b",
    re.IGNORECASE,
)
_BOOKED_ORDERS_RE = re.compile(
    r"\b(?:already booked|booked (?:one |an )?order|my (?:past |previous |confirmed )?orders|"
    r"other orders|order status|orders? (?:already )?placed)\b",
    re.IGNORECASE,
)


def _person_name(name: str | None) -> str | None:
    """The name only if it could be one: a question or a sentence ("Good morning! Any update?")
    is not, even when the model was told a name was expected."""
    if not name or lead_core.contains_abuse(name):
        return None
    cleaned = name.strip().rstrip(".")
    if (
        "?" in cleaned
        or "!" in cleaned
        or any(c.isdigit() for c in cleaned)
        or len(cleaned.split()) > 5
    ):
        return None
    return cleaned or None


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
    # The customer asked for a person (as opposed to a handover the business rules started).
    wants_person: bool = False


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
    replies: Replies
    profile: BusinessProfile
    is_open: bool = True
    introduce: bool = False
    hold: bool = False
    cover: Cover | None = None
    back: str | None = None  # cover.back as the customer reads it ("tomorrow 10:00")
    offer: ChatOffer | None = None
    cart_changed: bool = False
    parts: list[str] = field(default_factory=list)
    handover: str | None = None
    consent_change: Literal["opt_out", "opt_in"] | None = None
    order_confirmed: bool = False
    wants_person: bool = False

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
        self,
        conn: sqlite3.Connection,
        conversation_id: int,
        text: str,
        history: tuple[tuple[Speaker, str], ...] = (),
    ) -> UnderstandRequest:
        """What the model needs to read this message: the text, what we last asked for, and the
        turns just before it."""
        return self._request(load_state(conn, conversation_id), text, history)

    @staticmethod
    def _request(
        state: AgentState, text: str, history: tuple[tuple[Speaker, str], ...] = ()
    ) -> UnderstandRequest:
        pending = state.pending
        expecting = None if pending and pending["kind"] == "variant" else _EXPECTING.get(state.step)
        # A salesperson spoke after the agent last asked: that question is stale, so the next
        # message must not be taken as the answer (e.g. "Good morning, any update?" as a name).
        last_out = next((who for who, _ in reversed(history) if who != "customer"), None)
        if last_out == "salesperson":
            expecting = None
        return UnderstandRequest(
            text, expecting, state.language, has_numbered_options=bool(pending), history=history
        )

    def cover_notice(
        self, reason: str, staff: str, back: datetime | None, lang: Language, channel: str
    ) -> str:
        """What the agent says when it steps in for a salesperson, in the customer's language."""
        profile, replies = self._replies_for(channel)
        return replies.cover(reason, staff, self._when(back, profile), lang)

    def handover_notice(self, staff: str | None, lang: Language, channel: str) -> str:
        """Notice when a handover is routed to a specific person, or back to the agent."""
        _, replies = self._replies_for(channel)
        return replies.handover_routed(staff, lang) if staff else replies.handover_unavailable(lang)

    def _when(self, back: datetime | None, profile: BusinessProfile) -> str | None:
        if back is None:
            return None
        local = back.astimezone(ZoneInfo(profile.hours.timezone))
        today = self._clock().astimezone(local.tzinfo).date()
        day = (
            ""
            if local.date() == today
            else "tomorrow "
            if (local.date() - today).days == 1
            else f"{local:%a} "
        )
        return f"{day}{local:%H:%M}"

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
        if cart is None or not cart.lines or state.step not in CART_STEPS or state.deadline:
            return None
        lead = lead_core.get_lead(conn, lead_id)
        profile, replies = self._replies_for("whatsapp")
        lang = cast(Language, profile.language(state.language))
        text = replies.followup(
            cart, lead.name, lead_core.plausible_address(lead.address, lead.pincode),
            bool(lead.pincode), state.step, stage, lang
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
        image_sha256: str | None = None,
        channel: str = "whatsapp",
        hold: bool = False,
        cover: Cover | None = None,
    ) -> AgentReply:
        """Runs one customer turn. ``text`` is None for non-text messages.

        ``introduced`` says whether the customer has actually received a reply from us. The caller
        knows (it owns message delivery); if omitted, a conversation past its first turn counts.
        ``hold`` means the customer is waiting for a person: questions are answered, but the order
        is not moved forward. ``cover`` means the agent stands in for the salesperson who owns the
        chat: it sells as usual, but a negotiated order waits for them to confirm it.
        """
        state = load_state(conn, conversation_id)
        step_before = state.step
        profile, replies = self._replies_for(channel)
        lang = cast(Language, profile.language(state.language))
        introduce = state.is_new if introduced is None else not introduced
        if image_sha256 is not None:
            return self._handle_image(
                conn, state, lead_id, conversation_id, text, image_sha256, introduce, replies, lang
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
            hold=hold,
            cover=cover,
            back=self._when(cover.back, profile) if cover else None,
            offer=chat_offer(conn, conversation_id, lead_id),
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
            "\n\n".join(turn.parts),
            state.step,
            turn.handover,
            lang,
            turn.consent_change,
            turn.order_confirmed,
            turn.wants_person,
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
        replies: Replies,
        lang: Language,
    ) -> AgentReply:
        step_before = state.step
        run_id = start_run(conn, conversation_id, "image_match", step_before)
        tools = ToolBox(conn, run_id, self._catalogue, lead_id)
        matches = tools.match_catalogue_demo_image(image_sha256)
        exact_sample = bool(matches)
        if not matches and caption:
            matches = tools.search_catalogue(caption)
        parts = [replies.intro(lang)] if introduce else []
        if matches:
            shown = matches[:_MAX_OPTIONS]
            state.pending = {
                "kind": "product",
                "mode": "info",
                "options": [product.id for product in shown],
            }
            parts.append(replies.image_matches(shown, exact_sample, lang))
        else:
            state.pending = None
            parts.append(replies.image_not_matched(lang))
        if state.step == "new":
            state.step = "browsing"
        save_state(conn, state)
        finish_run(conn, run_id, state.step)
        return AgentReply("\n\n".join(parts), state.step, language=lang)

    def _run(self, t: _Turn) -> None:
        r, lang, intent = t.replies, t.lang, t.understanding.intent
        if t.introduce:
            t.say(r.intro(lang))
            if not t.is_open:
                t.say(r.closed(lang))

        if lead_core.contains_abuse(t.text):
            t.state.pending = t.pending_in
            t.say(r.abuse(lang))
            t.handover = "Abusive or offensive language detected"
            t.wants_person = True
            return

        if _IDENTITY_RE.search(t.text):
            t.state.pending = t.pending_in
            t.say(r.identity(lang))
            return

        if _BOOKED_ORDERS_RE.search(t.text):
            t.state.pending = t.pending_in
            t.say(r.booked_orders(t.tools.confirmed_orders(), lang))
            return

        picking = bool(t.pending_in and t.pending_in.get("mode") == "add"
                       and t.understanding.bare_number is not None)  # fmt: skip
        if t.hold and (intent in _SELLING_INTENTS or picking):
            t.state.pending = t.pending_in  # keep any open choice for the person who takes over
            t.say(r.hold_selling(lang))
            return
        if t.hold and intent == "human":
            t.say(r.hold_note(lang))
            return
        s, u = t.state, t.understanding
        if s.offered_help and intent in ("confirm", "decline"):
            s.offered_help = False
            s.pending = t.pending_in
            if intent == "confirm":
                t.say(r.human(lang))
                city = s.destination or "destination pending"
                t.handover = f"Check expedited delivery: {city}, {s.deadline}"
                t.wants_person = True
                s.deadline = None
            else:
                s.deadline = None
                self._advance(t, summary=True)
            return
        s.offered_help = False
        if (
            not t.hold and intent in ("provide_details", "change_details", "other")
            and self._name_fragment(t)
        ):
            return
        s.awaiting_surname = False
        if u.topic == "delivery" and intent in ("policy", "add_item", "product_info", "other"):
            s.destination = u.destination or s.destination
            s.deadline = u.deadline or s.deadline
            if s.deadline and s.step == "awaiting_confirmation":
                s.step = "review"
            if intent in ("policy", "other"):
                s.pending = t.pending_in
                self._delivery(t, offer=not t.hold)
                return
        self._answer(t)
        if u.topic == "delivery" and intent in ("add_item", "product_info") and not t.handover:
            self._delivery(t, offer=not t.hold and not s.pending)
        if t.hold and intent not in ("opt_out", "opt_in", "thanks", "other"):
            t.say(r.hold_note(lang))

    def _delivery(self, t: _Turn, *, offer: bool) -> None:
        s = t.state
        product = self._catalogue.get(s.focus_product_id) if s.focus_product_id else None
        t.say(t.replies.delivery(t.tools.cart(), product, s.destination, t.lang))
        if s.deadline:
            s.offered_help = offer
            t.say(t.replies.deadline(s.deadline, offer, t.lang))

    def _name_fragment(self, t: _Turn) -> bool:
        s, u = t.state, t.understanding
        if s.step != "collecting_address" or t.cover:
            return False
        lead = lead_core.get_lead(t.conn, t.lead_id)
        if not lead.name:
            return False
        if re.search(r"\b(?:sending|giving|sent|gave)\b.*\b(?:full )?name\b", t.text, re.I):
            s.awaiting_surname = False
            t.say(t.replies.name_check(lead.name, t.lang))
            return True
        if not s.awaiting_surname:
            return False
        part = t.text.strip()
        if not u.surname or u.surname.casefold() != part.casefold():
            return False
        if not re.fullmatch(r"[^\W\d_]{2,40}", part) or part.casefold() in {
            "thanks", "hello", "okay", "yes", "no", "sorry", "address", "please", "wait",
        }:
            return False
        if s.destination and part.casefold() == s.destination.casefold():
            return False
        s.awaiting_surname = False
        t.tools.save_details(name=f"{lead.name} {part}")
        if s.deadline:
            t.say(t.replies.name_received(f"{lead.name} {part}", t.lang))
        else:
            self._advance(t, summary=True)
        return True

    def _deal_locked(self, t: _Turn, cart: orders.Order) -> None:
        """A recorded deal is changed only by a person: say so and ask them."""
        staff = t.cover.staff if t.cover else cart.deal_by or "our team"
        t.say(t.replies.deal_locked(staff, t.back, t.lang))
        t.handover = f"Customer wants to change the agreed deal: {t.text[:120]}"
        t.wants_person = t.cover is None

    def _deal(self, t: _Turn) -> orders.Order | None:
        cart = t.tools.cart()
        return cart if cart is not None and cart.has_deal and cart.lines else None

    def _chat_only_offer(self, t: _Turn) -> ChatOffer | None:
        """A discount promised in chat with no recorded deal: the agent can repeat it word for
        word, but cannot price or confirm the order on those terms."""
        return t.offer if t.offer is not None and self._deal(t) is None else None

    def _held_for(self, t: _Turn) -> str | None:
        """Who must give the final confirmation, or None if the agent may confirm. Keep warm:
        while covering, a negotiated order (recorded deal or chat offer) waits for the
        salesperson; an offer only in chat waits for them even when the agent owns the chat."""
        offer = self._chat_only_offer(t)
        if t.cover and (self._deal(t) is not None or offer is not None):
            return t.cover.staff
        return offer.staff if offer is not None else None

    def _customer_name(self, t: _Turn) -> str | None:
        """The name the customer gave, but never our salesperson's ("what did Riya offer?")."""
        name = _person_name(t.understanding.name)
        deal = self._deal(t)
        staff = {n.casefold() for n in (t.cover.staff if t.cover else None,
                                        deal.deal_by if deal else None,
                                        t.offer.staff if t.offer else None) if n}  # fmt: skip
        return None if name and name.casefold() in staff else name

    def _unanswered(self, t: _Turn) -> None:
        """A message with no approved answer. With a person involved, note it for them."""
        r, lang = t.replies, t.lang
        deal = self._deal(t)
        if deal is not None and _PRICE_WORDS.search(t.text):
            t.say(r.deal_terms(deal, lang))
            self._advance(t, summary=False)
            return
        offer = self._chat_only_offer(t)
        if offer is not None and _PRICE_WORDS.search(t.text):
            t.say(r.chat_offer(offer.staff, offer.quote, t.back, lang))
            t.handover = (
                f"Customer asked about the discount you offered in chat. Record the deal so the "
                f"agent can quote it: {t.text[:120]}"
            )
            return
        staff = t.cover.staff if t.cover else deal.deal_by if deal else None
        if t.cover or t.hold or deal is not None:
            t.say(r.defer(staff, t.back, lang))
            t.handover = f"Customer asked: {t.text[:160]}"
            return
        t.say(r.fallback(lang))
        self._advance(t, summary=False)

    def _answer(self, t: _Turn) -> None:
        u, s, r, lang = t.understanding, t.state, t.replies, t.lang
        intent = u.intent
        if intent == "human":
            t.say(r.human(lang))
            if not t.is_open and not t.introduce:
                t.say(r.closed(lang))
            # The order step and any open choice are kept: whoever continues picks up from here.
            s.pending = t.pending_in
            t.handover = "Customer asked to speak to a person"
            t.wants_person = True
        elif intent == "opt_out":
            t.say(r.opt_out(lang))
            t.consent_change = "opt_out"
            s.pending = None
        elif intent == "opt_in":
            t.say(r.opt_in(lang))
            t.consent_change = "opt_in"
        elif intent == "cancel":
            deal = self._deal(t)
            if deal is not None:
                self._deal_locked(t, deal)
                return
            t.tools.clear_cart()
            s.step, s.focus_product_id = "browsing", None
            s.pending = None
            s.destination = s.deadline = None
            s.correcting = None
            t.say(r.cancelled(lang))
        elif intent == "change_details" and u.field:
            s.correcting = u.field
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
            deal = self._deal(t)
            if deal is not None:
                self._deal_locked(t, deal)
                return
            named = t.tools.search_catalogue(t.text)
            focus = self._catalogue.get(s.focus_product_id) if s.focus_product_id else None
            targets = named or ([focus] if focus else [])
            removed = sum(t.tools.remove_from_cart(p.id) for p in targets)
            t.cart_changed = removed > 0
            t.say(r.removed(removed, lang))
            self._advance(t, summary=True)
        elif intent == "provide_details" and (self._customer_name(t) or u.address or u.pincode):
            name = self._customer_name(t)
            address = u.address if lead_core.plausible_address(u.address, u.pincode) else None
            if u.address and not address and not name:
                t.say(r.ask_new("address", lang))
                s.step = "collecting_address"
                return
            saved = lead_core.get_lead(t.conn, t.lead_id)
            mismatched_city = lead_core.address_city_mismatch(address or saved.address, u.pincode)
            if u.pincode and (
                mismatched_city
                or (
                    s.destination
                    and (
                        lead_core.city_pincode_mismatch(s.destination, u.pincode)
                        or not lead_core.plausible_address(address or saved.address, u.pincode)
                    )
                )
            ):
                s.step = "collecting_address"
                t.say(r.verify_destination(mismatched_city or s.destination or "", u.pincode, lang))
                if s.deadline:
                    s.offered_help = True
                    t.say(r.deadline(s.deadline, True, lang))
                return
            s.awaiting_surname = bool(name and len(name.split()) == 1 and not address)
            if address and u.pincode and s.destination and not s.deadline:
                # A complete, explicitly supplied address supersedes an earlier enquiry.
                s.destination = None
            t.tools.save_details(name, address, u.pincode)
            if (s.correcting == "name" and name) or (s.correcting == "address" and address):
                s.correcting = None
            self._advance(t, summary=True)
            if not t.tools.cart():
                t.say(r.ask_need(lang))
        elif intent == "view_cart":
            cart = t.tools.cart()
            if cart and cart.lines:
                lead = lead_core.get_lead(t.conn, t.lead_id)
                address = lead.address if lead.details_complete else None
                t.say(r.summary(cart, lead.name, address, lead.pincode, lang))
                self._advance(t, summary=False, summary_shown=True)
            else:
                t.say(r.cart_empty(lang))
                t.say(r.ask_need(lang))
        elif intent == "policy" and u.topic:
            t.say(r.policy(u.topic, lang))
            s.pending = t.pending_in
        elif (intent in ("other", "product_info") and _PRICE_WORDS.search(t.text)
              and (self._deal(t) or self._chat_only_offer(t))):  # fmt: skip
            self._unanswered(t)  # restates the agreed deal or the salesperson's own words
        elif (intent in _SHOPPING_INTENTS or t.pending_in) and self._shopping(t):
            pass
        elif intent == "thanks":
            t.say(r.thanks(lang))
        elif intent == "greeting":
            cart = t.tools.cart()
            if s.is_new:
                t.say(r.ask_need(lang))
                self._show_catalogue(t)
            elif cart and cart.lines:  # a returning customer sees where their order stands
                lead = lead_core.get_lead(t.conn, t.lead_id)
                address = lead.address if lead.details_complete else None
                t.say(r.summary(cart, lead.name, address, lead.pincode, lang))
                self._advance(t, summary=False, summary_shown=True)
            else:
                t.say(r.ask_need(lang))
                self._advance(t, summary=False)
        else:
            self._unanswered(t)

    def _advance(self, t: _Turn, summary: bool, summary_shown: bool = False) -> None:
        """Moves to the next missing piece of the order and asks for it."""
        if t.hold:
            return
        # Covering, the agent answers what was asked; it does not push the sale on every reply.
        if t.cover and not (t.understanding.intent in _SELLING_INTENTS or t.cart_changed):
            return
        r, lang, s = t.replies, t.lang, t.state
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
        if s.deadline or t.understanding.topic == "delivery":
            s.step = "collecting_name" if not lead.name else "collecting_address"
            if lead.details_complete:
                s.step = "review"
            if t.understanding.topic != "delivery":
                if t.understanding.name and lead.name and not lead.address:
                    t.say(r.name_received(lead.name, lang))
                else:
                    self._delivery(t, offer=True)
            return
        if s.correcting:
            s.step = "collecting_name" if s.correcting == "name" else "collecting_address"
            t.say(r.ask_new(s.correcting, lang))
        elif not lead.name:
            s.step = "collecting_name"
            t.say(r.ask_name(lang))
        elif not lead_core.plausible_address(lead.address, lead.pincode):
            s.step = "collecting_address"
            t.say(r.ask_address(lead.name, lang))
        elif not lead.details_complete:
            s.step = "collecting_address"
            t.say(r.ask_pincode(lang))
        else:
            # The customer must have seen the current summary before they can confirm.
            show = (summary or t.step_before != "awaiting_confirmation") and not summary_shown
            s.step = "awaiting_confirmation"
            if show:
                t.say(r.summary(cart, lead.name, lead.address, lead.pincode, lang))
            held = self._held_for(t)
            offer = self._chat_only_offer(t)
            if offer is not None:
                # The summary is at list price; the salesperson's own words explain the rest.
                t.say(r.chat_offer(offer.staff, offer.quote, t.back, lang))
            elif held is not None:
                t.say(r.cover_ready(held, t.back, lang))
            else:
                t.say(r.ask_confirm(lang))

    def _confirm(self, t: _Turn) -> None:
        r, lang, s = t.replies, t.lang, t.state
        if s.pending and s.pending["kind"] == "variant":
            self._advance(t, summary=True)
            return
        cart = t.tools.cart()
        lead = lead_core.get_lead(t.conn, t.lead_id)
        ready = (
            cart is not None and bool(cart.lines) and lead.details_complete
            and not s.deadline and not s.correcting
        )
        held = self._held_for(t)
        if held is not None and ready and t.step_before == "awaiting_confirmation":
            # Keep warm: the salesperson who negotiated gives the final confirmation.
            s.step = "awaiting_confirmation"
            t.say(r.cover_confirm(held, t.back, lang))
            t.handover = (
                "Customer said YES to the order while you were away: please confirm"
                if t.cover
                else "Customer said YES, but the discount you offered is only in chat: "
                "record the deal or confirm the order"
            )
        elif t.step_before == "awaiting_confirmation" and ready:
            order = t.tools.confirm_order()
            s.step, s.focus_product_id = "ordered", None
            s.pending = None
            s.destination = None
            t.order_confirmed = True
            t.say(r.confirmed(order, lead.name or "", lang))
            limit = t.profile.handover.order_total_above
            shipping = self._catalogue.shipping
            total = orders.order_totals(order, shipping.free_above, shipping.fee).total
            if limit and total > limit:
                t.say(r.high_value(lang))
                t.handover = f"High-value order {order.id} (total {total}) above {limit}"
        elif cart is not None and cart.lines:
            self._advance(t, summary=True)
        else:
            t.say(r.nothing_to_confirm(lang))
            t.say(r.ask_need(lang))

    def _show_catalogue(self, t: _Turn) -> None:
        t.say(t.replies.catalogue_list(t.lang))
        t.state.pending = {
            "kind": "product",
            "mode": "info",
            "options": [p.id for p in self._catalogue.products],
        }

    def _shopping(self, t: _Turn) -> bool:
        """Product questions, catalogue browsing and adding to the cart. False if not applicable."""
        u, s, r, lang = t.understanding, t.state, t.replies, t.lang
        if u.intent == "add_item" and not t.hold:
            deal = self._deal(t)
            if deal is not None:
                # "make it 30 sets" needs no product name to change the deal; a request naming
                # neither a quantity nor a product (e.g. gift wrapping) is noted for the person.
                if u.quantity or t.tools.search_catalogue(t.text):
                    self._deal_locked(t, deal)
                    return True
                return False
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
        mode: Literal["add", "info"] = "add" if (u.intent == "add_item" and not t.hold) else "info"
        if pending and pending["kind"] == "product":
            matches = [p for p in matches if p.id in pending["options"]] or matches
            if pending["mode"] == "add" and not t.hold:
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
        if (mode == "add" or variant_menu) and not t.hold:
            remaining = variant_menu.get("remaining", []) if variant_menu else []
            self._add_products(t, [product.id, *remaining], quantity, product.match_variant(t.text))
        else:
            t.say(r.product_info(product, lang))
        return True

    def _choose_numbered(
        self, t: _Turn, pending: NumberedOptions, numbers: tuple[int, ...]
    ) -> None:
        r, lang = t.replies, t.lang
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
        adding = t.understanding.intent == "add_item" and not t.hold
        if pending["mode"] == "add":
            t.state.pending = None
        if (adding or pending["mode"] == "add") and not t.hold:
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
        r, lang, s = t.replies, t.lang, t.state
        if s.pending and s.pending["kind"] == "variant":
            s.pending = None
        deal = self._deal(t)
        if deal is not None:
            self._deal_locked(t, deal)
            return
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
            if result.bulk:
                what = r.variant_text(product, variant, lang)
                staff = t.cover.staff if t.cover else None
                t.say(r.bulk(quantity, what, staff, lang))
                t.handover = f"Bulk order request: {quantity} x {product.name} ({variant.label})"
                t.wants_person = t.cover is None
                return
            if not result.added:
                t.say(r.low_stock(product, variant, result.available, lang))
                continue
            added = True
            t.cart_changed = True
            if (cart := t.tools.cart()) is not None:
                t.say(r.added(product, variant, quantity, cart, lang))
        self._advance(t, summary=added)
