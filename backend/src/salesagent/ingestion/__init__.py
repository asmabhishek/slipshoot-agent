"""Webhook verification and durable capture. Persists first, never calls providers.

Owns: raw_event, quarantine.
"""

from salesagent.ingestion.capture import (
    SCHEMA,
    WHATSAPP_JOB,
    CaptureResult,
    OwnedChannels,
    capture_whatsapp,
    get_raw_event,
    list_quarantine,
    reject_untrusted_sender,
    replay_quarantined,
    verify_signature,
)
from salesagent.ingestion.client_cert import (
    ClientCertPolicy,
    UntrustedClientCertificate,
    load_policy,
    verify_forwarded_client_cert,
)

__all__ = [
    "SCHEMA",
    "WHATSAPP_JOB",
    "CaptureResult",
    "ClientCertPolicy",
    "OwnedChannels",
    "UntrustedClientCertificate",
    "capture_whatsapp",
    "get_raw_event",
    "list_quarantine",
    "load_policy",
    "reject_untrusted_sender",
    "replay_quarantined",
    "verify_forwarded_client_cert",
    "verify_signature",
]
