"""Runtime kill switches. A switch can only stop sending, never enable what config forbids."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime

from salesagent import audit
from salesagent.persistence import DbConnection

SWITCH_SCHEMA = """
CREATE TABLE IF NOT EXISTS kill_switch (
    scope TEXT PRIMARY KEY,
    engaged INTEGER NOT NULL,
    reason TEXT NOT NULL,
    changed_by TEXT NOT NULL,
    changed_at TEXT NOT NULL
);
"""

GLOBAL = "global"
_SCOPE = re.compile(r"^(global|channel:[a-z_]+)$")


@dataclass(frozen=True)
class Switch:
    scope: str
    engaged: bool
    reason: str
    changed_by: str
    changed_at: str


def channel_scope(channel: str) -> str:
    return f"channel:{channel}"


def set_switch(
    conn: DbConnection, scope: str, engaged: bool, actor: str, reason: str
) -> Switch:
    """Engages or releases a switch, recording who and why. Takes effect on the next send."""
    if not _SCOPE.match(scope):
        raise ValueError("Scope must be 'global' or 'channel:<name>'")
    if engaged and not reason.strip():
        raise ValueError("A reason is required to engage a kill switch")
    now = datetime.now(UTC).isoformat()
    conn.execute(
        "INSERT INTO kill_switch (scope, engaged, reason, changed_by, changed_at) "
        "VALUES (?, ?, ?, ?, ?) ON CONFLICT (scope) DO UPDATE SET engaged = excluded.engaged, "
        "reason = excluded.reason, changed_by = excluded.changed_by, "
        "changed_at = excluded.changed_at",
        (scope, engaged, reason.strip()[:200], actor, now),
    )
    audit.record(
        conn, actor, "kill_switch.engaged" if engaged else "kill_switch.released", scope,
        reason.strip()[:200],
    )  # fmt: skip
    return Switch(scope, engaged, reason.strip()[:200], actor, now)


def list_switches(conn: DbConnection) -> list[Switch]:
    rows = conn.execute("SELECT * FROM kill_switch ORDER BY scope").fetchall()
    return [
        Switch(r["scope"], bool(r["engaged"]), r["reason"], r["changed_by"], r["changed_at"])
        for r in rows
    ]


def engaged_scope(conn: DbConnection, channel: str) -> str | None:
    """The first engaged switch that covers this channel, global first."""
    row = conn.execute(
        "SELECT scope FROM kill_switch WHERE engaged = 1 AND scope IN (?, ?) "
        "ORDER BY scope = ? DESC LIMIT 1",
        (GLOBAL, channel_scope(channel), GLOBAL),
    ).fetchone()
    return str(row["scope"]) if row else None
