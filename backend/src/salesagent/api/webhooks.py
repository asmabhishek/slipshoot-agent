"""WhatsApp webhook endpoints: verify, persist, enqueue, return fast (FR-CAP-3)."""

from __future__ import annotations

import hmac
import logging
from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import PlainTextResponse

from salesagent.config import Settings
from salesagent.container import Container
from salesagent.ingestion import (
    CaptureResult,
    OwnedChannels,
    UntrustedClientCertificate,
    capture_whatsapp,
    load_policy,
    reject_untrusted_sender,
    verify_forwarded_client_cert,
)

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
    sender_error = _untrusted_sender(container.settings, request)

    def capture() -> CaptureResult:
        with container.db.transaction() as conn:
            if sender_error:
                return reject_untrusted_sender(conn, body)
            return capture_whatsapp(conn, body, signature, secret.get_secret_value(), owned)

    result = await run_in_threadpool(capture)
    if result.rejected:
        logger.warning(
            "webhook rejected reason=%s detail=%s size=%d",
            result.rejected,
            sender_error or "-",
            len(body),
        )
    else:
        logger.info(
            "webhook captured accepted=%d duplicates=%d", result.accepted, result.duplicates
        )
    if result.unowned:
        # Answered 200 so Meta does not retry; the changes were dropped and audited.
        logger.warning("webhook ignored unowned_channel changes=%d", result.unowned)
    if result.rejected == "invalid_client_certificate":
        raise HTTPException(status_code=403, detail="Client certificate required")
    if result.rejected == "invalid_signature":
        raise HTTPException(status_code=401, detail="Invalid signature")
    if result.rejected == "malformed":
        raise HTTPException(status_code=400, detail="Malformed event")
    return {"accepted": result.accepted, "duplicates": result.duplicates}


def _untrusted_sender(settings: Settings, request: Request) -> str | None:
    """Why the mutual-TLS sender check failed (FR-CAP-10), or None when it passed or is off."""
    if settings.webhook_mtls == "off" or settings.webhook_mtls_ca_pem is None:
        return None
    policy = load_policy(
        settings.webhook_mtls_ca_pem.get_secret_value(), settings.webhook_mtls_common_name
    )
    try:
        verify_forwarded_client_cert(
            request.headers.get("x-forwarded-client-cert"), policy, datetime.now(UTC)
        )
    except UntrustedClientCertificate as exc:
        return str(exc)
    return None
