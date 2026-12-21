from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

_TOKEN_SPLIT = re.compile(r"[^\w\u0900-\u097F]+")

# Spoken or written synonyms for variant labels.
_VARIANT_ALIASES = {
    "large": {"big", "bada", "bade", "badi", "बड़ा", "बड़े", "बड़ी"},
    "small": {"chhota", "chota", "chhote", "छोटा", "छोटे", "छोटी"},
}


def tokens(text: str) -> set[str]:
    """Lower-cased word set; a trailing plural 's' is dropped from longer Latin words."""
    found: set[str] = set()
    for token in _TOKEN_SPLIT.split(text.lower()):
        if not token:
            continue
        found.add(token)
        if len(token) > 3 and token.isascii() and token.endswith("s"):
            found.add(token[:-1])
    return found


def _compact(text: str) -> str:
    return re.sub(r"[\s,]+", "", text.lower())


@dataclass(frozen=True)
class Variant:
    id: str
    label: str
    price: int
    stock: int

    def match_keys(self) -> set[str]:
        parts = {self.id.lower(), _compact(self.label)}
        parts.update(_compact(part) for part in self.label.split(","))
        for canonical, aliases in _VARIANT_ALIASES.items():
            if canonical in parts:
                parts |= aliases
        parts.update(part.removesuffix(unit) for part in list(parts) for unit in ("cm", "ft"))
        return {part for part in parts if len(part) >= 3}


@dataclass(frozen=True)
class Product:
    id: str
    name: str
    demo_image_sha256: str | None
    name_hi: str
    category: str
    description: str
    description_hi: str
    delivery_days: str
    keywords: tuple[str, ...]
    variants: tuple[Variant, ...]

    def variant(self, variant_id: str) -> Variant | None:
        return next((v for v in self.variants if v.id == variant_id), None)

    def match_variant(self, text: str) -> Variant | None:
        """The variant named in the text (e.g. '40 x 40', 'large'), only if exactly one matches."""
        if len(self.variants) == 1:
            return self.variants[0]
        compact = _compact(text)
        hits = [v for v in self.variants if any(key in compact for key in v.match_keys())]
        return hits[0] if len(hits) == 1 else None

    @property
    def lowest_price(self) -> int:
        return min(v.price for v in self.variants)


@dataclass(frozen=True)
class Shipping:
    free_above: int
    fee: int


class Catalogue:
    def __init__(self, raw: dict[str, Any]) -> None:
        self.version: str = raw["version"]
        self.business_name: str = raw["business"]["name"]
        self.shipping = Shipping(raw["shipping"]["free_above"], raw["shipping"]["fee"])
        self.policies: dict[str, dict[str, str]] = raw["policies"]
        self.products: tuple[Product, ...] = tuple(
            Product(
                id=p["id"],
                name=p["name"],
                demo_image_sha256=p.get("demo_image_sha256"),
                name_hi=p["name_hi"],
                category=p["category"],
                description=p["description"],
                description_hi=p["description_hi"],
                delivery_days=p["delivery_days"],
                keywords=tuple(p["keywords"]),
                variants=tuple(Variant(**v) for v in p["variants"]),
            )
            for p in raw["products"]
        )
        self._by_id = {p.id: p for p in self.products}

    @classmethod
    def load(cls, path: Path) -> Catalogue:
        return cls(json.loads(path.read_text(encoding="utf-8")))

    def get(self, product_id: str) -> Product | None:
        return self._by_id.get(product_id)

    def match_demo_image(self, sha256: str) -> list[Product]:
        """Find the exact synthetic reference image in the offline simulator catalogue."""
        return [p for p in self.products if p.demo_image_sha256 == sha256]

    def _score(self, product: Product, words: set[str]) -> int:
        score = 0
        for keyword in set(product.keywords):
            parts = tokens(keyword)
            if parts and parts <= words:
                score += 2 if len(keyword.split()) > 1 else 1
        return score

    def best_matches(self, text: str) -> list[Product]:
        """Products tied for the top keyword score, in catalogue order.

        One entry means an unambiguous match; several mean the customer must choose.
        """
        words = tokens(text)
        scores = [(self._score(product, words), product) for product in self.products]
        top = max((score for score, _ in scores), default=0)
        return [product for score, product in scores if top and score == top]
