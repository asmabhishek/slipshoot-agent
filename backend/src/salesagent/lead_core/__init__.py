"""Lead, contact, identity matching and lifecycle state machine.

Owns: lead, contact, contact_identifier, lead_stage_history.
"""

from salesagent.lead_core.leads import (
    SCHEMA,
    Lead,
    get_lead,
    mask_phone,
    normalise_phone,
    update_details,
    upsert_whatsapp_lead,
)

__all__ = [
    "SCHEMA",
    "Lead",
    "get_lead",
    "mask_phone",
    "normalise_phone",
    "update_details",
    "upsert_whatsapp_lead",
]
