"""Tests for Entra ID JWT authentication, role enforcement, and /api/staff routing."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient

from conftest import FakeAdapter, make_settings
from salesagent.api.auth import EntraTokenVerifier
from salesagent.config import Settings
from salesagent.main import create_app

TENANT_ID = "ff93c4a0-f87d-46ad-b4be-3ee05cefec6b"
AUDIENCE = "api://salesagent-portal-api"
ISSUER = f"https://login.microsoftonline.com/{TENANT_ID}/v2.0"


@pytest.fixture(scope="module")
def rsa_keys() -> tuple[rsa.RSAPrivateKey, rsa.RSAPublicKey]:
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    return private, private.public_key()


def _mint(
    private_key: rsa.RSAPrivateKey,
    *,
    roles: list[str] | None = None,
    name: str = "Riya Sharma",
    oid: str = "user-oid-1",
    aud: str = AUDIENCE,
    iss: str = ISSUER,
    exp_offset_minutes: int = 30,
) -> str:
    now = datetime.now(UTC)
    payload: dict[str, object] = {
        "oid": oid,
        "name": name,
        "aud": aud,
        "iss": iss,
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(minutes=exp_offset_minutes)).timestamp()),
    }
    if roles is not None:
        payload["roles"] = roles
    return jwt.encode(payload, private_key, algorithm="RS256")


def test_non_local_env_requires_entra_settings(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="SALESAGENT_ENTRA_TENANT_ID"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            env="staging",
            database_url=f"sqlite:///{tmp_path / 'a.db'}",
        )
    with pytest.raises(ValueError, match="SALESAGENT_ENTRA_AUDIENCE"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            env="production",
            database_url=f"sqlite:///{tmp_path / 'b.db'}",
            entra_tenant_id=TENANT_ID,
        )


def test_staging_mounts_staff_api_with_entra_jwt_and_hides_local_routes(
    tmp_path: Path, rsa_keys: tuple[rsa.RSAPrivateKey, rsa.RSAPublicKey]
) -> None:
    private_key, public_key = rsa_keys
    settings = make_settings(
        tmp_path,
        env="staging",
        simulator_enabled=False,
        entra_tenant_id=TENANT_ID,
        entra_audience=AUDIENCE,
    )
    verifier = EntraTokenVerifier(TENANT_ID, AUDIENCE, static_public_key=public_key)
    app = create_app(settings, adapters={"whatsapp": FakeAdapter()}, token_verifier=verifier)

    with TestClient(app) as client:
        # /local/* is never mounted outside ENV=local.
        assert client.get("/local/me").status_code == 404

        # X-Local-User is ignored; missing Bearer token is rejected with 401.
        assert client.get("/api/staff/me", headers={"X-Local-User": "abhishek"}).status_code == 401

        # Expired token is rejected with 401.
        expired = _mint(private_key, roles=["Admin"], exp_offset_minutes=-5)
        assert (
            client.get("/api/staff/me", headers={"Authorization": f"Bearer {expired}"}).status_code
            == 401
        )

        # Valid token with no recognized App Role is rejected with 403.
        no_role = _mint(private_key, roles=[])
        assert (
            client.get("/api/staff/me", headers={"Authorization": f"Bearer {no_role}"}).status_code
            == 403
        )

        # Sales role can access /me and /workday, but is denied Admin-only /switches.
        sales_token = _mint(private_key, roles=["Sales"], name="Riya")
        me_resp = client.get("/api/staff/me", headers={"Authorization": f"Bearer {sales_token}"})
        assert me_resp.status_code == 200
        assert me_resp.json() == {
            "id": "user-oid-1",
            "name": "Riya",
            "role": "sales",
            "auth_mode": "entra",
        }
        assert (
            client.get(
                "/api/staff/switches", headers={"Authorization": f"Bearer {sales_token}"}
            ).status_code
            == 403
        )

        # Admin role can access Admin endpoints without X-Local-Admin header.
        admin_token = _mint(private_key, roles=["Admin"], name="Abhishek", oid="admin-oid")
        assert (
            client.get(
                "/api/staff/switches", headers={"Authorization": f"Bearer {admin_token}"}
            ).status_code
            == 200
        )
