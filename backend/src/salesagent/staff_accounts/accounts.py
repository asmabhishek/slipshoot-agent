"""Staff accounts and profiles: create, edit, disable, sign-in checks, passwords and the roster.

``display_name`` is the staff handle stored on leads (``assigned_to``), chat owners and presence,
so it is unique and fixed once the account exists. Usernames are lower-case and only used to sign
in. Every change is written to the audit trail without passwords, tokens or profile values.
"""

from __future__ import annotations

import base64
import binascii
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Literal, cast
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from salesagent import audit
from salesagent.persistence import DbConnection
from salesagent.staff_accounts import passwords, sessions
from salesagent.staff_accounts.schema import iso, parse

Role = Literal["admin", "manager", "sales"]
Language = Literal["en", "hi"]
ROLES: tuple[Role, ...] = ("admin", "manager", "sales")
LANGUAGES: tuple[Language, ...] = ("en", "hi")
MAX_FAILURES = 5
LOCK_FOR = timedelta(minutes=15)
MAX_PHOTO_CHARS = 200_000
# Fields a signed-in person may change on their own profile.
SELF_FIELDS = ("full_name", "email", "phone", "timezone", "language", "photo")
# Fields only an admin may change.
ADMIN_FIELDS = ("role", "designation", "active")

_USERNAME = re.compile(r"^[a-z0-9][a-z0-9._-]{2,31}$")
_DISPLAY = re.compile(r"^[A-Za-z][A-Za-z0-9 .'-]{0,29}$")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE = re.compile(r"^\+?[0-9][0-9 ()-]{6,19}$")
_PHOTO = re.compile(r"^data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$")
# Names the system already writes as audit actors or owners; a person may not take them.
_RESERVED = frozenset({"agent", "system", "customer", "portal", "admin", "manager", "sales"})

_COLUMNS = (
    "id, username, password_hash, role, active, must_change_password, failed_attempts, "
    "locked_until, full_name, display_name, email, phone, designation, timezone, language, "
    "photo, created_at, updated_at, last_login_at, password_changed_at, version"
)


class AccountError(ValueError):
    """A request that cannot be applied; the message is safe to show the user."""


class AccountNotFound(LookupError):
    pass


class VersionConflict(Exception):
    """Someone else changed the account since it was read."""


@dataclass(frozen=True)
class Account:
    id: int
    username: str
    role: Role
    active: bool
    must_change_password: bool
    full_name: str
    display_name: str
    email: str
    phone: str
    designation: str
    timezone: str
    language: Language
    photo: str
    created_at: datetime
    updated_at: datetime
    last_login_at: datetime | None
    password_changed_at: datetime
    version: int
    failed_attempts: int
    locked_until: datetime | None

    @property
    def name(self) -> str:
        """The staff handle used across leads, chats and presence."""
        return self.display_name

    @property
    def scope(self) -> str | None:
        """The salesperson whose leads this person is limited to; None means every lead."""
        return self.display_name if self.role == "sales" else None

    def profile(self) -> dict[str, Any]:
        """Everything about the account that is safe to show; never the password hash."""
        return {
            "id": self.id,
            "username": self.username,
            "role": self.role,
            "active": self.active,
            "must_change_password": self.must_change_password,
            "full_name": self.full_name,
            "display_name": self.display_name,
            "email": self.email,
            "phone": self.phone,
            "designation": self.designation,
            "timezone": self.timezone,
            "language": self.language,
            "photo": self.photo,
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
            "last_login_at": self.last_login_at.isoformat() if self.last_login_at else None,
            "password_changed_at": self.password_changed_at.isoformat(),
            "locked": self.locked_until is not None,
            "version": self.version,
        }


@dataclass(frozen=True)
class Roster:
    """Active people handover routing may choose, in creation order."""

    sales: tuple[str, ...]
    managers: tuple[str, ...]


def _account(row: Any) -> Account:
    def when(value: str | None) -> datetime | None:
        return parse(value) if value else None

    return Account(
        id=int(row["id"]),
        username=row["username"],
        role=cast(Role, row["role"]),
        active=bool(row["active"]),
        must_change_password=bool(row["must_change_password"]),
        full_name=row["full_name"],
        display_name=row["display_name"],
        email=row["email"],
        phone=row["phone"],
        designation=row["designation"],
        timezone=row["timezone"],
        language=cast(Language, row["language"]),
        photo=row["photo"],
        created_at=parse(row["created_at"]),
        updated_at=parse(row["updated_at"]),
        last_login_at=when(row["last_login_at"]),
        password_changed_at=parse(row["password_changed_at"]),
        version=int(row["version"]),
        failed_attempts=int(row["failed_attempts"]),
        locked_until=when(row["locked_until"]),
    )


