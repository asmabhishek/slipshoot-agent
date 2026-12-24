"""Conversation behaviour of the sales agent, driven directly (no HTTP)."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest

from salesagent import lead_core, orders
from salesagent.agent_runtime import AgentReply, AgentRuntime, Cover
from salesagent.agent_runtime.replies import Replies
from salesagent.config import Settings
from salesagent.knowledge import BusinessProfile, Catalogue, ProfileError, ProfileStore
from salesagent.llm_gateway import FakeLlmGateway
from salesagent.main import SCHEMAS
from salesagent.persistence import Database

CATALOGUE = Settings(_env_file=None).catalogue_path  # type: ignore[call-arg]
PROFILE = Settings(_env_file=None).business_profile_path  # type: ignore[call-arg]

Chat = Callable[[str | None], AgentReply]


def _chat_with(agent: AgentRuntime, tmp_path: Path) -> Chat:
    tmp_path.mkdir(parents=True, exist_ok=True)
    db = Database(f"sqlite:///{tmp_path / 'agent.db'}")
    db.migrate(SCHEMAS)
    with db.transaction() as conn:
        lead, _ = lead_core.upsert_whatsapp_lead(conn, "919800000001", "Test", None)

    def send(text: str | None, **extra: Any) -> AgentReply:
        with db.transaction() as conn:
            return agent.handle(conn, conversation_id=1, lead_id=lead.id, text=text, **extra)

    send.db = db  # type: ignore[attr-defined]
    send.lead_id = lead.id  # type: ignore[attr-defined]
    return send


@pytest.fixture
def chat(tmp_path: Path) -> Chat:
    profile = ProfileStore(PROFILE).current()
    agent = AgentRuntime(FakeLlmGateway(), Catalogue.load(CATALOGUE), lambda: profile)
    return _chat_with(agent, tmp_path)


def confirmed(chat: Chat) -> list[dict[str, object]]:
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        return orders.list_confirmed(conn)


def test_first_reply_identifies_the_business_as_an_ai(chat: Chat) -> None:
    reply = chat("Hi")
    assert "AI assistant" in reply.text and "Griha Sajja Decor" in reply.text
    assert "home decor" in reply.text and "vases, cushions" in reply.text


def test_catalogue_numbers_still_refer_to_products_after_viewing_details(chat: Chat) -> None:
    catalogue = chat("Hi").text.splitlines()
    assert any(line.startswith("3. Monsoon Hues Abstract Canvas Wall Art") for line in catalogue)
    assert any(line.startswith("4. Rattan Woven Pendant Lamp") for line in catalogue)
    assert "Monsoon Hues Abstract Canvas Wall Art" in chat("3").text
    assert "Your cart is empty." in chat("cart").text

    reply = chat("I want 3 and 4")
    assert "Added 1 x Monsoon Hues Abstract Canvas Wall Art" in reply.text
    assert "Added 1 x Rattan Woven Pendant Lamp" in reply.text
    assert reply.step == "collecting_name"
    cart = chat("cart").text
    assert "- 1 x Monsoon Hues Abstract Canvas Wall Art" in cart
    assert "- 1 x Rattan Woven Pendant Lamp" in cart
    assert not confirmed(chat)


def test_invalid_catalogue_number_does_not_partially_add_items(chat: Chat) -> None:
    chat("catalogue")
    assert "from 1 to 8" in chat("I want 3 and 9").text
    assert "Your cart is empty." in chat("cart").text
    reply = chat("I want 3, 3 along with 4")
    assert "Added 1 x Monsoon Hues" in reply.text
    assert "Added 1 x Rattan Woven" in reply.text
    assert chat("cart").text.count("Monsoon Hues") == 1


def test_numbered_batch_asks_for_each_products_size_before_checkout(chat: Chat) -> None:
    chat("catalogue")
    assert "Which size would you like for Jaipur" in chat("I want 1 and 2").text
    reply = chat("1")
    assert "Added 1 x Jaipur" in reply.text and "Which size would you like for Terra" in reply.text
    assert "Which size would you like for Terra" in chat("cart").text
    reply = chat("2")
    assert "Added 1 x Terra Handcrafted Ceramic Vase (Large" in reply.text
    assert reply.step == "collecting_name"
    cart = chat("cart").text
    assert "- 1 x Jaipur" in cart and "- 1 x Terra" in cart


def test_a_partially_added_batch_invalidates_an_older_order_summary(chat: Chat) -> None:
    for message in ("1 mirror", "Dev Patel", "12 MG Road, Bengaluru 560001", "catalogue"):
        chat(message)
    reply = chat("I want 3 and 2")
    assert "Added 1 x Monsoon Hues" in reply.text and "Which size" in reply.text
    chat("catalogue")
    assert "Reply YES to confirm" in chat("yes").text
    assert not confirmed(chat)


def _profile(**sections: dict[str, object]) -> BusinessProfile:
    """The repo profile with some sections' fields replaced."""
    raw = json.loads(PROFILE.read_text(encoding="utf-8"))
    for section, fields in sections.items():
        raw[section] |= fields
    return BusinessProfile.from_raw(raw)


