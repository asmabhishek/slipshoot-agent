"""Typed, validated settings (FND-ENG-7). Fails fast at startup; no secrets live in the repo."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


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

    simulator_enabled: bool = False
    simulator_webhook_secret: SecretStr | None = None

    outbound_enabled: bool = False
    channel_flags: dict[str, bool] = {}

    llm_provider: Literal["fake", "azure_foundry"] = "fake"

    @field_validator("default_timezone")
    @classmethod
    def _valid_timezone(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (KeyError, ValueError) as exc:
            raise ValueError(f"Unknown time zone: {value}") from exc
        return value

    @model_validator(mode="after")
    def _check_simulator(self) -> Settings:
        if self.simulator_enabled and self.env == "production":
            raise ValueError("The WhatsApp simulator cannot be enabled in production")
        if self.simulator_enabled:
            secret = self.simulator_webhook_secret
            if secret is None or not secret.get_secret_value():
                raise ValueError(
                    "SALESAGENT_SIMULATOR_WEBHOOK_SECRET is required when the simulator is enabled"
                )
        return self

    def channel_outbound_allowed(self, channel: str) -> bool:
        """Static flag check only. The policy engine still decides every action."""
        return self.outbound_enabled and self.channel_flags.get(channel, False)


@lru_cache
def get_settings() -> Settings:
    return Settings()
