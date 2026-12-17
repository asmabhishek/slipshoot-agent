"""Read-only helpers for local development. Mounted only when ENV=local."""

from __future__ import annotations

import base64
import re
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool

from salesagent import orders, outbox_queue
from salesagent.container import Container
from salesagent.conversation_flow import VoiceUnavailable, transcript
from salesagent.llm_gateway import LlmError, LlmUnavailable

router = APIRouter(prefix="/local", tags=["local"])

MAX_AUDIO_BYTES = 10_000_000


@router.get("/orders")
def confirmed_orders(request: Request) -> list[dict[str, object]]:
    container: Container = request.app.state.container
    with container.db.transaction() as conn:
        return orders.list_confirmed(conn)


@router.get("/conversations/{phone}")
def conversation(phone: str, request: Request) -> list[dict[str, Any]]:
    container: Container = request.app.state.container
    with container.db.transaction() as conn:
        return transcript(conn, phone)


@router.get("/queue")
def queue(request: Request) -> dict[str, int]:
    container: Container = request.app.state.container
    return outbox_queue.count_by_status(container.db)


@router.post("/voice/turn")
async def voice_turn(
    request: Request, phone: Annotated[str, Query(pattern=r"^\+?[1-9]\d{6,14}$")]
) -> dict[str, str]:
    """Posts raw audio (e.g. Content-Type: audio/wav) as the customer's turn on a call.

    Returns what was heard, the agent's reply as text, and the reply spoken as base64 audio.
    """
    container: Container = request.app.state.container
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio too large")
    audio = await request.body()
    if not audio or len(audio) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=413 if audio else 400, detail="Send 1 byte to 10 MB of audio"
        )
    content_type = request.headers.get("content-type", "audio/wav").split(";")[0].strip()
    filename = re.sub(r"[^\w.\-]", "_", request.headers.get("x-filename", "audio.wav"))[:80]
    try:
        result = await run_in_threadpool(
            container.flow.voice_turn, phone, audio, filename, content_type
        )
    except VoiceUnavailable as exc:
        raise HTTPException(status_code=501, detail=str(exc)) from exc
    except LlmUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except LlmError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {
        "transcript": result.transcript,
        "reply_text": result.reply_text,
        "spoken_text": result.spoken_text,
        "audio_content_type": result.audio.content_type,
        "audio_base64": base64.b64encode(result.audio.data).decode(),
    }
