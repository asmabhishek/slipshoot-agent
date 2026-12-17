from __future__ import annotations

from dataclasses import dataclass

import httpx

from salesagent.config import Settings
from salesagent.llm_gateway.azure import AzureFoundryGateway, AzureOpenAiClient, AzureVoiceGateway
from salesagent.llm_gateway.contract import LlmGateway
from salesagent.llm_gateway.fake import FakeLlmGateway
from salesagent.llm_gateway.voice import VoiceGateway


@dataclass
class Gateways:
    text: LlmGateway
    voice: VoiceGateway | None = None
    http_client: httpx.Client | None = None

    def close(self) -> None:
        if self.http_client:
            self.http_client.close()


def build_gateways(settings: Settings) -> Gateways:
    """Chooses the model provider from settings. Settings validation has already checked them."""
    if settings.llm_provider == "fake":
        return Gateways(FakeLlmGateway())
    key = settings.azure_openai_api_key
    if key is None:
        raise RuntimeError("SALESAGENT_AZURE_OPENAI_API_KEY is required")
    http_client = httpx.Client(timeout=settings.azure_openai_timeout_seconds)
    client = AzureOpenAiClient(
        settings.azure_openai_endpoint,
        key.get_secret_value().strip(),
        http_client,
        settings.azure_openai_audio_api_version,
    )
    text = AzureFoundryGateway(
        client,
        settings.azure_openai_chat_deployment.strip(),
        settings.azure_openai_max_completion_tokens,
        settings.azure_openai_reasoning_effort,
    )
    voice = AzureVoiceGateway(
        client,
        settings.azure_openai_transcribe_deployment.strip(),
        settings.azure_openai_speech_deployment.strip(),
        settings.azure_openai_speech_voice,
    )
    return Gateways(text, voice, http_client)
