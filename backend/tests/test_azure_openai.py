"""Azure OpenAI text and voice integration, against a mocked HTTP transport."""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError

from conftest import ADMIN, LOCAL, make_settings
from salesagent import lead_core
from salesagent.agent_runtime import AgentRuntime
from salesagent.config import Settings
from salesagent.knowledge import Catalogue, ProfileStore
from salesagent.llm_gateway import (
    AzureFoundryGateway,
    AzureOpenAiClient,
    AzureVoiceGateway,
    FakeLlmGateway,
    Gateways,
    LlmError,
    LlmUnavailable,
    SpokenAudio,
    UnderstandRequest,
    build_gateways,
    spoken_text,
)
from salesagent.main import SCHEMAS, create_app
from salesagent.persistence import Database

ENDPOINT = "https://res.openai.azure.com/"
Handler = Callable[[httpx.Request], httpx.Response]


def make_client(handler: Handler) -> AzureOpenAiClient:
    http = httpx.Client(transport=httpx.MockTransport(handler))
    return AzureOpenAiClient(ENDPOINT, "test-key", http, "2025-04-01-preview")


def completion(**fields: Any) -> httpx.Response:
    base = dict.fromkeys(
        ("language", "quantity", "topic", "field", "name", "address", "pincode")
    ) | {"intent": "other"}
    content = json.dumps(base | fields)
    return httpx.Response(
        200, json={"choices": [{"finish_reason": "stop", "message": {"content": content}}]}
    )


def gateway(handler: Handler) -> AzureFoundryGateway:
    return AzureFoundryGateway(make_client(handler), "gpt-6-luna")


def test_text_request_follows_the_v1_chat_completions_contract() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return completion(intent="add_item", language="hinglish", quantity=2)

    result = gateway(handler).understand(UnderstandRequest("mujhe 2 vase chahiye"))

    request = seen[0]
    assert str(request.url) == "https://res.openai.azure.com/openai/v1/chat/completions"
    assert request.headers["api-key"] == "test-key"
    body = json.loads(request.content)
    assert body["model"] == "gpt-6-luna"
    assert body["max_completion_tokens"] == 2000
    assert "temperature" not in body and "reasoning_effort" not in body
    assert body["response_format"]["type"] == "json_schema"
    assert body["response_format"]["json_schema"]["strict"] is True
    assert (
        "confirm"
        not in body["response_format"]["json_schema"]["schema"]["properties"]["intent"]["enum"]
    )
    sent = json.loads(body["messages"][1]["content"])
    assert sent == {
        "customer_message": "mujhe 2 vase chahiye",
        "expecting": None,
        "previous_language": None,
        "recent_conversation": [],
    }
    assert (result.intent, result.language, result.quantity) == ("add_item", "hinglish", 2)


def test_reasoning_effort_is_sent_only_when_configured() -> None:
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return completion()

    AzureFoundryGateway(make_client(handler), "d", reasoning_effort="low").understand(
        UnderstandRequest("hello there")
    )
    assert bodies[0]["reasoning_effort"] == "low"


def test_the_model_is_told_what_this_business_sells() -> None:
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return completion()

    AzureFoundryGateway(make_client(handler), "d", offering="sarees").understand(
        UnderstandRequest("hello there")
    )
    system = bodies[0]["messages"][0]["content"]
    assert "a shop selling sarees" in system and "{offering}" not in system


def test_plain_yes_no_and_numbered_choices_never_reach_the_model() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise AssertionError("the model must not be called")

    gw = gateway(handler)
    assert gw.understand(UnderstandRequest("yes please")).intent == "confirm"
    assert gw.understand(UnderstandRequest("haan kar do")).intent == "confirm"
    assert gw.understand(UnderstandRequest("Yes please confirm my order")).intent == "confirm"
    assert gw.understand(UnderstandRequest("no")).intent == "decline"
    assert gw.understand(UnderstandRequest("2")).bare_number == 2
    choice = gw.understand(UnderstandRequest("I want 3 and 4", has_numbered_options=True))
    assert (choice.intent, choice.option_numbers, choice.quantity) == ("add_item", (3, 4), None)
    pin = gw.understand(UnderstandRequest("411001", expecting="address"))
    assert (pin.intent, pin.pincode) == ("provide_details", "411001")


