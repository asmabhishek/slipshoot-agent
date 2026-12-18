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

    def send(self, action: ApprovedAction) -> Any:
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
    from salesagent import audit
    from salesagent.contact_policy import SCHEMA
    from salesagent.persistence import Database

    db = Database(f"sqlite:///{tmp_path / 'p.db'}")
    db.migrate([SCHEMA, audit.SCHEMA])
    with db.transaction() as connection:
        yield connection


def test_kill_switches_stop_sending_until_released_and_are_audited(conn: Any) -> None:
    from salesagent.contact_policy import list_switches, set_switch

    engine = PolicyEngine(lambda _: True, KEY)
    send = lambda: engine.decide(conn, "whatsapp", "919800000001", "hi", datetime.now(UTC))  # noqa: E731
    assert isinstance(send(), ApprovedAction)

    set_switch(conn, "channel:whatsapp", True, "tester", "vendor incident")
    assert send() == Denied("kill_switch:channel:whatsapp")
    set_switch(conn, "global", True, "tester", "everything off")
    assert send() == Denied("kill_switch:global")  # global wins over the channel switch

    set_switch(conn, "global", False, "tester", "")
    set_switch(conn, "channel:whatsapp", False, "tester", "")
    assert isinstance(send(), ApprovedAction)
    assert [s.engaged for s in list_switches(conn)] == [False, False]
    actions = [r["action"] for r in conn.execute("SELECT action FROM audit_event ORDER BY id")]
    assert actions == ["kill_switch.engaged"] * 2 + ["kill_switch.released"] * 2


def test_a_kill_switch_needs_a_valid_scope_and_a_reason(conn: Any) -> None:
    from salesagent.contact_policy import set_switch

    with pytest.raises(ValueError, match="Scope"):
        set_switch(conn, "everything", True, "tester", "why")
    with pytest.raises(ValueError, match="reason"):
        set_switch(conn, "global", True, "tester", "  ")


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


def followup_engine(**rules: Any) -> PolicyEngine:
    from salesagent.contact_policy import ContactRules

    return PolicyEngine(
        lambda _: True, KEY, ContactRules(followups_enabled=True, approved_by="tester", **rules)
    )


NOON_IST = datetime(2026, 12, 17, 6, 30, tzinfo=UTC)  # inside 09:00-21:00 in India
LAST_INBOUND = NOON_IST - timedelta(hours=1)


def test_follow_ups_stay_disabled_until_the_rule_is_enabled(conn: Any) -> None:
    engine = PolicyEngine(lambda _: True, KEY)  # default rules: nothing approved
    denied = engine.evaluate(conn, "whatsapp", "919800000001", LAST_INBOUND, "followup", NOON_IST)
    assert denied == Denied("followups_disabled")
    assert (
        engine.evaluate(conn, "whatsapp", "919800000001", LAST_INBOUND, "reply", NOON_IST) is None
    )


def test_follow_ups_respect_contact_hours_and_say_when_to_retry(conn: Any) -> None:
    engine = followup_engine()
    night = datetime(2026, 12, 17, 16, 0, tzinfo=UTC)  # 21:30 in India
    denied = engine.evaluate(conn, "whatsapp", "919800000001", night, "followup", night)
    assert denied == Denied("outside_contact_hours", datetime(2026, 12, 18, 3, 30, tzinfo=UTC))
    early = datetime(2026, 12, 17, 2, 0, tzinfo=UTC)  # 07:30 in India
    denied = engine.evaluate(conn, "whatsapp", "919800000001", early, "followup", early)
    assert denied == Denied("outside_contact_hours", datetime(2026, 12, 17, 3, 30, tzinfo=UTC))


def test_the_daily_cap_counts_messages_actually_sent(conn: Any) -> None:
    from salesagent.contact_policy import record_contact

    engine = followup_engine(max_followups_per_day=1)

    def check(at: datetime) -> Denied | None:
        return engine.evaluate(
            conn, "whatsapp", "919800000001", at - timedelta(hours=1), "followup", at
        )

    assert check(NOON_IST) is None  # approving does not use the allowance...
    assert check(NOON_IST) is None
    record_contact(conn, "919800000001", "followup", NOON_IST)  # ...sending does
    assert check(NOON_IST + timedelta(hours=1)) == Denied("frequency_cap")
    assert check(NOON_IST + timedelta(hours=25)) is None  # a new day


def test_opt_out_blocks_follow_ups_but_not_replies_and_start_lifts_it(conn: Any) -> None:
    from salesagent.contact_policy import is_suppressed, lift, suppress

    engine = followup_engine()
    suppress(conn, "+91 98000 00001", "customer_message", "STOP", "customer")
    assert is_suppressed(conn, "919800000001")  # numbers match however they are written
    args = ("whatsapp", "919800000001", LAST_INBOUND)
    assert engine.evaluate(conn, *args, "followup", NOON_IST) == Denied("suppressed")
    assert engine.evaluate(conn, *args, "reply", NOON_IST) is None  # replying is not proactive
    assert lift(conn, "919800000001", "customer") and not is_suppressed(conn, "919800000001")
    assert engine.evaluate(conn, *args, "followup", NOON_IST) is None
