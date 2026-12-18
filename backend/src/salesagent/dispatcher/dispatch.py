from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Protocol

from salesagent.contact_policy import ApprovedAction, verify_action


class SendResult(Protocol):
    """What an adapter reports back. Defined here so the dispatcher never imports adapters."""

    @property
    def ok(self) -> bool: ...
    @property
    def provider_message_id(self) -> str | None: ...
    @property
    def error(self) -> str | None: ...
    @property
    def retryable(self) -> bool: ...


class ChannelAdapter(Protocol):
    def send(self, action: ApprovedAction) -> SendResult: ...


@dataclass(frozen=True)
class DispatchResult:
    ok: bool
    provider_message_id: str | None = None
    error: str | None = None
    retryable: bool = False


class Dispatcher:
    """Executes policy-approved actions. The only way to reach a channel adapter."""

    def __init__(
        self,
        adapters: Mapping[str, ChannelAdapter],
        policy_key: bytes,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        self._adapters = adapters
        self._policy_key = policy_key
        # Must be the same clock the policy engine signs with, or approvals expire wrongly.
        self._clock = clock or (lambda: datetime.now(UTC))

    def dispatch(self, action: ApprovedAction) -> DispatchResult:
        if not verify_action(action, self._policy_key, self._clock()):
            raise PermissionError("Action is not approved, was altered, or has expired")
        adapter = self._adapters.get(action.channel)
        if adapter is None:
            return DispatchResult(False, error=f"No adapter for channel '{action.channel}'")
        result = adapter.send(action)
        return DispatchResult(result.ok, result.provider_message_id, result.error, result.retryable)
