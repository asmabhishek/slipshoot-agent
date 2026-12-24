"""The business profile: who the agent speaks for, how it sounds and what it tells customers.

One profile is shared by every channel (WhatsApp, voice calls and future providers); a channel may
override its greeting, tone and assistant name. The profile changes presentation only. Prices,
stock, the explicit YES before an order, the AI disclosure and privacy rules stay in code and
cannot be relaxed from here.

The profile lives in a JSON file. ``ProfileStore`` reloads it when the file changes, saves edits
atomically with a version check, and keeps the last few versions for restore.
"""

from __future__ import annotations

import json
import os
import re
import threading
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast
from zoneinfo import ZoneInfo

from salesagent.persistence import Database

SCHEMA = """
CREATE TABLE IF NOT EXISTS business_profile_version (
    version INTEGER PRIMARY KEY,
    payload_json TEXT NOT NULL,
    saved_by TEXT NOT NULL,
    saved_at TEXT NOT NULL
);
"""

LANGUAGES = ("en", "hi", "hinglish")
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
TOPICS = ("delivery", "returns", "payment")
FORMALITY = ("friendly", "neutral", "formal")
EMOJI = ("none", "light")
CHANNEL_NAME = re.compile(r"^[a-z][a-z0-9_]{1,30}$")
_TIME = re.compile(r"^([01]\d|2[0-3]):[0-5]\d$")
_PHONE = re.compile(r"^\+?[0-9 ()-]{7,20}$")
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
HISTORY_KEEP = 20


class ProfileError(ValueError):
    """Every problem found in a profile, so an editor can show them all at once."""

    def __init__(self, errors: list[str]) -> None:
        super().__init__("; ".join(errors))
        self.errors = errors


class ProfileConflict(Exception):
    """The profile changed since the editor loaded it."""


class _Reader:
    def __init__(self) -> None:
        self.errors: list[str] = []

    def obj(self, raw: Any, path: str) -> dict[str, Any]:
        if isinstance(raw, dict):
            return raw
        self.errors.append(f"{path} must be an object")
        return {}

    def text(
        self,
        raw: dict[str, Any],
        key: str,
        limit: int,
        path: str,
        *,
        required: bool = False,
        multiline: bool = False,
    ) -> str:
        value = raw.get(key)
        where = f"{path}.{key}"
        if value is None or (isinstance(value, str) and not value.strip()):
            if required:
                self.errors.append(f"{where} is required")
            return ""
        if not isinstance(value, str):
            self.errors.append(f"{where} must be text")
            return ""
        value = value.strip()
        if len(value) > limit:
            self.errors.append(f"{where} must be at most {limit} characters")
        elif not multiline and ("\n" in value or "\r" in value):
            self.errors.append(f"{where} must be one line")
        return value

    def choice(self, raw: dict[str, Any], key: str, options: tuple[str, ...], path: str) -> str:
        value = raw.get(key, options[0])
        if value not in options:
            self.errors.append(f"{path}.{key} must be one of: {', '.join(options)}")
            return options[0]
        return cast(str, value)

    def flag(self, raw: dict[str, Any], key: str, path: str, default: bool) -> bool:
        value = raw.get(key, default)
        if not isinstance(value, bool):
            self.errors.append(f"{path}.{key} must be true or false")
            return default
        return value

    def per_language(
        self,
        raw: dict[str, Any],
        key: str,
        limit: int,
        path: str,
        enabled: tuple[str, ...],
        *,
        required: bool,
        multiline: bool = False,
    ) -> dict[str, str]:
        """Text for each language. Required ones need text for every enabled language."""
        value = raw.get(key)
        if value is None and not required:
            value = {}
        values = self.obj(value, f"{path}.{key}")
        out: dict[str, str] = {}
        for lang in LANGUAGES:
            out[lang] = self.text(
                values,
                lang,
                limit,
                f"{path}.{key}",
                required=required and lang in enabled,
                multiline=multiline,
            )
        return out


@dataclass(frozen=True)
class OpeningHours:
    enabled: bool
    timezone: str
    # Day ("mon".."sun") -> (open, close) as "HH:MM", or None when closed all day.
    weekly: dict[str, tuple[str, str] | None]
    closed_message: dict[str, str]

    def is_open(self, now: datetime) -> bool:
        if not self.enabled:
            return True
        local = now.astimezone(ZoneInfo(self.timezone))
        window = self.weekly.get(DAYS[local.weekday()])
        if window is None:
            return False
        return window[0] <= local.strftime("%H:%M") < window[1]


