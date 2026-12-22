"""Read and admin endpoints for the local portal. Mounted only when ENV=local.

There is no login yet (FND-SEC-1/2 come later). Instead every route refuses requests whose Host is
not loopback (DNS rebinding) and every state-changing request must carry ``X-Local-Admin: 1``,
which a web page on another origin cannot send without a CORS preflight this API never allows.
"""

from __future__ import annotations

import base64
import re
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from salesagent import audit, ingestion, lead_core, orders, outbox_queue, scheduler
from salesagent.config import LOOPBACK_HOSTS
from salesagent.contact_policy import list_switches, set_switch
from salesagent.container import Container
from salesagent.conversation_flow import (
    LeadFilter,
    VoiceUnavailable,
    conversation_detail,
    lead_detail,
    list_conversations,
    list_leads,
)
from salesagent.knowledge import BusinessProfile, ProfileConflict, ProfileError, profile_warnings
from salesagent.llm_gateway import LlmError, LlmUnavailable

ACTOR = "portal"  # stand-in until sign-in exists
ADMIN_HEADER = "x-local-admin"


def local_only(request: Request) -> None:
    if (request.url.hostname or "") not in LOOPBACK_HOSTS:
        raise HTTPException(status_code=403, detail="Use a loopback address")
    if request.method not in ("GET", "HEAD") and request.headers.get(ADMIN_HEADER) != "1":
        raise HTTPException(status_code=403, detail="Missing X-Local-Admin header")


router = APIRouter(prefix="/local", tags=["local"], dependencies=[Depends(local_only)])

MAX_AUDIO_BYTES = 10_000_000


def _container(request: Request) -> Container:
    container: Container = request.app.state.container
    return container


@router.get("/conversations")
def conversations(request: Request) -> list[dict[str, Any]]:
    with _container(request).db.transaction() as conn:
        return list_conversations(conn)


@router.get("/conversations/{conversation_id}")
def conversation(conversation_id: int, request: Request) -> dict[str, Any]:
    with _container(request).db.transaction() as conn:
        detail = conversation_detail(conn, conversation_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="No such conversation")
    return detail


@router.get("/orders")
def confirmed_orders(request: Request) -> list[dict[str, object]]:
    with _container(request).db.transaction() as conn:
        return orders.list_confirmed(conn)


@router.get("/leads")
def leads(
    request: Request,
    status: Annotated[str | None, Query(max_length=200)] = None,
    source: Annotated[str | None, Query(max_length=40)] = None,
    channel: Annotated[str | None, Query(max_length=40)] = None,
    assigned: Annotated[str | None, Query(max_length=80)] = None,
    created_from: date | None = None,
    created_to: date | None = None,
    q: Annotated[str | None, Query(max_length=80)] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
) -> dict[str, Any]:
    """``status`` is one status or several separated by commas (for the Open tab)."""
    statuses = tuple(s for s in (status or "").split(",") if s)
    unknown = [s for s in statuses if s not in lead_core.STATUSES]
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown status: {', '.join(unknown)}")
    lead_filter = LeadFilter(
        statuses, source or None, channel or None, assigned or None, created_from, created_to, q
    )
    with _container(request).db.transaction() as conn:
        return list_leads(conn, lead_filter, limit)


@router.get("/leads/{lead_id}")
def lead(lead_id: int, request: Request) -> dict[str, Any]:
    with _container(request).db.transaction() as conn:
        detail = lead_detail(conn, lead_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="No such lead")
    return detail


@router.get("/identity-reviews")
def identity_reviews(request: Request) -> list[dict[str, Any]]:
    with _container(request).db.transaction() as conn:
        return lead_core.list_identity_reviews(conn)


class IdentityReviewDecision(BaseModel):
    decision: Literal["confirm", "separate"]


@router.put("/identity-reviews/{review_id}")
def decide_identity_review(
    review_id: int, body: IdentityReviewDecision, request: Request
) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            return lead_core.decide_identity_review(conn, review_id, body.decision, ACTOR)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No such identity review") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.put("/identity-merges/{merge_id}/split")
def split_identity_merge(merge_id: int, request: Request) -> dict[str, str]:
    try:
        with _container(request).db.transaction() as conn:
            lead_core.split_customer_merge(conn, merge_id, ACTOR)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No active customer merge") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"status": "split"}


class LeadStatusChange(BaseModel):
    status: lead_core.LeadStatus
    note: str = Field(default="", max_length=lead_core.MAX_NOTE)


