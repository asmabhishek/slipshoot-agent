"""Consent, suppression, policy engine and kill switches. Default deny.

The only module that creates ApprovedAction.
Owns: consent, suppression, policy_rule, policy_decision, kill_switch.
"""

from salesagent.contact_policy.consent import (
    ORDER_REMINDER,
    SERVICE,
    consent_history,
    current_consent,
    record_consent,
)
from salesagent.contact_policy.policy import (
    SCHEMA,
    ApprovedAction,
    ContactRules,
    Denied,
    PolicyEngine,
    verify_action,
)
from salesagent.contact_policy.suppression import is_suppressed, lift, record_contact, suppress
from salesagent.contact_policy.switches import Switch, list_switches, set_switch
from salesagent.contact_policy.templates import Template, TemplateRegistry, TemplateUse

__all__ = [
    "ORDER_REMINDER",
    "SCHEMA",
    "SERVICE",
    "ApprovedAction",
    "ContactRules",
    "Denied",
    "PolicyEngine",
    "Switch",
    "Template",
    "TemplateRegistry",
    "TemplateUse",
    "consent_history",
    "current_consent",
    "is_suppressed",
    "lift",
    "list_switches",
    "record_consent",
    "record_contact",
    "set_switch",
    "suppress",
    "verify_action",
]