def _agent(
    tmp_path: Path, profile: BusinessProfile, clock: Callable[[], datetime] | None = None
) -> Chat:
    agent = AgentRuntime(FakeLlmGateway(), Catalogue.load(CATALOGUE), lambda: profile, clock)
    return _chat_with(agent, tmp_path)


def test_greeting_comes_from_the_business_profile_and_keeps_the_ai_disclosure() -> None:
    profile = _profile(identity={
        "name": "Rang Textiles",
        "assistant_name": "Asha",
        "offering": {"en": "sarees", "hi": "साड़ियाँ", "hinglish": "saree"},
        "examples": {"en": "silk, cotton", "hi": "रेशम, सूती", "hinglish": "silk, cotton"},
    })  # fmt: skip
    replies = Replies(Catalogue.load(CATALOGUE), profile)
    assert replies.intro("en") == (
        "Hello! I'm Asha, the AI assistant of Rang Textiles. I can help you choose sarees and "
        "place an order."
    )
    assert "Asha" in replies.intro("hi") and "AI" in replies.intro("hi")
    assert "Saree chunne" in replies.intro("hinglish")
    assert "silk, cotton" in replies.ask_need("en") and "decor" not in replies.ask_need("en")


def test_each_channel_can_have_its_own_greeting_unless_shared() -> None:
    whatsapp = "Hi! I'm the AI helper of Griha Sajja on WhatsApp."
    voice = "Namaste, you are speaking to an AI assistant."
    channels = {
        "whatsapp": {"assistant_name": "", "tone": "", "greeting": {"en": whatsapp}},
        "voice": {"assistant_name": "Asha", "tone": "calm", "greeting": {"en": voice}},
    }
    separate = _profile(greeting={"same_for_all_channels": False},
                        style={"same_for_all_channels": False}, channels=channels)  # fmt: skip
    assert separate.for_channel("whatsapp").greeting["en"] == whatsapp
    assert separate.for_channel("voice").greeting["en"] == voice
    assert separate.for_channel("voice").assistant_name == "Asha"
    assert separate.for_channel("voice").tone == "calm"
    # A channel with no greeting of its own uses the shared one (blank: the standard intro).
    assert separate.for_channel("whatsapp").greeting["hi"] == ""

    shared = _profile(channels=channels)
    assert shared.for_channel("voice").greeting["en"] == ""
    assert shared.for_channel("voice").assistant_name == ""


def test_a_language_the_business_does_not_offer_falls_back_to_its_default(tmp_path: Path) -> None:
    chat = _agent(
        tmp_path, _profile(languages={"enabled": ["en", "hinglish"], "default": "hinglish"})
    )
    reply = chat("नमस्ते")
    assert reply.language == "hinglish" and "Namaste!" in reply.text


def test_outside_opening_hours_the_greeting_says_when_the_team_is_back(tmp_path: Path) -> None:
    closed = {"enabled": True}  # the sample profile is closed on Sundays
    sunday = datetime(2026, 12, 20, 6, 0, tzinfo=UTC)  # 11:30 in Kolkata, a Sunday
    reply = _agent(tmp_path / "a", _profile(hours=closed), lambda: sunday)("Hi")
    assert "Monday to Saturday, 10 am to 7 pm" in reply.text
    monday = datetime(2026, 12, 21, 6, 0, tzinfo=UTC)
    open_day = _agent(tmp_path / "b", _profile(hours=closed), lambda: monday)("Hi")
    assert "Monday to Saturday" not in open_day.text


