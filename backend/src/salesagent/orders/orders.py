from __future__ import annotations

import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime

SCHEMA = """
CREATE TABLE IF NOT EXISTS sales_order (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',
    number TEXT UNIQUE,
    customer_name TEXT,
    address TEXT,
    pincode TEXT,
    subtotal INTEGER,
    shipping INTEGER,
    total INTEGER,
    created_at TEXT NOT NULL,
    confirmed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS one_draft_per_lead
    ON sales_order (lead_id) WHERE status = 'draft';
CREATE TABLE IF NOT EXISTS order_line (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id INTEGER NOT NULL REFERENCES sales_order (id),
    product_id TEXT NOT NULL,
    variant_id TEXT NOT NULL,
    name TEXT NOT NULL,
    variant_label TEXT NOT NULL,
    unit_price INTEGER NOT NULL,
    quantity INTEGER NOT NULL,
    UNIQUE (order_id, product_id, variant_id)
);
"""


@dataclass(frozen=True)
class Line:
    product_id: str
    variant_id: str
    name: str
    variant_label: str
    unit_price: int
    quantity: int

    @property
    def amount(self) -> int:
        return self.unit_price * self.quantity


@dataclass(frozen=True)
class Totals:
    subtotal: int
    shipping: int
    total: int


@dataclass(frozen=True)
class Order:
    id: int
    lead_id: int
    status: str
    number: str | None
    lines: tuple[Line, ...]


def totals(lines: tuple[Line, ...], free_above: int, fee: int) -> Totals:
    subtotal = sum(line.amount for line in lines)
    shipping = 0 if not lines or subtotal > free_above else fee
    return Totals(subtotal, shipping, subtotal + shipping)


def _lines(conn: sqlite3.Connection, order_id: int) -> tuple[Line, ...]:
    rows = conn.execute(
        "SELECT product_id, variant_id, name, variant_label, unit_price, quantity "
        "FROM order_line WHERE order_id = ? ORDER BY id",
        (order_id,),
    ).fetchall()
    return tuple(Line(**dict(row)) for row in rows)


def _order(conn: sqlite3.Connection, row: sqlite3.Row) -> Order:
    return Order(row["id"], row["lead_id"], row["status"], row["number"], _lines(conn, row["id"]))


def get_draft(conn: sqlite3.Connection, lead_id: int) -> Order | None:
    row = conn.execute(
        "SELECT * FROM sales_order WHERE lead_id = ? AND status = 'draft'", (lead_id,)
    ).fetchone()
    return _order(conn, row) if row else None


def get_or_create_draft(conn: sqlite3.Connection, lead_id: int) -> Order:
    conn.execute(
        "INSERT OR IGNORE INTO sales_order (lead_id, created_at) VALUES (?, ?)",
        (lead_id, datetime.now(UTC).isoformat()),
    )
    draft = get_draft(conn, lead_id)
    if draft is None:
        raise RuntimeError("Draft order could not be created")
    return draft


def add_line(conn: sqlite3.Connection, order_id: int, line: Line) -> None:
    """Adds to an existing line for the same product and variant, otherwise inserts one."""
    conn.execute(
        "INSERT INTO order_line (order_id, product_id, variant_id, name, variant_label, "
        "unit_price, quantity) VALUES (?, ?, ?, ?, ?, ?, ?) "
        "ON CONFLICT (order_id, product_id, variant_id) "
        "DO UPDATE SET quantity = quantity + excluded.quantity, unit_price = excluded.unit_price",
        (
            order_id,
            line.product_id,
            line.variant_id,
            line.name,
            line.variant_label,
            line.unit_price,
            line.quantity,
        ),
    )


def remove_product(conn: sqlite3.Connection, order_id: int, product_id: str) -> int:
    cursor = conn.execute(
        "DELETE FROM order_line WHERE order_id = ? AND product_id = ?", (order_id, product_id)
    )
    return cursor.rowcount


def clear(conn: sqlite3.Connection, order_id: int) -> None:
    conn.execute("DELETE FROM order_line WHERE order_id = ?", (order_id,))


def confirm(
    conn: sqlite3.Connection,
    order_id: int,
    customer_name: str,
    address: str,
    pincode: str,
    free_above: int,
    fee: int,
) -> Order:
    """Freezes the draft as a confirmed order with a number. Only valid for a non-empty draft."""
    order = _order(
        conn, conn.execute("SELECT * FROM sales_order WHERE id = ?", (order_id,)).fetchone()
    )
    if order.status != "draft" or not order.lines:
        raise ValueError("Only a non-empty draft order can be confirmed")
    amounts = totals(order.lines, free_above, fee)
    conn.execute(
        "UPDATE sales_order SET status = 'confirmed', number = ?, customer_name = ?, address = ?, "
        "pincode = ?, subtotal = ?, shipping = ?, total = ?, confirmed_at = ? WHERE id = ?",
        (
            f"ORD-{order_id:05d}",
            customer_name,
            address,
            pincode,
            amounts.subtotal,
            amounts.shipping,
            amounts.total,
            datetime.now(UTC).isoformat(),
            order_id,
        ),
    )
    return _order(
        conn, conn.execute("SELECT * FROM sales_order WHERE id = ?", (order_id,)).fetchone()
    )


def list_confirmed(conn: sqlite3.Connection, limit: int = 50) -> list[dict[str, object]]:
    rows = conn.execute(
        "SELECT o.id, o.number, o.customer_name, o.address, o.pincode, o.subtotal, o.shipping, "
        "o.total, o.confirmed_at, l.phone FROM sales_order o JOIN lead l ON l.id = o.lead_id "
        "WHERE o.status = 'confirmed' ORDER BY o.id DESC LIMIT ?",
        (limit,),
    ).fetchall()
    result: list[dict[str, object]] = []
    for row in rows:
        item = dict(row)
        item["phone"] = f"******{item['phone'][-4:]}"
        item["lines"] = [line.__dict__ for line in _lines(conn, item.pop("id"))]
        result.append(item)
    return result
