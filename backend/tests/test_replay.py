"""Replay of dead-lettered jobs and quarantined events."""

from __future__ import annotations

import json
from typing import Any

import pytest

from conftest import FakeResult, Harness
from salesagent.ingestion import OwnedChannels, list_quarantine, replay_quarantined
from salesagent.outbox_queue import MAX_ATTEMPTS, count_by_status, list_dead, requeue_dead

OWNED = OwnedChannels(frozenset({"100000000000002"}))
MALFORMED = {
    "object": "whatsapp_business_account",
    "entry": [{"changes": [{"value": {"metadata": {}, "messages": [{"text": "no id"}]}}]}],
}


def db_of(harness: Harness) -> Any:
    return harness.client.app.state.container.db  # type: ignore[attr-defined]


def test_dead_jobs_can_be_replayed_and_the_customer_still_gets_one_reply(
    harness: Harness,
) -> None:
    db = db_of(harness)
    for _ in range(MAX_ATTEMPTS):
        harness.adapter.failures.append(FakeResult(False, error="HTTP 503", retryable=True))
    harness.signed_post(harness.message("I want a lamp"))
    for _ in range(MAX_ATTEMPTS):
        harness.worker.drain()
        with db.transaction() as conn:
            conn.execute("UPDATE job SET available_at = '2000-01-01T00:00:00+00:00'")
    assert count_by_status(db) == {"dead": 1}
    [dead] = list_dead(db)
    assert dead["attempts"] == MAX_ATTEMPTS and "DeliveryRetry" in dead["last_error"]

    assert requeue_dead(db, "tester", dead["id"]) == 1
    assert requeue_dead(db, "tester", dead["id"]) == 0  # only dead jobs move
    harness.worker.drain()

    assert len(harness.adapter.sent) == 1
    assert count_by_status(db) == {"done": 1}
    with db.transaction() as conn:
        assert conn.execute("SELECT COUNT(*) AS n FROM agent_run").fetchone()["n"] == 1
        audited = conn.execute("SELECT action, actor FROM audit_event").fetchall()
    assert [(r["action"], r["actor"]) for r in audited] == [("job.replayed", "tester")]


def test_requeue_all_dead_jobs_when_no_id_is_given(harness: Harness) -> None:
    db = db_of(harness)
    with db.transaction() as conn:
        for key in ("a", "b"):
            conn.execute(
                "INSERT INTO job (kind, dedupe_key, payload, status, attempts, available_at, "
                "created_at) VALUES ('x', ?, '{}', 'dead', 5, 'now', 'now')",
                (key,),
            )
    assert requeue_dead(db, "tester") == 2
    assert count_by_status(db) == {"pending": 2}


def test_malformed_event_is_replayable_after_a_fix_and_only_once(harness: Harness) -> None:
    db = db_of(harness)
    assert harness.signed_post(MALFORMED).status_code == 400
    [entry] = list_quarantine_rows(db)
    assert entry["replayable"] and entry["reason"].startswith("malformed")

    with db.transaction() as conn, pytest.raises(ValueError, match="Still malformed"):
        replay_quarantined(conn, entry["id"], "tester", OWNED)

    # Stand-in for a parser fix: the stored event now parses.
    fixed = harness.message("Hi")
    with db.transaction() as conn:
        conn.execute("UPDATE quarantine SET payload = ?", (json.dumps(fixed),))
    with db.transaction() as conn:
        assert replay_quarantined(conn, entry["id"], "tester", OWNED).accepted == 1
    harness.worker.drain()
    assert len(harness.adapter.sent) == 1

    [after] = list_quarantine_rows(db)
    assert after["reason"].startswith("replayed") and not after["replayable"]
    with db.transaction() as conn, pytest.raises(ValueError, match="authentic but malformed"):
        replay_quarantined(conn, entry["id"], "tester", OWNED)


def test_events_with_a_bad_signature_were_never_stored_so_cannot_be_replayed(
    harness: Harness,
) -> None:
    db = db_of(harness)
    assert harness.signed_post(harness.message("Hi"), secret="wrong").status_code == 401
    [entry] = list_quarantine_rows(db)
    assert not entry["replayable"]
    with db.transaction() as conn, pytest.raises(ValueError, match="authentic but malformed"):
        replay_quarantined(conn, entry["id"], "tester", OWNED)


def list_quarantine_rows(db: Any) -> list[dict[str, Any]]:
    with db.transaction() as conn:
        return list_quarantine(conn)