def test_asking_for_a_person_gives_the_business_contact_number(tmp_path: Path) -> None:
    reply = _agent(tmp_path, _profile(handover={"contact_phone": "+91 98000 00000"}))(
        "talk to a human"
    )
    assert "+91 98000 00000" in reply.text and reply.handover_reason


def test_a_confirmed_order_above_the_limit_also_goes_to_a_person(tmp_path: Path) -> None:
    chat = _agent(tmp_path, _profile(handover={"order_total_above": 2000}))
    chat("I want the mirror")
    chat("Anil Kumar")
    chat("12 MG Road, Bengaluru 560001")
    reply = chat("YES")
    assert "call you" in reply.text and reply.handover_reason
    assert "High-value order" in reply.handover_reason


@pytest.mark.parametrize(
    ("sections", "error"),
    [
        ({"identity": {"assistant_name": "A" * 41}}, "identity.assistant_name"),
        ({"style": {"tone": "line one\nline two"}}, "style.tone"),
        ({"identity": {"offering": {"en": "sarees"}}}, "identity.offering.hi"),
        ({"identity": {"name": " "}}, "identity.name"),
        ({"greeting": {"text": {"en": "Hello from the shop"}}}, "AI assistant"),
        ({"languages": {"enabled": ["en"], "default": "hi"}}, "languages.default"),
        ({"hours": {"weekly": {"mon": {"open": "19:00", "close": "10:00"}}}}, "hours.weekly.mon"),
        ({"handover": {"contact_email": "nope"}}, "handover.contact_email"),
        ({"channels": {"Bad Name": {}}}, "channels.Bad Name"),
    ],
)
def test_an_invalid_business_profile_is_rejected(
    sections: dict[str, dict[str, object]], error: str
) -> None:
    with pytest.raises(ProfileError, match=re.escape(error)):
        _profile(**sections)


def test_only_enabled_languages_need_text() -> None:
    profile = _profile(
        languages={"enabled": ["en"], "default": "en"},
        identity={"offering": {"en": "sarees"}, "examples": {"en": "silk"}},
    )
    assert profile.languages == ("en",)


def test_product_answers_use_catalogue_names_not_internal_codes(chat: Chat) -> None:
    reply = chat("how much is the mirror?")
    assert "₹2,199" in reply.text and "Round Wooden-Frame Mirror" in reply.text
    assert "DEC-" not in reply.text


def test_ambiguous_product_asks_the_customer_to_choose(chat: Chat) -> None:
    reply = chat("price of lamp")
    assert "Rattan Woven Pendant Lamp" in reply.text and "Brass Diya Table Lamp" in reply.text
    assert "DEC-" not in reply.text
    assert "Brass Diya Table Lamp" in chat("2").text


def test_selecting_an_option_after_an_add_request_adds_that_item(chat: Chat) -> None:
    chat("I need a lamp")
    reply = chat("2")
    assert "Added 1 x Brass Diya Table Lamp" in reply.text and reply.step == "collecting_name"


def test_yes_does_not_confirm_before_details_and_summary(chat: Chat) -> None:
    chat("2 cushions 40x40")
    reply = chat("yes")
    assert reply.step == "collecting_name" and not confirmed(chat)


def test_a_question_is_not_taken_as_the_customer_name(chat: Chat) -> None:
    chat("2 cushions 40x40")
    assert chat("Any update?").step == "collecting_name"
    assert chat("Meera Nair").step == "collecting_address"


RIYA = Cover("Riya")


def _riya_wrote(chat: Chat, body: str) -> None:
    """A message Riya sent the customer from the portal."""
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        conn.execute(
            "INSERT OR IGNORE INTO conversation (id, lead_id, channel, created_at) "
            "VALUES (1, ?, 'whatsapp', ?)",
            (chat.lead_id, datetime.now(UTC).isoformat()),  # type: ignore[attr-defined]
        )
        conn.execute(
            "INSERT INTO message (conversation_id, direction, body, status, purpose, author, "
            "created_at) VALUES (1, 'out', ?, 'delivered', 'staff', 'Riya', ?)",
            (body, datetime.now(UTC).isoformat()),
        )


