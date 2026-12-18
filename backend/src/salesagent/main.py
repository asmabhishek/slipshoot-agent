"""Composition root: builds the application. The only place that wires modules together."""

from __future__ import annotations

import logging
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta

import httpx
from fastapi import FastAPI, Request, Response

from salesagent import (
    agent_runtime,
    audit,
    contact_policy,
    conversation_flow,
    handover_tasks,
    ingestion,
    lead_core,
    observability,
    orders,
    outbox_queue,
    scheduler,
)
from salesagent.adapters.whatsapp import WhatsAppAdapter
from salesagent.agent_runtime import AgentRuntime
from salesagent.api import health, local, webhooks
from salesagent.config import Settings, get_settings
from salesagent.contact_policy import ContactRules, PolicyEngine, TemplateRegistry
from salesagent.container import Container
from salesagent.conversation_flow import ConversationFlow, FollowupConfig
from salesagent.dispatcher import ChannelAdapter, Dispatcher
from salesagent.ingestion import WHATSAPP_JOB
from salesagent.knowledge import Catalogue
from salesagent.llm_gateway import Gateways, build_gateways
from salesagent.persistence import Database, ModuleSchema
from salesagent.worker import Worker

logger = logging.getLogger(__name__)

# Each module owns its tables. To change one after release, add a Migration to that module's
# list; never edit a baseline (see persistence/migrations.py).
MODULES = [
    ModuleSchema("audit", audit.SCHEMA),
    ModuleSchema("outbox_queue", outbox_queue.SCHEMA),
    ModuleSchema("ingestion", ingestion.SCHEMA),
    ModuleSchema("scheduler", scheduler.SCHEMA),
    ModuleSchema("lead_core", lead_core.SCHEMA),
    ModuleSchema("orders", orders.SCHEMA),
    ModuleSchema("contact_policy", contact_policy.SCHEMA),
    ModuleSchema("handover_tasks", handover_tasks.SCHEMA),
    ModuleSchema("agent_runtime", agent_runtime.SCHEMA),
    ModuleSchema(
        "conversation_flow", conversation_flow.SCHEMA, tuple(conversation_flow.MIGRATIONS)
    ),
]
SCHEMAS = MODULES  # the name older tests use


def create_app(
    settings: Settings | None = None,
    adapters: Mapping[str, ChannelAdapter] | None = None,
    gateways: Gateways | None = None,
    clock: Callable[[], datetime] | None = None,
) -> FastAPI:
    """``adapters``, ``gateways`` and ``clock`` let tests substitute the channel adapters, the
    model and the time; otherwise they are built from settings and the real clock."""
    settings = settings or get_settings()
    observability.configure_logging(settings.log_level)
    db = Database(settings.database_url)
    applied = db.migrate(MODULES)
    if applied:
        logger.info("database migrated: %s", "; ".join(applied))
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
    clock = clock or (lambda: datetime.now(UTC))
    rules = ContactRules(
        followups_enabled=settings.followup_enabled,
        approved_by=settings.contact_rules_approved_by.strip(),
        hours_start=settings.contact_hours_start,
        hours_end=settings.contact_hours_end,
        timezone=settings.default_timezone,
        max_followups_per_day=settings.contact_max_followups_per_day,
    )
    templates = TemplateRegistry.load(settings.templates_path)
    flow = ConversationFlow(
        db,
        AgentRuntime(gateways.text, catalogue),
        PolicyEngine(settings.channel_outbound_allowed, policy_key, rules, templates),
        Dispatcher(adapters, policy_key, clock),
        gateways.voice,
        FollowupConfig(
            tuple(settings.followup_delays_minutes) if settings.followup_enabled else (),
            timedelta(minutes=settings.followup_max_late_minutes),
        ),
        clock,
    )
    worker = Worker(
        db,
        {WHATSAPP_JOB: flow.handle_whatsapp_event, scheduler.DUE_JOB: flow.handle_schedule_due},
        [lambda: scheduler.tick(db, clock(), settings.followup_max_per_minute)],
    )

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

    @app.middleware("http")
    async def correlate(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        with observability.bind(request.headers.get(observability.HEADER)) as correlation_id:
            response = await call_next(request)
        response.headers[observability.HEADER] = correlation_id
        return response

    app.state.settings = settings
    app.state.container = Container(settings, db, flow)
    app.state.worker = worker
    app.include_router(health.router)
    if settings.simulator_enabled:
        app.include_router(webhooks.router)
    if settings.env == "local":
        app.include_router(local.router)
    return app
