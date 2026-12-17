"""Voice contract: speech to text and text to speech, plus wording fit for speaking aloud."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Protocol

from salesagent.llm_gateway.contract import Language


@dataclass(frozen=True)
class SpokenAudio:
    data: bytes
    content_type: str


class VoiceGateway(Protocol):
    def transcribe(
        self, audio: bytes, filename: str, content_type: str, language: str | None = None
    ) -> str: ...

    def synthesize(self, text: str) -> SpokenAudio: ...


_OPTION = {"en": "Option", "hi": "विकल्प", "hinglish": "Option"}
_RUPEES = {"en": "rupees", "hi": "रुपये", "hinglish": "rupees"}
_REFERENCE = re.compile(r"\s*\[[A-Z]+(?:-[A-Z0-9]+)+\]")
_AMOUNT = re.compile(r"₹\s?(\d[\d,]*)")
_LIST_ITEM = re.compile(r"^\s*(?:(\d+)\.|-)\s+", re.MULTILINE)


def spoken_text(text: str, language: Language) -> str:
    """Rewrites a chat reply for a voice call: no list markers, product codes or currency symbols.

    The wording is unchanged, so every fact still comes from the approved catalogue.
    """
    text = _REFERENCE.sub("", text)
    text = _AMOUNT.sub(lambda m: f"{m.group(1).replace(',', '')} {_RUPEES[language]}", text)
    text = _LIST_ITEM.sub(
        lambda m: f"{_OPTION[language]} {m.group(1)}: " if m.group(1) else "", text
    )
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    return " ".join(line if line[-1] in ".!?।:" else f"{line}." for line in lines)
