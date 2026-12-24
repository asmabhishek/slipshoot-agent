"""Customer, lead, identity matching and lifecycle state machine.

Owns customer, customer_identity, identity_match_review and customer_merge, plus lead and
lead_status_change.
"""

from salesagent.lead_core.identity import (
    customer_root_id,
    decide_identity_review,
    list_customer_merges,
    list_identity_reviews,
    split_customer_merge,
)
from salesagent.lead_core.leads import (
    SCHEMA,
    Lead,
    get_lead,
    mask_phone,
    normalise_phone,
    update_details,
    upsert_whatsapp_lead,
)
from salesagent.lead_core.status import (
    LABELS,
    MAX_ASSIGNEE,
    MAX_NOTE,
    MIGRATIONS,
    OPEN_STATUSES,
    STATUSES,
    AgentEvent,
    LeadStatus,
    agent_update,
    assign,
    current_status,
    staff_update,
    status_history,
)
from salesagent.lead_core.validation import (
    address_city_mismatch,
    city_pincode_mismatch,
    contains_abuse,
    plausible_address,
    valid_indian_pincode,
)

__all__ = [
    "LABELS",
    "MAX_ASSIGNEE",
    "MAX_NOTE",
    "MIGRATIONS",
    "OPEN_STATUSES",
    "SCHEMA",
    "STATUSES",
    "AgentEvent",
    "Lead",
    "LeadStatus",
    "address_city_mismatch",
    "agent_update",
    "assign",
    "city_pincode_mismatch",
    "contains_abuse",
    "current_status",
    "customer_root_id",
    "decide_identity_review",
    "list_identity_reviews",
    "list_customer_merges",
    "get_lead",
    "mask_phone",
    "normalise_phone",
    "plausible_address",
    "staff_update",
    "split_customer_merge",
    "status_history",
    "update_details",
    "upsert_whatsapp_lead",
    "valid_indian_pincode",
]