def test_covering_the_agent_completes_an_ordinary_order(chat: Chat) -> None:
    chat("2 cushions 40x40")
    asked = chat("What is your return policy?", cover=RIYA)
    assert "name" not in asked.text  # answers what was asked, no sales push
    assert "address" in chat("Meera Nair", cover=RIYA).text
    ready = chat("3 Hill St, Goa 403001", cover=RIYA)
    assert "YES" in ready.text and "will confirm this order" not in ready.text
    assert "confirmed" in chat("yes", cover=RIYA).text and len(confirmed(chat)) == 1


def test_covering_a_negotiated_order_waits_for_the_salesperson_to_confirm(chat: Chat) -> None:
    chat("Hi")
    deal = orders.Line("DEC-CUSH-01", "50x50", "Cushion", "50 x 50 cm", 999, 25)
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        orders.set_deal(conn, chat.lead_id, (deal,), 15, "Riya")  # type: ignore[attr-defined]
    assert "name" in chat("confirm", cover=RIYA).text
    chat("Meera Nair", cover=RIYA)
    ready = chat("3 Hill St, Goa 403001", cover=RIYA)
    assert "Riya will confirm this order with you here" in ready.text
    assert "YES" not in ready.text
    told = chat("yes", cover=RIYA)
    assert "I've told Riya" in told.text and told.handover_reason and not told.wants_person
    assert not confirmed(chat)
    assert "confirmed" in chat("yes").text  # Riya handed back: the agent may finish


def test_the_agent_repeats_a_discount_the_salesperson_offered_in_chat(chat: Chat) -> None:
    chat("2 cushions 40x40")
    _riya_wrote(chat, "Since it's for a wedding, I can do 10% off on these two.")
    reply = chat("What discount can I get?", cover=RIYA)
    assert "Riya wrote to you earlier: \"Since it's for a wedding, I can do 10% off" in reply.text
    assert "confirm the final amount" in reply.text and "₹" not in reply.text
    assert reply.handover_reason and "Record the deal" in reply.handover_reason
    chat("Meera Nair")
    ready = chat("3 Hill St, Goa 403001")  # even with the chat back, it is not the agent's price
    assert "Riya wrote to you earlier" in ready.text and "reply YES" not in ready.text
    told = chat("yes")
    assert "I've told Riya" in told.text and "only in chat" in (told.handover_reason or "")
    assert not confirmed(chat)


def test_a_discount_offered_for_an_earlier_order_is_not_repeated(chat: Chat) -> None:
    chat("1 vase 20cm")
    _riya_wrote(chat, "OK, 10% off on this one.")
    assert "Riya wrote" in chat("What discount do I get?").text
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        draft = orders.get_draft(conn, chat.lead_id)  # type: ignore[attr-defined]
        assert draft is not None
        orders.confirm(conn, draft.id, "Meera Nair", "3 Hill St, Goa", "403001", 1500, 99)
    reply = chat("What discount do I get on another vase?")
    assert "Riya wrote" not in reply.text


def test_a_question_without_an_approved_answer_is_noted_for_the_salesperson(chat: Chat) -> None:
    chat("Hi")
    reply = chat("Can you do gift wrapping for my sister's wedding?", cover=RIYA)
    assert "noted this for Riya" in reply.text and "didn't quite get" not in reply.text
    assert reply.handover_reason == (
        "Customer asked: Can you do gift wrapping for my sister's wedding?"
    )


def test_more_than_the_agent_may_sell_goes_to_a_person(chat: Chat) -> None:
    reply = chat("25 cushions 50x50")
    assert "bulk order" in reply.text and reply.wants_person
    assert reply.handover_reason == (
        "Bulk order request: 25 x Jaipur Block-Print Cushion Cover Set (2 pcs) (50 x 50 cm)"
    )
    assert "Total" not in chat("show my cart").text  # nothing was added


