"""Approved message templates: the only way to message a customer outside the 24-hour window.

The wording comes from a JSON file owned by the content owner. A template is usable only while its
status is "approved"; locally that field stands in for the platform's own template review.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path

_PLACEHOLDER = re.compile(r"\{\{(\d+)\}\}")


@dataclass(frozen=True)
class Template:
    name: str
    language: str
    category: str
    status: str
    body: str

    @property
    def parameter_count(self) -> int:
        return len({int(n) for n in _PLACEHOLDER.findall(self.body)})


@dataclass(frozen=True)
class TemplateUse:
    """What a caller wants to send if the window is closed: which template, and its values."""

    name: str
    language: str
    params: tuple[str, ...]


def clean_param(value: str) -> str:
    """Template values cannot hold line breaks, tabs or long runs of spaces."""
    return " ".join(value.split())[:200]


class TemplateRegistry:
    def __init__(self, templates: list[Template]) -> None:
        self._by_key = {(t.name, t.language): t for t in templates}

    @classmethod
    def load(cls, path: Path) -> TemplateRegistry:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return cls([Template(**item) for item in raw["templates"]])

    def approved(self, use: TemplateUse) -> Template | None:
        """The template, only if it exists, is approved and gets exactly the values it expects."""
        template = self._by_key.get((use.name, use.language))
        if template is None or template.status != "approved":
            return None
        return template if template.parameter_count == len(use.params) else None

    @staticmethod
    def render(template: Template, params: tuple[str, ...]) -> str:
        return _PLACEHOLDER.sub(lambda m: clean_param(params[int(m.group(1)) - 1]), template.body)

    def names(self) -> list[str]:
        """``name/language`` of every approved template, e.g. for configuring the simulator."""
        return sorted(
            f"{t.name}/{t.language}" for t in self._by_key.values() if t.status == "approved"
        )
