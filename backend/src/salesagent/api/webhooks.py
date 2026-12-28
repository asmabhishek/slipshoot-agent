"""WhatsApp webhook endpoints: verify, persist, enqueue, return fast (FR-CAP-3)."""

from __future__ import annotations

import hmac
import logging
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import PlainTextResponse

from salesagent.container import Container
from salesagent.ingestion import CaptureResult, OwnedChannels, capture_whatsapp

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/webhooks/whatsapp", tags=["webhooks"])

MAX_BODY_BYTES = 1_000_000


@router.get("")
def verify(
    request: Request,
    mode: Annotated[str | None, Query(alias="hub.mode")] = None,
    token: Annotated[str | None, Query(alias="hub.verify_token")] = None,
    challenge: Annotated[str | None, Query(alias="hub.challenge")] = None,
) -> PlainTextResponse:
    container: Container = request.app.state.container
    expected = container.settings.simulator_verify_token
    if (
        mode != "subscribe"
        or challenge is None
        or token is None
        or expected is None
        or not hmac.compare_digest(token, expected.get_secret_value())
    ):
        raise HTTPException(status_code=403, detail="Verification failed")
    return PlainTextResponse(challenge)


@router.post("")
async def receive(request: Request) -> dict[str, int]:
    container: Container = request.app.state.container
    secret = container.settings.simulator_webhook_secret
    if secret is None:
        raise HTTPException(status_code=404)
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_BODY_BYTES:
        raise HTTPException(status_code=413, detail="Payload too large")
    body = await request.body()
    if len(body) > MAX_BODY_BYTES:
        raise HTTPException(status_code=413, detail="Payload too large")
    signature = request.headers.get("x-hub-signature-256")
    owned = OwnedChannels.from_settings(container.settings)

    def capture() -> CaptureResult:
        with container.db.transaction() as conn:
            return capture_whatsapp(conn, body, signature, secret.get_secret_value(), owned)

    result = await run_in_threadpool(capture)
    if result.rejected:
        logger.warning("webhook rejected reason=%s size=%d", result.rejected, len(body))
    else:
        logger.info(
            "webhook captured accepted=%d duplicates=%d", result.accepted, result.duplicates
        )
    if result.unowned:
        # Answered 200 so Meta does not retry; the changes were dropped and audited.
        logger.warning("webhook ignored unowned_channel changes=%d", result.unowned)
    if result.rejected == "invalid_signature":
        raise HTTPException(status_code=401, detail="Invalid signature")
    if result.rejected == "malformed":
        raise HTTPException(status_code=400, detail="Malformed event")
    return {"accepted": result.accepted, "duplicates": result.duplicates}
