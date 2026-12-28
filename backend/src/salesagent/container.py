"""Objects the API layer needs, built once by the composition root."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime

from salesagent.config import Settings
from salesagent.conversation_flow import ConversationFlow
from salesagent.knowledge import Catalogue, ProfileStore
from salesagent.persistence import Database
from salesagent.staff_accounts import LoginKey, SessionPolicy
from salesagent.voice_agent import VoicePublisher


@dataclass
class Container:
    settings: Settings
    db: Database
    flow: ConversationFlow
    catalogue: Catalogue
    profiles: ProfileStore
    voice_agent: VoicePublisher
    clock: Callable[[], datetime]
    login_key: LoginKey
    session_policy: SessionPolicy