def test_the_model_cannot_confirm_an_order() -> None:
    with pytest.raises(LlmError, match="unknown intent"):
        gateway(lambda _: completion(intent="confirm")).understand(UnderstandRequest("sure thing"))


def test_model_output_is_validated() -> None:
    result = gateway(
        lambda _: completion(
            intent="provide_details",
            name="Asha 2",
            address="Flat 4, MG Road, Pune 411001",
            pincode="12",
            quantity=500,
        )  # fmt: skip
    ).understand(UnderstandRequest("Flat 4, MG Road, Pune 411001", expecting="address"))
    assert result.name is None  # names do not contain digits
    assert result.pincode == "411001"  # bad model pincode replaced by the one in the text
    assert result.quantity is None  # outside 1..99
    empty = gateway(lambda _: completion(intent="provide_details")).understand(
        UnderstandRequest("hmm", expecting="name")
    )
    assert empty.intent == "other"  # claimed details but gave none


def test_delivery_slots_are_independent_and_details_must_come_from_this_message() -> None:
    mixed = gateway(lambda _: completion(
        intent="add_item", topic="delivery", destination="Surat", deadline="tomorrow", quantity=2
    )).understand(UnderstandRequest("I need 2 lamps in Surat tomorrow"))
    assert (mixed.intent, mixed.quantity, mixed.topic) == ("add_item", 2, "delivery")
    assert (mixed.destination, mixed.deadline) == ("Surat", "tomorrow")
    invented = gateway(lambda _: completion(
        intent="provide_details", name="Asha", address="14 Lake Road, Mysuru", pincode="570001"
    )).understand(UnderstandRequest("I was sending you my full name", expecting="address"))
    assert invented.intent == "other"
    assert not (invented.name or invented.address or invented.pincode)


def test_failures_are_classified_for_retry() -> None:
    def status(code: int) -> AzureFoundryGateway:
        return gateway(
            lambda _: httpx.Response(code, json={"error": {"code": "x", "message": "m"}})
        )

    request = UnderstandRequest("show me lamps")
    for retryable in (429, 503):
        with pytest.raises(LlmUnavailable):
            status(retryable).understand(request)
    with pytest.raises(LlmError) as denied:
        status(401).understand(request)
    assert not isinstance(denied.value, LlmUnavailable)
    assert "test-key" not in str(denied.value)

    def unreachable(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("boom")

    with pytest.raises(LlmUnavailable):
        gateway(unreachable).understand(request)
    truncated = httpx.Response(
        200, json={"choices": [{"finish_reason": "length", "message": {"content": ""}}]}
    )
    with pytest.raises(LlmError, match="tokens"):
        gateway(lambda _: truncated).understand(request)


def test_agent_runs_a_turn_on_the_azure_gateway(tmp_path: Path) -> None:
    db = Database(f"sqlite:///{tmp_path / 'a.db'}")
    db.migrate(SCHEMAS)
    settings = Settings(_env_file=None)  # type: ignore[call-arg]
    catalogue = Catalogue.load(settings.catalogue_path)
    profile = ProfileStore(settings.business_profile_path).current()
    agent = AgentRuntime(
        gateway(lambda _: completion(intent="add_item", language="en")), catalogue, lambda: profile
    )
    with db.transaction() as conn:
        lead, _ = lead_core.upsert_whatsapp_lead(conn, "919800000001", None, None)
    request_text = "I need a 4x6 rug"
    with db.transaction() as conn:
        request = agent.request_for(conn, 1, request_text)
    understanding = agent.interpret(request)  # model call happens with no transaction open
    with db.transaction() as conn:
        reply = agent.handle(
            conn, conversation_id=1, lead_id=lead.id, text=request_text, understanding=understanding
        )
    assert "Added 1 x Cotton Dhurrie Rug (4 x 6 ft)" in reply.text


def test_transcription_follows_the_documented_audio_contract() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"text": " I want a vase "})

    voice = AzureVoiceGateway(make_client(handler), "stt-deploy", "tts-deploy")
    assert voice.transcribe(b"RIFFdata", "call.wav", "audio/wav", "en") == "I want a vase"
    request = seen[0]
    assert str(request.url) == (
        "https://res.openai.azure.com/openai/deployments/stt-deploy/audio/transcriptions"
        "?api-version=2025-04-01-preview"
    )
    assert request.headers["api-key"] == "test-key"
    assert request.headers["content-type"].startswith("multipart/form-data")
    assert b'name="file"; filename="call.wav"' in request.content and b"RIFFdata" in request.content
    assert b'name="language"' in request.content


