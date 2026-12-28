"""Sign-in, sign-out, password change, profiles and account administration (PROD-07).

Credentials only ever arrive inside an encrypted envelope (see ``staff_accounts.challenge``):
the request bodies here carry a nonce and ciphertext, never a readable username or password.
"""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from salesagent import audit, staff_accounts
from salesagent.api.auth import (
    StaffUser,
    clear_session_cookie,
    current_staff_user,
    require_request_header,
    require_roles,
    session_account,
    session_token,
    set_session_cookie,
    staff_user,
)
from salesagent.container import Container
from salesagent.staff_accounts import (
    Account,
    AccountError,
    AccountNotFound,
    PasswordPolicyError,
    VersionConflict,
    challenge,
    sessions,
)

INVALID_LOGIN = "Invalid username or password"
EXPIRED = "This request expired; please try again"

SignedIn = Annotated[Account, Depends(session_account)]
AnyUser = Annotated[StaffUser, Depends(current_staff_user)]
Manager = Annotated[StaffUser, Depends(require_roles("admin", "manager"))]
Admin = Annotated[StaffUser, Depends(require_roles("admin"))]

auth_router = APIRouter(prefix="/api/auth", tags=["auth"])
accounts_router = APIRouter(prefix="/api/staff", tags=["staff"])


def _container(request: Request) -> Container:
    container: Container = request.app.state.container
    return container


def _me(account: Account) -> dict[str, Any]:
    user = staff_user(account)
    return {
        "id": user.id,
        "name": user.name,
        "role": user.role,
        "auth_mode": "password",
        "account_id": account.id,
        "full_name": account.full_name,
        "must_change_password": account.must_change_password,
    }


class Envelope(BaseModel):
    nonce: str = Field(min_length=1, max_length=64)
    ciphertext: str = Field(min_length=1, max_length=1024)


@auth_router.get("/challenge")
def issue_challenge(request: Request) -> dict[str, str]:
    """A one-time nonce and the public key that must seal the next credential envelope."""
    container = _container(request)
    with container.db.transaction() as conn:
        issued = challenge.issue(conn, container.login_key, container.clock())
    return {
        "nonce": issued.nonce,
        "public_key": issued.public_key,
        "algorithm": "RSA-OAEP-256",
        "expires_at": issued.expires_at.isoformat(),
    }


@auth_router.post("/login")
def login(body: Envelope, request: Request, response: Response) -> dict[str, Any]:
    require_request_header(request)
    container = _container(request)
    now = container.clock()
    account: Account | None = None
    token = ""
    # Failures are committed (attempt counters, lockout, audit) before the 401 is raised.
    with container.db.transaction() as conn:
        credentials = challenge.open_envelope(
            conn, container.login_key, body.nonce, body.ciphertext, now, ("username", "password")
        )
        if credentials is None:
            audit.record(
                conn, "anonymous", "staff.login.failed", "staff_account:unknown", "envelope"
            )
        else:
            account = staff_accounts.authenticate(
                conn, credentials["username"], credentials["password"], now
            )
        if account is not None:
            sessions.purge(conn, now)
            token = sessions.start(conn, account.id, now, container.session_policy)
    if account is None:
        raise HTTPException(status_code=401, detail=INVALID_LOGIN)
    set_session_cookie(response, container, token)
    return _me(account)


@auth_router.post("/logout", status_code=204)
def logout(request: Request, response: Response) -> None:
    require_request_header(request)
    container = _container(request)
    token = session_token(request)
    if token:
        with container.db.transaction() as conn:
            account_id = sessions.end(conn, token, container.clock())
            if account_id is not None:
                account = staff_accounts.get(conn, account_id)
                audit.record(
                    conn, account.display_name, "staff.logout", f"staff_account:{account_id}"
                )
    clear_session_cookie(response, container)


