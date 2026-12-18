from __future__ import annotations

from collections.abc import Callable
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


_COGNITIVE_SERVICES_SCOPE = "https://cognitiveservices.azure.com/.default"


def _entra_token_provider() -> Callable[[], str]:
    """Bearer tokens for Azure OpenAI from the environment's Azure identity, refreshed as needed."""
    try:
        from azure.identity import DefaultAzureCredential, get_bearer_token_provider
    except ImportError as exc:
        raise RuntimeError(
            "SALESAGENT_AZURE_OPENAI_AUTH=entra needs azure-identity: "
            'pip install -e ".[azure]" (run scripts\\setup.ps1)'
        ) from exc
    return get_bearer_token_provider(DefaultAzureCredential(), _COGNITIVE_SERVICES_SCOPE)


def build_gateways(settings: Settings) -> Gateways:
    """Chooses the model provider from settings. Settings validation has already checked them."""
    if settings.llm_provider == "fake":
        return Gateways(FakeLlmGateway())
    api_key: str | None = None
    token_provider: Callable[[], str] | None = None
    if settings.azure_openai_auth == "entra":
        token_provider = _entra_token_provider()
    else:
        key = settings.azure_openai_api_key
        if key is None:
            raise RuntimeError("SALESAGENT_AZURE_OPENAI_API_KEY is required")
        api_key = key.get_secret_value().strip()
    http_client = httpx.Client(timeout=settings.azure_openai_timeout_seconds)
    client = AzureOpenAiClient(
        settings.azure_openai_endpoint,
        api_key,
        http_client,
        settings.azure_openai_audio_api_version,
        token_provider,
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
