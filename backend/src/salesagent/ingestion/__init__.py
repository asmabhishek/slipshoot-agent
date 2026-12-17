"""Webhook verification and durable capture. Persists first, never calls providers.

Owns: raw_event, quarantine.
"""

from salesagent.ingestion.capture import (
    SCHEMA,
    WHATSAPP_JOB,
    CaptureResult,
    capture_whatsapp,
    get_raw_event,
    verify_signature,
)

__all__ = [
    "SCHEMA",
    "WHATSAPP_JOB",
    "CaptureResult",
    "capture_whatsapp",
    "get_raw_event",
    "verify_signature",
]