@router.put("/leads/{lead_id}/status")
def change_lead_status(lead_id: int, body: LeadStatusChange, request: Request) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            lead_core.staff_update(conn, lead_id, body.status, ACTOR, body.note)
            detail = lead_detail(conn, lead_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No such lead") from exc
    return detail or {}


class LeadAssignment(BaseModel):
    assigned_to: str | None = Field(default=None, max_length=lead_core.MAX_ASSIGNEE)


@router.put("/leads/{lead_id}/assignee")
def assign_lead(lead_id: int, body: LeadAssignment, request: Request) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            lead_core.assign(conn, lead_id, body.assigned_to, ACTOR)
            detail = lead_detail(conn, lead_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No such lead") from exc
    return detail or {}


@router.get("/queue")
def queue(request: Request) -> dict[str, int]:
    return outbox_queue.count_by_status(_container(request).db)


@router.get("/jobs/dead")
def dead_jobs(request: Request) -> list[dict[str, Any]]:
    return outbox_queue.list_dead(_container(request).db)


class ReplayJobs(BaseModel):
    id: int | None = None


@router.post("/jobs/dead/replay")
def replay_dead_jobs(body: ReplayJobs, request: Request) -> dict[str, int]:
    return {"requeued": outbox_queue.requeue_dead(_container(request).db, ACTOR, body.id)}


@router.get("/quarantine")
def quarantine(request: Request) -> list[dict[str, Any]]:
    with _container(request).db.transaction() as conn:
        return ingestion.list_quarantine(conn)


@router.post("/quarantine/{quarantine_id}/replay")
def replay_quarantine(quarantine_id: int, request: Request) -> dict[str, int]:
    try:
        with _container(request).db.transaction() as conn:
            result = ingestion.replay_quarantined(conn, quarantine_id, ACTOR)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"accepted": result.accepted, "duplicates": result.duplicates}


@router.get("/switches")
def switches(request: Request) -> dict[str, Any]:
    container = _container(request)
    settings = container.settings
    with container.db.transaction() as conn:
        current = [vars(s) for s in list_switches(conn)]
    return {
        # Config decides what may ever be sent; a switch can only stop more of it.
        "armed": {
            "outbound_enabled": settings.outbound_enabled,
            "channels": settings.channel_flags,
        },
        "switches": current,
    }


class SwitchChange(BaseModel):
    engaged: bool
    reason: str = Field(default="", max_length=200)


@router.post("/switches/{scope}")
def change_switch(scope: str, body: SwitchChange, request: Request) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            switch = set_switch(conn, scope, body.engaged, ACTOR, body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return vars(switch)


@router.get("/followups")
def followups(request: Request, include_cancelled: bool = False) -> dict[str, Any]:
    container = _container(request)
    settings = container.settings
    with container.db.transaction() as conn:
        entries = scheduler.list_entries(conn, include_cancelled=include_cancelled)
        counts = scheduler.status_counts(conn)
    start, end = settings.contact_hours_start, settings.contact_hours_end
    return {
        "enabled": settings.followup_enabled,
        "approved_by": settings.contact_rules_approved_by,
        "delays_minutes": settings.followup_delays_minutes,
        "contact_hours": f"{start:02d}:00-{end:02d}:00 {settings.default_timezone}",
        "max_per_day": settings.contact_max_followups_per_day,
        "counts": counts,
        "entries": entries,
    }


@router.get("/audit")
def audit_trail(
    request: Request, limit: Annotated[int, Query(ge=1, le=200)] = 50
) -> list[dict[str, str]]:
    with _container(request).db.transaction() as conn:
        return audit.recent(conn, limit)


def _profile_view(container: Container) -> dict[str, Any]:
    profile = container.profiles.current()
    shipping = container.catalogue.shipping
    return {
        "profile": container.profiles.raw(),
        "warnings": profile_warnings(profile, shipping.free_above, shipping.fee),
        "voice_agent": container.voice_agent.status(),
        "channels": ["whatsapp", "voice"],
    }


@router.get("/profile")
def business_profile(request: Request) -> dict[str, Any]:
    return _profile_view(_container(request))


class ProfileSave(BaseModel):
    expected_version: int = Field(ge=1)
    profile: dict[str, Any]


def _saved(container: Container, action: str, profile: BusinessProfile) -> dict[str, Any]:
    with container.db.transaction() as conn:
        audit.record(conn, ACTOR, action, f"business_profile:{profile.business_id}",
                     f"version {profile.version}")  # fmt: skip
    container.voice_agent.publish(profile)
    return _profile_view(container)


@router.put("/profile")
def save_business_profile(body: ProfileSave, request: Request) -> dict[str, Any]:
    """Saves a new version, then starts publishing the voice agent in the background."""
    container = _container(request)
    try:
        profile = container.profiles.save(body.profile, body.expected_version, ACTOR)
    except ProfileConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ProfileError as exc:
        raise HTTPException(status_code=422, detail={"errors": exc.errors}) from exc
    return _saved(container, "profile.save", profile)


@router.get("/profile/history")
def business_profile_history(request: Request) -> list[dict[str, Any]]:
    return _container(request).profiles.history()


class ProfileRestore(BaseModel):
    expected_version: int = Field(ge=1)


@router.post("/profile/restore/{version}")
def restore_business_profile(
    version: int, body: ProfileRestore, request: Request
) -> dict[str, Any]:
    container = _container(request)
    try:
        profile = container.profiles.restore(version, body.expected_version, ACTOR)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ProfileConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ProfileError as exc:
        raise HTTPException(status_code=422, detail={"errors": exc.errors}) from exc
    return _saved(container, "profile.restore", profile)


@router.get("/profile/voice")
def voice_agent_status(request: Request) -> dict[str, Any]:
    return _container(request).voice_agent.status()


@router.post("/profile/voice/publish")
def publish_voice_agent(request: Request) -> dict[str, Any]:
    container = _container(request)
    return container.voice_agent.publish(container.profiles.current())


@router.post("/voice/turn")
async def voice_turn(
    request: Request, phone: Annotated[str, Query(pattern=r"^\+?[1-9]\d{6,14}$")]
) -> dict[str, str]:
    """Posts raw audio (e.g. Content-Type: audio/wav) as the customer's turn on a call.

    Returns what was heard, the agent's reply as text, and the reply spoken as base64 audio.
    """
    container = _container(request)
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio too large")
    audio = await request.body()
    if not audio or len(audio) > MAX_AUDIO_BYTES:
        status = 413 if audio else 400
        raise HTTPException(status_code=status, detail="Send 1 byte to 10 MB of audio")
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
