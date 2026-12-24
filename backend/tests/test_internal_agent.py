"""Tests for POST /internal/agent/turn (Foundry Invocations bridge + MI auth)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import jwt
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from conftest import ADMIN, LOCAL, FakeAdapter, make_settings
from salesagent.api.auth import EntraTokenVerifier
from salesagent.main import create_app

TENANT_ID = "ff93c4a0-f87d-46ad-b4be-3ee05cefec6b"
AUDIENCE = "api://salesagent-portal-api"
ISSUER = f"https://login.microsoftonline.com/{TENANT_ID}/v2.0"


def _mint(
    private_key: rsa.RSAPrivateKey,
    *,
    oid: str,
    roles: list[str] | None = None,
) -> str:
    now = datetime.now(UTC)
    payload: dict[str, object] = {
        "oid": oid,
        "aud": AUDIENCE,
        "iss": ISSUER,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=30)).timestamp()),
    }
    if roles is not None:
        payload["roles"] = roles
    return jwt.encode(payload, private_key, algorithm="RS256")


def test_internal_agent_turn_runs_real_sales_flow_and_reflects_profile_edits(
    tmp_path: Path,
) -> None:
    app = create_app(make_settings(tmp_path), adapters={"whatsapp": FakeAdapter()})
    with TestClient(app, base_url=LOCAL) as client:
        session = "foundry-sess-abc123"

        # 1. Greeting shows Griha Sajja Decor AI intro + numbered catalogue.
        r1 = client.post("/internal/agent/turn", json={"session_id": session, "message": "Hi"})
        assert r1.status_code == 200, r1.text
        d1 = r1.json()
        assert "Griha Sajja Decor" in d1["reply"]
        assert "3. Monsoon Hues Abstract Canvas Wall Art" in d1["reply"]
        assert d1["order_confirmed"] is False

        # 2. Complete an order flow and verify it appears live in /api/staff/orders.
        r2 = client.post(
            "/internal/agent/turn", json={"session_id": session, "message": "I want 3"}
        )
        assert r2.status_code == 200 and r2.json()["step"] == "collecting_name"

        r3 = client.post(
            "/internal/agent/turn", json={"session_id": session, "message": "Anita Rao"}
        )
        assert r3.status_code == 200 and r3.json()["step"] == "collecting_address"

        r4 = client.post(
            "/internal/agent/turn",
            json={"session_id": session, "message": "12 MG Road, Bengaluru 560001"},
        )
        assert r4.status_code == 200 and r4.json()["step"] == "awaiting_confirmation"

        r5 = client.post("/internal/agent/turn", json={"session_id": session, "message": "YES"})
        assert r5.status_code == 200 and r5.json()["order_confirmed"] is True

        orders = client.get("/api/staff/orders").json()
        assert len(orders) == 1
        assert orders[0]["customer_name"] == "Anita Rao"

        # 3. Updating Business Profile in the Sales UI takes effect on the very next Foundry turn.
        current = client.get("/local/profile").json()["profile"]
        current["identity"]["name"] = "Kala Studio"
        current["identity"]["assistant_name"] = "Meera"
        save = client.put(
            "/local/profile",
            json={"expected_version": current["version"], "profile": current},
            headers=ADMIN,
        )
        assert save.status_code == 200

        r_new = client.post(
            "/internal/agent/turn",
            json={"session_id": "foundry-sess-brand-new", "message": "Hi"},
        )
        assert r_new.status_code == 200
        assert "Meera" in r_new.json()["reply"] and "Kala Studio" in r_new.json()["reply"]


def test_internal_agent_turn_enforces_managed_identity_oid_in_staging(tmp_path: Path) -> None:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    verifier = EntraTokenVerifier(
        TENANT_ID, AUDIENCE, static_public_key=private_key.public_key()
    )
    allowed_oid = "ae26da7a-0762-4bca-911b-b07523af0c25"
    settings = make_settings(
        tmp_path,
        env="staging",
        simulator_enabled=False,
        entra_tenant_id=TENANT_ID,
        entra_audience=AUDIENCE,
        internal_agent_allowed_principal_ids=[allowed_oid],
    )
    app = create_app(settings, adapters={"whatsapp": FakeAdapter()}, token_verifier=verifier)

    with TestClient(app) as client:
        # Missing token -> 401
        assert (
            client.post(
                "/internal/agent/turn", json={"session_id": "s1", "message": "Hi"}
            ).status_code
            == 401
        )
        # Wrong caller OID -> 403
        wrong_token = _mint(private_key, oid="some-other-identity")
        assert (
            client.post(
                "/internal/agent/turn",
                json={"session_id": "s1", "message": "Hi"},
                headers={"Authorization": f"Bearer {wrong_token}"},
            ).status_code
            == 403
        )
        # Allowed Foundry Managed Identity OID -> 200
        good_token = _mint(private_key, oid=allowed_oid)
        ok = client.post(
            "/internal/agent/turn",
            json={"session_id": "s1", "message": "Hi"},
            headers={"Authorization": f"Bearer {good_token}"},
        )
        assert ok.status_code == 200 and "Griha Sajja Decor" in ok.json()["reply"]
