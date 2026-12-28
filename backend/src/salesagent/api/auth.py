"""Staff authentication: built-in accounts with a session cookie (PROD-07, Decision OQ-A02).

Every ``/api/staff/*`` request needs the ``salesagent_session`` cookie set by ``/api/auth/login``.
State-changing requests must also send ``X-Salesagent-Request: 1``, which a cross-site form cannot
send. While an account must change its temporary password, only ``me`` and ``me/profile`` (read)
answer; everything else returns ``403 password_change_required``.

The loopback ``/local`` harness (ENV=local only) keeps its ``X-Local-User`` stand-ins.

``EntraTokenVerifier`` remains only to verify the Foundry agent's managed identity on
``/internal/agent/*``; staff never sign in with Entra ID.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import jwt
from fastapi import Depends, HTTPException, Request, Response

from salesagent import staff_accounts
from salesagent.api.local_users import LocalUser, Role
from salesagent.api.local_users import current_user as local_current_user
from salesagent.container import Container
from salesagent.staff_accounts import Account, sessions

StaffUser = LocalUser

SESSION_COOKIE = "salesagent_session"
REQUEST_HEADER = "x-salesagent-request"
PASSWORD_CHANGE_REQUIRED = "password_change_required"  # noqa: S105 - an error code
_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# Routes that answer while the account still has to replace its temporary password.
_ALLOWED_BEFORE_CHANGE = frozenset({("GET", "/api/staff/me"), ("GET", "/api/staff/me/profile")})


def _container(request: Request) -> Container:
    container: Container = request.app.state.container
    return container


def require_request_header(request: Request) -> None:
    if request.method not in _SAFE_METHODS and request.headers.get(REQUEST_HEADER) != "1":
        raise HTTPException(status_code=403, detail="Missing X-Salesagent-Request header")


def session_token(request: Request) -> str:
    return request.cookies.get(SESSION_COOKIE, "")


def set_session_cookie(response: Response, container: Container, token: str) -> None:
    response.set_cookie(
        SESSION_COOKIE,
        token,
        max_age=int(container.session_policy.absolute.total_seconds()),
        path="/",
        httponly=True,
        samesite="strict",
        secure=container.settings.env != "local",
    )


def clear_session_cookie(response: Response, container: Container) -> None:
    response.delete_cookie(
        SESSION_COOKIE,
        path="/",
        httponly=True,
        samesite="strict",
        secure=container.settings.env != "local",
    )


def session_account(request: Request) -> Account:
    """The signed-in account, without the must-change-password gate."""
    container = _container(request)
    now = container.clock()
    account: Account | None = None
    with container.db.transaction() as conn:
        account_id = sessions.resolve(conn, session_token(request), now, container.session_policy)
        if account_id is not None:
            account = staff_accounts.get(conn, account_id)
    if account is None or not account.active:
        raise HTTPException(status_code=401, detail="Sign in to continue")
    require_request_header(request)
    request.state.account = account
    return account


def staff_user(account: Account) -> StaffUser:
    return StaffUser(account.username, account.display_name, account.role, account.id)


def current_staff_user(request: Request) -> StaffUser:
    if getattr(request.state, "local_harness", False):
        return local_current_user(request)
    account = session_account(request)
    if account.must_change_password and (
        (request.method, request.url.path) not in _ALLOWED_BEFORE_CHANGE
    ):
        raise HTTPException(status_code=403, detail=PASSWORD_CHANGE_REQUIRED)
    return staff_user(account)


def require_roles(*roles: Role) -> Callable[[StaffUser], StaffUser]:
    def check(user: StaffUser = Depends(current_staff_user)) -> StaffUser:  # noqa: B008
        if user.role not in roles:
            raise HTTPException(status_code=403, detail=f"Not available to the {user.role} role")
        return user

    return check


class EntraTokenVerifier:
    """Verifies Microsoft Entra ID v2.0 RS256 access tokens (the Foundry agent's identity)."""

    def __init__(
        self,
        tenant_id: str,
        audience: str,
        issuer: str = "",
        *,
        jwk_client: Any | None = None,
        static_public_key: Any | None = None,
    ) -> None:
        self._tenant_id = tenant_id.strip()
        self._audience = audience.strip()
        self._issuer = (
            issuer.strip()
            if issuer.strip()
            else f"https://login.microsoftonline.com/{self._tenant_id}/v2.0"
        )
        self._static_public_key = static_public_key
        if static_public_key is None:
            jwks_url = (
                f"https://login.microsoftonline.com/{self._tenant_id}/discovery/v2.0/keys"
            )
            self._jwk_client: Any = jwk_client or jwt.PyJWKClient(jwks_url, cache_keys=True)
        else:
            self._jwk_client = None

    def _signing_key(self, token: str) -> Any:
        if self._static_public_key is not None:
            return self._static_public_key
        return self._jwk_client.get_signing_key_from_jwt(token).key

    def decode_claims(self, token: str) -> dict[str, Any]:
        try:
            key = self._signing_key(token)
            claims: dict[str, Any] = jwt.decode(
                token,
                key,
                algorithms=["RS256"],
                audience=self._audience,
                issuer=self._issuer,
                options={"require": ["exp", "iss", "aud"]},
            )
            return claims
        except jwt.PyJWTError as exc:
            raise HTTPException(
                status_code=401,
                detail="Invalid or expired bearer token",
                headers={"WWW-Authenticate": "Bearer"},
            ) from exc


def extract_bearer_token(request: Request) -> str:
    header = request.headers.get("authorization") or ""
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(
            status_code=401,
            detail="Missing Authorization: Bearer token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return token.strip()
