"""Consent, suppression, policy engine and kill switches. Default deny.

The only module that creates ApprovedAction.
Owns: consent, suppression, policy_rule, policy_decision, kill_switch.
"""

from salesagent.contact_policy.policy import (
    SCHEMA,
    ApprovedAction,
    Denied,
    PolicyEngine,
    verify_action,
)

__all__ = ["SCHEMA", "ApprovedAction", "Denied", "PolicyEngine", "verify_action"]