@dataclass(frozen=True)
class Handover:
    contact_phone: str
    contact_email: str
    # Confirmed orders above this total also go to a person. 0 turns it off.
    order_total_above: int
    message: dict[str, str]


@dataclass(frozen=True)
class ChannelOverride:
    assistant_name: str
    tone: str
    greeting: dict[str, str]


@dataclass(frozen=True)
class BusinessProfile:
    business_id: str
    version: int
    updated_at: str
    updated_by: str
    name: str
    currency: str
    # Optional persona name, e.g. "Asha". The agent always also says it is an AI assistant.
    assistant_name: str
    about: dict[str, str]
    # What the business sells, as it fits "I can help you choose ___", per language.
    offering: dict[str, str]
    # Example items for "What are you looking for? For example: ___", per language.
    examples: dict[str, str]
    # The client's own description of the tone, e.g. "warm, respectful, never pushy".
    tone: str
    formality: str
    emoji: str
    avoid_words: tuple[str, ...]
    tone_same_for_all_channels: bool
    languages: tuple[str, ...]
    default_language: str
    greeting_same_for_all_channels: bool
    # A custom first message per language; blank means the standard introduction.
    greeting: dict[str, str]
    channels: dict[str, ChannelOverride]
    hours: OpeningHours
    handover: Handover
    policies: dict[str, dict[str, str]]

    @classmethod
    def from_raw(cls, raw: Any) -> BusinessProfile:
        r = _Reader()
        root = r.obj(raw, "profile")
        business_id = r.text(root, "business_id", 40, "profile", required=True)
        if business_id and not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,39}", business_id):
            r.errors.append("profile.business_id must be lowercase letters, digits and dashes")
        version = root.get("version", 1)
        if not isinstance(version, int) or isinstance(version, bool) or version < 1:
            r.errors.append("profile.version must be a positive whole number")
            version = 1

        langs_raw = r.obj(root.get("languages", {}), "languages")
        enabled_raw = langs_raw.get("enabled", list(LANGUAGES))
        if not isinstance(enabled_raw, list) or not enabled_raw:
            r.errors.append("languages.enabled must list at least one language")
            enabled_raw = list(LANGUAGES)
        bad = [x for x in enabled_raw if x not in LANGUAGES]
        if bad:
            r.errors.append(f"languages.enabled may only contain: {', '.join(LANGUAGES)}")
        enabled = tuple(lang for lang in LANGUAGES if lang in enabled_raw) or LANGUAGES
        default = langs_raw.get("default", enabled[0])
        if default not in enabled:
            r.errors.append("languages.default must be one of the enabled languages")
            default = enabled[0]

        ident = r.obj(root.get("identity"), "identity")
        currency = r.text(ident, "currency", 3, "identity", required=True)
        if currency and not re.fullmatch(r"[A-Z]{3}", currency):
            r.errors.append("identity.currency must be a 3-letter code such as INR")

        style = r.obj(root.get("style", {}), "style")
        avoid_raw = style.get("avoid_words", [])
        if (
            not isinstance(avoid_raw, list)
            or not all(isinstance(w, str) and 0 < len(w.strip()) <= 40 for w in avoid_raw)
            or len(avoid_raw) > 30
        ):
            r.errors.append("style.avoid_words must be up to 30 words of at most 40 characters")
            avoid_raw = []

        greet = r.obj(root.get("greeting", {}), "greeting")
        greeting = r.per_language(
            greet, "text", 500, "greeting", enabled, required=False, multiline=True
        )
        _check_greeting(r, greeting, "greeting.text")

        channels: dict[str, ChannelOverride] = {}
        for name, value in r.obj(root.get("channels", {}), "channels").items():
            where = f"channels.{name}"
            if not CHANNEL_NAME.match(name):
                r.errors.append(f"{where}: channel names are lowercase letters, digits and _")
                continue
            item = r.obj(value, where)
            over = r.per_language(
                item, "greeting", 500, where, enabled, required=False, multiline=True
            )
            _check_greeting(r, over, f"{where}.greeting")
            channels[name] = ChannelOverride(
                assistant_name=r.text(item, "assistant_name", 40, where),
                tone=r.text(item, "tone", 300, where),
                greeting=over,
            )

        hours_raw = r.obj(root.get("hours", {}), "hours")
        timezone = r.text(hours_raw, "timezone", 60, "hours") or "Asia/Kolkata"
        try:
            ZoneInfo(timezone)
        except (KeyError, ValueError):
            r.errors.append(f"hours.timezone: unknown time zone {timezone}")
            timezone = "Asia/Kolkata"
        weekly_raw = r.obj(hours_raw.get("weekly", {}), "hours.weekly")
        weekly: dict[str, tuple[str, str] | None] = {}
        for day in DAYS:
            slot = weekly_raw.get(day)
            if slot is None:
                weekly[day] = None
                continue
            slot = r.obj(slot, f"hours.weekly.{day}")
            start, end = slot.get("open"), slot.get("close")
            if not (
                isinstance(start, str)
                and isinstance(end, str)
                and _TIME.match(start)
                and _TIME.match(end)
                and start < end
            ):
                r.errors.append(f"hours.weekly.{day} needs open before close, as HH:MM")
                weekly[day] = None
            else:
                weekly[day] = (start, end)
        hours = OpeningHours(
            enabled=r.flag(hours_raw, "enabled", "hours", False),
            timezone=timezone,
            weekly=weekly,
            closed_message=r.per_language(
                hours_raw, "closed_message", 300, "hours", enabled, required=False
            ),
        )

        hand = r.obj(root.get("handover", {}), "handover")
        phone = r.text(hand, "contact_phone", 20, "handover")
        if phone and not _PHONE.match(phone):
            r.errors.append("handover.contact_phone is not a phone number")
        email = r.text(hand, "contact_email", 120, "handover")
        if email and not _EMAIL.match(email):
            r.errors.append("handover.contact_email is not an email address")
        threshold = hand.get("order_total_above", 0)
        if not isinstance(threshold, int) or isinstance(threshold, bool) or threshold < 0:
            r.errors.append("handover.order_total_above must be 0 or a positive whole number")
            threshold = 0

        pol = r.obj(root.get("policies"), "policies")
        policies = {
            t: r.per_language(pol, t, 600, "policies", enabled, required=True) for t in TOPICS
        }

        profile = cls(
            business_id=business_id,
            version=version,
            updated_at=str(root.get("updated_at", "")),
            updated_by=str(root.get("updated_by", "")),
            name=r.text(ident, "name", 80, "identity", required=True),
            currency=currency,
            assistant_name=r.text(ident, "assistant_name", 40, "identity"),
            about=r.per_language(ident, "about", 400, "identity", enabled, required=False),
            offering=r.per_language(ident, "offering", 60, "identity", enabled, required=True),
            examples=r.per_language(ident, "examples", 160, "identity", enabled, required=True),
            tone=r.text(style, "tone", 300, "style"),
            formality=r.choice(style, "formality", FORMALITY, "style"),
            emoji=r.choice(style, "emoji", EMOJI, "style"),
            avoid_words=tuple(w.strip() for w in avoid_raw),
            tone_same_for_all_channels=r.flag(style, "same_for_all_channels", "style", True),
            languages=enabled,
            default_language=cast(str, default),
            greeting_same_for_all_channels=r.flag(greet, "same_for_all_channels", "greeting", True),
            greeting=greeting,
            channels=channels,
            hours=hours,
            handover=Handover(
                contact_phone=phone,
                contact_email=email,
                order_total_above=threshold,
                message=r.per_language(hand, "message", 300, "handover", enabled, required=False),
            ),
            policies=policies,
        )
        if r.errors:
            raise ProfileError(r.errors)
        return profile

    def for_channel(self, channel: str) -> BusinessProfile:
        """The profile as one channel sees it; blank overrides fall back to the shared values."""
        over = self.channels.get(channel)
        if over is None:
            return self
        changes: dict[str, Any] = {}
        if not self.tone_same_for_all_channels:
            if over.tone:
                changes["tone"] = over.tone
            if over.assistant_name:
                changes["assistant_name"] = over.assistant_name
        if not self.greeting_same_for_all_channels:
            changes["greeting"] = {
                lang: over.greeting.get(lang) or self.greeting.get(lang, "") for lang in LANGUAGES
            }
        return replace(self, **changes) if changes else self

    def language(self, wanted: str | None) -> str:
        """The language to answer in: the customer's if the business offers it, else its default."""
        return wanted if wanted in self.languages else self.default_language


