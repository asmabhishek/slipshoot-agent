from __future__ import annotations


class LlmError(Exception):
    """The model service rejected the request or returned something unusable. Not worth retrying."""


class LlmUnavailable(LlmError):
    """Throttled, down or unreachable. Safe to retry later; the queue does that with backoff."""