def _hash_of(conn: DbConnection, account_id: int) -> str:
    row = conn.execute(
        "SELECT password_hash FROM staff_account WHERE id = ?", (account_id,)
    ).fetchone()
    if row is None:
        raise AccountNotFound(f"No account {account_id}")
    return str(row["password_hash"])


# --- validation -------------------------------------------------------------------------------


def _text(value: object, field: str, limit: int, required: bool = False) -> str:
    if not isinstance(value, str):
        raise AccountError(f"{field} must be text")
    cleaned = " ".join(value.split())
    if required and not cleaned:
        raise AccountError(f"{field} is required")
    if len(cleaned) > limit:
        raise AccountError(f"{field} must be at most {limit} characters")
    return cleaned


def _valid(field: str, value: object) -> object:
    """Validate and normalise one profile field."""
    if field == "full_name":
        return _text(value, "Full name", 80, required=True)
    if field == "designation":
        return _text(value, "Designation", 60)
    if field == "email":
        email = _text(value, "Email", 254).lower()
        if email and not _EMAIL.match(email):
            raise AccountError("Enter a valid email address")
        return email
    if field == "phone":
        phone = _text(value, "Phone", 20)
        if phone and not _PHONE.match(phone):
            raise AccountError("Enter a valid phone number")
        return phone
    if field == "timezone":
        zone = _text(value, "Timezone", 64, required=True)
        try:
            ZoneInfo(zone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise AccountError("Unknown timezone") from exc
        return zone
    if field == "language":
        if value not in LANGUAGES:
            raise AccountError("Language must be en or hi")
        return value
    if field == "role":
        if value not in ROLES:
            raise AccountError("Role must be admin, manager or sales")
        return value
    if field == "active":
        if not isinstance(value, bool):
            raise AccountError("active must be true or false")
        return value
    if field == "photo":
        return _photo(value)
    raise AccountError(f"{field} cannot be changed")


def _photo(value: object) -> str:
    if not isinstance(value, str):
        raise AccountError("Photo must be an image data URL")
    if not value:
        return ""
    if len(value) > MAX_PHOTO_CHARS:
        raise AccountError("Photo is too large; use an image under 140 KB")
    match = _PHOTO.match(value)
    if match is None:
        raise AccountError("Photo must be a PNG, JPEG or WebP data URL")
    try:
        base64.b64decode(match.group(2), validate=True)
    except binascii.Error as exc:
        raise AccountError("Photo data is not valid") from exc
    return value


def normalise_username(username: str) -> str:
    return username.strip().lower()


def _valid_username(username: str) -> str:
    cleaned = normalise_username(username)
    if not _USERNAME.match(cleaned):
        raise AccountError(
            "Username must be 3-32 characters: letters, digits, dot, dash or underscore"
        )
    return cleaned


def _valid_display_name(conn: DbConnection, display_name: str) -> str:
    cleaned = " ".join(display_name.split())
    if not _DISPLAY.match(cleaned):
        raise AccountError(
            "Display name must start with a letter and be at most 30 characters "
            "(letters, digits, space, dot, apostrophe, dash)"
        )
    if cleaned.lower() in _RESERVED:
        raise AccountError("This display name is reserved")
    taken = conn.execute(
        "SELECT 1 FROM staff_account WHERE lower(display_name) = ?", (cleaned.lower(),)
    ).fetchone()
    if taken:
        raise AccountError("This display name is already used")
    return cleaned


# --- reads ------------------------------------------------------------------------------------


def get(conn: DbConnection, account_id: int) -> Account:
    row = conn.execute(
        f"SELECT {_COLUMNS} FROM staff_account WHERE id = ?",  # noqa: S608 - fixed column list
        (account_id,),
    ).fetchone()
    if row is None:
        raise AccountNotFound(f"No account {account_id}")
    return _account(row)


def find(conn: DbConnection, username: str) -> Account | None:
    row = conn.execute(
        f"SELECT {_COLUMNS} FROM staff_account WHERE username = ?",  # noqa: S608
        (normalise_username(username),),
    ).fetchone()
    return _account(row) if row else None


def list_accounts(conn: DbConnection) -> list[Account]:
    rows = conn.execute(
        f"SELECT {_COLUMNS} FROM staff_account ORDER BY id"  # noqa: S608
    ).fetchall()
    return [_account(row) for row in rows]


def roster(conn: DbConnection) -> Roster | None:
    """Active salespeople and managers, or None while no account has been created at all."""
    rows = conn.execute(
        "SELECT role, display_name, active FROM staff_account ORDER BY id"
    ).fetchall()
    if not rows:
        return None
    active = [(row["role"], row["display_name"]) for row in rows if row["active"]]
    return Roster(
        sales=tuple(name for role, name in active if role == "sales"),
        managers=tuple(name for role, name in active if role == "manager"),
    )


# --- writes -----------------------------------------------------------------------------------


def create(
    conn: DbConnection,
    *,
    username: str,
    role: str,
    full_name: str,
    display_name: str,
    actor: str,
    now: datetime,
    email: str = "",
    phone: str = "",
    designation: str = "",
    timezone: str = "Asia/Kolkata",
    language: str = "en",
    password: str | None = None,
) -> tuple[Account, str | None]:
    """Create an account. Without ``password`` a temporary one is generated and returned once;
    either way the person must choose their own password at first sign-in."""
    login = _valid_username(username)
    if find(conn, login) is not None:
        raise AccountError("This username is already used")
    handle = _valid_display_name(conn, display_name)
    profile = {
        "role": _valid("role", role),
        "full_name": _valid("full_name", full_name),
        "email": _valid("email", email),
        "phone": _valid("phone", phone),
        "designation": _valid("designation", designation),
        "timezone": _valid("timezone", timezone),
        "language": _valid("language", language),
    }
    temporary = None
    if password is None:
        temporary = password = passwords.temporary_password()
    else:
        passwords.check_policy(password, login)
    stamp = iso(now)
    cursor = conn.execute(
        "INSERT INTO staff_account (username, password_hash, role, active, must_change_password, "
        "full_name, display_name, email, phone, designation, timezone, language, created_at, "
        "updated_at, password_changed_at) VALUES (?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            login, passwords.hash_password(password), profile["role"], profile["full_name"],
            handle, profile["email"], profile["phone"], profile["designation"],
            profile["timezone"], profile["language"], stamp, stamp, stamp,
        ),
    )  # fmt: skip
    account = get(conn, int(cursor.lastrowid or 0))
    audit.record(
        conn, actor, "staff.account.create", f"staff_account:{account.id}", f"role:{account.role}"
    )
    return account, temporary


