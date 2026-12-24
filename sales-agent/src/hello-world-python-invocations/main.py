# Copyright (c) Microsoft. All rights reserved.

"""Hello World — Bring Your Own Invocations agent.

Minimal hosted agent that forwards user input to a Foundry model via the
Responses API and returns the reply through the Invocations protocol.

This sample demonstrates the simplest possible BYO integration: the protocol
SDK (``azure-ai-agentserver-invocations``) handles the HTTP contract and
session resolution, and you supply the model call using the Foundry SDK.

Unlike the Responses protocol, the Invocations protocol does **not** provide
built-in server-side conversation history. This agent maintains an in-memory
session store keyed by ``agent_session_id``. In production, replace it with
durable storage (Redis, Cosmos DB, etc.) so history survives restarts.

Required environment variables:
    FOUNDRY_PROJECT_ENDPOINT: Foundry project endpoint (auto-injected in hosted containers)
    AZURE_AI_MODEL_DEPLOYMENT_NAME: Model deployment name (declared in agent.manifest.yaml)

Usage::

    # Set environment variables
    export FOUNDRY_PROJECT_ENDPOINT="https://<account>.services.ai.azure.com/api/projects/<project>"
    export AZURE_AI_MODEL_DEPLOYMENT_NAME="gpt-5.4-mini"

    # Start the agent
    python main.py

    # Turn 1 — start a new conversation
    curl -sS -N -X POST "http://localhost:8088/invocations?agent_session_id=chat-001" \\
        -H "Content-Type: application/json" \\
        -d '{"message": "What is Microsoft Foundry?"}'

    # Turn 2 — continue the same conversation
    curl -sS -N -X POST "http://localhost:8088/invocations?agent_session_id=chat-001" \\
        -H "Content-Type: application/json" \\
        -d '{"message": "What hosted agent options does it offer?"}'
"""

import json
import logging
import os

import httpx
from azure.ai.agentserver.invocations import InvocationAgentServerHost
from azure.ai.projects.aio import AIProjectClient
from azure.identity.aio import DefaultAzureCredential
from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse

logger = logging.getLogger(__name__)

if not os.environ.get("APPLICATIONINSIGHTS_CONNECTION_STRING"):
    logger.warning(
        "APPLICATIONINSIGHTS_CONNECTION_STRING not set — traces will not be sent to "
        "Application Insights. Set it to enable local telemetry. "
        "(This variable is auto-injected in hosted Foundry containers — do not declare it in agent.manifest.yaml.)"
    )

# Backend bridge settings: when SALESAGENT_BACKEND_URL is set, every Invocations turn is forwarded
# to the shared salesagent API (/internal/agent/turn) so the Foundry agent runs the real
# deterministic AgentRuntime, Business Profile, catalogue, carts, orders, and handover routing.
_backend_url = os.environ.get("SALESAGENT_BACKEND_URL", "").strip().rstrip("/")
_backend_scope = os.environ.get("SALESAGENT_BACKEND_SCOPE", "").strip()

_endpoint = os.environ.get("FOUNDRY_PROJECT_ENDPOINT", "").strip()
_model = os.environ.get("AZURE_AI_MODEL_DEPLOYMENT_NAME", "").strip()

if not _backend_url and not _endpoint:
    raise EnvironmentError(
        "Set SALESAGENT_BACKEND_URL (recommended) or FOUNDRY_PROJECT_ENDPOINT before starting."
    )
if not _backend_url and not _model:
    raise EnvironmentError(
        "AZURE_AI_MODEL_DEPLOYMENT_NAME is required when SALESAGENT_BACKEND_URL is not set."
    )

_credential = DefaultAzureCredential()
_project_client = AIProjectClient(endpoint=_endpoint, credential=_credential) if _endpoint else None
_openai_client = _project_client.get_openai_client() if _project_client else None
_http_client = httpx.AsyncClient(timeout=60.0)

app = InvocationAgentServerHost()

# Fallback in-memory history (only used when SALESAGENT_BACKEND_URL is not configured).
_history: list[dict[str, str]] = []


async def _forward_to_backend(session_id: str, user_message: str) -> str:
    headers: dict[str, str] = {"Content-Type": "application/json"}
    if _backend_scope:
        token = await _credential.get_token(_backend_scope)
        headers["Authorization"] = f"Bearer {token.token}"
    response = await _http_client.post(
        f"{_backend_url}/internal/agent/turn",
        json={"session_id": session_id, "message": user_message, "channel": "foundry"},
        headers=headers,
    )
    response.raise_for_status()
    payload = response.json()
    return str(payload["reply"])


@app.invoke_handler
async def handle_invoke(request: Request):
    """Handle a streaming multi-turn chat request."""
    try:
        body = await request.body()
        if not body:
            raise ValueError("empty body")
        try:
            data = json.loads(body)
        except json.JSONDecodeError:
            user_message = body.decode("utf-8", errors="replace").strip()
        else:
            if isinstance(data, dict):
                user_message = data.get("message") or data.get("input") or ""
            else:
                user_message = body.decode("utf-8", errors="replace").strip()
        if not isinstance(user_message, str) or not user_message.strip():
            raise ValueError("missing message text")
    except ValueError:
        return JSONResponse(
            status_code=400,
            content={
                "error": "invalid_request",
                "message": (
                    'Request body must be a non-empty JSON object with a "message" (or "input") '
                    'string, or a plain-text body, e.g. {"message": "Hi"}'
                ),
            },
        )

    session_id = str(getattr(request.state, "session_id", "") or "default-session")
    invocation_id = str(getattr(request.state, "invocation_id", "") or "")
    logger.info("Processing invocation %s (session %s)", invocation_id, session_id)

    if _backend_url:
        try:
            reply_text = await _forward_to_backend(session_id, user_message)
        except httpx.HTTPError as exc:
            logger.exception("Backend agent turn failed for session %s", session_id)
            return JSONResponse(
                status_code=502,
                content={"error": "backend_unavailable", "message": str(exc)},
            )

        async def backend_event_generator():
            yield f"data: {json.dumps({'type': 'token', 'content': reply_text})}\n\n"
            yield f"data: {json.dumps({'type': 'done', 'full_text': reply_text})}\n\n"

        return StreamingResponse(
            backend_event_generator(),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache"},
        )

    _history.append({"role": "user", "content": user_message})

    async def fallback_event_generator():
        assert _openai_client is not None
        full_reply = ""
        async for event in await _openai_client.responses.create(
            model=_model,
            instructions="You are a helpful AI assistant.",
            input=list(_history),
            store=False,
            stream=True,
        ):
            if event.type == "response.output_text.delta":
                full_reply += event.delta
                yield f"data: {json.dumps({'type': 'token', 'content': event.delta})}\n\n"

        yield f"data: {json.dumps({'type': 'done', 'full_text': full_reply})}\n\n"
        _history.append({"role": "assistant", "content": full_reply})

    return StreamingResponse(
        fallback_event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache"},
    )

if __name__ == "__main__":
    app.run()