def test_the_agent_quotes_and_confirms_only_the_deal_the_salesperson_recorded(chat: Chat) -> None:
    chat("Hi")
    deal = orders.Line("DEC-CUSH-01", "50x50", "Cushion", "50 x 50 cm", 999, 25)
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        orders.set_deal(conn, chat.lead_id, (deal,), 15, "Riya")  # type: ignore[attr-defined]
    terms = chat("What discount did you give me?").text
    assert "Here is what Riya agreed with you" in terms
    assert "Discount agreed with Riya (15%): -₹3,746" in terms and "Total: ₹21,229" in terms
    locked = chat("add 1 vase 20cm")
    assert "agreed with you, so I can't change it" in locked.text and locked.wants_person
    chat("My name is Riya")  # our salesperson's name, not the customer's
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        assert lead_core.get_lead(conn, chat.lead_id).name != "Riya"  # type: ignore[attr-defined]
    for line in ("My name is Meera Nair", "3 Hill St, Goa 403001"):
        chat(line)
    assert "Total ₹21,229" in chat("yes").text
    assert confirmed(chat)[0]["total"] == 21229 and confirmed(chat)[0]["discount"] == 3746


def test_changing_the_cart_after_the_summary_requires_a_fresh_yes(chat: Chat) -> None:
    for line in ("1 vase 20cm", "Meera Nair", "3 Hill St, Goa 403001"):
        chat(line)
    reply = chat("also add a mirror")
    assert reply.step == "awaiting_confirmation" and "Round Wooden-Frame Mirror" in reply.text
    assert not confirmed(chat)
    assert "confirmed" in chat("yes").text and len(confirmed(chat)) == 1


def test_hinglish_order_gets_hinglish_replies(chat: Chat) -> None:
    assert "kaun sa size" in chat("mujhe ek vase chahiye").text
    assert "add kar diya" in chat("35 cm").text
    chat("mera naam Sunita Verma hai")
    summary = chat("Flat 4, Green Park, Delhi 110016").text
    assert "Aapka order" in summary and "Delivery: ₹99" in summary
    assert "confirm ho gaya" in chat("haan").text


def test_hindi_devanagari_order(chat: Chat) -> None:
    assert "साइज़" in chat("नमस्ते, मुझे दो फूलदान चाहिए").text
    assert "जोड़ दिया" in chat("2").text
    chat("मेरा नाम अनिल कुमार है")
    assert "ऑर्डर" in chat("पता: 5 गांधी रोड, जयपुर 302001").text
    assert "कन्फर्म" in chat("हाँ").text
    order = confirmed(chat)[0]
    assert order["customer_name"] == "अनिल कुमार" and order["pincode"] == "302001"


def test_shipping_fee_applies_below_the_free_delivery_threshold(chat: Chat) -> None:
    chat("1 planter")
    chat("Ravi Shah")
    chat("9 Park Lane, Surat 395003")
    order = chat("yes")
    assert "₹998" in order.text  # ₹899 + ₹99 delivery
    assert confirmed(chat)[0]["shipping"] == 99


def test_stock_is_respected(chat: Chat) -> None:
    reply = chat("I want 5 rugs 5x7")  # only 4 in stock
    assert "at most 4" in reply.text and not chat("cart").text.startswith("Your order")


def test_person_request_hands_over_and_cancel_clears_the_cart(chat: Chat) -> None:
    chat("1 mirror")
    assert chat("I want to talk to a human").handover_reason
    assert "cleared" in chat("cancel").text
    assert "empty" in chat("cart").text


def test_non_text_messages_get_a_polite_reply(chat: Chat) -> None:
    assert "text messages" in chat(None).text


def test_question_while_asked_for_address_is_answered_not_saved_as_address(chat: Chat) -> None:
    for line in ("1 mirror", "Dev Patel"):
        chat(line)
    reply = chat("what are the delivery charges?")
    assert "5-7 working days" in reply.text and "free" in reply.text
    assert reply.step == "collecting_address"


