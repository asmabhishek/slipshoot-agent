"""Typed, validated settings (FND-ENG-7). Fails fast at startup; no secrets live in the repo."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

from cryptography import x509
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
    # "password" uses credentials in database_url (or local SQLite); "entra" acquires a fresh
    # Microsoft Entra access token for Azure Database for PostgreSQL Flexible Server.
    database_auth: Literal["password", "entra"] = "password"
    # Microsoft Entra ID settings, used only to verify the Foundry agent's managed identity on
    # /internal/agent/* (staff sign in with built-in accounts, PROD-07).
    entra_tenant_id: str = ""
    entra_audience: str = ""
    entra_issuer: str = ""
    # Managed Identity object IDs (oid claims) allowed to call /internal/agent/* in non-local envs.
    internal_agent_allowed_principal_ids: list[str] = []
    # RSA private key (PEM) that decrypts sign-in envelopes. Keep it in Key Vault; when blank an
    # in-memory key is generated, which only works with a single replica.
    login_private_key: SecretStr | None = None
    # The first admin, created only while no staff account exists; must change the password.
    bootstrap_admin_username: str = ""
    bootstrap_admin_password: SecretStr | None = None
    session_idle_minutes: int = Field(default=60, ge=5, le=480)
    session_absolute_hours: int = Field(default=12, ge=1, le=24)
    cors_allowed_origins: list[str] = []
    default_timezone: str = "Asia/Kolkata"
    catalogue_path: Path = (
        Path(__file__).resolve().parents[2] / "catalogue" / "decor_catalogue.json"
    )
    # Who the agent speaks for and how; edited from the portal's Business profile page.
    business_profile_path: Path = (
        Path(__file__).resolve().parents[2] / "catalogue" / "business_profile.json"
    )

    # The Foundry project that hosts the voice agent. Blank turns voice-agent publishing off.
    foundry_project_endpoint: str = ""
    # Saving the profile publishes a new version of this voice agent. Only agents this app
    # created are ever updated (see voice_agent.py).
    voice_agent_name: str = Field(default="griha-sajja-voice", pattern=r"^[a-z0-9][a-z0-9-]{2,62}$")
    voice_agent_model: str = "gpt-realtime-2.1"
    voice_agent_voice: str = "en-US-Emma:DragonHDOmniLatestNeural"
    voice_agent_auth: Literal["entra", "azure_cli"] = "entra"

    simulator_enabled: bool = False
    simulator_webhook_secret: SecretStr | None = None
    simulator_verify_token: SecretStr | None = None
    simulator_access_token: SecretStr | None = None
    simulator_base_url: str = "http://127.0.0.1:4174"
    simulator_phone_number_id: str = "100000000000002"
    # The company's own WhatsApp numbers (FR-CAP-9); events for any other number are dropped.
    # Empty means just the number the agent replies from (simulator_phone_number_id).
    whatsapp_owned_phone_number_ids: list[str] = []
    # Optional: also require the WhatsApp Business Account id (entry[].id) to be one of these.
    whatsapp_owned_waba_ids: list[str] = []
    # Mutual TLS on the WhatsApp webhook (FR-CAP-10). "required" checks the client certificate
    # Azure Container Apps ingress forwards; "off" only for local development.
    webhook_mtls: Literal["off", "required"] = "off"
    # PEM of the CA that signs Meta's webhook client certificate (meta-outbound-api-ca-*.pem).
    webhook_mtls_ca_pem: SecretStr | None = None
    webhook_mtls_common_name: str = "client.webhooks.fbclientcerts.com"

    worker_enabled: bool = True
    worker_poll_seconds: float = 0.5

    outbound_enabled: bool = False
    channel_flags: dict[str, bool] = {}

    # Follow-ups are proactive contact, so they stay off until explicitly enabled (FR-CON-3).
    followup_enabled: bool = False
    # Minutes after the customer's last message. Defaults follow OQ-B06: a same-day check, then a
    # few attempts over about a week. Business inputs, not code (FR-FU-7).
    followup_delays_minutes: list[int] = [120, 2880, 7200, 10080]
    # Entries found this late (for example after an outage) are skipped, not sent in a burst.
    followup_max_late_minutes: int = Field(default=360, ge=1)
    followup_max_per_minute: int = Field(default=30, ge=1)
    # A customer who asked for a person gets holding replies this long before the agent sells again.
    handover_wait_minutes: int = Field(default=15, ge=1, le=240)
    # An available salesperson who owns a chat has this long to answer before the agent steps in.
    staff_idle_minutes: int = Field(default=15, ge=1, le=240)
    contact_hours_start: int = Field(default=9, ge=0, le=23)
    contact_hours_end: int = Field(default=21, ge=1, le=24)
    contact_max_followups_per_day: int = Field(default=1, ge=1)
    # The named person who approved the contact rules. Follow-ups stay disabled while blank
    # (FR-CON-3: a rule that is missing or unapproved keeps the activity off).
    contact_rules_approved_by: str = ""
    templates_path: Path = Path(__file__).resolve().parents[2] / "catalogue" / "templates.json"

    llm_provider: Literal["fake", "azure_foundry"] = "fake"

    # Azure OpenAI (Microsoft Foundry). Used when llm_provider is azure_foundry.
    azure_openai_endpoint: str = ""
    # "entra" signs in with the environment's Azure identity (managed identity in Azure, your
    # `az login` locally), so no key has to be stored anywhere.
    # "azure_cli" selects only the signed-in CLI user when multiple identities are available.
    azure_openai_auth: Literal["api_key", "entra", "azure_cli"] = "api_key"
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
    def _check_followups(self) -> Settings:
        delays = self.followup_delays_minutes
        if len(delays) > 5 or any(d < 1 for d in delays) or delays != sorted(set(delays)):
            raise ValueError(
                "SALESAGENT_FOLLOWUP_DELAYS_MINUTES must be 5 or fewer increasing positive minutes"
            )
        if self.contact_hours_start >= self.contact_hours_end:
            raise ValueError("SALESAGENT_CONTACT_HOURS_START must be before ..._END")
        return self

    @model_validator(mode="after")
    def _check_azure_openai(self) -> Settings:
        if self.llm_provider != "azure_foundry":
            return self
        key = self.azure_openai_api_key
        if self.azure_openai_auth == "api_key" and (
            key is None or not key.get_secret_value().strip()
        ):
            raise ValueError(
                "SALESAGENT_AZURE_OPENAI_API_KEY is required when "
                "SALESAGENT_LLM_PROVIDER=azure_foundry and SALESAGENT_AZURE_OPENAI_AUTH=api_key"
            )
        if not self.azure_openai_chat_deployment.strip():
            raise ValueError("SALESAGENT_AZURE_OPENAI_CHAT_DEPLOYMENT is required")
        # The key or token is sent to this host, so only Azure OpenAI endpoints over HTTPS are
        # accepted.
        endpoint = urlparse(self.azure_openai_endpoint)
        host = endpoint.hostname or ""
        if endpoint.scheme != "https" or not host.endswith(AZURE_OPENAI_HOST_SUFFIXES):
            raise ValueError(
                "SALESAGENT_AZURE_OPENAI_ENDPOINT must be an https URL such as "
                "https://<resource>.openai.azure.com/"
            )
        return self

    @model_validator(mode="after")
    def _check_foundry_project(self) -> Settings:
        if not self.foundry_project_endpoint:
            return self
        endpoint = urlparse(self.foundry_project_endpoint)
        if (
            endpoint.scheme != "https"
            or not (endpoint.hostname or "").endswith(".services.ai.azure.com")
            or not endpoint.path.startswith("/api/projects/")
        ):
            raise ValueError(
                "SALESAGENT_FOUNDRY_PROJECT_ENDPOINT must look like "
                "https://<resource>.services.ai.azure.com/api/projects/<project>"
            )
        return self

    @model_validator(mode="after")
    def _check_auth(self) -> Settings:
        if bool(self.bootstrap_admin_username.strip()) != bool(
            self.bootstrap_admin_password and self.bootstrap_admin_password.get_secret_value()
        ):
            raise ValueError(
                "Set both SALESAGENT_BOOTSTRAP_ADMIN_USERNAME and ..._PASSWORD, or neither"
            )
        if bool(self.entra_tenant_id.strip()) != bool(self.entra_audience.strip()):
            raise ValueError("Set both SALESAGENT_ENTRA_TENANT_ID and ..._AUDIENCE, or neither")
        return self

    @model_validator(mode="after")
    def _check_webhook_mtls(self) -> Settings:
        if self.env == "production" and self.webhook_mtls != "required":
            raise ValueError("SALESAGENT_WEBHOOK_MTLS must be 'required' in production")
        pem = self.webhook_mtls_ca_pem.get_secret_value() if self.webhook_mtls_ca_pem else ""
        if self.webhook_mtls == "required":
            try:
                x509.load_pem_x509_certificates(pem.encode())
            except ValueError as exc:
                raise ValueError(
                    "SALESAGENT_WEBHOOK_MTLS_CA_PEM must hold the CA certificate (PEM) when "
                    "SALESAGENT_WEBHOOK_MTLS=required"
                ) from exc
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
