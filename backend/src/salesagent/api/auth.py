"""Staff API authentication: Microsoft Entra ID JWTs in staging/production, local stand-ins in dev.

In ``ENV=local``, requests delegate to ``local_users.current_user`` so existing loopback tooling
and tests keep working. In ``staging`` and ``production``, ``X-Local-User`` is ignored and every
request must carry a valid Entra ID ``Authorization: Bearer <token>`` with an App Role claim
(``Admin``, ``Manager``, or ``Sales``).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import jwt
from fastapi import Depends, HTTPException, Request

from salesagent.api.local_users import LocalUser, Role
from salesagent.api.local_users import current_user as local_current_user
from salesagent.config import Settings

StaffUser = LocalUser

_ROLE_PRIORITY: tuple[Role, ...] = ("admin", "manager", "sales")
_ROLE_MAP: dict[str, Role] = {
    "admin": "admin",
    "manager": "manager",
    "sales": "sales",
    "salesperson": "sales",
}


class EntraTokenVerifier:
    """Verifies Microsoft Entra ID v2.0 RS256 access tokens and maps App Roles to ``StaffUser``."""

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

    def verify_staff(self, token: str) -> StaffUser:
        claims = self.decode_claims(token)
        raw_roles = claims.get("roles") or []
        if isinstance(raw_roles, str):
            raw_roles = [raw_roles]
        mapped = {
            _ROLE_MAP[r.strip().lower()]
            for r in raw_roles
            if isinstance(r, str) and r.strip().lower() in _ROLE_MAP
        }
        role = next((r for r in _ROLE_PRIORITY if r in mapped), None)
        if role is None:
            raise HTTPException(
                status_code=403,
                detail="Signed-in account has no Sales Agent App Role (Admin, Manager, or Sales)",
            )
        user_id = str(claims.get("oid") or claims.get("sub") or "").strip()
        if not user_id:
            raise HTTPException(status_code=401, detail="Token missing subject/oid claim")
        name = str(
            claims.get("name")
            or claims.get("preferred_username")
            or claims.get("upn")
            or user_id
        ).strip()
        return StaffUser(id=user_id, name=name, role=role)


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


def current_staff_user(request: Request) -> StaffUser:
    settings: Settings = request.app.state.settings
    if settings.env == "local":
        return local_current_user(request)
    verifier: EntraTokenVerifier | None = getattr(request.app.state, "token_verifier", None)
    if verifier is None:
        raise HTTPException(status_code=500, detail="Entra token verifier is not configured")
    return verifier.verify_staff(extract_bearer_token(request))


def require_roles(*roles: Role) -> Callable[[StaffUser], StaffUser]:
    def check(user: StaffUser = Depends(current_staff_user)) -> StaffUser:  # noqa: B008
        if user.role not in roles:
            raise HTTPException(status_code=403, detail=f"Not available to the {user.role} role")
        return user

    return check
