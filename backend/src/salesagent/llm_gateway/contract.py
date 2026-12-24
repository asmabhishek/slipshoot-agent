"""Provider-neutral contract for understanding a customer message.

The model only extracts structured meaning. It never writes the reply and never performs side
effects: the agent runtime owns tools, state and the wording of answers (FR-AGT-4).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal, Protocol

Language = Literal["en", "hi", "hinglish"]
Intent = Literal[
    "greeting",
    "browse",
    "product_info",
    "add_item",
    "remove_item",
    "view_cart",
    "confirm",
    "decline",
    "provide_details",
    "change_details",
    "policy",
    "human",
    "cancel",
    "thanks",
    "opt_out",
    "opt_in",
    "other",
]
Topic = Literal["delivery", "returns", "payment"]
Field = Literal["name", "address"]
Speaker = Literal["customer", "agent", "salesperson"]


@dataclass(frozen=True)
class UnderstandRequest:
    text: str
    expecting: Field | None = None
    previous_language: Language | None = None
    has_numbered_options: bool = False
    # The turns just before this message, oldest first, so a reply such as "yes, 25 of those" or
    # "the one Riya suggested" can be read in context. Only the new message is classified.
    history: tuple[tuple[Speaker, str], ...] = ()


@dataclass(frozen=True)
class Understanding:
    intent: Intent
    language: Language | None = None
    quantity: int | None = None
    topic: Topic | None = None
    field: Field | None = None
    name: str | None = None
    address: str | None = None
    pincode: str | None = None
    bare_number: int | None = None
    option_numbers: tuple[int, ...] = ()
    destination: str | None = None
    deadline: str | None = None
    surname: str | None = None


class LlmGateway(Protocol):
    def understand(self, request: UnderstandRequest) -> Understanding: ...
