"""Signed-in staff sessions: an opaque random token held in an HttpOnly cookie.

Only the token's SHA-256 is stored, so a database leak cannot be replayed as a session. A session
ends after ``idle`` without use (sliding) or ``absolute`` after sign-in, whichever comes first.
"""

from __future__ import annotations

import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta

from salesagent.persistence import DbConnection
from salesagent.staff_accounts.schema import iso, parse

_TOKEN_BYTES = 32
# Avoid a write on every request: last_seen is refreshed at most this often.
_TOUCH_EVERY = timedelta(minutes=1)


@dataclass(frozen=True)
class SessionPolicy:
    idle: timedelta = timedelta(minutes=60)
    absolute: timedelta = timedelta(hours=12)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def start(conn: DbConnection, account_id: int, now: datetime, policy: SessionPolicy) -> str:
    """Open a session and return the raw token; it is shown to the browser once, never stored."""
    token = secrets.token_urlsafe(_TOKEN_BYTES)
    conn.execute(
        "INSERT INTO staff_session (token_hash, account_id, created_at, last_seen_at, expires_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (token_hash(token), account_id, iso(now), iso(now), iso(now + policy.absolute)),
    )
    return token


def resolve(
    conn: DbConnection, token: str, now: datetime, policy: SessionPolicy
) -> int | None:
    """The account id of a live session, refreshing its idle timer; None if unknown or ended."""
    if not token:
        return None
    digest = token_hash(token)
    row = conn.execute(
        "SELECT account_id, last_seen_at, expires_at, revoked_at FROM staff_session "
        "WHERE token_hash = ?",
        (digest,),
    ).fetchone()
    if row is None or row["revoked_at"] is not None:
        return None
    last_seen = parse(row["last_seen_at"])
    if now >= parse(row["expires_at"]) or now - last_seen >= policy.idle:
        return None
    if now - last_seen >= _TOUCH_EVERY:
        conn.execute(
            "UPDATE staff_session SET last_seen_at = ? WHERE token_hash = ?", (iso(now), digest)
        )
    return int(row["account_id"])


def end(conn: DbConnection, token: str, now: datetime) -> int | None:
    """Revoke one session (sign-out). Returns its account id, or None if it was not live."""
    digest = token_hash(token)
    row = conn.execute(
        "SELECT account_id FROM staff_session WHERE token_hash = ? AND revoked_at IS NULL",
        (digest,),
    ).fetchone()
    if row is None:
        return None
    conn.execute(
        "UPDATE staff_session SET revoked_at = ? WHERE token_hash = ?", (iso(now), digest)
    )
    return int(row["account_id"])


def end_all(
    conn: DbConnection, account_id: int, now: datetime, keep_token: str | None = None
) -> int:
    """Revoke every live session of an account, optionally keeping the caller's own."""
    keep = token_hash(keep_token) if keep_token else ""
    cursor = conn.execute(
        "UPDATE staff_session SET revoked_at = ? "
        "WHERE account_id = ? AND revoked_at IS NULL AND token_hash <> ?",
        (iso(now), account_id, keep),
    )
    return cursor.rowcount


def purge(conn: DbConnection, now: datetime, keep_for: timedelta = timedelta(days=30)) -> None:
    """Drop sessions that ended long ago; ended sessions are kept a while for investigation."""
    cutoff = iso(now - keep_for)
    conn.execute("DELETE FROM staff_session WHERE expires_at < ?", (cutoff,))
