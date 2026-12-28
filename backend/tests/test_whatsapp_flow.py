"""Webhook to reply pipeline: capture, queue, agent, policy, dispatch, delivery statuses."""

from __future__ import annotations

import time
from pathlib import Path

from fastapi.testclient import TestClient

from conftest import LOCAL, PHONE, VERIFY_TOKEN, FakeAdapter, FakeResult, Harness, make_settings
from salesagent.main import create_app


def test_message_gets_one_reply_from_the_agent(harness: Harness) -> None:
    reply = harness.say("Hi")
    assert "AI assistant" in reply
    assert [(m["direction"], m["status"]) for m in harness.transcript()] == [
        ("in", "received"),
        ("out", "sent"),
    ]
    assert harness.adapter.sent[0].to == PHONE


def test_mixed_checkout_and_delivery_deadline(harness: Harness) -> None:
    assert "DEC-" not in harness.say("Hi, I am looking for your products.")
    options = harness.say(
        "I need cushion cover, 2 quantity, how many shipping days for Guhati, "
        "I need the same by Diwali."
    )
    assert all(term in options for term in ("50 x 50", "Guhati", "Diwali", "4-6 working days"))
    added = harness.say("2")
    assert "₹1,998" in added and "free" in added and "Diwali" in added
    shipping = harness.say("Guhati shipping days and charges")
    assert "free" in shipping and "name" not in shipping
    harness.say("Asha")
    harness.say("Rao")
    assert "Asha Rao" in harness.say("I was sending you my full name")
    urgent = harness.say("I will provide you, but will delivery be possible in 2 days")
    assert "2 days" in urgent and "can't guarantee" in urgent and "person" in urgent
    pin = harness.say("201002")
    assert "Guhati" in pin and "full address" in pin and "confirm" not in pin
    with harness.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        lead = conn.execute("SELECT name, address, pincode FROM lead").fetchone()
        assert tuple(lead) == ("Asha Rao", None, None)
    assert "team" in harness.say("YES")
    with harness.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        assert conn.execute("SELECT status FROM sales_order").fetchone()[0] == "draft"


def test_duplicate_delivery_creates_one_reply(harness: Harness) -> None:
    payload = harness.message("Hi", msg_id="wamid.same")
    assert harness.signed_post(payload).json() == {"accepted": 1, "duplicates": 0}
    assert harness.signed_post(payload).json() == {"accepted": 0, "duplicates": 1}
    harness.worker.drain()
    assert len(harness.adapter.sent) == 1


def test_invalid_signature_is_rejected_and_quarantined_without_the_body(harness: Harness) -> None:
    response = harness.signed_post(harness.message("secret text"), secret="wrong")
    assert response.status_code == 401
    harness.worker.drain()
    assert harness.adapter.sent == []
    assert harness.client.get("/local/queue").json() == {}
    with harness.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        row = conn.execute("SELECT reason, payload FROM quarantine").fetchone()
    assert row["reason"] == "invalid_signature"
    assert row["payload"] is None


def test_malformed_authentic_payload_is_quarantined(harness: Harness) -> None:
    assert harness.signed_post(b'{"object": "page"}').status_code == 400
    with harness.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        assert conn.execute("SELECT COUNT(*) AS n FROM quarantine").fetchone()["n"] == 1


def test_events_for_a_number_the_company_does_not_own_are_never_answered(
    harness: Harness,
) -> None:
    foreign = harness.message("Hi, send me prices")
    foreign["entry"][0]["changes"][0]["value"]["metadata"]["phone_number_id"] = "999000"
    owned = harness.message("Hi")
    foreign["entry"].append(owned["entry"][0])

    response = harness.signed_post(foreign)
    assert response.status_code == 200
    assert response.json() == {"accepted": 1, "duplicates": 0}
    harness.worker.drain()
    assert len(harness.adapter.sent) == 1
    with harness.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        assert conn.execute("SELECT COUNT(*) AS n FROM raw_event").fetchone()["n"] == 1
        row = conn.execute("SELECT reason, payload FROM quarantine").fetchone()
        audited = conn.execute(
            "SELECT action, subject FROM audit_event WHERE action LIKE 'webhook.%'"
        ).fetchall()
    assert (row["reason"], row["payload"]) == ("unowned_channel", None)
    assert [tuple(a) for a in audited] == [("webhook.unowned_channel", "phone_number_id:999000")]


def test_owned_business_account_id_is_enforced_when_configured(tmp_path: Path) -> None:
    adapter = FakeAdapter()
    app = create_app(
        make_settings(tmp_path, whatsapp_owned_waba_ids=["waba-ours"]),
        adapters={"whatsapp": adapter},
    )
    with TestClient(app, base_url=LOCAL) as client:
        harness = Harness(client, adapter)
        assert harness.signed_post(harness.message("Hi")).json()["accepted"] == 0
        payload = harness.message("Hi")
        payload["entry"][0]["id"] = "waba-ours"
        assert harness.signed_post(payload).json()["accepted"] == 1


