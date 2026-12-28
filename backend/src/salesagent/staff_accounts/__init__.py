"""Built-in staff accounts: sign-in, sessions, passwords and profiles.

Owns staff_account, staff_session, login_challenge. [Decision OQ-A02, PROD-07]
"""

from salesagent.staff_accounts import challenge, sessions
from salesagent.staff_accounts.accounts import (
    ADMIN_FIELDS,
    LANGUAGES,
    ROLES,
    SELF_FIELDS,
    Account,
    AccountError,
    AccountNotFound,
    Language,
    Role,
    Roster,
    VersionConflict,
    authenticate,
    bootstrap_admin,
    can_reset,
    change_password,
    create,
    find,
    get,
    list_accounts,
    reset_password,
    roster,
    update,
)
from salesagent.staff_accounts.challenge import Challenge, LoginKey
from salesagent.staff_accounts.passwords import PasswordPolicyError
from salesagent.staff_accounts.schema import SCHEMA
from salesagent.staff_accounts.sessions import SessionPolicy

__all__ = [
    "ADMIN_FIELDS",
    "LANGUAGES",
    "ROLES",
    "SCHEMA",
    "SELF_FIELDS",
    "Account",
    "AccountError",
    "AccountNotFound",
    "Challenge",
    "Language",
    "LoginKey",
    "PasswordPolicyError",
    "Role",
    "Roster",
    "SessionPolicy",
    "VersionConflict",
    "authenticate",
    "bootstrap_admin",
    "can_reset",
    "challenge",
    "change_password",
    "create",
    "find",
    "get",
    "list_accounts",
    "reset_password",
    "roster",
    "sessions",
    "update",
]
