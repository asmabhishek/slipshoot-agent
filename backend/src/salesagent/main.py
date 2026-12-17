"""Composition root: builds the application. The only place that wires modules together."""

from __future__ import annotations

import secrets
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI

from salesagent import (
    agent_runtime,
    audit,
    contact_policy,
    conversation_flow,
    handover_tasks,
    ingestion,
    lead_core,
    orders,
    outbox_queue,
)
from salesagent.adapters.whatsapp import WhatsAppAdapter
from salesagent.agent_runtime import AgentRuntime
from salesagent.api import health, local, webhooks
from salesagent.config import Settings, get_settings
from salesagent.contact_policy import PolicyEngine
from salesagent.container import Container
from salesagent.conversation_flow import ConversationFlow
from salesagent.dispatcher import ChannelAdapter, Dispatcher
from salesagent.ingestion import WHATSAPP_JOB
from salesagent.knowledge import Catalogue
from salesagent.llm_gateway import Gateways, build_gateways
from salesagent.persistence import Database
from salesagent.worker import Worker

SCHEMAS = [
    audit.SCHEMA,
    outbox_queue.SCHEMA,
    ingestion.SCHEMA,
    lead_core.SCHEMA,
    orders.SCHEMA,
    contact_policy.SCHEMA,
    handover_tasks.SCHEMA,
    agent_runtime.SCHEMA,
    conversation_flow.SCHEMA,
]


def create_app(
    settings: Settings | None = None,
    adapters: Mapping[str, ChannelAdapter] | None = None,
    gateways: Gateways | None = None,
) -> FastAPI:
    """``adapters`` and ``gateways`` let tests substitute the channel adapters and the model;
    otherwise they are built from settings."""
    settings = settings or get_settings()
    db = Database(settings.database_url)
    db.migrate(SCHEMAS)
    catalogue = Catalogue.load(settings.catalogue_path)
    policy_key = secrets.token_bytes(32)

    client: httpx.Client | None = None
    if adapters is None:
        adapters = {}
        if settings.simulator_enabled:
            token = settings.simulator_access_token
            if token is None:
                raise RuntimeError("SALESAGENT_SIMULATOR_ACCESS_TOKEN is required")
            client = httpx.Client(timeout=10.0)
            adapters = {
                "whatsapp": WhatsAppAdapter(
                    settings.simulator_base_url,
                    settings.simulator_phone_number_id,
                    token.get_secret_value(),
                    client,
                )
            }

    gateways = gateways or build_gateways(settings)
    flow = ConversationFlow(
        db,
        AgentRuntime(gateways.text, catalogue),
        PolicyEngine(settings.channel_outbound_allowed, policy_key),
        Dispatcher(adapters, policy_key),
        gateways.voice,
    )
    worker = Worker(db, {WHATSAPP_JOB: flow.handle_whatsapp_event})

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if settings.worker_enabled:
            worker.start(settings.worker_poll_seconds)
        try:
            yield
        finally:
            worker.stop()
            gateways.close()
            if client:
                client.close()

    app = FastAPI(title="AI Sales Agent", version="0.1.0", lifespan=lifespan)
    app.state.settings = settings
    app.state.container = Container(settings, db, flow)
    app.state.worker = worker
    app.include_router(health.router)
    if settings.simulator_enabled:
        app.include_router(webhooks.router)
    if settings.env == "local":
        app.include_router(local.router)
    return app
