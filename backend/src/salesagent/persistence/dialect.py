"""SQLite-to-PostgreSQL dialect translation helpers.

Domain modules author portable SQLite-compatible SQL with ``?`` placeholders so local dev and unit
tests run on in-memory SQLite with zero external dependencies. When connected to PostgreSQL, these
helpers translate parameter placeholders, DDL, and SQLite-specific idioms deterministically.
"""

from __future__ import annotations

import re

POSTGRES_PREFIXES = ("postgresql://", "postgres://")

# Defines SQLite's ``julianday(text)`` in PostgreSQL so ISO-8601 timestamp analytics queries run
# identically across both engines.
POSTGRES_COMPAT_SQL = (
    "CREATE OR REPLACE FUNCTION julianday(text) RETURNS double precision "
    "LANGUAGE SQL IMMUTABLE STRICT AS $$ "
    "SELECT EXTRACT(EPOCH FROM ($1)::timestamptz) / 86400.0 + 2440587.5; "
    "$$;"
)

_AUTOINCREMENT_RE = re.compile(
    r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b",
    re.IGNORECASE,
)
_INSERT_OR_IGNORE_RE = re.compile(
    r"^\s*INSERT\s+OR\s+IGNORE\s+INTO\b",
    re.IGNORECASE,
)
_INSERT_TABLE_RE = re.compile(
    r"^\s*INSERT\s+(?:OR\s+IGNORE\s+)?INTO\s+(?:[\w\"`]+\.)?[\"`]?([A-Za-z_][A-Za-z0-9_]*)[\"`]?",
    re.IGNORECASE,
)
_RETURNING_RE = re.compile(r"\bRETURNING\b", re.IGNORECASE)
_ON_CONFLICT_RE = re.compile(r"\bON\s+CONFLICT\b", re.IGNORECASE)
_PRAGMA_RE = re.compile(r"^\s*PRAGMA\b", re.IGNORECASE)
_DROP_TABLE_RE = re.compile(
    r"^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?P<table>[A-Za-z_][A-Za-z0-9_]*)\s*;?\s*$",
    re.IGNORECASE,
)
_ABORT_TRIGGER_RE = re.compile(
    r"^\s*CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?(?P<name>[A-Za-z_][A-Za-z0-9_]*)\s+"
    r"(?P<timing>BEFORE|AFTER)\s+(?P<event>INSERT|UPDATE|DELETE)\s+ON\s+"
    r"(?P<table>[A-Za-z_][A-Za-z0-9_]*)\s+"
    r"BEGIN\s+SELECT\s+RAISE\s*\(\s*ABORT\s*,\s*'(?P<msg>(?:[^']|'')*)'\s*\)\s*;\s*END\s*;?\s*$",
    re.IGNORECASE | re.DOTALL,
)


def is_postgres_url(url: str) -> bool:
    return url.startswith(POSTGRES_PREFIXES)


def extract_insert_table(sql: str) -> str | None:
    """Returns the target table name for an INSERT statement, or None for other SQL."""
    match = _INSERT_TABLE_RE.match(sql)
    return match.group(1).lower() if match else None


def translate_params(sql: str) -> str:
    """Converts ``?`` placeholders outside string literals/comments to ``%s`` and escapes ``%``."""
    out: list[str] = []
    i = 0
    n = len(sql)
    in_single = False
    in_line_comment = False

    while i < n:
        ch = sql[i]
        if in_line_comment:
            out.append("%%" if ch == "%" else ch)
            if ch == "\n":
                in_line_comment = False
            i += 1
            continue

        if in_single:
            if ch == "'":
                out.append("'")
                if i + 1 < n and sql[i + 1] == "'":
                    out.append("'")
                    i += 2
                    continue
                in_single = False
                i += 1
                continue
            out.append("%%" if ch == "%" else ch)
            i += 1
            continue

        if ch == "-" and i + 1 < n and sql[i + 1] == "-":
            in_line_comment = True
            out.append("--")
            i += 2
            continue

        if ch == "'":
            in_single = True
            out.append("'")
            i += 1
            continue

        if ch == "?":
            out.append("%s")
        elif ch == "%":
            out.append("%%")
        else:
            out.append(ch)
        i += 1

    return "".join(out)


def translate_dml(sql: str, *, returning_id: bool = False) -> str:
    """Translates a single DML statement from SQLite syntax to PostgreSQL syntax."""
    body = sql.rstrip()
    has_semicolon = body.endswith(";")
    if has_semicolon:
        body = body[:-1].rstrip()

    if _INSERT_OR_IGNORE_RE.match(body):
        body = _INSERT_OR_IGNORE_RE.sub("INSERT INTO", body, count=1)
        if not _ON_CONFLICT_RE.search(body):
            body = f"{body} ON CONFLICT DO NOTHING"

    if returning_id and extract_insert_table(body) and not _RETURNING_RE.search(body):
        body = f"{body} RETURNING id"

    translated = translate_params(body)
    return f"{translated};" if has_semicolon else translated


def translate_ddl(statement: str) -> list[str]:
    """Translates a single DDL/migration statement into one or more PostgreSQL statements."""
    stripped = statement.strip()
    if not stripped or _PRAGMA_RE.match(stripped):
        return []

    trigger = _ABORT_TRIGGER_RE.match(stripped)
    if trigger:
        name = trigger.group("name")
        timing = trigger.group("timing").upper()
        event = trigger.group("event").upper()
        table = trigger.group("table")
        msg = trigger.group("msg")
        fn = f"{name}_fn"
        return [
            f"CREATE OR REPLACE FUNCTION {fn}() RETURNS trigger LANGUAGE plpgsql AS $$ "
            f"BEGIN RAISE EXCEPTION '{msg}'; END; $$;",
            f"DROP TRIGGER IF EXISTS {name} ON {table};",
            f"CREATE TRIGGER {name} {timing} {event} ON {table} "
            f"FOR EACH ROW EXECUTE FUNCTION {fn}();",
        ]

    drop_table = _DROP_TABLE_RE.match(stripped)
    if drop_table:
        body = stripped.rstrip().rstrip(";").rstrip()
        return [f"{body} CASCADE;"]

    converted = _AUTOINCREMENT_RE.sub(
        "INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY",
        stripped,
    )
    if _INSERT_OR_IGNORE_RE.match(converted):
        converted = translate_dml(converted)
    return [converted]
