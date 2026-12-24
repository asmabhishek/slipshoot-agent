"""A salesperson takes a chat over; the agent covers for meetings, off hours and silence."""

from __future__ import annotations

from typing import Any

from conftest import PHONE, Harness
from salesagent.conversation_flow import ownership
from test_workday import get, give, lead_of, send

HUMAN = "I want to talk to a real person"


def test_simulator_receipt_links_scoped_handoff_and_reply_authors(followups: Harness) -> None:
    h = followups
    assert h.signed_post(h.message(HUMAN, msg_id="wamid.receipt")).status_code == 200
    h.worker.drain()
    path = "/simulator/chat?message_id=wamid.receipt"
    # Automatic handover routes directly to the first available salesperson (Riya).
    routed = get(h, "riya", path).json()
    assert routed["accessible"] is True
    assert routed["answering"]["answering"] == "staff"
    assert routed["answering"]["staff"] == "Riya"
    actions = {entry["action"] for entry in routed["trace"]}
    assert {"conversation.request", "conversation.handover"} <= actions
    assert act(h, "riya", "messages", {"body": "Hi there"}).json()["outcome"] == "sent"
    view = get(h, "riya", path).json()
    assert view["authors"] == {"wamid.out.1": "AI Agent", "wamid.out.2": "Riya"}
    assert view["answering"]["staff"] == "Riya"
    assert get(h, "karan", path).json() == {"accessible": False}
    assert get(h, "riya", "/simulator/chat?message_id=wamid.out.2").json() == {"accessible": False}


def quiet(h: Harness, text: str) -> None:
    """A customer message that is expected to get no reply right now."""
    before = len(h.adapter.sent)
    assert h.signed_post(h.message(text)).status_code == 200
    h.worker.drain()
    assert len(h.adapter.sent) == before, h.adapter.sent[-1].body


def chat(h: Harness, user: str = "abhishek") -> dict[str, Any]:
    conversation_id = get(h, "abhishek", f"/leads/{lead_of(h, PHONE)['id']}").json()[
        "conversation_id"
    ]
    response = get(h, user, f"/conversations/{conversation_id}")
    assert response.status_code == 200, response.text
    return response.json()  # type: ignore[no-any-return]


def act(h: Harness, user: str, action: str, body: Any = None) -> Any:
    return send(h, user, "POST", f"/conversations/{chat(h)['id']}/{action}", body)


def pending_kinds(h: Harness) -> list[str]:
    rows = h.client.get("/local/followups?include_cancelled=true").json()["entries"]
    return [r["kind"] for r in rows if r["status"] == "pending"]


def test_automatic_handover_routes_sales_then_manager_then_agent(
    followups: Harness,
) -> None:
    h = followups
    h.say("Hi")
    h.say("I want a vase")
    routed = h.say(HUMAN)
    assert "Riya" in routed
    assert chat(h)["answering"]["answering"] == "staff"
    assert chat(h)["answering"]["staff"] == "Riya"
    assert pending_kinds(h) == []  # no cart reminders over Riya's head

    quiet(h, "Hello?")  # Riya is available: she answers, not the agent
    assert pending_kinds(h) == [ownership.STAFF_IDLE]
    sent = act(h, "riya", "messages", {"body": "Hi Asha, Riya here. Which colour do you like?"})
    assert sent.json()["outcome"] == "sent"
    assert h.adapter.sent[-1].body.startswith("Hi Asha, Riya here")
    assert pending_kinds(h) == []  # she answered, so the agent will not step in
    mine = chat(h)["messages"][-1]
    assert (mine["purpose"], mine["author"], mine["status"]) == ("staff", "Riya", "sent")

    # Riya goes into a meeting while Satinder (manager) is available: escalates to Satinder.
    meeting = send(h, "riya", "PUT", "/me/presence", {"meeting_minutes": 60})
    assert meeting.json()["reason"] == "meeting"
    quiet(h, "Is the large one in stock?")
    assert chat(h)["answering"]["answering"] == "staff"
    assert chat(h)["answering"]["staff"] == "Satinder"

    # When the manager is also in a meeting, the AI agent steps in to cover.
    send(h, "satinder", "PUT", "/me/presence", {"meeting_minutes": 60})
    covered = h.say("And do you deliver to Pune?")
    assert covered.startswith("Satinder from our team is in a meeting right now.")
    assert "I can see your conversation so far" in covered
    assert "in a meeting" not in h.say("What is your return policy?")  # told once
    assert chat(h)["answering"]["answering"] == "covering"

    chat_id = chat(h)["id"]
    with h.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        last_in = conn.execute("SELECT MAX(id) AS id FROM message WHERE direction = 'in'")
        history = ownership.history(conn, chat_id, last_in.fetchone()["id"] + 1)
    assert ("salesperson", "Hi Asha, Riya here. Which colour do you like?") in history
    assert history[-1][0] == "customer"

    send(h, "satinder", "PUT", "/me/presence", {"meeting_minutes": 0})
    quiet(h, "Ok thanks, I will wait")  # Satinder back from meeting: chat is theirs again
    h.clock.advance(minutes=14)
    h.worker.drain()
    assert pending_kinds(h) == [ownership.STAFF_IDLE]
    before = len(h.adapter.sent)
    h.clock.advance(minutes=2)
    h.worker.drain()
    assert len(h.adapter.sent) == before + 1
    assert h.adapter.sent[-1].body.startswith("Sorry for the wait. Satinder from our team")


