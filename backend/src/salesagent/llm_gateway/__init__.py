"""Provider-neutral LLM gateway: fake provider first, Azure AI Foundry later (FND-AI-1).

Text understanding and voice (speech to text, text to speech) are separate contracts. Providers:
``fake`` (rule-based, offline) and ``azure_foundry`` (Azure OpenAI).
"""

from salesagent.llm_gateway.azure import AzureFoundryGateway, AzureOpenAiClient, AzureVoiceGateway
from salesagent.llm_gateway.contract import (
    Field,
    Intent,
    Language,
    LlmGateway,
    Speaker,
    Topic,
    Understanding,
    UnderstandRequest,
)
from salesagent.llm_gateway.errors import LlmError, LlmUnavailable
from salesagent.llm_gateway.factory import Gateways, build_gateways
from salesagent.llm_gateway.fake import FakeLlmGateway, is_plain_confirmation
from salesagent.llm_gateway.voice import SpokenAudio, VoiceGateway, spoken_text

__all__ = [
    "AzureFoundryGateway",
    "AzureOpenAiClient",
    "AzureVoiceGateway",
    "FakeLlmGateway",
    "Field",
    "Gateways",
    "Intent",
    "Language",
    "LlmError",
    "LlmGateway",
    "LlmUnavailable",
    "Speaker",
    "SpokenAudio",
    "Topic",
    "UnderstandRequest",
    "Understanding",
    "VoiceGateway",
    "build_gateways",
    "is_plain_confirmation",
    "spoken_text",
]