def test_webhook_verification_handshake(harness: Harness) -> None:
    url = "/webhooks/whatsapp"
    ok = harness.client.get(
        url,
        params={"hub.mode": "subscribe", "hub.verify_token": VERIFY_TOKEN, "hub.challenge": "abc"},
    )
    assert (ok.status_code, ok.text) == (200, "abc")
    bad = harness.client.get(
        url, params={"hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "abc"}
    )
    assert bad.status_code == 403


def test_full_order_is_confirmed_only_after_summary_and_yes(harness: Harness) -> None:
    harness.say("I want a vase")
    assert "Added" in harness.say("2")
    assert "delivery address" in harness.say("Asha Rao")
    harness.say("14 Lake Road, Mysuru 570001")
    assert harness.client.get("/local/orders").json() == []  # nothing confirmed yet
    confirmation = harness.say("yes")
    assert "ORD-00001" in confirmation
    orders = harness.client.get("/local/orders").json()
    assert len(orders) == 1
    assert orders[0]["subtotal"] == 1199 and orders[0]["total"] == 1298
    assert str(orders[0]["phone"]).startswith("*")
    assert orders[0]["lines"][0]["variant_id"] == "35cm"


def test_synthetic_product_photo_matches_catalogue_but_needs_an_explicit_choice(
    harness: Harness,
) -> None:
    payload = harness.message("")
    message = payload["entry"][0]["changes"][0]["value"]["messages"][0]
    message["type"] = "image"
    message["image"] = {
        "id": "media.synthetic-vase",
        "mime_type": "image/png",
        "sha256": "BXFmCrfxBpj5emUW2K9hXb18hlIcKnarGhzi30DpCBs=",
    }
    del message["text"]
    assert harness.signed_post(payload).status_code == 200
    harness.worker.drain()
    assert "Terra Handcrafted Ceramic Vase" in harness.adapter.sent[-1].body
    assert "This exact synthetic sample image" in harness.adapter.sent[-1].body
    assert harness.client.get("/local/orders").json() == []
    assert "Which size" in harness.say("I want 1")
    assert "Added 1 x Terra Handcrafted Ceramic Vase (Small" in harness.say("1")


def test_unrecognized_photo_falls_back_to_caption_or_clear_guidance(harness: Harness) -> None:
    def photo(sha256: str, caption: str | None = None) -> str:
        payload = harness.message("")
        message = payload["entry"][0]["changes"][0]["value"]["messages"][0]
        message["type"] = "image"
        message["image"] = {
            "id": "media.unknown",
            "mime_type": "image/png",
            "sha256": sha256,
            **({"caption": caption} if caption is not None else {}),
        }
        del message["text"]
        response = harness.signed_post(payload)
        assert response.status_code == 200
        harness.worker.drain()
        return harness.adapter.sent[-1].body

    caption_reply = photo("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=", "I like this vase")
    assert (
        "From the photo caption" in caption_reply
        and "Terra Handcrafted Ceramic Vase" in caption_reply
    )
    unmatched_reply = photo("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=")
    assert "doesn't recognize arbitrary photos yet" in unmatched_reply
    assert harness.client.get("/local/orders").json() == []


def test_status_webhooks_never_move_a_message_backwards(harness: Harness) -> None:
    harness.say("Hi")
    out_id = "wamid.out.1"
    now = int(time.time())
    for status, offset in (("delivered", 1), ("sent", 2), ("read", 3), ("delivered", 4)):
        harness.signed_post(harness.status(out_id, status, now + offset))
        harness.worker.drain()
    assert harness.transcript()[-1]["status"] == "read"
    harness.signed_post(harness.status(out_id, "failed", now + 9))
    harness.worker.drain()
    assert harness.transcript()[-1]["status"] == "read"


def test_provider_outage_is_retried_without_running_the_agent_twice(harness: Harness) -> None:
    harness.adapter.failures.append(FakeResult(False, error="HTTP 503", retryable=True))
    harness.signed_post(harness.message("I want a lamp"))
    harness.worker.drain()
    assert harness.adapter.sent == []
    assert harness.client.get("/local/queue").json() == {"pending": 1}

    with harness.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        conn.execute("UPDATE job SET available_at = '2000-01-01T00:00:00+00:00'")
    harness.worker.drain()
    assert len(harness.adapter.sent) == 1
    with harness.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        assert conn.execute("SELECT COUNT(*) AS n FROM agent_run").fetchone()["n"] == 1


def test_permanent_provider_error_marks_the_message_failed(harness: Harness) -> None:
    harness.adapter.failures.append(FakeResult(False, error="Invalid token (code 190)"))
    harness.signed_post(harness.message("Hi"))
    harness.worker.drain()
    assert harness.transcript()[-1]["status"] == "failed"
    assert harness.client.get("/local/queue").json() == {"done": 1}


def test_reply_to_a_message_outside_the_24_hour_window_is_denied(harness: Harness) -> None:
    harness.signed_post(harness.message("Hi", age_seconds=25 * 3600))
    harness.worker.drain()
    assert harness.adapter.sent == []
    last = harness.transcript()[-1]
    assert (last["status"], last["error"]) == ("denied", "session_window_closed")


def test_channel_kill_switch_blocks_every_reply(tmp_path: Path) -> None:
    adapter = FakeAdapter()
    settings = make_settings(tmp_path, channel_flags={"whatsapp": False})
    with TestClient(create_app(settings, adapters={"whatsapp": adapter}), base_url=LOCAL) as client:
        harness = Harness(client, adapter)
        harness.signed_post(harness.message("Hi"))
        harness.worker.drain()
        assert adapter.sent == []
        assert harness.transcript()[-1]["error"] == "outbound_disabled"


def test_runtime_kill_switch_stops_replies_without_a_restart_and_resumes_when_released(
    harness: Harness,
) -> None:
    from salesagent.contact_policy import set_switch

    db = harness.client.app.state.container.db  # type: ignore[attr-defined]
    harness.say("Hi")
    with db.transaction() as conn:
        set_switch(conn, "global", True, "tester", "incident drill")

    harness.signed_post(harness.message("I want a lamp"))
    harness.worker.drain()
    assert len(harness.adapter.sent) == 1  # nothing new went out
    assert harness.transcript()[-1]["error"] == "kill_switch:global"

    with db.transaction() as conn:
        set_switch(conn, "global", False, "tester", "")
    assert "Which one" in harness.say("I need a lamp")  # inbound was captured all along
