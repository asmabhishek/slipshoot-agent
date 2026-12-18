"""Append-only audit trail. Owns audit_event."""

from salesagent.audit.trail import SCHEMA, recent, record

__all__ = ["SCHEMA", "recent", "record"]
