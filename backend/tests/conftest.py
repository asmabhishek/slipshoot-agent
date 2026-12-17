from __future__ import annotations

import hashlib
import hmac
import json
import time
from collections.abc import Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from salesagent.config import Settings
from salesagent.contact_policy import ApprovedAction
from salesagent.main import create_app

APP_SECRET = "test-app-secret"
VERIFY_TOKEN = "test-verify-token"
PHONE = "919876543210"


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

    def send_text(self, action: ApprovedAction) -> FakeResult:
        if self.failures:
            return self.failures.pop(0)
        self.sent.append(action)
        return FakeResult(True, provider_message_id=f"wamid.out.{len(self.sent)}")


class Harness:
    def __init__(self, client: TestClient, adapter: FakeAdapter) -> None:
        self.client = client
        self.adapter = adapter
        self._counter = 0

    @property
    def worker(self) -> Any:
        return self.client.app.state.worker  # type: ignore[attr-defined]

    def signed_post(self, payload: dict[str, Any] | bytes, secret: str = APP_SECRET) -> Any:
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        signature = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        return self.client.post(
            "/webhooks/whatsapp",
            content=body,
            headers={"X-Hub-Signature-256": signature, "Content-Type": "application/json"},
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
                                        "timestamp": str(int(time.time()) - age_seconds),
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
        return self.client.get(f"/local/conversations/{phone}").json()  # type: ignore[no-any-return]


def make_settings(tmp_path: Path, **overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "database_url": f"sqlite:///{tmp_path / 'test.db'}",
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
    with TestClient(app) as client:
        yield Harness(client, adapter)
