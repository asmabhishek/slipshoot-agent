from __future__ import annotations

import hashlib
import hmac
import json
import shutil
import time
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from fastapi.testclient import TestClient
from pydantic import SecretStr

from salesagent.config import Settings
from salesagent.contact_policy import ApprovedAction
from salesagent.main import create_app

APP_SECRET = "test-app-secret"
VERIFY_TOKEN = "test-verify-token"
PHONE = "919876543210"
LOCAL = "http://127.0.0.1:8000"  # the /local API only answers on a loopback host
ADMIN = {"X-Local-Admin": "1"}  # required on every state-changing /local request


@dataclass(frozen=True)
class FakeResult:
    ok: bool
    provider_message_id: str | None = None
    error: str | None = None
    retryable: bool = False


class FakeAdapter:
    """Stands in for the WhatsApp adapter: records sends and replays scripted failures."""

    def __init__(self) -> None:
        self.sent: list[ApprovedAction] = []
        self.failures: list[FakeResult] = []

    def send(self, action: ApprovedAction) -> FakeResult:
        if self.failures:
            return self.failures.pop(0)
        self.sent.append(action)
        return FakeResult(True, provider_message_id=f"wamid.out.{len(self.sent)}")


class Clock:
    """A clock tests can move: lets a test jump hours ahead instead of sleeping."""

    def __init__(self, start: datetime) -> None:
        self.now = start

    def __call__(self) -> datetime:
        return self.now

    def advance(self, **delta: float) -> None:
        self.now += timedelta(**delta)


# 10:30 in India, inside the default contact hours (09:00-21:00).
MORNING = datetime(2026, 12, 17, 5, 0, tzinfo=UTC)


class Harness:
    def __init__(
        self, client: TestClient, adapter: FakeAdapter, clock: Clock | None = None
    ) -> None:
        self.client = client
        self.adapter = adapter
        self.clock = clock
        self._counter = 0

    @property
    def worker(self) -> Any:
        return self.client.app.state.worker  # type: ignore[attr-defined]

    def _now(self) -> int:
        return int(self.clock().timestamp() if self.clock else time.time())

    def signed_post(
        self,
        payload: dict[str, Any] | bytes,
        secret: str = APP_SECRET,
        headers: dict[str, str] | None = None,
    ) -> Any:
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        signature = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        return self.client.post(
            "/webhooks/whatsapp",
            content=body,
            headers={
                "X-Hub-Signature-256": signature,
                "Content-Type": "application/json",
                **(headers or {}),
            },
        )

    def message(
        self, text: str, wa_id: str = PHONE, age_seconds: int = 0, msg_id: str = ""
    ) -> dict[str, Any]:
        self._counter += 1
        return {
            "object": "whatsapp_business_account",
            "entry": [
                {
                    "id": "1",
                    "changes": [
                        {
                            "field": "messages",
                            "value": {
                                "messaging_product": "whatsapp",
                                "metadata": {"phone_number_id": "100000000000002"},
                                "contacts": [{"profile": {"name": "Asha"}, "wa_id": wa_id}],
                                "messages": [
                                    {
                                        "from": wa_id,
                                        "id": msg_id or f"wamid.in.{self._counter}",
                                        "timestamp": str(self._now() - age_seconds),
                                        "type": "text",
                                        "text": {"body": text},
                                    }
                                ],
                            },
                        }
                    ],
                }
            ],
        }

    def status(self, message_id: str, status: str, timestamp: int) -> dict[str, Any]:
        return {
            "object": "whatsapp_business_account",
            "entry": [
                {
                    "id": "1",
                    "changes": [
                        {
                            "field": "messages",
                            "value": {
                                "messaging_product": "whatsapp",
                                "metadata": {"phone_number_id": "100000000000002"},
                                "statuses": [
                                    {
                                        "id": message_id,
                                        "recipient_id": PHONE,
                                        "status": status,
                                        "timestamp": str(timestamp),
                                    }
                                ],
                            },
                        }
                    ],
                }
            ],
        }

    def say(self, text: str, **kwargs: Any) -> str:
        """Sends a customer message through the webhook, runs the worker, returns the reply."""
        before = len(self.adapter.sent)
        response = self.signed_post(self.message(text, **kwargs))
        assert response.status_code == 200, response.text
        self.worker.drain()
        assert len(self.adapter.sent) == before + 1, "expected exactly one reply"
        return self.adapter.sent[-1].body

    def transcript(self, phone: str = PHONE) -> list[dict[str, Any]]:
        listing = self.client.get("/local/conversations").json()
        match = next(c for c in listing if c["phone"].endswith(phone[-4:]))
        detail = self.client.get(f"/local/conversations/{match['id']}").json()
        return detail["messages"]  # type: ignore[no-any-return]


