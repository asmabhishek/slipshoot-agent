from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Literal, NotRequired, TypedDict, cast

from salesagent.llm_gateway import Field, Language
from salesagent.persistence import DbConnection

SCHEMA = """
CREATE TABLE IF NOT EXISTS agent_state (
    conversation_id INTEGER PRIMARY KEY,
    step TEXT NOT NULL,
    language TEXT,
    pending TEXT,
    focus_product_id TEXT,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_run (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversation_id INTEGER NOT NULL,
    intent TEXT NOT NULL,
    step_before TEXT NOT NULL,
    step_after TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tool_call (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES agent_run (id),
    name TEXT NOT NULL,
    arguments TEXT NOT NULL,
    ok INTEGER NOT NULL,
    result TEXT NOT NULL,
    created_at TEXT NOT NULL
);
"""

Step = Literal[
    "new",
    "browsing",
    "collecting_name",
    "collecting_address",
    "awaiting_confirmation",
    "review",
    "ordered",
    "handover",
]


class ProductOptions(TypedDict):
    kind: Literal["product"]
    options: list[str]
    mode: Literal["info", "add"]
    quantity: NotRequired[int | None]


class VariantOptions(TypedDict):
    kind: Literal["variant"]
    product_id: str
    options: list[str]
    quantity: int | None
    remaining: NotRequired[list[str]]


NumberedOptions = ProductOptions | VariantOptions


@dataclass
class AgentState:
    conversation_id: int
    step: Step = "new"
    language: Language | None = None
    pending: NumberedOptions | None = None
    focus_product_id: str | None = None
    destination: str | None = None
    deadline: str | None = None
    offered_help: bool = False
    awaiting_surname: bool = False
    correcting: Field | None = None

    @property
    def is_new(self) -> bool:
        return self.step == "new"


def load_state(conn: DbConnection, conversation_id: int) -> AgentState:
    row = conn.execute(
        "SELECT * FROM agent_state WHERE conversation_id = ?", (conversation_id,)
    ).fetchone()
    if row is None:
        return AgentState(conversation_id)
    pending = json.loads(row["pending"]) if row["pending"] else {}
    # Older rows contain just a product/variant choice, without checkout context.
    context = pending.pop("checkout", {})
    return AgentState(
        conversation_id,
        row["step"],
        row["language"],
        cast(NumberedOptions, pending) if pending else None,
        row["focus_product_id"],
        **context,
    )


def save_state(conn: DbConnection, state: AgentState) -> None:
    pending = dict(state.pending or {})
    context = {
        "destination": state.destination,
        "deadline": state.deadline,
        "offered_help": state.offered_help,
        "awaiting_surname": state.awaiting_surname,
        "correcting": state.correcting,
    }
    if any(context.values()):
        pending["checkout"] = context
    conn.execute(
        "INSERT INTO agent_state (conversation_id, step, language, pending, focus_product_id, "
        "updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (conversation_id) DO UPDATE SET "
        "step = excluded.step, language = excluded.language, pending = excluded.pending, "
        "focus_product_id = excluded.focus_product_id, updated_at = excluded.updated_at",
        (
            state.conversation_id,
            state.step,
            state.language,
            json.dumps(pending) if pending else None,
            state.focus_product_id,
            datetime.now(UTC).isoformat(),
        ),
    )


def start_run(conn: DbConnection, conversation_id: int, intent: str, step_before: str) -> int:
    cursor = conn.execute(
        "INSERT INTO agent_run (conversation_id, intent, step_before, step_after, created_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (conversation_id, intent, step_before, step_before, datetime.now(UTC).isoformat()),
    )
    return int(cursor.lastrowid or 0)


def finish_run(conn: DbConnection, run_id: int, step_after: str) -> None:
    conn.execute("UPDATE agent_run SET step_after = ? WHERE id = ?", (step_after, run_id))
