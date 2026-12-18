"""Correlation IDs across the queue, and log redaction."""

from __future__ import annotations

import logging

import pytest

from conftest import PHONE, Harness
from salesagent.observability import RedactingFormatter, bind, current_id, redact, safe_id


def test_redaction_masks_personal_data_and_secrets_but_keeps_useful_ids() -> None:
    line = (
        "to 919876543210 mail asha@example.com Authorization: Bearer abcdef123456789 "
        "api_key=s3cr3t sha256=0123456789abcdef0123456789abcdef ORD-00001 pin 411001"
    )
    masked = redact(line)
    assert "919876543210" not in masked and masked.count("******3210") == 1
    for secret in ("asha@example.com", "abcdef123456789", "s3cr3t", "0123456789abcdef"):
        assert secret not in masked
    assert "ORD-00001" in masked and "411001" in masked


def test_redacting_formatter_also_masks_tracebacks() -> None:
    try:
        raise ValueError("bad number 919876543210")
    except ValueError:
        import sys

        record = logging.LogRecord("x", logging.ERROR, "f", 1, "failed", None, sys.exc_info())
    record.correlation_id = "-"
    assert "919876543210" not in RedactingFormatter("%(message)s").format(record)


def test_client_supplied_ids_that_could_forge_log_lines_are_replaced() -> None:
    assert safe_id("trace-abc12345") == "trace-abc12345"
    for bad in (None, "", "short", "x\nINFO fake line", "a" * 65):
        replaced = safe_id(bad)
        assert replaced != bad and len(replaced) == 32
    assert current_id() is None
    with bind("trace-abc12345") as inside:
        assert current_id() == inside == "trace-abc12345"
    assert current_id() is None


def test_one_id_follows_a_message_from_the_webhook_through_the_queue_to_the_reply(
    harness: Harness, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.INFO, logger="salesagent")
    response = harness.signed_post(
        harness.message("I want a vase"), headers={"X-Correlation-ID": "trace-abc12345"}
    )
    assert response.status_code == 200
    assert response.headers["x-correlation-id"] == "trace-abc12345"
    harness.worker.drain()  # runs later and elsewhere, but must carry the same ID

    by_event = {" ".join(r.getMessage().split(" ")[:2]): r for r in caplog.records}
    for expected in ("webhook captured", "agent turn", "outbound sent", "job done"):
        assert expected in by_event, f"missing log: {expected}"
        assert by_event[expected].correlation_id == "trace-abc12345"  # type: ignore[attr-defined]
    logged = " ".join(r.getMessage() for r in caplog.records)
    assert "vase" not in logged and PHONE not in logged  # no message text or phone number


def test_requests_without_an_id_get_one_back(harness: Harness) -> None:
    response = harness.client.get("/health")
    assert len(response.headers["x-correlation-id"]) == 32
