"""Abandoned-cart follow-ups: cadence, stop conditions, contact hours, outages and opt-out."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from conftest import PHONE, FakeResult, Harness, followup_harness
from salesagent import contact_policy, scheduler
from salesagent.persistence import Database

REMINDER = "Griha Sajja Decor ("  # reminders name the business then "(AI assistant)"; replies don't


def entries(h: Harness) -> list[dict[str, Any]]:
    rows = h.client.get("/local/followups?include_cancelled=true").json()["entries"]
    return sorted(rows, key=lambda e: e["id"])


def reminders(h: Harness) -> list[str]:
    return [a.body for a in h.adapter.sent if REMINDER in a.body]


def open_cart(h: Harness) -> None:
    """A customer picks a vase and then goes quiet, asked for their name."""
    h.say("I want a vase")
    h.say("2")


def test_a_reminder_is_sent_when_a_cart_goes_quiet(followups: Harness) -> None:
    h = followups
    open_cart(h)
    first, second = entries(h)
    assert (first["stage"], first["status"], second["stage"]) == (1, "pending", 2)

    h.clock.advance(minutes=119)
    h.worker.drain()
    assert reminders(h) == []  # not due yet

    h.clock.advance(minutes=2)
    h.worker.drain()
    [reminder] = reminders(h)
    assert "left" in reminder and "₹1,199" in reminder and "your name" in reminder
    assert "Reply STOP" in reminder
    assert entries(h)[0]["status"] == "done"
    assert h.adapter.sent[-1].kind == "text"  # inside the 24-hour window: free text


def test_after_the_window_closes_the_reminder_goes_as_an_approved_template(
    followups: Harness,
) -> None:
    h = followups
    open_cart(h)
    h.clock.advance(minutes=121)
    h.worker.drain()
    h.clock.advance(minutes=2760)  # two days after their last message: the window is closed
    h.worker.drain()

    action = h.adapter.sent[-1]
    assert (action.kind, action.template, action.language) == ("template", "cart_reminder", "en")
    assert action.params == ("there", "Terra Handcrafted Ceramic Vase (Large, 35 cm)", "₹1,199")
    assert entries(h)[1]["status"] == "done"
    shown = h.transcript()[-1]  # the portal shows what the customer received
    assert shown["body"].startswith("Griha Sajja Decor (AI assistant): Hi there, you left")
    assert "{{" not in shown["body"] and shown["status"] == "sent"


def test_without_an_approved_template_a_late_reminder_is_held_back(tmp_path: Path) -> None:
    no_templates = tmp_path / "templates.json"
    no_templates.write_text('{"templates": []}', encoding="utf-8")
    with followup_harness(tmp_path, templates_path=no_templates) as h:
        open_cart(h)
        h.clock.advance(minutes=121)
        h.worker.drain()
        h.clock.advance(minutes=2760)
        h.worker.drain()
        assert len(reminders(h)) == 1
        assert (entries(h)[1]["status"], entries(h)[1]["result"]) == (
            "skipped",
            "session_window_closed",
        )


def test_follow_ups_stay_off_until_a_named_person_approves_the_rules(tmp_path: Path) -> None:
    with followup_harness(tmp_path, contact_rules_approved_by="") as h:
        open_cart(h)
        h.clock.advance(minutes=121)
        h.worker.drain()
        assert reminders(h) == []
        assert (entries(h)[0]["status"], entries(h)[0]["result"]) == (
            "skipped",
            "rules_not_approved",
        )


def test_the_reminder_is_in_the_customers_language(followups: Harness) -> None:
    h = followups
    h.say("मुझे दो फूलदान चाहिए")
    h.say("2")
    h.clock.advance(minutes=121)
    h.worker.drain()
    [reminder] = reminders(h)
    assert "नमस्ते" in reminder and "STOP" in reminder


def test_a_customer_message_replaces_the_planned_reminders(followups: Harness) -> None:
    h = followups
    open_cart(h)
    h.clock.advance(minutes=60)
    h.say("Asha Rao")  # customer is active again
    old = [e for e in entries(h) if e["result"] == "customer_active"]
    assert [e["status"] for e in old] == ["cancelled", "cancelled"]

    h.clock.advance(minutes=70)  # the old +2h reminder would have fired by now
    h.worker.drain()
    assert reminders(h) == []

    h.clock.advance(minutes=51)  # two hours after their last message
    h.worker.drain()
    [reminder] = reminders(h)
    assert "delivery address" in reminder  # asks for the next thing, not the old one


def test_the_default_list_hides_replaced_plans_and_shows_what_is_waiting_first(
    followups: Harness,
) -> None:
    h = followups
    open_cart(h)
    h.say("Asha Rao")  # replaces the first plan
    h.clock.advance(minutes=121)
    h.worker.drain()  # the second plan's first reminder is sent

    info = h.client.get("/local/followups").json()
    assert info["counts"] == {"cancelled": 2, "done": 1, "pending": 1}
    assert [(e["status"], e["stage"]) for e in info["entries"]] == [("pending", 2), ("done", 1)]
    assert len(entries(h)) == 4  # nothing is lost; the cancelled ones are one flag away


def test_replaced_plans_cannot_push_a_waiting_reminder_off_the_list(tmp_path: Path) -> None:
    db = Database(f"sqlite:///{tmp_path / 's.db'}")
    db.migrate([scheduler.SCHEMA])
    now = datetime(2026, 12, 17, 5, 0, tzinfo=UTC)
    with db.transaction() as conn:
        scheduler.schedule(conn, "k", "quiet", "waiting", 1, now + timedelta(hours=2), {}, now)
        for n in range(20):  # a chatty customer re-plans on every message
            scheduler.schedule(conn, "k", "chatty", f"c{n}", 1, now, {}, now)
            scheduler.cancel_pending(conn, "k", "chatty", "customer_active", now)
        for include in (False, True):
            top = scheduler.list_entries(conn, limit=3, include_cancelled=include)[0]
            assert (top["subject"], top["status"]) == ("quiet", "pending")
        assert len(scheduler.list_entries(conn, limit=3)) == 1


def test_a_confirmed_order_is_not_reminded(followups: Harness) -> None:
    h = followups
    for line in ("I want a vase", "2", "Asha Rao", "14 Lake Road, Mysuru 570001", "yes"):
        h.say(line)
    assert {e["status"] for e in entries(h)} == {"cancelled"}
    h.clock.advance(minutes=3000)
    h.worker.drain()
    assert reminders(h) == []


def test_a_reminder_waits_for_contact_hours(tmp_path: Path) -> None:
    evening = datetime(2026, 12, 17, 14, 0, tzinfo=UTC)  # 19:30 in India; +2h is 21:30, too late
    with followup_harness(tmp_path, start=evening) as h:
        open_cart(h)
        h.clock.advance(minutes=121)
        h.worker.drain()
        assert reminders(h) == []
        first = entries(h)[0]
        assert first["status"] == "pending" and first["due_at"].startswith("2026-12-18T03:30")

        h.clock.now = datetime(2026, 12, 18, 3, 31, tzinfo=UTC)  # 09:01 next morning
        h.worker.drain()
        assert len(reminders(h)) == 1


def test_work_found_long_after_it_was_due_is_dropped_instead_of_sent_late(
    followups: Harness,
) -> None:
    h = followups
    open_cart(h)
    h.clock.advance(minutes=600)  # the service was down for ten hours
    h.worker.drain()
    assert reminders(h) == []
    assert (entries(h)[0]["status"], entries(h)[0]["result"]) == ("skipped", "stale")


def test_a_provider_outage_retries_the_same_reminder_once(followups: Harness) -> None:
    h = followups
    open_cart(h)
    h.clock.advance(minutes=121)
    h.adapter.failures.append(FakeResult(False, error="HTTP 503", retryable=True))
    h.worker.drain()
    assert reminders(h) == [] and entries(h)[0]["status"] == "enqueued"

    db = h.client.app.state.container.db  # type: ignore[attr-defined]
    with db.transaction() as conn:
        conn.execute("UPDATE job SET available_at = '2000-01-01T00:00:00+00:00'")
        count = conn.execute("SELECT COUNT(*) AS n FROM followup_attempt").fetchone()["n"]
    assert count == 1
    h.worker.drain()
    assert len(reminders(h)) == 1 and entries(h)[0]["status"] == "done"
    with db.transaction() as conn:
        n = conn.execute(
            "SELECT COUNT(*) AS n FROM message WHERE direction = 'out' AND in_reply_to IS NULL"
        ).fetchone()["n"]
    assert n == 1


def test_the_kill_switch_stops_reminders(followups: Harness) -> None:
    h = followups
    open_cart(h)
    db = h.client.app.state.container.db  # type: ignore[attr-defined]
    with db.transaction() as conn:
        contact_policy.set_switch(conn, "global", True, "tester", "drill")
    h.clock.advance(minutes=121)
    h.worker.drain()
    assert reminders(h) == []
    assert entries(h)[0]["result"] == "kill_switch:global"


def test_stop_ends_reminders_and_start_brings_them_back(followups: Harness) -> None:
    h = followups
    open_cart(h)
    assert "any more reminders" in h.say("STOP")
    assert {e["status"] for e in entries(h)} == {"cancelled"}
    db = h.client.app.state.container.db  # type: ignore[attr-defined]
    with db.transaction() as conn:
        assert contact_policy.is_suppressed(conn, PHONE)

    h.clock.advance(minutes=200)
    h.worker.drain()
    assert reminders(h) == []
    assert "What are you looking for" in h.say("hello")  # they can still talk to us
    assert [e for e in entries(h) if e["status"] == "pending"] == []  # nothing new is planned

    assert "reminders from us again" in h.say("START")
    open_cart(h)  # a fresh lead after opt-in must earn its own follow-up
    h.clock.advance(minutes=121)
    h.worker.drain()
    assert len(reminders(h)) == 1
    audited = [a["action"] for a in h.client.get("/local/audit").json()]
    assert "suppression.added" in audited and "suppression.lifted" in audited


def test_follow_ups_are_off_until_enabled(harness: Harness) -> None:
    harness.say("I want a vase")
    harness.say("2")
    info = harness.client.get("/local/followups").json()
    assert info["enabled"] is False and info["entries"] == []


def test_the_scheduler_releases_a_backlog_at_a_steady_rate(tmp_path: Path) -> None:
    db = Database(f"sqlite:///{tmp_path / 's.db'}")
    from salesagent import outbox_queue

    db.migrate([scheduler.SCHEMA, outbox_queue.SCHEMA])
    now = datetime(2026, 12, 17, 5, 0, tzinfo=UTC)
    with db.transaction() as conn:
        for n in range(5):
            scheduler.schedule(conn, "k", f"s{n}", f"d{n}", 1, now - timedelta(minutes=n), {}, now)
    assert scheduler.tick(db, now, max_per_minute=2) == 2
    assert scheduler.tick(db, now + timedelta(seconds=30), max_per_minute=2) == 0
    assert scheduler.tick(db, now + timedelta(seconds=61), max_per_minute=2) == 2
    assert outbox_queue.count_by_status(db) == {"pending": 4}
