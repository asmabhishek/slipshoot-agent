"""The local portal API: guard, conversations, kill switches, replay and audit."""

from __future__ import annotations

from typing import Any

from fastapi.testclient import TestClient

from conftest import ADMIN, LOCAL, PHONE, Harness
from salesagent.main import create_app


def test_requests_from_a_non_loopback_host_are_refused(harness: Harness, tmp_path: Any) -> None:
    app = harness.client.app
    with TestClient(app, base_url="http://evil.example") as rebound:  # DNS-rebinding style
        assert rebound.get("/local/orders").status_code == 403
    assert harness.client.get("/local/orders").status_code == 200


def test_state_changing_requests_need_the_admin_header(harness: Harness) -> None:
    body = {"engaged": True, "reason": "drill"}
    assert harness.client.post("/local/switches/global", json=body).status_code == 403
    assert (
        harness.client.post("/local/switches/global", json=body, headers=ADMIN).status_code == 200
    )


def test_conversation_list_and_detail_never_expose_the_full_phone_number(harness: Harness) -> None:
    harness.say("Hi")
    [row] = harness.client.get("/local/conversations").json()
    assert row["phone"] == "******3210" and PHONE not in str(row)
    assert (row["step"], row["messages"], row["last_status"]) == ("browsing", 2, "sent")
    detail = harness.client.get(f"/local/conversations/{row['id']}").json()
    assert PHONE not in str(detail) and [m["direction"] for m in detail["messages"]] == [
        "in",
        "out",
    ]
    assert harness.client.get("/local/conversations/999").status_code == 404
    assert harness.client.get(f"/local/conversations/{PHONE}").status_code == 404


def test_kill_switch_from_the_portal_stops_replies_and_shows_in_the_audit_trail(
    harness: Harness,
) -> None:
    state = harness.client.get("/local/switches").json()
    assert state["armed"] == {"outbound_enabled": True, "channels": {"whatsapp": True}}
    assert state["switches"] == []

    no_reason = harness.client.post("/local/switches/global", json={"engaged": True}, headers=ADMIN)
    assert no_reason.status_code == 422
    bad_scope = harness.client.post(
        "/local/switches/everything", json={"engaged": True, "reason": "x"}, headers=ADMIN
    )
    assert bad_scope.status_code == 422

    engage = {"engaged": True, "reason": "vendor incident"}
    engaged = harness.client.post("/local/switches/channel:whatsapp", json=engage, headers=ADMIN)
    assert engaged.is_success
    harness.signed_post(harness.message("Hi"))
    harness.worker.drain()
    assert harness.adapter.sent == []
    assert harness.transcript()[-1]["error"] == "kill_switch:channel:whatsapp"

    release = {"engaged": False, "reason": ""}
    released = harness.client.post("/local/switches/channel:whatsapp", json=release, headers=ADMIN)
    assert released.is_success
    assert "AI assistant" in harness.say("Hello again")
    trail = [a["action"] for a in harness.client.get("/local/audit").json()]
    assert "kill_switch.engaged" in trail and "kill_switch.released" in trail
    assert "outbound.denied" in trail


def test_dead_jobs_and_quarantine_can_be_replayed_from_the_portal(harness: Harness) -> None:
    db = harness.client.app.state.container.db  # type: ignore[attr-defined]
    with db.transaction() as conn:
        conn.execute(
            "INSERT INTO job (kind, dedupe_key, payload, status, attempts, last_error, "
            "available_at, created_at) VALUES ('whatsapp.event', 'k', '{}', 'dead', 5, 'Boom', "
            "'now', 'now')"
        )
    [dead] = harness.client.get("/local/jobs/dead").json()
    assert dead["last_error"] == "Boom"
    assert harness.client.post("/local/jobs/dead/replay", json={}).status_code == 403
    replayed = harness.client.post(
        "/local/jobs/dead/replay", json={"id": dead["id"]}, headers=ADMIN
    )
    assert replayed.json() == {"requeued": 1}
    assert harness.client.get("/local/queue").json() == {"pending": 1}

    harness.signed_post(
        harness.message("x"), secret="wrong"
    )  # bad signature: stored, not replayable
    [entry] = harness.client.get("/local/quarantine").json()
    assert entry["replayable"] is False
    conflict = harness.client.post(f"/local/quarantine/{entry['id']}/replay", headers=ADMIN)
    assert conflict.status_code == 409
    assert harness.client.post("/local/quarantine/999/replay", headers=ADMIN).status_code == 404


def test_the_local_api_is_not_mounted_outside_the_local_environment(tmp_path: Any) -> None:
    from conftest import make_settings

    app = create_app(
        make_settings(
            tmp_path,
            env="staging",
            entra_tenant_id="ff93c4a0-f87d-46ad-b4be-3ee05cefec6b",
            entra_audience="api://salesagent-portal-api",
        ),
        adapters={},
    )
    with TestClient(app, base_url=LOCAL) as client:
        assert client.get("/local/orders").status_code == 404