@auth_router.post("/password")
def change_password(body: Envelope, request: Request, account: SignedIn) -> dict[str, Any]:
    """Change one's own password (encrypted ``{current_password, new_password, nonce}``)."""
    container = _container(request)
    now = container.clock()
    error: str | None = None
    with container.db.transaction() as conn:
        values = challenge.open_envelope(
            conn, container.login_key, body.nonce, body.ciphertext, now,
            ("current_password", "new_password"),
        )  # fmt: skip
        if values is None:
            error = EXPIRED
        else:
            try:
                account = staff_accounts.change_password(
                    conn, account.id, values["current_password"], values["new_password"],
                    now=now, keep_token=session_token(request),
                )  # fmt: skip
            except (AccountError, PasswordPolicyError) as exc:
                error = str(exc)
    if error is not None:
        raise HTTPException(status_code=400, detail=error)
    return _me(account)


# --- profiles and accounts --------------------------------------------------------------------


class ProfileChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: int | None = None
    full_name: str | None = None
    email: str | None = None
    phone: str | None = None
    timezone: str | None = None
    language: str | None = None
    photo: str | None = None


class AccountChanges(ProfileChanges):
    role: str | None = None
    designation: str | None = None
    active: bool | None = None


class NewAccount(BaseModel):
    model_config = ConfigDict(extra="forbid")

    username: str = Field(max_length=64)
    display_name: str = Field(max_length=64)
    full_name: str = Field(max_length=200)
    role: str
    email: str = ""
    phone: str = ""
    designation: str = ""
    timezone: str = "Asia/Kolkata"
    language: str = "en"


def _apply(
    request: Request, account_id: int, changes: ProfileChanges, actor: StaffUser
) -> dict[str, Any]:
    fields = changes.model_dump(exclude_unset=True)
    version = fields.pop("version", None)
    container = _container(request)
    try:
        with container.db.transaction() as conn:
            updated = staff_accounts.update(
                conn, account_id, fields, actor=actor.name, now=container.clock(),
                expected_version=version,
            )  # fmt: skip
    except AccountNotFound as exc:
        raise HTTPException(status_code=404, detail="No such account") from exc
    except VersionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except AccountError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return updated.profile()


@accounts_router.get("/me/profile")
def my_profile(account: SignedIn) -> dict[str, Any]:
    return account.profile()


@accounts_router.put("/me/profile")
def update_my_profile(
    body: ProfileChanges, request: Request, user: AnyUser
) -> dict[str, Any]:
    assert user.account_id is not None  # noqa: S101 - /api/staff users are always accounts
    return _apply(request, user.account_id, body, user)


@accounts_router.get("/accounts")
def list_accounts(request: Request, _: Manager) -> list[dict[str, Any]]:
    with _container(request).db.transaction() as conn:
        return [a.profile() for a in staff_accounts.list_accounts(conn)]


@accounts_router.post("/accounts", status_code=201)
def create_account(body: NewAccount, request: Request, user: Admin) -> dict[str, Any]:
    container = _container(request)
    try:
        with container.db.transaction() as conn:
            account, temporary = staff_accounts.create(
                conn, actor=user.name, now=container.clock(), **body.model_dump()
            )
    except AccountError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"account": account.profile(), "temporary_password": temporary}


@accounts_router.put("/accounts/{account_id}")
def update_account(
    account_id: int, body: AccountChanges, request: Request, user: Admin
) -> dict[str, Any]:
    return _apply(request, account_id, body, user)


@accounts_router.post("/accounts/{account_id}/reset-password")
def reset_password(account_id: int, request: Request, user: Manager) -> dict[str, str]:
    """Issue a one-time temporary password, shown once to the person resetting it."""
    container = _container(request)
    with container.db.transaction() as conn:
        try:
            target = staff_accounts.get(conn, account_id)
        except AccountNotFound as exc:
            raise HTTPException(status_code=404, detail="No such account") from exc
        if target.id == user.account_id:
            raise HTTPException(status_code=400, detail="Change your own password instead")
        if not staff_accounts.can_reset(user.role, target.role):
            raise HTTPException(status_code=403, detail="Managers reset only Sales accounts")
        temporary = staff_accounts.reset_password(
            conn, account_id, actor=user.name, now=container.clock()
        )
    return {"temporary_password": temporary}
