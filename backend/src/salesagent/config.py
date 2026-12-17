"""Typed, validated settings (FND-ENG-7). Fails fast at startup; no secrets live in the repo."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
AZURE_OPENAI_HOST_SUFFIXES = (".openai.azure.com", ".services.ai.azure.com")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SALESAGENT_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: Literal["local", "staging", "production"] = "local"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    database_url: str = "sqlite:///./data/salesagent.db"
    default_timezone: str = "Asia/Kolkata"
    catalogue_path: Path = (
        Path(__file__).resolve().parents[2] / "catalogue" / "decor_catalogue.json"
    )

    simulator_enabled: bool = False
    simulator_webhook_secret: SecretStr | None = None
    simulator_verify_token: SecretStr | None = None
    simulator_access_token: SecretStr | None = None
    simulator_base_url: str = "http://127.0.0.1:4174"
    simulator_phone_number_id: str = "100000000000002"

    worker_enabled: bool = True
    worker_poll_seconds: float = 0.5

    outbound_enabled: bool = False
    channel_flags: dict[str, bool] = {}

    llm_provider: Literal["fake", "azure_foundry"] = "fake"

    # Azure OpenAI (Microsoft Foundry). Used when llm_provider is azure_foundry.
    azure_openai_endpoint: str = ""
    azure_openai_api_key: SecretStr | None = None
    azure_openai_chat_deployment: str = ""
    azure_openai_transcribe_deployment: str = ""
    azure_openai_speech_deployment: str = ""
    azure_openai_speech_voice: str = "alloy"
    azure_openai_audio_api_version: str = "2025-04-01-preview"
    azure_openai_max_completion_tokens: int = Field(default=2000, ge=200, le=16000)
    azure_openai_reasoning_effort: (
        Literal["none", "minimal", "low", "medium", "high", "xhigh"] | None
    ) = None
    azure_openai_timeout_seconds: float = Field(default=60.0, gt=0, le=300)

    @field_validator("default_timezone")
    @classmethod
    def _valid_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (KeyError, ValueError) as exc:
            raise ValueError(f"Unknown time zone: {value}") from exc
        return value

    @model_validator(mode="after")
    def _check_azure_openai(self) -> Settings:
        if self.llm_provider != "azure_foundry":
            return self
        key = self.azure_openai_api_key
        if key is None or not key.get_secret_value().strip():
            raise ValueError(
                "SALESAGENT_AZURE_OPENAI_API_KEY is required when "
                "SALESAGENT_LLM_PROVIDER=azure_foundry"
            )
        if not self.azure_openai_chat_deployment.strip():
            raise ValueError("SALESAGENT_AZURE_OPENAI_CHAT_DEPLOYMENT is required")
        # The key is sent to this host, so only Azure OpenAI endpoints over HTTPS are accepted.
        endpoint = urlparse(self.azure_openai_endpoint)
        host = endpoint.hostname or ""
        if endpoint.scheme != "https" or not host.endswith(AZURE_OPENAI_HOST_SUFFIXES):
            raise ValueError(
                "SALESAGENT_AZURE_OPENAI_ENDPOINT must be an https URL such as "
                "https://<resource>.openai.azure.com/"
            )
        return self

    @model_validator(mode="after")
    def _check_simulator(self) -> Settings:
        if self.simulator_enabled and self.env == "production":
            raise ValueError("The WhatsApp simulator cannot be enabled in production")
        if self.simulator_enabled:
            for name in ("webhook_secret", "verify_token", "access_token"):
                value: SecretStr | None = getattr(self, f"simulator_{name}")
                if value is None or not value.get_secret_value():
                    raise ValueError(
                        f"SALESAGENT_SIMULATOR_{name.upper()} is required "
                        "when the simulator is enabled"
                    )
            if urlparse(self.simulator_base_url).hostname not in LOOPBACK_HOSTS:
                raise ValueError("SALESAGENT_SIMULATOR_BASE_URL must point to a loopback address")
        return self

    def channel_outbound_allowed(self, channel: str) -> bool:
        """Static flag check only. The policy engine still decides every action."""
        return self.outbound_enabled and self.channel_flags.get(channel, False)


@lru_cache
def get_settings() -> Settings:
    return Settings()