def test_corrupt_legacy_order_requires_a_new_address_and_summary(chat: Chat) -> None:
    for text in ("1 mirror", "Dev Patel", "14 Lake Road, Mysuru 570001"):
        chat(text)
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        conn.execute("UPDATE lead SET address = 'I was sending you my full name'")
    assert chat("YES").step == "collecting_address"
    assert not confirmed(chat)
    summary = chat("12 MG Road, Bengaluru 560001")
    assert summary.step == "awaiting_confirmation" and "12 MG Road" in summary.text
    assert chat("YES").order_confirmed


def test_urgent_delivery_yes_is_help_not_an_order(chat: Chat) -> None:
    for text in ("1 mirror", "Dev Patel", "14 Lake Road, Mysuru 570001"):
        chat(text)
    assert "2 days" in chat("Can you deliver in 2 days?").text
    assert chat("YES").wants_person and not confirmed(chat)
    assert not chat("YES").order_confirmed


def test_new_address_cannot_reuse_an_old_pin(chat: Chat) -> None:
    for text in ("1 mirror", "Dev Patel", "14 Lake Road, Mysuru 570001", "change address"):
        chat(text)
    assert chat("I will send it in 2 hours").step == "collecting_address"
    assert chat("Lake View Apartments, Green Park, Delhi").step == "collecting_address"
    summary = chat("110016")
    assert summary.step == "awaiting_confirmation" and "570001" not in summary.text


def test_delivery_interruption_preserves_selection_and_standard_checkout(chat: Chat) -> None:
    chat("I need 2 cushions")
    chat("Can you deliver tomorrow?")
    assert "₹1,998" in chat("2").text
    assert chat("no").step == "collecting_name"
    chat("Asha")
    chat("Rao")
    assert "Asha Rao" in chat("14 Lake Road, Mysuru 570001").text
    assert chat("YES").order_confirmed


def test_abusive_language_and_profane_address_are_rejected_and_escalated(chat: Chat) -> None:
    chat("1 mirror")
    chat("Dev Patel")
    bad = chat("Testmony 123, Highland Fuck india 201002")
    assert bad.wants_person and "respectful" in bad.text
    assert bad.step == "collecting_address"
    assert not chat("YES").order_confirmed
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        lead = lead_core.get_lead(conn, chat.lead_id)  # type: ignore[attr-defined]
        assert lead.address is None and lead.pincode is None
    insult = chat("where is your team idiot")
    assert insult.wants_person and "respectful" in insult.text


def test_identity_question_and_booked_orders_are_answered_clearly(chat: Chat) -> None:
    for text in ("1 mirror", "Dev Patel", "14 Lake Road, Mysuru 570001", "YES"):
        chat(text)
    identity = chat("Are you agent")
    assert "AI assistant" in identity.text and "person" in identity.text
    booked = chat("I am talking about orders already booked with you.")
    assert "ORD-" in booked.text and "Round Wooden-Frame Mirror" in booked.text


def test_city_and_pincode_mismatch_is_flagged(chat: Chat) -> None:
    chat("I need 2 cushions for Guwahati")
    chat("2")
    chat("Asha Rao")
    mismatch = chat("14 Lake Road, Guwahati 201002")
    assert "201002" in mismatch.text and "Guwahati" in mismatch.text
    assert mismatch.step == "collecting_address"
    assert not chat("YES").order_confirmed


def test_opt_out_and_opt_in_phrases_are_understood_in_three_languages() -> None:
    from salesagent.llm_gateway import FakeLlmGateway, UnderstandRequest

    llm = FakeLlmGateway()
    intent = lambda text, expecting=None: llm.understand(UnderstandRequest(text, expecting)).intent  # noqa: E731
    for stop in ("STOP", "please stop messaging me", "unsubscribe", "mat bhejo", "मैसेज मत भेजो"):
        assert intent(stop) == "opt_out", stop
    assert intent("STOP", expecting="name") == "opt_out"  # even while we are asking for a name
    for start in ("START", "subscribe", "please start again"):
        assert intent(start) == "opt_in", start
    for normal in ("I want 2 vases", "start over", "Rahul Stoppard"):
        assert intent(normal) not in ("opt_out", "opt_in"), normal
    assert intent("hello", expecting="name") == "greeting"  # a greeting is not a name
