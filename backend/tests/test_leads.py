"""Lead status and the leads list: set by the agent, changed by staff, filtered in the portal."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from conftest import ADMIN, PHONE, Harness
from salesagent import lead_core

OTHER = "919811100002"


def leads(h: Harness, query: str = "") -> dict[str, Any]:
    response = h.client.get(f"/local/leads{query}")
    assert response.status_code == 200, response.text
    return response.json()  # type: ignore[no-any-return]


def only_lead(h: Harness) -> dict[str, Any]:
    [lead] = leads(h)["items"]
    return lead


def set_status(h: Harness, lead_id: int, status: str, note: str = "", admin: bool = True) -> Any:
    body = {"status": status, "note": note}
    return h.client.put(f"/local/leads/{lead_id}/status", json=body, headers=ADMIN if admin else {})


def test_the_agent_moves_a_lead_from_contacted_to_interested_to_confirmed(
    harness: Harness,
) -> None:
    harness.say("Hi")
    assert only_lead(harness)["status"] == "contacted"
    harness.say("I want a vase")
    harness.say("2")
    assert only_lead(harness)["status"] == "interested"
    harness.say("Asha Rao")
    harness.say("14 Lake Road, Mysuru 570001")
    harness.say("yes")
    lead = only_lead(harness)
    assert (lead["status"], lead["orders"], lead["status_label"]) == (
        "confirmed",
        1,
        "Confirmed (order placed)",
    )
    assert lead["phone"] == "******3210" and PHONE not in str(leads(harness))

    harness.say("Hi")  # a confirmed lead is not moved back by more chat
    detail = harness.client.get(f"/local/leads/{lead['id']}").json()
    assert detail["status"] == "confirmed"
    assert [(c["from_status"], c["to_status"], c["changed_by"]) for c in detail["history"]] == [
        ("interested", "confirmed", "agent"),
        ("contacted", "interested", "agent"),
        ("new", "contacted", "agent"),
    ]


def test_staff_can_reject_a_lead_and_the_agent_does_not_reopen_it(harness: Harness) -> None:
    harness.say("Hi")
    lead_id = only_lead(harness)["id"]
    assert set_status(harness, lead_id, "rejected", admin=False).status_code == 403
    changed = set_status(harness, lead_id, "rejected", "Bought elsewhere, price too high")
    assert changed.status_code == 200 and changed.json()["status"] == "rejected"
    assert changed.json()["new_message"] is False

    harness.say("Do you have lamps?")
    refreshed = leads(harness)["items"]
    old = next(item for item in refreshed if item["id"] == lead_id)
    new = next(item for item in refreshed if item["id"] != lead_id)
    assert old["status"] == "rejected" and old["new_message"] is False
    assert new["customer_id"] == old["customer_id"] and new["id"] != lead_id

    history = harness.client.get(f"/local/leads/{lead_id}").json()["history"]
    assert history[0] == history[0] | {
        "to_status": "rejected",
        "changed_by": "portal",
        "note": "Bought elsewhere, price too high",
    }
    assert "lead.status" in [a["action"] for a in harness.client.get("/local/audit").json()]
    assert set_status(harness, lead_id, "won").status_code == 422
    assert set_status(harness, 999, "rejected").status_code == 404


def test_opting_out_and_back_in_is_reflected_in_the_status(harness: Harness) -> None:
    harness.say("Hi")
    harness.say("STOP")
    opted_out = only_lead(harness)
    assert opted_out["status"] == "opted_out"
    harness.say("START")
    active = next(item for item in leads(harness)["items"] if item["status"] != "opted_out")
    assert active["status"] == "contacted"
    assert active["customer_id"] == opted_out["customer_id"]


def test_exact_matches_between_channels_require_review_and_merges_can_be_split(
    harness: Harness,
) -> None:
    db = harness.client.app.state.container.db
    with db.transaction() as conn:
        whatsapp, _ = lead_core.upsert_whatsapp_lead(conn, PHONE, "Asha", None)
        voice, _ = lead_core.upsert_whatsapp_lead(
            conn, PHONE, "Asha", None, channel="voice"
        )
    assert whatsapp.customer_id != voice.customer_id

    [review] = harness.client.get("/local/identity-reviews").json()
    assert review["lead_id"] == voice.id
    assert review["matched_identity"] == "******3210"
    assert PHONE not in str(review)
    assert harness.client.get(f"/local/leads/{voice.id}").json()["customer_leads"] == []

    confirmed = harness.client.put(
        f"/local/identity-reviews/{review['id']}",
        json={"decision": "confirm"},
        headers=ADMIN,
    )
    assert confirmed.status_code == 200
    merge_id = confirmed.json()["merge_id"]
    linked = harness.client.get(f"/local/leads/{voice.id}").json()
    assert [item["id"] for item in linked["customer_leads"]] == [whatsapp.id]
    assert [item["id"] for item in linked["customer_merges"]] == [merge_id]

    split = harness.client.put(f"/local/identity-merges/{merge_id}/split", headers=ADMIN)
    assert split.status_code == 200
    restored = harness.client.get(f"/local/leads/{voice.id}").json()
    assert restored["customer_leads"] == []
    assert restored["customer_merges"] == []


def test_exact_match_can_be_kept_separate(harness: Harness) -> None:
    db = harness.client.app.state.container.db
    with db.transaction() as conn:
        lead_core.upsert_whatsapp_lead(conn, PHONE, "Asha", None)
        incoming, _ = lead_core.upsert_whatsapp_lead(
            conn, PHONE, "Asha", None, channel="voice"
        )

    [review] = harness.client.get("/local/identity-reviews").json()
    response = harness.client.put(
        f"/local/identity-reviews/{review['id']}",
        json={"decision": "separate"},
        headers=ADMIN,
    )
    assert response.status_code == 200
    assert response.json()["status"] == "separate"
    assert harness.client.get(f"/local/leads/{incoming.id}").json()["customer_leads"] == []


def test_a_sent_reminder_marks_the_lead_waiting_until_the_customer_answers(
    followups: Harness,
) -> None:
    h = followups
    h.say("I want a vase")
    h.say("2")
    h.clock.advance(minutes=121)
    h.worker.drain()
    assert only_lead(h)["status"] == "waiting"
    h.say("Asha Rao")  # carrying on with the order after the reminder
    assert only_lead(h)["status"] == "interested"


def test_the_list_filters_and_counts_each_tab(harness: Harness) -> None:
    harness.say("Hi")
    harness.say("I want a vase", wa_id=OTHER)
    harness.say("2", wa_id=OTHER)
    everyone = leads(harness)
    assert (everyone["counts"]["contacted"], everyone["counts"]["interested"]) == (1, 1)
    interested_id = next(i["id"] for i in everyone["items"] if i["status"] == "interested")
    assigned = harness.client.put(
        f"/local/leads/{interested_id}/assignee", json={"assigned_to": " Priya "}, headers=ADMIN
    )
    assert assigned.json()["assigned_to"] == "Priya"

    open_tab = leads(harness, "?status=new,contacted,interested,waiting,not_reachable")
    assert len(open_tab["items"]) == 2
    only_interested = leads(harness, "?status=interested")
    assert [i["id"] for i in only_interested["items"]] == [interested_id]
    assert only_interested["counts"]["contacted"] == 1  # counts ignore the status filter
    assert [i["id"] for i in leads(harness, "?assigned=Priya")["items"]] == [interested_id]
    assert len(leads(harness, "?assigned=__none__")["items"]) == 1
    assert leads(harness, "?assigned=Priya")["options"]["assignees"] == ["Priya"]
    assert [i["id"] for i in leads(harness, f"?q={OTHER[-6:]}")["items"]] == [interested_id]
    assert len(leads(harness, "?q=asha")["items"]) == 2  # the WhatsApp profile name
    assert len(leads(harness, "?source=whatsapp&channel=whatsapp")["items"]) == 2
    assert leads(harness, "?channel=voice")["items"] == []

    today = datetime.now(UTC).date()
    assert len(leads(harness, f"?created_from={today}&created_to={today}")["items"]) == 2
    tomorrow = today + timedelta(days=1)
    assert leads(harness, f"?created_from={tomorrow}")["items"] == []
    assert harness.client.get("/local/leads?status=won").status_code == 422
