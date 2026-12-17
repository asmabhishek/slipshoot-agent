"""Draft carts and confirmed orders (pay on delivery). Owns sales_order and order_line.

Local stand-in for the commercial system of record (OQ-B08): prices and names are snapshotted
on each line, and the platform never takes payment.
"""

from salesagent.orders.orders import (
    SCHEMA,
    Line,
    Order,
    Totals,
    add_line,
    clear,
    confirm,
    get_draft,
    get_or_create_draft,
    list_confirmed,
    remove_product,
    totals,
)

__all__ = [
    "SCHEMA",
    "Line",
    "Order",
    "Totals",
    "add_line",
    "clear",
    "confirm",
    "get_draft",
    "get_or_create_draft",
    "list_confirmed",
    "remove_product",
    "totals",
]
