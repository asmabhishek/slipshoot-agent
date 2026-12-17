from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from salesagent.contact_policy import ApprovedAction, Denied, PolicyEngine, verify_action
from salesagent.dispatcher import Dispatcher

KEY = b"k" * 32


class Recorder:
    def __init__(self) -> None:
        self.calls = 0

    def send_text(self, action: ApprovedAction) -> Any:
        self.calls += 1
        raise AssertionError("must not be reached")


def approved(conn: Any, last_inbound: datetime | None = None) -> ApprovedAction:
    engine = PolicyEngine(lambda _: True, KEY)
    decision = engine.decide(
        conn, "whatsapp", "919800000001", "hello", last_inbound or datetime.now(UTC)
    )
    assert isinstance(decision, ApprovedAction)
    return decision


@pytest.fixture
def conn(tmp_path: Any) -> Any:
    from salesagent.contact_policy import SCHEMA
    from salesagent.persistence import Database

    db = Database(f"sqlite:///{tmp_path / 'p.db'}")
    db.migrate([SCHEMA])
    with db.transaction() as connection:
        yield connection


def test_dispatcher_refuses_altered_unsigned_and_expired_actions(conn: Any) -> None:
    adapter = Recorder()
    dispatcher = Dispatcher({"whatsapp": adapter}, KEY)
    action = approved(conn)
    forged = ApprovedAction(
        action.action_id, action.channel, action.to, action.kind, "buy now!", action.expires_at,
        action.signature,
    )  # fmt: skip
    unsigned = ApprovedAction("x", "whatsapp", "919800000001", "text", "hi", action.expires_at, "")
    expired = ApprovedAction(
        action.action_id, action.channel, action.to, action.kind, action.body,
        datetime.now(UTC) - timedelta(seconds=1), action.signature,
    )  # fmt: skip
    for bad in (forged, unsigned, expired):
        with pytest.raises(PermissionError):
            dispatcher.dispatch(bad)
    assert adapter.calls == 0
    assert verify_action(action, KEY)
    assert not verify_action(action, b"other-key")


def test_policy_denies_when_the_window_is_closed(conn: Any) -> None:
    engine = PolicyEngine(lambda _: True, KEY)
    old = datetime.now(UTC) - timedelta(hours=24, minutes=1)
    decision = engine.decide(conn, "whatsapp", "919800000001", "hello", old)
    assert decision == Denied("session_window_closed")
    assert engine.decide(conn, "whatsapp", "919800000001", "hello", None) == Denied(
        "session_window_closed"
    )
