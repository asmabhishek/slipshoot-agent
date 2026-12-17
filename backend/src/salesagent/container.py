"""Objects the API layer needs, built once by the composition root."""

from __future__ import annotations

from dataclasses import dataclass

from salesagent.config import Settings
from salesagent.conversation_flow import ConversationFlow
from salesagent.persistence import Database


@dataclass
class Container:
    settings: Settings
    db: Database
    flow: ConversationFlow