def _active_admins(conn: DbConnection) -> int:
    row = conn.execute(
        "SELECT COUNT(*) AS n FROM staff_account WHERE role = 'admin' AND active = 1"
    ).fetchone()
    return int(row["n"]) if row else 0


def update(
    conn: DbConnection,
    account_id: int,
    changes: Mapping[str, object],
    *,
    actor: str,
    now: datetime,
    expected_version: int | None = None,
) -> Account:
    """Apply profile changes. The caller decides which fields this actor may change
    (``SELF_FIELDS`` for one's own profile, plus ``ADMIN_FIELDS`` for an admin)."""
    current = get(conn, account_id)
    if expected_version is not None and expected_version != current.version:
        raise VersionConflict("This account was changed by someone else; reload and try again")
    allowed = set(SELF_FIELDS) | set(ADMIN_FIELDS)
    unknown = sorted(set(changes) - allowed)
    if unknown:
        raise AccountError(f"{', '.join(unknown)} cannot be changed")
    values = {field: _valid(field, value) for field, value in changes.items()}
    changed = {f: v for f, v in values.items() if getattr(current, f) != v}
    if not changed:
        return current
    removes_admin = current.role == "admin" and current.active and (
        changed.get("role", "admin") != "admin" or changed.get("active", True) is False
    )
    if removes_admin and _active_admins(conn) <= 1:
        raise AccountError("Keep at least one active admin")
    columns = sorted(changed)
    stored = [int(v) if isinstance(v, bool) else v for v in (changed[c] for c in columns)]
    assignments = ", ".join(f"{column} = ?" for column in columns)
    conn.execute(
        f"UPDATE staff_account SET {assignments}, updated_at = ?, "  # noqa: S608 - validated names
        "version = version + 1 WHERE id = ?",
        (*stored, iso(now), account_id),
    )
    subject = f"staff_account:{account_id}"
    audit.record(conn, actor, "staff.account.update", subject, ",".join(columns))
    if changed.get("active") is False:
        sessions.end_all(conn, account_id, now)
        audit.record(conn, actor, "staff.account.disable", subject)
    return get(conn, account_id)


def can_reset(actor_role: Role, target_role: Role) -> bool:
    """Admins reset anyone's password; managers reset only salespeople's."""
    return actor_role == "admin" or (actor_role == "manager" and target_role == "sales")


