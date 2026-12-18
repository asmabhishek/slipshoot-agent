"""Correlation IDs and log redaction.

One ID follows a request through the queue to the worker and the reply, so a conversation can be
traced across threads. Redaction is a safety net: call sites must not log personal data at all.
"""

from __future__ import annotations

import logging
import re
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from contextvars import ContextVar

_correlation: ContextVar[str | None] = ContextVar("correlation_id", default=None)
_SAFE_ID = re.compile(r"^[A-Za-z0-9._-]{8,64}$")
HEADER = "X-Correlation-ID"


def new_id() -> str:
    return uuid.uuid4().hex


def safe_id(value: str | None) -> str:
    """Accepts a client-supplied ID only if it cannot be used to forge log lines."""
    return value if value and _SAFE_ID.match(value) else new_id()


def current_id() -> str | None:
    return _correlation.get()


@contextmanager
def bind(correlation_id: str | None) -> Iterator[str]:
    value = safe_id(correlation_id)
    token = _correlation.set(value)
    try:
        yield value
    finally:
        _correlation.reset(token)


_Replacement = str | Callable[[re.Match[str]], str]
_PATTERNS: tuple[tuple[re.Pattern[str], _Replacement], ...] = (
    (re.compile(r"(?i)\b(bearer\s+)[\w.\-=+/]{8,}"), r"\1***"),
    (re.compile(r"(?i)\b(api[-_ ]?key|secret|token|password)(\s*[=:]\s*)\S+"), r"\1\2***"),
    (re.compile(r"(?i)\bsha256=[0-9a-f]{16,}"), "sha256=***"),
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "***@***"),
    (re.compile(r"(?<![\w.])\+?\d{10,15}(?![\w.])"), lambda m: "******" + m.group()[-4:]),
)


def redact(text: str) -> str:
    for pattern, replacement in _PATTERNS:
        text = pattern.sub(replacement, text)
    return text


class RedactingFormatter(logging.Formatter):
    """Masks phone numbers, emails, tokens and signatures in the whole log line, tracebacks too."""

    def format(self, record: logging.LogRecord) -> str:
        return redact(super().format(record))


_installed = False
_FORMAT = "%(asctime)s %(levelname)s %(name)s cid=%(correlation_id)s %(message)s"


def configure_logging(level: str = "INFO") -> None:
    """Adds the correlation ID to every log record and sends ``salesagent`` logs to stderr."""
    global _installed
    if not _installed:
        factory = logging.getLogRecordFactory()

        def with_correlation(*args: object, **kwargs: object) -> logging.LogRecord:
            record = factory(*args, **kwargs)
            record.correlation_id = current_id() or "-"
            return record

        logging.setLogRecordFactory(with_correlation)
        _installed = True
    logger = logging.getLogger("salesagent")
    logger.setLevel(level)
    if not any(getattr(h, "_salesagent", False) for h in logger.handlers):
        handler = logging.StreamHandler()
        handler.setFormatter(RedactingFormatter(_FORMAT))
        handler._salesagent = True  # type: ignore[attr-defined]
        logger.addHandler(handler)
