"""Stand-in users for the loopback ``/local`` automation harness (tests and scripts).

This is impersonation, not sign-in: anyone who can reach the loopback API can name any user in
``X-Local-User``. It is mounted only when ENV=local and is never used by ``/api/staff/*``, which
requires a signed-in staff account (PROD-07).
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from fastapi import Depends, HTTPException, Request

USER_HEADER = "x-local-user"
Role = Literal["admin", "manager", "sales"]


@dataclass(frozen=True)
class LocalUser:
    id: str
    name: str
    role: Role
    # The signed-in staff account; None for the loopback /local harness stand-ins.
    account_id: int | None = None

    @property
    def scope(self) -> str | None:
        """The salesperson whose leads this user is limited to; None means every lead."""
        return self.name if self.role == "sales" else None


USERS = (
    LocalUser("abhishek", "Abhishek", "admin"),
    LocalUser("satinder", "Satinder", "manager"),
    LocalUser("riya", "Riya", "sales"),
    LocalUser("karan", "Karan", "sales"),
)
_BY_ID = {u.id: u for u in USERS}
# Scripts and tools that call the API without choosing a user.
_OPERATOR = LocalUser("portal", "portal", "admin")


def current_user(request: Request) -> LocalUser:
    chosen = request.headers.get(USER_HEADER)
    if chosen is None:
        return _OPERATOR
    user = _BY_ID.get(chosen)
    if user is None:
        raise HTTPException(status_code=403, detail="Unknown local user")
    return user


def require(*roles: Role) -> Callable[[LocalUser], LocalUser]:
    def check(user: LocalUser = Depends(current_user)) -> LocalUser:  # noqa: B008
        if user.role not in roles:
            raise HTTPException(status_code=403, detail=f"Not available to the {user.role} role")
        return user

    return check