def reset_password(conn: DbConnection, account_id: int, *, actor: str, now: datetime) -> str:
    """Issue a one-time temporary password, unlock the account and end its sessions."""
    get(conn, account_id)
    temporary = passwords.temporary_password()
    conn.execute(
        "UPDATE staff_account SET password_hash = ?, must_change_password = 1, "
        "failed_attempts = 0, locked_until = NULL, password_changed_at = ?, updated_at = ?, "
        "version = version + 1 WHERE id = ?",
        (passwords.hash_password(temporary), iso(now), iso(now), account_id),
    )
    sessions.end_all(conn, account_id, now)
    audit.record(conn, actor, "staff.password.reset", f"staff_account:{account_id}")
    return temporary


def change_password(
    conn: DbConnection,
    account_id: int,
    current_password: str,
    new_password: str,
    *,
    now: datetime,
    keep_token: str | None = None,
) -> Account:
    """Change one's own password; every other session of the account is signed out."""
    account = get(conn, account_id)
    stored = _hash_of(conn, account_id)
    if not passwords.verify_password(current_password, stored):
        audit.record(
            conn, account.display_name, "staff.password.change_failed",
            f"staff_account:{account_id}",
        )  # fmt: skip
        raise AccountError("The current password is not correct")
    passwords.check_policy(new_password, account.username, stored)
    conn.execute(
        "UPDATE staff_account SET password_hash = ?, must_change_password = 0, "
        "password_changed_at = ?, updated_at = ?, version = version + 1 WHERE id = ?",
        (passwords.hash_password(new_password), iso(now), iso(now), account_id),
    )
    sessions.end_all(conn, account_id, now, keep_token=keep_token)
    audit.record(conn, account.display_name, "staff.password.change", f"staff_account:{account_id}")
    return get(conn, account_id)


def authenticate(conn: DbConnection, username: str, password: str, now: datetime) -> Account | None:
    """Check a sign-in. Every failure looks the same to the caller and takes the same time.

    ``MAX_FAILURES`` wrong passwords in a row lock the account for ``LOCK_FOR``.
    """
    row = conn.execute(
        "SELECT id, password_hash, active, locked_until, failed_attempts, display_name "
        "FROM staff_account WHERE username = ?",
        (normalise_username(username),),
    ).fetchone()
    if row is None:
        passwords.burn_verification_time(password)
        audit.record(conn, "anonymous", "staff.login.failed", "staff_account:unknown")
        return None
    account_id = int(row["id"])
    subject = f"staff_account:{account_id}"
    matches = passwords.verify_password(password, row["password_hash"])
    locked_until = parse(row["locked_until"]) if row["locked_until"] else None
    if locked_until is not None and locked_until > now:
        audit.record(conn, "anonymous", "staff.login.failed", subject, "locked")
        return None
    if not row["active"]:
        audit.record(conn, "anonymous", "staff.login.failed", subject, "disabled")
        return None
    if not matches:
        failures = int(row["failed_attempts"]) + 1
        if failures >= MAX_FAILURES:
            conn.execute(
                "UPDATE staff_account SET failed_attempts = 0, locked_until = ? WHERE id = ?",
                (iso(now + LOCK_FOR), account_id),
            )
            audit.record(conn, "anonymous", "staff.login.locked", subject)
        else:
            conn.execute(
                "UPDATE staff_account SET failed_attempts = ?, locked_until = NULL WHERE id = ?",
                (failures, account_id),
            )
            audit.record(conn, "anonymous", "staff.login.failed", subject, "password")
        return None
    conn.execute(
        "UPDATE staff_account SET failed_attempts = 0, locked_until = NULL, last_login_at = ? "
        "WHERE id = ?",
        (iso(now), account_id),
    )
    audit.record(conn, row["display_name"], "staff.login", subject)
    return get(conn, account_id)


def bootstrap_admin(
    conn: DbConnection, username: str, password: str, now: datetime
) -> Account | None:
    """Create the first admin from deployment settings, only while no account exists."""
    if conn.execute("SELECT 1 FROM staff_account LIMIT 1").fetchone():
        return None
    login = _valid_username(username)
    display = login.split(".")[0].split("_")[0].split("-")[0].capitalize()
    if not _DISPLAY.match(display) or display.lower() in _RESERVED:
        display = "Administrator"
    account, _ = create(
        conn,
        username=login,
        role="admin",
        full_name=display,
        display_name=display,
        actor="system",
        now=now,
        password=password,
    )
    return account