def make_settings(tmp_path: Path, **overrides: Any) -> Settings:
    # Tests edit a copy, never the repo's profile.
    profile = tmp_path / "business_profile.json"
    if not profile.exists():
        source = Settings(_env_file=None).business_profile_path  # type: ignore[call-arg]
        shutil.copyfile(source, profile)
    values: dict[str, Any] = {
        "database_url": f"sqlite:///{tmp_path / 'test.db'}",
        "business_profile_path": profile,
        "simulator_enabled": True,
        "simulator_webhook_secret": SecretStr(APP_SECRET),
        "simulator_verify_token": SecretStr(VERIFY_TOKEN),
        "simulator_access_token": SecretStr("test-access-token"),
        "outbound_enabled": True,
        "channel_flags": {"whatsapp": True},
        "worker_enabled": False,
    }
    values.update(overrides)
    return Settings(_env_file=None, **values)  # type: ignore[call-arg]


@pytest.fixture
def harness(tmp_path: Path) -> Iterator[Harness]:
    adapter = FakeAdapter()
    app = create_app(make_settings(tmp_path), adapters={"whatsapp": adapter})
    with TestClient(app, base_url=LOCAL) as client:
        yield Harness(client, adapter)


@contextmanager
def followup_harness(
    tmp_path: Path, start: datetime = MORNING, **overrides: Any
) -> Iterator[Harness]:
    """An app with follow-ups on (reminders after 2 hours and 2 days) and a movable clock."""
    clock = Clock(start)
    adapter = FakeAdapter()
    defaults: dict[str, Any] = {
        "followup_enabled": True,
        "followup_delays_minutes": [120, 2880],
        "contact_rules_approved_by": "test compliance owner",
    }
    settings = make_settings(tmp_path, **(defaults | overrides))
    app = create_app(settings, adapters={"whatsapp": adapter}, clock=clock)
    with TestClient(app, base_url=LOCAL) as client:
        yield Harness(client, adapter, clock)


@pytest.fixture
def followups(tmp_path: Path) -> Iterator[Harness]:
    with followup_harness(tmp_path) as harness:
        yield harness


def make_cert(
    cn: str,
    issuer: tuple[x509.Certificate, ec.EllipticCurvePrivateKey] | None,
    ca: bool,
    days: int = 30,
) -> tuple[x509.Certificate, ec.EllipticCurvePrivateKey]:
    """A test certificate; days < 0 makes one that has already expired."""
    now = datetime.now(UTC)
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, cn)])
    issuer_cert, issuer_key = issuer if issuer else (None, key)
    start = now - timedelta(days=1) if days > 0 else now - timedelta(days=10)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(issuer_cert.subject if issuer_cert else name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(start)
        .not_valid_after(now + timedelta(days=days))
        .add_extension(x509.BasicConstraints(ca=ca, path_length=None), critical=True)
        .sign(issuer_key, hashes.SHA256())
    )
    return cert, key


def cert_pem(*certs: x509.Certificate) -> str:
    return "".join(c.public_bytes(serialization.Encoding.PEM).decode() for c in certs)


ROOT_CA_PEM = cert_pem(make_cert("Test Root CA", None, ca=True)[0])
