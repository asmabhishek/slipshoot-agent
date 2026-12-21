"""Conversation behaviour of the sales agent, driven directly (no HTTP)."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

import pytest

from salesagent import lead_core, orders
from salesagent.agent_runtime import AgentReply, AgentRuntime
from salesagent.config import Settings
from salesagent.knowledge import Catalogue
from salesagent.llm_gateway import FakeLlmGateway
from salesagent.main import SCHEMAS
from salesagent.persistence import Database

CATALOGUE = Settings(_env_file=None).catalogue_path  # type: ignore[call-arg]

Chat = Callable[[str | None], AgentReply]


@pytest.fixture
def chat(tmp_path: Path) -> Chat:
    db = Database(f"sqlite:///{tmp_path / 'agent.db'}")
    db.migrate(SCHEMAS)
    agent = AgentRuntime(FakeLlmGateway(), Catalogue.load(CATALOGUE))
    with db.transaction() as conn:
        lead, _ = lead_core.upsert_whatsapp_lead(conn, "919800000001", "Test", None)

    def send(text: str | None) -> AgentReply:
        with db.transaction() as conn:
            return agent.handle(conn, conversation_id=1, lead_id=lead.id, text=text)

    send.db = db  # type: ignore[attr-defined]
    return send


def confirmed(chat: Chat) -> list[dict[str, object]]:
    with chat.db.transaction() as conn:  # type: ignore[attr-defined]
        return orders.list_confirmed(conn)


def test_first_reply_identifies_the_business_as_an_ai(chat: Chat) -> None:
    reply = chat("Hi")
    assert "AI assistant" in reply.text and "Griha Sajja Decor" in reply.text


def test_catalogue_numbers_still_refer_to_products_after_viewing_details(chat: Chat) -> None:
    catalogue = chat("Hi").text.splitlines()
    assert any(line.startswith("3. Monsoon Hues Abstract Canvas Wall Art") for line in catalogue)
    assert any(line.startswith("4. Rattan Woven Pendant Lamp") for line in catalogue)
    assert "Monsoon Hues Abstract Canvas Wall Art [DEC-ART-01]" in chat("3").text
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
    for message in ("1 mirror", "Dev Patel", "123 Example Lane, Test City 123456", "catalogue"):
        chat(message)
    reply = chat("I want 3 and 2")
    assert "Added 1 x Monsoon Hues" in reply.text and "Which size" in reply.text
    chat("catalogue")
    assert "Reply YES to confirm" in chat("yes").text
    assert not confirmed(chat)


def test_product_answers_come_from_the_catalogue_and_cite_the_product(chat: Chat) -> None:
    reply = chat("how much is the mirror?")
    assert "₹2,199" in reply.text and "DEC-MIRR-01" in reply.text


def test_ambiguous_product_asks_the_customer_to_choose(chat: Chat) -> None:
    reply = chat("price of lamp")
    assert "DEC-LAMP-01" in reply.text and "DEC-LAMP-02" in reply.text
    assert "Brass Diya Table Lamp [DEC-LAMP-02]" in chat("2").text


def test_selecting_an_option_after_an_add_request_adds_that_item(chat: Chat) -> None:
    chat("I need a lamp")
    reply = chat("2")
    assert "Added 1 x Brass Diya Table Lamp" in reply.text and reply.step == "collecting_name"


def test_yes_does_not_confirm_before_details_and_summary(chat: Chat) -> None:
    chat("2 cushions 40x40")
    reply = chat("yes")
    assert reply.step == "collecting_name" and not confirmed(chat)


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
    assert "4-7 working days" in reply.text
    assert reply.step == "collecting_address"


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