def test_speech_synthesis_follows_the_documented_audio_contract() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, content=b"ID3mp3bytes")

    audio = AzureVoiceGateway(make_client(handler), "stt", "tts-deploy", voice="nova").synthesize(
        "Hello"
    )
    assert audio == SpokenAudio(b"ID3mp3bytes", "audio/mpeg")
    assert str(seen[0].url).endswith(
        "/openai/deployments/tts-deploy/audio/speech?api-version=2025-04-01-preview"
    )
    assert json.loads(seen[0].content) == {
        "model": "tts-deploy", "input": "Hello", "voice": "nova", "response_format": "mp3",
    }  # fmt: skip


def test_a_missing_audio_deployment_is_a_clear_error() -> None:
    voice = AzureVoiceGateway(make_client(lambda _: httpx.Response(200)), "", "")
    with pytest.raises(LlmError, match="No Azure OpenAI deployment"):
        voice.synthesize("Hello")


def test_replies_are_reworded_for_speaking() -> None:
    chat = (
        "Which one do you mean? Reply with the number.\n"
        "1. Rattan Woven Pendant Lamp - ₹2,899 [DEC-LAMP-01]\n"
        "2. Brass Diya Table Lamp - ₹1,799 [DEC-LAMP-02]"
    )
    spoken = spoken_text(chat, "en")
    assert "Option 1: Rattan Woven Pendant Lamp - 2899 rupees." in spoken
    assert "DEC-" not in spoken and "₹" not in spoken and "\n" not in spoken
    assert "विकल्प 1:" in spoken_text("1. कुशन - ₹799", "hi")


class FakeVoice:
    def __init__(self, heard: str) -> None:
        self.heard = heard

    def transcribe(
        self, audio: bytes, filename: str, content_type: str, language: str | None = None
    ) -> str:
        assert audio == b"RIFFaudio" and content_type == "audio/wav"
        return self.heard

    def synthesize(self, text: str) -> SpokenAudio:
        self.said = text
        return SpokenAudio(b"ID3speech", "audio/mpeg")


def test_voice_turn_runs_the_same_agent_and_returns_speech(tmp_path: Path) -> None:
    voice = FakeVoice("I want a mirror")
    app = create_app(
        make_settings(tmp_path), adapters={}, gateways=Gateways(FakeLlmGateway(), voice)
    )
    with TestClient(app, base_url=LOCAL) as client:
        response = client.post(
            "/local/voice/turn", params={"phone": "919811112222"}, content=b"RIFFaudio",
            headers={"Content-Type": "audio/wav", **ADMIN},
        )  # fmt: skip
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["transcript"] == "I want a mirror"
        assert "Added 1 x Round Wooden-Frame Mirror" in body["reply_text"]
        assert "₹" not in body["spoken_text"] and "DEC-" not in body["spoken_text"]
        assert body["audio_content_type"] == "audio/mpeg"
        assert body["audio_base64"] == "SUQzc3BlZWNo"
        [thread] = client.get("/local/conversations").json()
        assert thread["phone"] == "******2222"
        history = client.get(f"/local/conversations/{thread['id']}").json()["messages"]
        assert [(m["direction"], m["status"]) for m in history] == [
            ("in", "received"),
            ("out", "spoken"),
        ]


