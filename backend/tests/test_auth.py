"""Staff sign-in through the API (PROD-07): encrypted login, session cookie, roles and admin."""

from __future__ import annotations

import base64
import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from fastapi.testclient import TestClient
from pydantic import SecretStr

from conftest import ROOT_CA_PEM, FakeAdapter, make_settings
from salesagent.config import Settings
from salesagent.main import create_app

ADMIN_PASSWORD = "first admin passphrase"
NEW_PASSWORD = "a brand new passphrase"
HEADER = {"X-Salesagent-Request": "1"}


def seal(challenge: dict[str, str], payload: dict[str, str]) -> str:
    public = serialization.load_der_public_key(base64.b64decode(challenge["public_key"]))
    assert isinstance(public, rsa.RSAPublicKey)
    oaep = padding.OAEP(
        mgf=padding.MGF1(algorithm=hashes.SHA256()), algorithm=hashes.SHA256(), label=None
    )
    sealed = public.encrypt(json.dumps({**payload, "nonce": challenge["nonce"]}).encode(), oaep)
    return base64.b64encode(sealed).decode()


def envelope(client: TestClient, payload: dict[str, str]) -> dict[str, str]:
    challenge = client.get("/api/auth/challenge").json()
    return {"nonce": challenge["nonce"], "ciphertext": seal(challenge, payload)}


def sign_in(client: TestClient, username: str, password: str) -> Any:
    body = envelope(client, {"username": username, "password": password})
    return client.post("/api/auth/login", json=body, headers=HEADER)


def change_password(client: TestClient, current: str, new: str) -> Any:
    body = envelope(client, {"current_password": current, "new_password": new})
    return client.post("/api/auth/password", json=body, headers=HEADER)


@pytest.fixture
def staging(tmp_path: Path) -> Iterator[TestClient]:
    settings = make_settings(
        tmp_path,
        env="staging",
        simulator_enabled=False,
        bootstrap_admin_username="abhishek",
        bootstrap_admin_password=SecretStr(ADMIN_PASSWORD),
    )
    app = create_app(settings, adapters={"whatsapp": FakeAdapter()})
    # Session cookies are Secure outside ENV=local, so the client must use https.
    with TestClient(app, base_url="https://testserver") as client:
        yield client


def ready_admin(client: TestClient) -> None:
    assert sign_in(client, "abhishek", ADMIN_PASSWORD).status_code == 200
    assert change_password(client, ADMIN_PASSWORD, NEW_PASSWORD).status_code == 200


def test_settings_no_longer_need_entra_and_bootstrap_needs_both_values(tmp_path: Path) -> None:
    Settings(
        _env_file=None,  # type: ignore[call-arg]
        env="production",
        database_url="sqlite://",
        webhook_mtls="required",
        webhook_mtls_ca_pem=ROOT_CA_PEM,
    )
    with pytest.raises(ValueError, match="BOOTSTRAP_ADMIN"):
        Settings(
            _env_file=None,  # type: ignore[call-arg]
            database_url=f"sqlite:///{tmp_path / 'a.db'}",
            bootstrap_admin_username="abhishek",
        )


def test_staff_api_needs_a_session_and_ignores_local_and_entra_headers(
    staging: TestClient,
) -> None:
    assert staging.get("/local/me").status_code == 404
    for headers in ({"X-Local-User": "abhishek"}, {"Authorization": "Bearer abc.def.ghi"}, {}):
        assert staging.get("/api/staff/me", headers=headers).status_code == 401
    staging.cookies.set("salesagent_session", "forged-token")
    assert staging.get("/api/staff/me").status_code == 401


def test_encrypted_sign_in_forced_password_change_and_sign_out(staging: TestClient) -> None:
    body = envelope(staging, {"username": "abhishek", "password": ADMIN_PASSWORD})
    assert set(body) == {"nonce", "ciphertext"} and ADMIN_PASSWORD not in json.dumps(body)
    assert staging.post("/api/auth/login", json=body).status_code == 403  # no request header
    response = sign_in(staging, "abhishek", ADMIN_PASSWORD)
    assert response.status_code == 200
    cookie = response.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=strict" in cookie and "secure" in cookie
    assert response.json()["must_change_password"] is True

    me = staging.get("/api/staff/me").json()
    assert me["name"] == "Abhishek" and me["role"] == "admin" and me["auth_mode"] == "password"
    assert staging.get("/api/staff/me/profile").status_code == 200
    blocked = staging.get("/api/staff/switches")
    assert blocked.status_code == 403 and blocked.json()["detail"] == "password_change_required"

    assert change_password(staging, "not the password", NEW_PASSWORD).status_code == 400
    assert change_password(staging, ADMIN_PASSWORD, "short").status_code == 400
    assert change_password(staging, ADMIN_PASSWORD, NEW_PASSWORD).status_code == 200
    assert staging.get("/api/staff/switches").status_code == 200
    assert staging.post("/api/auth/logout").status_code == 403  # no request header
    assert staging.post("/api/auth/logout", headers=HEADER).status_code == 204
    assert staging.get("/api/staff/me").status_code == 401


