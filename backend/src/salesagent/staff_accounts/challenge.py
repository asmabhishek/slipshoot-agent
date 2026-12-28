"""Encrypted credential envelopes: a one-time nonce and RSA-OAEP-256 decryption.

The browser fetches ``{nonce, public_key}``, encrypts ``{"nonce", ...credentials}`` with the public
key and posts only ``{nonce, ciphertext}``. A nonce is single use and short-lived, and must match
the one sealed inside the ciphertext, so a captured request cannot be replayed.
"""

from __future__ import annotations

import base64
import binascii
import json
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from salesagent.persistence import DbConnection
from salesagent.staff_accounts.schema import iso

CHALLENGE_TTL = timedelta(minutes=2)
_KEY_BITS = 3072
_MAX_CIPHERTEXT = 1024  # base64 of one 3072-bit RSA block is 512 characters
_OAEP = padding.OAEP(
    mgf=padding.MGF1(algorithm=hashes.SHA256()), algorithm=hashes.SHA256(), label=None
)


class LoginKey:
    """The server's RSA key pair for credential envelopes."""

    def __init__(self, private_key: rsa.RSAPrivateKey) -> None:
        self._private = private_key
        spki = private_key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
        )
        self.public_spki = base64.b64encode(spki).decode("ascii")

    @classmethod
    def from_pem(cls, pem: str) -> LoginKey:
        key = serialization.load_pem_private_key(pem.encode("utf-8"), password=None)
        if not isinstance(key, rsa.RSAPrivateKey) or key.key_size < 2048:
            raise ValueError("The login key must be an RSA private key of at least 2048 bits")
        return cls(key)

    @classmethod
    def generate(cls) -> LoginKey:
        """An in-memory key for a single replica; restarts invalidate outstanding challenges."""
        return cls(rsa.generate_private_key(public_exponent=65537, key_size=_KEY_BITS))

    def decrypt(self, ciphertext_b64: str) -> bytes | None:
        if len(ciphertext_b64) > _MAX_CIPHERTEXT:
            return None
        try:
            data = base64.b64decode(ciphertext_b64, validate=True)
            return self._private.decrypt(data, _OAEP)
        except (ValueError, binascii.Error):
            return None


@dataclass(frozen=True)
class Challenge:
    nonce: str
    public_key: str
    expires_at: datetime


def issue(conn: DbConnection, key: LoginKey, now: datetime) -> Challenge:
    nonce = secrets.token_urlsafe(24)
    expires = now + CHALLENGE_TTL
    conn.execute(
        "INSERT INTO login_challenge (nonce, created_at, expires_at) VALUES (?, ?, ?)",
        (nonce, iso(now), iso(expires)),
    )
    conn.execute(
        "DELETE FROM login_challenge WHERE expires_at < ?", (iso(now - timedelta(hours=1)),)
    )
    return Challenge(nonce, key.public_spki, expires)


def _consume(conn: DbConnection, nonce: str, now: datetime) -> bool:
    cursor = conn.execute(
        "UPDATE login_challenge SET used_at = ? "
        "WHERE nonce = ? AND used_at IS NULL AND expires_at > ?",
        (iso(now), nonce, iso(now)),
    )
    return cursor.rowcount == 1


def open_envelope(
    conn: DbConnection,
    key: LoginKey,
    nonce: str,
    ciphertext: str,
    now: datetime,
    fields: tuple[str, ...],
) -> dict[str, str] | None:
    """Decrypt a credential envelope. The nonce is spent first, even when decryption fails.

    Returns the requested string ``fields`` or None when the nonce is unknown, used or expired,
    the ciphertext does not decrypt, or the sealed nonce or any field is missing or wrong.
    """
    if not nonce or not _consume(conn, nonce, now):
        return None
    plain = key.decrypt(ciphertext)
    if plain is None:
        return None
    try:
        payload: Any = json.loads(plain.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None
    if not isinstance(payload, dict):
        return None
    sealed = payload.get("nonce")
    if not isinstance(sealed, str) or not secrets.compare_digest(sealed, nonce):
        return None
    values: dict[str, str] = {}
    for name in fields:
        value = payload.get(name)
        if not isinstance(value, str):
            return None
        values[name] = value
    return values