def test_voice_turn_reports_when_voice_is_not_configured(tmp_path: Path) -> None:
    app = create_app(make_settings(tmp_path), adapters={})
    with TestClient(app, base_url=LOCAL) as client:
        response = client.post(
            "/local/voice/turn", params={"phone": "919811112222"}, content=b"x",
            headers={"Content-Type": "audio/wav", **ADMIN},
        )  # fmt: skip
    assert response.status_code == 501


def azure_settings(**overrides: Any) -> Settings:
    values: dict[str, Any] = {
        "llm_provider": "azure_foundry",
        "azure_openai_endpoint": "https://cog-example.openai.azure.com/",
        "azure_openai_api_key": SecretStr("k"),
        "azure_openai_chat_deployment": "gpt-5.4-mini",
    }
    return Settings(_env_file=None, **(values | overrides))  # type: ignore[call-arg]


def test_azure_settings_are_validated_at_startup() -> None:
    assert azure_settings().azure_openai_chat_deployment == "gpt-5.4-mini"
    with pytest.raises(ValidationError, match="API_KEY"):
        azure_settings(azure_openai_api_key=SecretStr(" "))
    with pytest.raises(ValidationError, match="CHAT_DEPLOYMENT"):
        azure_settings(azure_openai_chat_deployment="")
    for bad in ("http://cog.openai.azure.com/", "https://evil.example.com/", ""):
        with pytest.raises(ValidationError, match="ENDPOINT"):
            azure_settings(azure_openai_endpoint=bad)


def test_the_azure_provider_builds_text_and_voice_gateways() -> None:
    gateways = build_gateways(azure_settings(azure_openai_speech_deployment="tts"))
    assert isinstance(gateways.text, AzureFoundryGateway) and gateways.voice is not None
    gateways.close()
    fake = build_gateways(Settings(_env_file=None))  # type: ignore[call-arg]
    assert isinstance(fake.text, FakeLlmGateway) and fake.voice is None


def test_entra_auth_needs_no_key_but_still_needs_a_deployment() -> None:
    settings = azure_settings(azure_openai_auth="entra", azure_openai_api_key=None)
    assert settings.azure_openai_api_key is None
    with pytest.raises(ValidationError, match="CHAT_DEPLOYMENT"):
        azure_settings(
            azure_openai_auth="entra", azure_openai_api_key=None, azure_openai_chat_deployment=""
        )


def test_cli_auth_uses_only_the_cli_identity(monkeypatch: pytest.MonkeyPatch) -> None:
    identity = pytest.importorskip("azure.identity")
    credentials: list[object] = []

    def provider(credential: object, scope: str) -> Callable[[], str]:
        credentials.append(credential)
        return lambda: "cli-token"

    monkeypatch.setattr(identity, "get_bearer_token_provider", provider)
    settings = azure_settings(azure_openai_auth="azure_cli", azure_openai_api_key=None)
    build_gateways(settings).close()
    assert len(credentials) == 1 and isinstance(credentials[0], identity.AzureCliCredential)


def test_entra_requests_carry_a_bearer_token_and_no_key() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return completion()

    http = httpx.Client(transport=httpx.MockTransport(handler))
    client = AzureOpenAiClient(ENDPOINT, None, http, "2025-04-01-preview", lambda: "tok-123")
    AzureFoundryGateway(client, "gpt-5.4-mini").understand(UnderstandRequest("hello"))

    assert seen[0].headers["authorization"] == "Bearer tok-123"
    assert "api-key" not in seen[0].headers


def test_a_failed_azure_sign_in_is_retryable_and_leaks_nothing() -> None:
    def broken_token() -> str:
        raise RuntimeError("secret detail from the identity library")

    http = httpx.Client(transport=httpx.MockTransport(lambda r: completion()))
    client = AzureOpenAiClient(ENDPOINT, None, http, "2025-04-01-preview", broken_token)
    with pytest.raises(LlmUnavailable) as caught:
        AzureFoundryGateway(client, "gpt-5.4-mini").understand(UnderstandRequest("hello"))
    assert "secret detail" not in str(caught.value)