def test_handover_falls_back_to_manager_then_agent_when_team_unavailable(
    followups: Harness,
) -> None:
    h = followups
    # All salespeople in meetings -> routes automatically to manager (Satinder).
    send(h, "riya", "PUT", "/me/presence", {"meeting_minutes": 60})
    send(h, "karan", "PUT", "/me/presence", {"meeting_minutes": 60})
    reply = h.say(HUMAN)
    assert "Satinder" in reply
    assert chat(h)["answering"]["staff"] == "Satinder"

    # Hand back to agent, put manager in a meeting too -> stays with agent.
    act(h, "satinder", "handback")
    send(h, "satinder", "PUT", "/me/presence", {"meeting_minutes": 60})
    fallback = h.say(HUMAN)
    assert "not available right now" in fallback
    assert chat(h)["answering"]["answering"] == "agent"


def test_after_office_hours_the_agent_covers_until_riya_is_back(followups: Harness) -> None:
    h = followups
    h.say("Hi")
    give(h, "riya", PHONE)
    act(h, "riya", "takeover")
    h.clock.advance(hours=9)  # 19:30 in India, after Riya's 10:00-19:00
    covered = h.say("Are you still open?")
    assert covered.startswith("Riya from our team is away until tomorrow 10:00.")
    assert chat(h)["answering"]["reason"] == "off_hours"

    h.clock.advance(hours=15)  # 10:30 next morning
    quiet(h, "Good morning")
    assert chat(h)["answering"]["answering"] == "staff"


def test_a_request_for_a_person_when_everyone_is_away_keeps_selling(followups: Harness) -> None:
    h = followups
    send(h, "riya", "PUT", "/me/presence", {"meeting_minutes": 60})
    send(h, "karan", "PUT", "/me/presence", {"meeting_minutes": 60})
    send(h, "satinder", "PUT", "/me/presence", {"meeting_minutes": 60})
    h.say("I want a vase")
    reply = h.say(HUMAN)
    assert "not available right now" in reply
    assert chat(h)["answering"]["answering"] == "agent"
    assert "Added" in h.say("2")
    assert chat(h)["step"] == "collecting_name"  # the order moved on without getting stuck


def test_handing_back_lets_the_agent_answer_a_waiting_customer(followups: Harness) -> None:
    h = followups
    h.say("Hi")
    give(h, "riya", PHONE)
    act(h, "riya", "takeover")
    quiet(h, "Show me vases")
    back = act(h, "riya", "handback")
    assert back.json()["agent_will_answer"] is True
    before = len(h.adapter.sent)
    h.worker.drain()
    assert len(h.adapter.sent) == before + 1
    assert chat(h)["answering"]["answering"] == "agent"


def test_only_the_assigned_salesperson_can_take_over_or_write(followups: Harness) -> None:
    h = followups
    h.say("Hi")
    assert act(h, "riya", "takeover").status_code == 403  # nobody assigned it to her yet
    give(h, "riya", PHONE)
    assert act(h, "karan", "messages", {"body": "Hello"}).status_code == 404
    assert act(h, "riya", "messages", {"body": " "}).status_code == 422
    assert act(h, "riya", "takeover").status_code == 200
    assert act(h, "satinder", "handback").status_code == 200  # a manager may hand any chat back


def test_riya_records_a_deal_and_the_agent_holds_to_it_while_she_is_away(
    followups: Harness,
) -> None:
    h = followups
    h.say("Hi")
    give(h, "riya", PHONE)
    act(h, "riya", "takeover")
    deal = {"lines": [{"product_id": "DEC-CUSH-01", "variant_id": "50x50", "quantity": 25}],
            "discount_pct": 15, "note": "Wedding order"}  # fmt: skip
    path = f"/conversations/{chat(h)['id']}/deal"
    assert send(h, "karan", "PUT", path, deal).status_code == 404  # not his customer
    assert send(h, "riya", "PUT", path, {**deal, "discount_pct": 60}).status_code == 422
    recorded = send(h, "riya", "PUT", path, deal)
    assert recorded.status_code == 200, recorded.text
    cart = recorded.json()["cart"]
    assert (cart["deal_by"], cart["discount"], cart["total"]) == ("Riya", 3746, 21229)

    send(h, "riya", "PUT", "/me/presence", {"meeting_minutes": 60})
    send(h, "satinder", "PUT", "/me/presence", {"meeting_minutes": 60})
    terms = h.say("What was the final price?")
    assert "in a meeting" in terms and "Total: ₹21,229" in terms
    assert "can't change it" in h.say("Make it 30 sets please")
    todo = get(h, "riya", "/workday").json()["todo"]
    assert any("change the agreed deal" in str(item) for item in todo)
    assert "Total: ₹21,229" in h.say("Hello")