def _check_greeting(r: _Reader, texts: dict[str, str], path: str) -> None:
    # The customer must always learn they are talking to an AI (FR-AGT disclosure).
    for lang, value in texts.items():
        if value and "AI" not in value:
            r.errors.append(f"{path}.{lang} must say it is an AI assistant (include 'AI')")


def profile_warnings(profile: BusinessProfile, free_above: int, fee: int) -> list[str]:
    """Things that are allowed but probably wrong, such as policy text that disagrees with the
    catalogue's delivery charges."""
    warnings: list[str] = []
    delivery = profile.policies["delivery"]
    for lang in profile.languages:
        digits = re.sub(r"[,\s]", "", delivery[lang])
        if str(free_above) not in digits or str(fee) not in digits:
            warnings.append(
                f"policies.delivery.{lang} does not mention the catalogue's free delivery above "
                f"{free_above} and fee of {fee}"
            )
    if profile.hours.enabled and all(v is None for v in profile.hours.weekly.values()):
        warnings.append("hours: every day is closed, so every customer gets the closed message")
    if profile.handover.order_total_above == 0 and not profile.handover.contact_phone:
        warnings.append("handover: no contact number, so customers asking for a person get none")
    return warnings


def _now() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat()


class ProfileStore:
    """Business profile store with optimistic version locking and version history.

    When given a ``Database``, versions are stored in ``business_profile_version`` (seeded from
    ``path`` on first boot without mutating the seed file), so edits survive restarts and apply
    across replicas. Without a database, it operates on the local JSON file (for unit tests).
    """

    def __init__(self, path: Path, db: Database | None = None) -> None:
        self._path = path
        self._db = db
        self._history = path.parent / "profile_history"
        self._lock = threading.Lock()
        self._stamp: tuple[int, int] | None = None
        self._cached_version: int | None = None
        self._profile: BusinessProfile | None = None
        self._raw: dict[str, Any] = {}
        if self._db is not None:
            self._seed_db()
        self.current()

    def _seed_db(self) -> None:
        if self._db is None:
            return
        with self._db.transaction() as conn:
            count_row = conn.execute(
                "SELECT COUNT(*) AS count FROM business_profile_version"
            ).fetchone()
            if count_row and int(count_row["count"]) > 0:
                return
            raw = json.loads(self._path.read_text(encoding="utf-8"))
            profile = BusinessProfile.from_raw(raw)
            payload = json.dumps(raw, ensure_ascii=False)
            conn.execute(
                "INSERT OR IGNORE INTO business_profile_version "
                "(version, payload_json, saved_by, saved_at) VALUES (?, ?, ?, ?)",
                (
                    profile.version,
                    payload,
                    profile.updated_by or "seed",
                    profile.updated_at or _now(),
                ),
            )

    def _read(self) -> BusinessProfile:
        if self._db is not None:
            with self._db.read() as conn:
                row = conn.execute(
                    "SELECT version, payload_json FROM business_profile_version "
                    "ORDER BY version DESC LIMIT 1"
                ).fetchone()
            if row is None:
                self._seed_db()
                with self._db.read() as conn:
                    row = conn.execute(
                        "SELECT version, payload_json FROM business_profile_version "
                        "ORDER BY version DESC LIMIT 1"
                    ).fetchone()
            if row is None:
                raise RuntimeError("business_profile_version table is empty after seeding")
            version = int(row["version"])
            if version == self._cached_version and self._profile is not None:
                return self._profile
            raw = json.loads(str(row["payload_json"]))
            self._profile = BusinessProfile.from_raw(raw)
            self._raw, self._cached_version = raw, version
            return self._profile

        stat = self._path.stat()
        stamp = (stat.st_mtime_ns, stat.st_size)
        if stamp == self._stamp and self._profile is not None:
            return self._profile
        raw = json.loads(self._path.read_text(encoding="utf-8"))
        self._profile = BusinessProfile.from_raw(raw)
        self._raw, self._stamp = raw, stamp
        return self._profile

    def current(self) -> BusinessProfile:
        with self._lock:
            return self._read()

    def raw(self) -> dict[str, Any]:
        with self._lock:
            self._read()
            return json.loads(json.dumps(self._raw))  # type: ignore[no-any-return]

    def save(self, raw: dict[str, Any], expected_version: int, actor: str) -> BusinessProfile:
        """Validates and writes a new version. Raises ProfileError or ProfileConflict."""
        with self._lock:
            if self._db is not None:
                with self._db.transaction() as conn:
                    row = conn.execute(
                        "SELECT version, payload_json FROM business_profile_version "
                        "ORDER BY version DESC LIMIT 1"
                    ).fetchone()
                    if row is None:
                        raise RuntimeError("business_profile_version table is empty")
                    current = BusinessProfile.from_raw(json.loads(str(row["payload_json"])))
                    if expected_version != current.version:
                        raise ProfileConflict(
                            f"The profile was changed by {current.updated_by or 'someone'} "
                            f"(now version {current.version}). Reload and apply your edits again."
                        )
                    data = dict(raw)
                    data.update(
                        business_id=current.business_id,
                        version=current.version + 1,
                        updated_at=_now(),
                        updated_by=actor,
                    )
                    profile = BusinessProfile.from_raw(data)
                    payload = json.dumps(data, ensure_ascii=False)
                    conn.execute(
                        "INSERT INTO business_profile_version "
                        "(version, payload_json, saved_by, saved_at) VALUES (?, ?, ?, ?)",
                        (profile.version, payload, actor, profile.updated_at),
                    )
                    conn.execute(
                        "DELETE FROM business_profile_version WHERE version NOT IN ("
                        "SELECT version FROM business_profile_version "
                        "ORDER BY version DESC LIMIT ?)",
                        (HISTORY_KEEP,),
                    )
                self._profile = profile
                self._raw = data
                self._cached_version = profile.version
                return profile

            current = self._read()
            if expected_version != current.version:
                raise ProfileConflict(
                    f"The profile was changed by {current.updated_by or 'someone'} "
                    f"(now version {current.version}). Reload and apply your edits again."
                )
            data = dict(raw)
            data.update(
                business_id=current.business_id,
                version=current.version + 1,
                updated_at=_now(),
                updated_by=actor,
            )
            profile = BusinessProfile.from_raw(data)
            text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
            self._history.mkdir(exist_ok=True)
            previous = self._history / f"v{current.version}.json"
            if not previous.exists():
                self._write(previous, json.dumps(self._raw, ensure_ascii=False, indent=2) + "\n")
            self._write(self._history / f"v{profile.version}.json", text)
            self._write(self._path, text)
            self._prune()
            self._stamp = None
            self._read()
            return profile

    def history(self) -> list[dict[str, Any]]:
        if self._db is not None:
            with self._db.read() as conn:
                rows = conn.execute(
                    "SELECT version, saved_at, saved_by FROM business_profile_version "
                    "ORDER BY version DESC"
                ).fetchall()
            return [
                {
                    "version": int(r["version"]),
                    "updated_at": str(r["saved_at"]),
                    "updated_by": str(r["saved_by"]),
                }
                for r in rows
            ]

        out = []
        for path in self._history.glob("v*.json") if self._history.exists() else []:
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                continue
            out.append(
                {
                    "version": data.get("version"),
                    "updated_at": data.get("updated_at", ""),
                    "updated_by": data.get("updated_by", ""),
                }
            )
        return sorted(out, key=lambda h: h["version"] or 0, reverse=True)

    def restore(self, version: int, expected_version: int, actor: str) -> BusinessProfile:
        """Saves an old version's content as a new version, so nothing is lost."""
        if self._db is not None:
            with self._db.transaction() as conn:
                row = conn.execute(
                    "SELECT payload_json FROM business_profile_version WHERE version = ?",
                    (version,),
                ).fetchone()
            if row is None:
                raise LookupError(f"Version {version} is not in the history")
            return self.save(json.loads(str(row["payload_json"])), expected_version, actor)

        path = self._history / f"v{version}.json"
        if not path.is_file():
            raise LookupError(f"Version {version} is not in the history")
        return self.save(json.loads(path.read_text(encoding="utf-8")), expected_version, actor)

    @staticmethod
    def _write(path: Path, text: str) -> None:
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(text, encoding="utf-8")
        os.replace(tmp, path)

    def _prune(self) -> None:
        files = sorted(
            self._history.glob("v*.json"),
            key=lambda p: int(p.stem[1:]) if p.stem[1:].isdigit() else 0,
        )
        for old in files[:-HISTORY_KEEP]:
            old.unlink(missing_ok=True)
