"""Internal Managed-Identity-protected endpoints called by the Microsoft Foundry Hosted Agent."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from salesagent.api.auth import EntraTokenVerifier, extract_bearer_token
from salesagent.config import Settings
from salesagent.container import Container

router = APIRouter(prefix="/internal/agent", tags=["internal"])


def _verify_internal_caller(request: Request) -> str:
    settings: Settings = request.app.state.settings
    if settings.env == "local":
        return "local-agent"
    verifier: EntraTokenVerifier | None = getattr(request.app.state, "token_verifier", None)
    if verifier is None:
        raise HTTPException(status_code=503, detail="The internal agent API is not configured")
    claims = verifier.decode_claims(extract_bearer_token(request))
    caller_oid = str(claims.get("oid") or claims.get("sub") or "").strip()
    allowed = {p.strip() for p in settings.internal_agent_allowed_principal_ids if p.strip()}
    roles = claims.get("roles") or []
    if isinstance(roles, str):
        roles = [roles]
    has_agent_role = any(isinstance(r, str) and r.strip().lower() == "agent.invoke" for r in roles)
    if (allowed and caller_oid in allowed) or has_agent_role:
        return caller_oid or "agent"
    raise HTTPException(
        status_code=403,
        detail="Caller identity is not authorized to invoke internal agent endpoints",
    )


class AgentTurnRequest(BaseModel):
    session_id: str = Field(min_length=1, max_length=200)
    message: str = Field(min_length=1, max_length=4000)
    channel: str = Field(default="foundry", pattern=r"^[a-z][a-z0-9_]{1,30}$")


@router.post("/turn")
async def agent_turn(
    body: AgentTurnRequest,
    request: Request,
    _: str = Depends(_verify_internal_caller),
) -> dict[str, Any]:
    container: Container = request.app.state.container
    try:
        result = await run_in_threadpool(
            container.flow.direct_turn,
            body.session_id,
            body.message,
            body.channel,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return {
        "reply": result.reply,
        "step": result.step,
        "language": result.language,
        "handover_reason": result.handover_reason,
        "order_confirmed": result.order_confirmed,
        "lead_id": result.lead_id,
        "conversation_id": result.conversation_id,
    }
