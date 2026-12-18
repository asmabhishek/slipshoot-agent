from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from typing import Any

from salesagent import observability, outbox_queue
from salesagent.persistence import Database

logger = logging.getLogger(__name__)

Handler = Callable[[dict[str, Any]], None]


class Worker:
    """Takes jobs off the queue and runs the handler registered for their kind.

    ``tickers`` are small periodic tasks (for example the scheduler tick) run on every pass.
    """

    def __init__(
        self,
        db: Database,
        handlers: Mapping[str, Handler],
        tickers: Sequence[Callable[[], object]] = (),
    ) -> None:
        self._db = db
        self._handlers = handlers
        self._tickers = tickers
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None

    def tick(self) -> None:
        for ticker in self._tickers:
            try:
                ticker()
            except Exception as exc:  # a failing ticker must never stop job processing
                logger.warning("ticker failed: %s", type(exc).__name__)

    def run_once(self) -> bool:
        """Processes at most one due job. Returns False when nothing was due."""
        job = outbox_queue.claim_next(self._db)
        if job is None:
            return False
        started = time.monotonic()
        # The job carries the ID of the request that created it, so logs line up across threads.
        with observability.bind(job.payload.get("correlation_id")):
            try:
                self._handlers[job.kind](job.payload)
            except Exception as exc:
                status = outbox_queue.fail(self._db, job, f"{type(exc).__name__}: {exc}")
                logger.warning(
                    "job failed id=%s kind=%s attempt=%s error=%s now=%s",
                    job.id, job.kind, job.attempts, type(exc).__name__, status,
                )  # fmt: skip
            else:
                outbox_queue.complete(self._db, job)
                logger.info(
                    "job done id=%s kind=%s attempt=%s ms=%d",
                    job.id, job.kind, job.attempts, (time.monotonic() - started) * 1000,
                )  # fmt: skip
        return True

    def drain(self, limit: int = 100) -> int:
        self.tick()
        processed = 0
        while processed < limit and self.run_once():
            processed += 1
        return processed

    def start(self, poll_seconds: float) -> None:
        def loop() -> None:
            while not self._stop.is_set():
                self.tick()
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
