"""When a salesperson can answer a customer: their working hours, and any meeting they are in.

Keyed by the staff name, the same string a lead's ``assigned_to`` and a chat's owner hold.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from salesagent.persistence import DbConnection

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
DEFAULT_DAYS = DAYS[:6]
DEFAULT_START, DEFAULT_END = "10:00", "19:00"
MAX_MEETING = timedelta(hours=8)
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")

Away = Literal["meeting", "off_hours"]


@dataclass(frozen=True)
class Availability:
    available: bool
    reason: Away | None = None
    # When they are expected back (unavailable), or when they stop being available (available).
    until: datetime | None = None


@dataclass(frozen=True)
class Presence:
    staff: str
    days: tuple[str, ...]
    start: str
    end: str
    meeting_until: datetime | None
    timezone: str

    def _window(self, day: datetime) -> tuple[datetime, datetime] | None:
        """Today's working window in local time, or None on a day off."""
        if DAYS[day.weekday()] not in self.days:
            return None
        start = day.replace(hour=int(self.start[:2]), minute=int(self.start[3:]), second=0,
                            microsecond=0)  # fmt: skip
        end = day.replace(hour=int(self.end[:2]), minute=int(self.end[3:]), second=0,
                          microsecond=0)  # fmt: skip
        return start, end

    def _next_start(self, local: datetime) -> datetime | None:
        for ahead in range(8):
            window = self._window(local + timedelta(days=ahead))
            if window and window[0] > local:
                return window[0]
        return None

    def availability(self, now: datetime) -> Availability:
        local = now.astimezone(ZoneInfo(self.timezone))
        window = self._window(local)
        if window is None or not window[0] <= local < window[1]:
            return Availability(False, "off_hours", self._next_start(local))
        if self.meeting_until and self.meeting_until > now:
            return Availability(False, "meeting", self.meeting_until)
        return Availability(True, until=window[1])

    def view(self, now: datetime) -> dict[str, object]:
        state = self.availability(now)
        return {
            "staff": self.staff,
            "days": list(self.days),
            "start": self.start,
            "end": self.end,
            "timezone": self.timezone,
            "meeting_until": self.meeting_until.isoformat() if self.meeting_until else None,
            "available": state.available,
            "reason": state.reason,
            "until": state.until.isoformat() if state.until else None,
        }


def get_presence(conn: DbConnection, staff: str, timezone: str) -> Presence:
    row = conn.execute("SELECT * FROM staff_presence WHERE staff = ?", (staff,)).fetchone()
    if row is None:
        return Presence(staff, DEFAULT_DAYS, DEFAULT_START, DEFAULT_END, None, timezone)
    until = datetime.fromisoformat(row["meeting_until"]) if row["meeting_until"] else None
    days = tuple(d for d in str(row["days"]).split(",") if d)
    return Presence(staff, days, row["work_start"], row["work_end"], until, timezone)


def _save(conn: DbConnection, p: Presence, now: datetime) -> None:
    conn.execute(
        "INSERT INTO staff_presence (staff, days, work_start, work_end, meeting_until, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (staff) DO UPDATE SET days = excluded.days, "
        "work_start = excluded.work_start, work_end = excluded.work_end, "
        "meeting_until = excluded.meeting_until, "
        "updated_at = excluded.updated_at",
        (
            p.staff,
            ",".join(p.days),
            p.start,
            p.end,
            p.meeting_until.astimezone(UTC).isoformat() if p.meeting_until else None,
            now.astimezone(UTC).isoformat(),
        ),
    )


def set_hours(
    conn: DbConnection,
    staff: str,
    days: list[str],
    start: str,
    end: str,
    timezone: str,
    now: datetime,
) -> Presence:
    if not days or any(d not in DAYS for d in days):
        raise ValueError(f"Working days must be some of: {', '.join(DAYS)}")
    if not (_TIME.match(start) and _TIME.match(end)) or start >= end:
        raise ValueError("Working hours must be HH:MM, with the start before the end")
    current = get_presence(conn, staff, timezone)
    ordered = tuple(d for d in DAYS if d in days)
    updated = Presence(staff, ordered, start, end, current.meeting_until, timezone)
    _save(conn, updated, now)
    return updated


def set_meeting(
    conn: DbConnection, staff: str, until: datetime | None, timezone: str, now: datetime
) -> Presence:
    """``until`` None ends the meeting. A meeting is short-lived: it ends by itself."""
    if until is not None and not now < until <= now + MAX_MEETING:
        raise ValueError("A meeting must end in the future, within 8 hours")
    current = get_presence(conn, staff, timezone)
    updated = Presence(staff, current.days, current.start, current.end, until, timezone)
    _save(conn, updated, now)
    return updated
