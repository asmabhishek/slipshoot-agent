"""Approved templates, template sending and consent evidence."""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest

from conftest import PHONE, Harness
from salesagent import audit
from salesagent.adapters.whatsapp import WhatsAppAdapter
from salesagent.contact_policy import (
    SCHEMA,
    ApprovedAction,
    ContactRules,
    Denied,
    PolicyEngine,
    Template,
    TemplateRegistry,
    TemplateUse,
)
from salesagent.dispatcher import Dispatcher
from salesagent.persistence import Database

KEY = b"k" * 32
NOW = datetime(2026, 12, 17, 6, 30, tzinfo=UTC)  # inside contact hours in India
LONG_AGO = NOW - timedelta(days=3)  # the customer's last message: the 24-hour window is closed
BODY = "Hi {{1}}, you left {{2}} ({{3}})."
USE = TemplateUse("cart_reminder", "en", ("Asha", "a vase", "₹1,199"))


def registry(status: str = "approved") -> TemplateRegistry:
    return TemplateRegistry([Template("cart_reminder", "en", "utility", status, BODY)])


@pytest.fixture
def conn(tmp_path: Path) -> Any:
    db = Database(f"sqlite:///{tmp_path / 'p.db'}")
    db.migrate([SCHEMA, audit.SCHEMA])
    with db.transaction() as connection:
        yield connection


def engine(templates: TemplateRegistry) -> PolicyEngine:
    rules = ContactRules(followups_enabled=True, approved_by="tester")
    return PolicyEngine(lambda _: True, KEY, rules, templates)


def test_a_template_is_usable_only_if_approved_and_given_exactly_its_values() -> None:
    assert registry().approved(USE) is not None
    assert registry("pending").approved(USE) is None
    assert registry().approved(replace(USE, name="other")) is None
    assert registry().approved(replace(USE, params=("Asha",))) is None  # wrong number of values
    template = registry().approved(USE)
    assert template is not None
    rendered = TemplateRegistry.render(template, ("Asha\nRao", "a   vase", "₹1,199"))
    assert rendered == "Hi Asha Rao, you left a vase (₹1,199)."  # no line breaks or long spaces


def test_after_the_window_an_approved_template_may_go_but_unapproved_text_may_not(
    conn: Any,
) -> None:
    approved = engine(registry()).decide(
        conn, "whatsapp", "919800000001", "free text", LONG_AGO, NOW, "followup", USE
    )
    assert isinstance(approved, ApprovedAction)
    assert (approved.kind, approved.template, approved.language) == (
        "template",
        "cart_reminder",
        "en",
    )
    assert approved.body == "Hi Asha, you left a vase (₹1,199)."  # the rendered text, not the draft

    for template_registry in (registry("pending"), TemplateRegistry([])):
        denied = engine(template_registry).decide(
            conn, "whatsapp", "919800000001", "free text", LONG_AGO, NOW, "followup", USE
        )
        assert denied == Denied("session_window_closed")
    # A template can never rescue an ordinary reply to a closed window.
    reply = engine(registry()).decide(
        conn, "whatsapp", "919800000001", "free text", LONG_AGO, NOW, "reply", USE
    )
    assert reply == Denied("session_window_closed")


def test_inside_the_window_the_same_reminder_goes_as_free_text(conn: Any) -> None:
    action = engine(registry()).decide(
        conn,
        "whatsapp",
        "919800000001",
        "free text",
        NOW - timedelta(hours=2),
        NOW,
        "followup",
        USE,
    )
    assert (
        isinstance(action, ApprovedAction) and action.kind == "text" and action.body == "free text"
    )


def test_template_values_are_covered_by_the_signature(conn: Any) -> None:
    class Sink:
        def send(self, action: ApprovedAction) -> Any:
            raise AssertionError("an altered action must never reach the adapter")

    action = engine(registry()).decide(
        conn, "whatsapp", "919800000001", "x", LONG_AGO, NOW, "followup", USE
    )
    assert isinstance(action, ApprovedAction)
    dispatcher = Dispatcher({"whatsapp": Sink()}, KEY, lambda: NOW)
    for forged in (
        replace(action, params=("Asha", "a vase", "₹1")),
        replace(action, template="other_template"),
        replace(action, language="hi"),
    ):
        with pytest.raises(PermissionError):
            dispatcher.dispatch(forged)


def test_the_adapter_sends_templates_in_the_cloud_api_format() -> None:
    seen: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(json.loads(request.content))
        return httpx.Response(200, json={"messages": [{"id": "wamid.x"}]})

    adapter = WhatsAppAdapter(
        "http://127.0.0.1:4174", "100", "tok", httpx.Client(transport=httpx.MockTransport(handler))
    )
    template = ApprovedAction(
        "id", "whatsapp", "919800000001", "template", "rendered", NOW, "sig",
        "cart_reminder", "hi", ("Asha", "vase"),
    )  # fmt: skip
    assert adapter.send(template).provider_message_id == "wamid.x"
    assert seen[0]["type"] == "template" and "text" not in seen[0]
    assert seen[0]["template"] == {
        "name": "cart_reminder",
        "language": {"code": "hi"},
        "components": [
            {
                "type": "body",
                "parameters": [{"type": "text", "text": "Asha"}, {"type": "text", "text": "vase"}],
            }
        ],
    }
    adapter.send(replace(template, kind="text", body="hello"))
    assert seen[1]["type"] == "text" and seen[1]["text"] == {"body": "hello"}


def test_consent_is_recorded_as_evidence_per_purpose_without_message_text(
    harness: Harness,
) -> None:
    harness.say("I want a vase")
    harness.say("STOP")
    harness.say("START")
    rows = harness.client.get("/local/conversations").json()
    row = max(rows, key=lambda conversation: conversation["id"])
    consent = harness.client.get(f"/local/conversations/{row['id']}").json()["consent"]

    assert [(c["purpose"], c["status"], c["source"]) for c in consent] == [
        ("service", "granted", "inbound_message"),
        ("order_reminder", "withdrawn", "customer_message"),
        ("order_reminder", "granted", "customer_message"),
    ]
    assert consent[0]["evidence"].startswith("message:wamid.in.")  # a pointer, not the text
    assert "vase" not in json.dumps(consent) and PHONE not in json.dumps(consent)
    assert [c["at"] for c in consent] == sorted(c["at"] for c in consent)  # append-only order
