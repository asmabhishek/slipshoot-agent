"""Local users: what each role may see and do, and the salesperson's working day."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

from conftest import ADMIN, PHONE, FakeResult, Harness

OTHER = "919811100002"
THIRD = "919811100003"


def get(h: Harness, user: str, path: str) -> Any:
    return h.client.get(f"/local{path}", headers={"X-Local-User": user})


def send(h: Harness, user: str, method: str, path: str, body: Any = None) -> Any:
    headers = ADMIN | {"X-Local-User": user}
    return h.client.request(method, f"/local{path}", json=body, headers=headers)


def day(h: Harness, user: str) -> dict[str, Any]:
    response = get(h, user, "/workday")
    assert response.status_code == 200, response.text
    return response.json()  # type: ignore[no-any-return]


def lead_of(h: Harness, phone: str) -> dict[str, Any]:
    items = get(h, "abhishek", "/leads").json()["items"]
    return next(i for i in items if i["phone"].endswith(phone[-4:]))  # type: ignore[no-any-return]


def give(h: Harness, user: str, phone: str) -> int:
    """The manager assigns the customer to a salesperson."""
    lead_id: int = lead_of(h, phone)["id"]
    body = {"assigned_to": user.capitalize()}
    response = send(h, "satinder", "PUT", f"/leads/{lead_id}/assignee", body)
    assert response.status_code == 200, response.text
    return lead_id


def test_sales_can_only_reach_the_routes_meant_for_them(harness: Harness) -> None:
    assert get(harness, "nobody", "/leads").status_code == 403
    reachable = {
        path
        for path, methods in harness.client.get("/openapi.json").json()["paths"].items()
        if path.startswith("/local") and "{" not in path and "get" in methods
        if get(harness, "riya", path.removeprefix("/local")).status_code != 403
    }
    assert reachable == {
        "/local/me", "/local/users", "/local/workday", "/local/leads", "/local/me/presence",
        "/local/catalogue", "/local/simulator/chat",
    }  # fmt: skip
    for path in ("/switches", "/profile", "/audit", "/queue"):
        assert get(harness, "satinder", path).status_code == 403
        assert get(harness, "abhishek", path).status_code == 200
    assert get(harness, "satinder", "/orders").status_code == 200
    stop = {"engaged": True, "reason": "x"}
    assert send(harness, "riya", "POST", "/switches/global", stop).status_code == 403


def test_a_salesperson_sees_their_own_leads_and_the_ones_nobody_has(
    harness: Harness,
) -> None:
    for phone in (PHONE, OTHER, THIRD):
        harness.say("Hi", wa_id=phone)
    mine, theirs = give(harness, "riya", PHONE), give(harness, "karan", OTHER)
    listing = get(harness, "riya", "/leads").json()
    assert {i["phone"][-4:] for i in listing["items"]} == {PHONE[-4:], THIRD[-4:]}
    assert listing["counts"]["contacted"] == 2  # counts do not reveal other people's leads
    assert get(harness, "riya", f"/leads/{theirs}").status_code == 404
    chat = get(harness, "abhishek", f"/leads/{theirs}").json()["conversation_id"]
    assert get(harness, "riya", f"/conversations/{chat}").status_code == 404
    assert get(harness, "karan", f"/conversations/{chat}").status_code == 200

    body = {"status": "interested", "note": "Called back"}
    assert send(harness, "riya", "PUT", f"/leads/{theirs}/status", body).status_code == 404
    unassigned = lead_of(harness, THIRD)["id"]
    assert send(harness, "riya", "PUT", f"/leads/{unassigned}/status", body).status_code == 403
    changed = send(harness, "riya", "PUT", f"/leads/{mine}/status", body)
    assert changed.json()["history"][0]["changed_by"] == "Riya"


def test_only_a_manager_or_admin_decides_who_gets_a_customer(harness: Harness) -> None:
    harness.say("Hi")
    lead_id = lead_of(harness, PHONE)["id"]
    path = f"/leads/{lead_id}/assignee"
    [waiting] = day(harness, "riya")["approaching"]  # she can see the customer, but not take them
    assert waiting["id"] == lead_id
    assert send(harness, "riya", "PUT", path, {"assigned_to": "Riya"}).status_code == 403
    assert send(harness, "riya", "POST", f"/leads/{lead_id}/claim").status_code == 404
    assert lead_of(harness, PHONE)["assigned_to"] is None

    assert send(harness, "satinder", "PUT", path, {"assigned_to": "Riya"}).status_code == 200
    assert send(harness, "riya", "PUT", path, {"assigned_to": "Karan"}).status_code == 403
    assert send(harness, "abhishek", "PUT", path, {"assigned_to": "Karan"}).status_code == 200
    assert day(harness, "riya")["approaching"] == []
    audit = get(harness, "abhishek", "/audit").json()
    made = [(a["actor"], a["detail"]) for a in audit if a["action"] == "lead.assign"]
    assert sorted(made) == [("Abhishek", "Karan"), ("Satinder", "Riya")]


def test_a_request_for_a_person_moves_from_approaching_to_my_list_until_done(
    harness: Harness,
) -> None:
    harness.say("Hi", wa_id=OTHER)
    harness.say("Hi")
    harness.say("I want to talk to a human")
    harness.say("Hi", wa_id=THIRD)
    view = day(harness, "riya")
    assert view["todo"] == []
    first = view["approaching"][0]  # ahead of the customer who wrote more recently
    assert first["phone"].endswith(PHONE[-4:]) and first["need"]["kind"] == "handover"
    assert PHONE not in str(view)

    give(harness, "riya", PHONE)
    [item] = day(harness, "riya")["todo"]
    done = f"/tasks/{item['need']['task_id']}/done"
    assert day(harness, "karan")["todo"] == []
    assert send(harness, "karan", "POST", done).status_code == 404
    assert send(harness, "riya", "POST", done).status_code == 200
    assert day(harness, "riya")["todo"] == []
    assert get(harness, "riya", f"/leads/{item['id']}").json()["tasks"] == []


def test_an_undelivered_reply_stays_on_the_list_until_somebody_deals_with_it(
    harness: Harness,
) -> None:
    harness.say("Hi")
    lead_id = give(harness, "riya", PHONE)
    harness.adapter.failures = [FakeResult(False, error="number blocked")]
    harness.signed_post(harness.message("Is it available?"))
    harness.worker.drain()
    [item] = day(harness, "riya")["todo"]
    assert (item["need"]["kind"], item["need"]["detail"]) == ("undelivered", "number blocked")
    note = {"status": "contacted", "note": "Spoke on the phone"}
    assert send(harness, "riya", "PUT", f"/leads/{lead_id}/status", note).is_success
    assert day(harness, "riya")["todo"] == []


def test_a_quiet_interested_customer_becomes_a_to_do_the_next_day(followups: Harness) -> None:
    followups.say("I want a vase")
    give(followups, "riya", PHONE)
    assert lead_of(followups, PHONE)["status"] == "interested"
    assert day(followups, "riya")["todo"] == []
    assert followups.clock
    followups.clock.advance(hours=25)
    [item] = day(followups, "riya")["todo"]
    assert item["need"]["kind"] == "quiet"


def test_the_digest_shows_what_the_agent_did_since_the_person_caught_up(
    harness: Harness,
) -> None:
    harness.say("I want a vase")
    give(harness, "riya", PHONE)
    before = day(harness, "riya")
    assert before["first_visit"] is True
    [entry] = before["activity"]
    assert entry["lead"]["is_new"] is True
    assert (entry["customer_messages"], entry["agent_replies"]) == (1, 1)
    assert (entry["status_from"], entry["status_to"]) == ("New", "Interested")

    harness.say("2")  # arrives after the page was read but before the button is pressed
    seen = {"up_to": before["generated_at"]}
    assert send(harness, "riya", "POST", "/workday/seen", seen).status_code == 200
    after = day(harness, "riya")
    assert after["first_visit"] is False
    assert (after["totals"]["customer_messages"], after["totals"]["new_customers"]) == (1, 0)
    assert day(harness, "karan")["first_visit"] is True

    for text in ("Asha Rao", "14 Lake Road, Mysuru 570001", "yes"):
        harness.say(text)
    [entry] = day(harness, "riya")["activity"]
    assert entry["status_to"] == "Confirmed (order placed)"
    assert entry["orders"] == 1 and entry["order_value"] > 0


def test_catching_up_never_moves_backward_or_into_the_future(followups: Harness) -> None:
    assert followups.clock
    now = followups.clock()
    for up_to in (now + timedelta(days=30), now - timedelta(days=30)):
        body = {"up_to": up_to.isoformat()}
        assert send(followups, "riya", "POST", "/workday/seen", body).status_code == 200
        assert datetime.fromisoformat(day(followups, "riya")["since"]) == now


def test_team_overview_filters_intake_and_orders_by_period_and_guards_health(
    followups: Harness,
) -> None:
    followups.say("Hi", wa_id=OTHER)
    assert followups.clock
    followups.clock.advance(days=2)
    for text in ("I want a vase", "2", "Asha Rao", "14 Lake Road, Mysuru 570001", "yes"):
        followups.say(text)
    lead_id = give(followups, "riya", PHONE)
    # Lead creation and checkout write wall-clock timestamps, independently of the worker clock.
    clock_now = followups.clock()
    db = followups.client.app.state.container.db
    with db.transaction() as conn:
        conn.execute(
            "UPDATE lead SET created_at = CASE WHEN id = ? THEN ? ELSE ? END",
            (lead_id, clock_now.isoformat(), (clock_now - timedelta(days=2)).isoformat()),
        )
        conn.execute("UPDATE sales_order SET confirmed_at = ?", (clock_now.isoformat(),))
    followups.clock.advance(seconds=1)

    today = get(followups, "satinder", "/team-overview?period=today").json()
    week = get(followups, "abhishek", "/team-overview?period=7d").json()
    assert today["metrics"]["new_leads"] == 1
    assert today["metrics"]["orders"] == 1
    assert today["metrics"]["conversion"] == 100
    assert today["journey"]["confirmed"] == 1
    assert week["metrics"]["new_leads"] == 2
    assert week["metrics"]["conversion"] == 50
    assert week["metrics"]["response"] is not None
    assert week["sources"] == [{"label": "whatsapp", "count": 2}]
    assert sum(bucket["orders"] for bucket in week["trend"]) == 1
    assert week["team"][0]["name"] == "Riya"
    assert week["team"][0]["order_value"] == week["metrics"]["order_value"] > 0
    assert "health" in week and "health" not in today
    assert get(followups, "riya", "/team-overview").status_code == 403
    assert get(followups, "satinder", "/team-overview?period=invalid").status_code == 422


def test_personal_overview_uses_owned_leads_but_keeps_approaching_and_catch_up(
    harness: Harness,
) -> None:
    for phone in (PHONE, OTHER, THIRD):
        harness.say("I want a vase", wa_id=phone)
    mine = give(harness, "riya", PHONE)
    give(harness, "karan", OTHER)
    view = day(harness, "riya")
    personal = view["personal"]
    assert personal["pipeline"]["interested"] == 1
    [recent] = personal["recent"]
    assert recent["id"] == mine and recent["inquiry"] == "I want a vase"
    assert personal["customers_wrote"] == 1
    assert [lead["id"] for lead in view["approaching"]] == [lead_of(harness, THIRD)["id"]]
    assert len(view["activity"]) == 2
    send(harness, "riya", "POST", "/workday/seen", {"up_to": view["generated_at"]})
    caught_up = day(harness, "riya")
    assert caught_up["activity"] == []
    assert caught_up["personal"]["customers_wrote"] == 0
    assert caught_up["personal"]["recent"][0]["id"] == mine
