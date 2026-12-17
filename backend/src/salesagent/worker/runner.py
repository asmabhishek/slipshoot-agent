from __future__ import annotations

import logging
import threading
from collections.abc import Callable, Mapping
from typing import Any

from salesagent import outbox_queue
from salesagent.persistence import Database

logger = logging.getLogger(__name__)

Handler = Callable[[dict[str, Any]], None]


class Worker:
    """Takes jobs off the queue and runs the handler registered for their kind."""

    def __init__(self, db: Database, handlers: Mapping[str, Handler]) -> None:
        self._db = db
        self._handlers = handlers
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def run_once(self) -> bool:
        """Processes at most one due job. Returns False when nothing was due."""
        job = outbox_queue.claim_next(self._db)
        if job is None:
            return False
        try:
            self._handlers[job.kind](job.payload)
        except Exception as exc:
            status = outbox_queue.fail(self._db, job, f"{type(exc).__name__}: {exc}")
            logger.warning(
                "job %s (%s) failed: %s; now %s", job.id, job.kind, type(exc).__name__, status
            )
        else:
            outbox_queue.complete(self._db, job)
        return True

    def drain(self, limit: int = 100) -> int:
        processed = 0
        while processed < limit and self.run_once():
            processed += 1
        return processed

    def start(self, poll_seconds: float) -> None:
        def loop() -> None:
            while not self._stop.is_set():
                if not self.run_once():
                    self._stop.wait(poll_seconds)

        self._stop.clear()
        self._thread = threading.Thread(target=loop, name="salesagent-worker", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=5)
            self._thread = None