def test_failed_sign_ins_are_generic_and_requests_cannot_be_replayed(
    staging: TestClient,
) -> None:
    body = envelope(staging, {"username": "abhishek", "password": ADMIN_PASSWORD})
    assert staging.post("/api/auth/login", json=body, headers=HEADER).status_code == 200
    replay = staging.post("/api/auth/login", json=body, headers=HEADER)
    assert replay.status_code == 401
    unknown = sign_in(staging, "nobody", ADMIN_PASSWORD)
    wrong = sign_in(staging, "abhishek", "wrong password!!")
    assert unknown.json() == wrong.json() == replay.json() == {
        "detail": "Invalid username or password"
    }
    for _ in range(4):
        sign_in(staging, "abhishek", "wrong password!!")
    assert sign_in(staging, "abhishek", ADMIN_PASSWORD).status_code == 401  # locked


def test_admin_manages_accounts_and_roles_limit_what_others_can_do(staging: TestClient) -> None:
    ready_admin(staging)
    created: dict[str, str] = {}
    for username, name, role in (("satinder", "Satinder", "manager"), ("riya", "Riya", "sales")):
        response = staging.post("/api/staff/accounts", json={
            "username": username, "display_name": name, "full_name": f"{name} Kumar",
            "role": role, "email": f"{username}@example.com",
        }, headers=HEADER)  # fmt: skip
        assert response.status_code == 201, response.text
        created[username] = response.json()["temporary_password"]
    accounts = {a["username"]: a for a in staging.get("/api/staff/accounts").json()}
    assert "password_hash" not in json.dumps(accounts)
    assert {u["name"] for u in staging.get("/api/staff/users").json()} == {
        "Abhishek", "Satinder", "Riya"
    }

    with TestClient(staging.app, base_url="https://testserver") as riya:
        assert sign_in(riya, "riya", created["riya"]).status_code == 200
        assert change_password(riya, created["riya"], NEW_PASSWORD).status_code == 200
        assert riya.get("/api/staff/accounts").status_code == 403
        own = riya.put("/api/staff/me/profile", json={"phone": "+91 98765 43210"}, headers=HEADER)
        assert own.status_code == 200 and own.json()["phone"] == "+91 98765 43210"
        assert riya.put(
            "/api/staff/me/profile", json={"role": "admin"}, headers=HEADER
        ).status_code == 422

        with TestClient(staging.app, base_url="https://testserver") as satinder:
            assert sign_in(satinder, "satinder", created["satinder"]).status_code == 200
            change_password(satinder, created["satinder"], NEW_PASSWORD)
            admin_id = accounts["abhishek"]["id"]
            riya_id = accounts["riya"]["id"]
            assert satinder.post(
                f"/api/staff/accounts/{admin_id}/reset-password", headers=HEADER
            ).status_code == 403
            reset = satinder.post(f"/api/staff/accounts/{riya_id}/reset-password", headers=HEADER)
            assert reset.status_code == 200, reset.text
            temporary = reset.json()["temporary_password"]
            assert riya.get("/api/staff/me").status_code == 401  # reset ends her sessions
            assert satinder.put(
                f"/api/staff/accounts/{riya_id}", json={"active": False}, headers=HEADER
            ).status_code == 403

        assert sign_in(riya, "riya", temporary).status_code == 200
        disable = staging.put(
            f"/api/staff/accounts/{riya_id}", json={"active": False}, headers=HEADER
        )
        assert disable.status_code == 200 and disable.json()["active"] is False
        assert riya.get("/api/staff/me").status_code == 401
        assert sign_in(riya, "riya", temporary).status_code == 401
    assert {u["name"] for u in staging.get("/api/staff/users").json()} == {"Abhishek", "Satinder"}
