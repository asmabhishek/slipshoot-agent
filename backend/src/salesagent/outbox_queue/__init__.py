"""Transactional outbox and queue interface (DB-backed locally). Owns the job table."""

from salesagent.outbox_queue.jobs import (
    MAX_ATTEMPTS,
    SCHEMA,
    Job,
    claim_next,
    complete,
    count_by_status,
    enqueue,
    fail,
)

__all__ = [
    "MAX_ATTEMPTS",
    "SCHEMA",
    "Job",
    "claim_next",
    "complete",
    "count_by_status",
    "enqueue",
    "fail",
]
