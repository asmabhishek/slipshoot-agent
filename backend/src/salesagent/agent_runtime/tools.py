"""The only operations the agent may perform. Each call is validated and recorded (FR-AGT-4)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime

from salesagent import audit, lead_core, orders
from salesagent.knowledge import Catalogue, Product, Variant
from salesagent.persistence import DbConnection

MAX_QUANTITY = 20


@dataclass(frozen=True)
class AddResult:
    added: bool
    available: int = 0
    # More than the agent may sell on one line: a person handles bulk orders.
    bulk: bool = False


class ToolBox:
    def __init__(
        self, conn: DbConnection, run_id: int, catalogue: Catalogue, lead_id: int
    ) -> None:
        self._conn = conn
        self._run_id = run_id
        self._catalogue = catalogue
        self._lead_id = lead_id

    def _record(self, name: str, arguments: dict[str, object], ok: bool, result: str) -> None:
        self._conn.execute(
            "INSERT INTO tool_call (run_id, name, arguments, ok, result, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (
                self._run_id,
                name,
                json.dumps(arguments),
                ok,
                result,
                datetime.now(UTC).isoformat(),
            ),
        )

    def cart(self) -> orders.Order | None:
        return orders.get_draft(self._conn, self._lead_id)

    def confirmed_orders(self) -> list[orders.Order]:
        return orders.list_for_lead(self._conn, self._lead_id)

    def search_catalogue(self, text: str) -> list[Product]:
        found = self._catalogue.best_matches(text)
        self._record("search_catalogue", {}, True, ",".join(p.id for p in found))
        return found

    def match_catalogue_demo_image(self, sha256: str) -> list[Product]:
        found = self._catalogue.match_demo_image(sha256)
        self._record("match_catalogue_demo_image", {}, True, ",".join(p.id for p in found))
        return found

    def add_to_cart(self, product: Product, variant: Variant, quantity: int) -> AddResult:
        draft = orders.get_or_create_draft(self._conn, self._lead_id)
        in_cart = sum(
            line.quantity
            for line in draft.lines
            if line.product_id == product.id and line.variant_id == variant.id
        )
        available = max(0, min(variant.stock, MAX_QUANTITY) - in_cart)
        args: dict[str, object] = {
            "product": product.id,
            "variant": variant.id,
            "quantity": quantity,
        }
        if in_cart + quantity > MAX_QUANTITY:
            self._record("add_to_cart", args, False, f"bulk={in_cart + quantity}")
            return AddResult(False, available, bulk=True)
        if not 1 <= quantity <= available:
            self._record("add_to_cart", args, False, f"available={available}")
            return AddResult(False, available)
        orders.add_line(
            self._conn,
            draft.id,
            orders.Line(
                product.id, variant.id, product.name, variant.label, variant.price, quantity
            ),
        )
        self._record("add_to_cart", args, True, "added")
        return AddResult(True, available - quantity)

    def remove_from_cart(self, product_id: str) -> int:
        draft = orders.get_draft(self._conn, self._lead_id)
        removed = orders.remove_product(self._conn, draft.id, product_id) if draft else 0
        self._record("remove_from_cart", {"product": product_id}, removed > 0, f"removed={removed}")
        return removed

    def clear_cart(self) -> None:
        draft = orders.get_draft(self._conn, self._lead_id)
        if draft:
            orders.clear(self._conn, draft.id)
        self._record("clear_cart", {}, True, "cleared")

    def save_details(
        self, name: str | None = None, address: str | None = None, pincode: str | None = None
    ) -> None:
        lead_core.update_details(self._conn, self._lead_id, name, address, pincode)
        fields = [k for k, v in (("name", name), ("address", address), ("pincode", pincode)) if v]
        self._record("save_details", {"fields": fields}, True, "saved")

    def confirm_order(self) -> orders.Order:
        """Confirms the draft. Callers must only reach this after an explicit customer YES."""
        lead = lead_core.get_lead(self._conn, self._lead_id)
        draft = orders.get_draft(self._conn, self._lead_id)
        if draft is None or not draft.lines or not lead.details_complete:
            self._record("confirm_order", {}, False, "not_ready")
            raise ValueError("Order is not ready to confirm")
        shipping = self._catalogue.shipping
        order = orders.confirm(
            self._conn,
            draft.id,
            lead.name or "",
            lead.address or "",
            lead.pincode or "",
            shipping.free_above,
            shipping.fee,
        )
        audit.record(self._conn, "agent", "order.confirmed", f"order:{order.number}")
        self._record("confirm_order", {}, True, order.number or "")
        return order
