"""Connectivity check for the Azure OpenAI settings: ``scripts\\check-azure.ps1``.

Sends a few synthetic messages through the configured deployments and prints what came back. It
never prints the key or a token. Voice is checked only when its deployments are set.
"""

from __future__ import annotations

import json
from urllib.parse import urlparse

from salesagent.config import get_settings
from salesagent.llm_gateway import LlmError, LlmUnavailable, UnderstandRequest, build_gateways

SAMPLES = ("mujhe do vase chahiye", "What is your return policy?", "मेरा नाम अनिल कुमार है")


def main() -> int:
    settings = get_settings()
    if settings.llm_provider != "azure_foundry":
        print("SALESAGENT_LLM_PROVIDER is 'fake'. Set it to azure_foundry in backend\\.env first.")
        return 2
    host = urlparse(settings.azure_openai_endpoint).hostname
    print(
        f"Endpoint: {host}  chat deployment: {settings.azure_openai_chat_deployment}  "
        f"auth: {settings.azure_openai_auth}"
    )
    try:
        # Read the file directly: the gateway layer must not depend on the knowledge layer.
        profile = json.loads(settings.business_profile_path.read_text(encoding="utf-8"))
        offering = str(profile["identity"]["offering"][profile["languages"]["default"]])
        gateways = build_gateways(settings, offering)
    except (OSError, RuntimeError, ValueError, KeyError, TypeError) as exc:
        print(f"FAILED: {exc}")
        return 2
    try:
        for sample in SAMPLES:
            result = gateways.text.understand(UnderstandRequest(sample, expecting="name"))
            print(f"TEXT  {sample!r} -> {result}")
        voice = gateways.voice
        if voice and settings.azure_openai_speech_deployment:
            audio = voice.synthesize(
                "Hello. Which vase would you like, the small or the large one?"
            )
            print(f"VOICE speech ok: {len(audio.data)} bytes of {audio.content_type}")
            if settings.azure_openai_transcribe_deployment:
                heard = voice.transcribe(audio.data, "check.mp3", audio.content_type, "en")
                print(f"VOICE transcription ok: {heard!r}")
        else:
            print("VOICE skipped: set the speech (and transcribe) deployment names to test it.")
    except LlmError as exc:
        print(f"FAILED: {exc}")
        if settings.azure_openai_auth in ("entra", "azure_cli") and isinstance(exc, LlmUnavailable):
            print("Run scripts\\azure-status.ps1 to check you are signed in with `az login`.")
        return 1
    finally:
        gateways.close()
    print("Azure OpenAI is working.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
