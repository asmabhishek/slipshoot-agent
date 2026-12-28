"""Webhook sender authentication by mutual TLS (FR-CAP-10)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

import pytest
from cryptography import x509
from fastapi.testclient import TestClient

from conftest import LOCAL, FakeAdapter, Harness, cert_pem, make_cert, make_settings
from salesagent.ingestion import load_policy, verify_forwarded_client_cert
from salesagent.main import create_app

META_CN = "client.webhooks.fbclientcerts.com"


def _xfcc(leaf: x509.Certificate, *chain: x509.Certificate) -> str:
    return f'Hash=abc;Cert="{quote(cert_pem(leaf))}";Chain="{quote(cert_pem(*chain))}"'


ROOT = make_cert("Test Meta Outbound API CA", None, ca=True)
INTERMEDIATE = make_cert("Test Meta Intermediate", ROOT, ca=True)


@pytest.fixture
def mtls(tmp_path: Path) -> Iterator[Harness]:
    adapter = FakeAdapter()
    ca_pem = cert_pem(ROOT[0])
    settings = make_settings(tmp_path, webhook_mtls="required", webhook_mtls_ca_pem=ca_pem)
    with TestClient(create_app(settings, adapters={"whatsapp": adapter}), base_url=LOCAL) as c:
        yield Harness(c, adapter)


def _post(harness: Harness, header: str | None) -> int:
    headers = {"X-Forwarded-Client-Cert": header} if header else {}
    status: int = harness.signed_post(harness.message("Hi"), headers=headers).status_code
    return status


def test_meta_certificate_chained_to_the_trusted_ca_is_accepted(mtls: Harness) -> None:
    leaf, _ = make_cert(META_CN, INTERMEDIATE, ca=False)
    assert _post(mtls, _xfcc(leaf, INTERMEDIATE[0])) == 200
    mtls.worker.drain()
    assert len(mtls.adapter.sent) == 1


@pytest.mark.parametrize(
    "case", ["missing", "self_signed", "wrong_name", "expired", "no_intermediate", "leaf_as_ca"]
)
def test_untrusted_sender_is_rejected_and_quarantined_without_the_body(
    mtls: Harness, case: str
) -> None:
    header: str | None
    if case == "missing":
        header = None
    elif case == "self_signed":
        header = _xfcc(make_cert(META_CN, None, ca=True)[0])
    elif case == "wrong_name":
        header = _xfcc(make_cert("attacker.example", INTERMEDIATE, ca=False)[0], INTERMEDIATE[0])
    elif case == "expired":
        header = _xfcc(make_cert(META_CN, INTERMEDIATE, ca=False, days=-1)[0], INTERMEDIATE[0])
    elif case == "no_intermediate":
        header = _xfcc(make_cert(META_CN, INTERMEDIATE, ca=False)[0])
    else:
        # A non-CA certificate cannot vouch for another one.
        fake_issuer = make_cert("Test Meta Intermediate", ROOT, ca=False)
        header = _xfcc(make_cert(META_CN, fake_issuer, ca=False)[0], fake_issuer[0])

    assert _post(mtls, header) == 403
    mtls.worker.drain()
    assert mtls.adapter.sent == []
    with mtls.client.app.state.container.db.transaction() as conn:  # type: ignore[attr-defined]
        rows = conn.execute("SELECT reason, payload FROM quarantine").fetchall()
        assert conn.execute("SELECT COUNT(*) AS n FROM raw_event").fetchone()["n"] == 0
    assert [tuple(r) for r in rows] == [("invalid_client_certificate", None)]


def test_a_valid_certificate_does_not_replace_the_payload_signature(mtls: Harness) -> None:
    leaf, _ = make_cert(META_CN, INTERMEDIATE, ca=False)
    response = mtls.signed_post(
        mtls.message("Hi"),
        secret="wrong",
        headers={"X-Forwarded-Client-Cert": _xfcc(leaf, INTERMEDIATE[0])},
    )
    assert response.status_code == 401


def test_production_refuses_to_start_without_webhook_mtls(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="WEBHOOK_MTLS"):
        make_settings(tmp_path, env="production", simulator_enabled=False)


def test_webhook_is_guarded_by_mtls_when_only_meta_inbound_is_configured(tmp_path: Path) -> None:
    settings = make_settings(
        tmp_path,
        simulator_enabled=False,
        outbound_enabled=False,
        webhook_mtls="required",
        webhook_mtls_ca_pem=cert_pem(ROOT[0]),
    )
    with TestClient(create_app(settings, adapters={}), base_url=LOCAL) as client:
        harness = Harness(client, FakeAdapter())
        leaf, _ = make_cert(META_CN, INTERMEDIATE, ca=False)
        assert _post(harness, None) == 403
        assert _post(harness, _xfcc(leaf, INTERMEDIATE[0])) == 200


def test_header_with_unencoded_pem_on_one_line_is_read() -> None:
    leaf, _ = make_cert(META_CN, INTERMEDIATE, ca=False)
    flat = lambda *certs: cert_pem(*certs).replace("\n", " ")  # noqa: E731
    header = f'Hash=abc;Cert="{flat(leaf)}";Chain="{flat(INTERMEDIATE[0])}";'
    policy = load_policy(cert_pem(ROOT[0]))
    assert verify_forwarded_client_cert(header, policy, datetime.now(UTC)) == leaf
