import pytest
from pydantic import SecretStr, ValidationError

from salesagent.config import Settings


def make(**kwargs: object) -> Settings:
    return Settings(_env_file=None, **kwargs)  # type: ignore[arg-type]


def test_defaults_are_safe() -> None:
    s = make()
    assert s.env == "local"
    assert s.outbound_enabled is False
    assert s.simulator_enabled is False
    assert s.default_timezone == "Asia/Kolkata"


def test_simulator_requires_secret() -> None:
    with pytest.raises(ValidationError, match="WEBHOOK_SECRET"):
        make(simulator_enabled=True)


def test_simulator_rejected_in_production() -> None:
    with pytest.raises(ValidationError, match="production"):
        make(env="production", simulator_enabled=True, simulator_webhook_secret=SecretStr("x"))


def test_invalid_timezone_fails_fast() -> None:
    with pytest.raises(ValidationError):
        make(default_timezone="Not/AZone")


def test_channel_outbound_needs_global_and_channel_flag() -> None:
    assert make(outbound_enabled=True, channel_flags={"whatsapp": True}).channel_outbound_allowed(
        "whatsapp"
    )
    assert not make(
        outbound_enabled=False, channel_flags={"whatsapp": True}
    ).channel_outbound_allowed("whatsapp")
    assert not make(outbound_enabled=True, channel_flags={}).channel_outbound_allowed("whatsapp")


def test_secret_is_not_exposed_in_repr() -> None:
    s = make(simulator_enabled=True, simulator_webhook_secret=SecretStr("topsecret"))
    assert "topsecret" not in repr(s)
