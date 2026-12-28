"""Password hashing (salted scrypt), the password policy and temporary passwords.

Only the hash is ever stored. Plaintext passwords are never logged, returned or persisted.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
from functools import cache

MIN_LENGTH = 12
MAX_LENGTH = 128
_N, _R, _P = 2**15, 8, 1
_SALT_BYTES = 16
_KEY_BYTES = 64
_MAXMEM = 64 * 1024 * 1024  # n=2**15, r=8 needs 32 MiB; the stdlib default is too small
_SCHEME = "scrypt"

# A short list of passwords that pass the length rule but are guessed first.
_COMMON = frozenset(
    {
        "password1234",
        "password12345",
        "password@123",
        "passw0rd1234",
        "123456789012",
        "1234567890123",
        "qwertyuiop12",
        "qwerty123456",
        "iloveyou1234",
        "welcome12345",
        "welcome@1234",
        "admin1234567",
        "administrator",
        "letmein12345",
        "changeme1234",
        "abcdefghijkl",
        "abc123456789",
        "slipshoot123",
        "salesagent123",
    }
)
# Letters and digits that cannot be misread (no 0/O, 1/l/I) for temporary passwords.
_TEMP_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_TEMP_LENGTH = 16


class PasswordPolicyError(ValueError):
    """The new password does not meet the policy; the message is safe to show the user."""


def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=n, r=r, p=p, maxmem=_MAXMEM, dklen=_KEY_BYTES
    )


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(_SALT_BYTES)
    key = _derive(password, salt, _N, _R, _P)
    encoded = [base64.b64encode(part).decode("ascii") for part in (salt, key)]
    return f"{_SCHEME}${_N}${_R}${_P}${encoded[0]}${encoded[1]}"


def verify_password(password: str, stored: str) -> bool:
    """Constant-time check of ``password`` against a stored hash; malformed hashes never match."""
    try:
        scheme, n, r, p, salt_b64, key_b64 = stored.split("$")
        if scheme != _SCHEME:
            return False
        salt = base64.b64decode(salt_b64, validate=True)
        expected = base64.b64decode(key_b64, validate=True)
        actual = _derive(password, salt, int(n), int(r), int(p))
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(actual, expected)


@cache
def _dummy_hash() -> str:
    return hash_password(secrets.token_urlsafe(24))


def burn_verification_time(password: str) -> None:
    """Spend the same time as a real check, so unknown usernames cannot be told apart."""
    verify_password(password, _dummy_hash())


def check_policy(password: str, username: str, current_hash: str | None = None) -> None:
    """Raise ``PasswordPolicyError`` when ``password`` is not acceptable as a new password."""
    if len(password) < MIN_LENGTH:
        raise PasswordPolicyError(f"Use at least {MIN_LENGTH} characters")
    if len(password) > MAX_LENGTH:
        raise PasswordPolicyError(f"Use at most {MAX_LENGTH} characters")
    if password.strip() != password:
        raise PasswordPolicyError("Do not start or end the password with spaces")
    lowered = password.lower()
    if username and username.lower() in lowered:
        raise PasswordPolicyError("The password must not contain the username")
    if lowered in _COMMON or len(set(lowered)) < 4:
        raise PasswordPolicyError("This password is too easy to guess")
    if current_hash and verify_password(password, current_hash):
        raise PasswordPolicyError("Choose a password different from the current one")


def temporary_password() -> str:
    """A one-time password an admin hands over; the user must change it at first sign-in."""
    while True:
        candidate = "".join(secrets.choice(_TEMP_ALPHABET) for _ in range(_TEMP_LENGTH))
        has_classes = (
            any(c.islower() for c in candidate)
            and any(c.isupper() for c in candidate)
            and any(c.isdigit() for c in candidate)
        )
        if has_classes:
            return candidate
