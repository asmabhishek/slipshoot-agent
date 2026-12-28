"""Composition root: builds the application. The only place that wires modules together."""

from __future__ import annotations

import logging
import secrets
from collections.abc import AsyncIterator, Awaitable, Callable, Mapping
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from functools import cache

import httpx
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from salesagent import (
    agent_runtime,
    audit,
    contact_policy,
    conversation_flow,
    handover_tasks,
    ingestion,
    knowledge,
    lead_core,
    observability,
    orders,
    outbox_queue,
    scheduler,
    staff_accounts,
)
from salesagent.adapters.whatsapp import WhatsAppAdapter
from salesagent.agent_runtime import AgentRuntime
from salesagent.api import auth, health, internal_agent, local, local_users, staff_auth, webhooks
from salesagent.config import Settings, get_settings
from salesagent.contact_policy import ContactRules, PolicyEngine, TemplateRegistry
from salesagent.container import Container
from salesagent.conversation_flow import ConversationFlow, FollowupConfig, HandoverConfig
from salesagent.dispatcher import ChannelAdapter, Dispatcher
from salesagent.ingestion import WHATSAPP_JOB
from salesagent.knowledge import Catalogue, ProfileStore
from salesagent.llm_gateway import Gateways, build_gateways
from salesagent.llm_gateway.factory import entra_token_provider
from salesagent.persistence import Database, ModuleSchema
from salesagent.voice_agent import (
    FOUNDRY_SCOPE,
    FoundryAgents,
    VoicePublisher,
    build_definition,
)
from salesagent.worker import Worker

logger = logging.getLogger(__name__)

# Each module owns its tables. To change one after release, add a Migration to that module's
# list; never edit a baseline (see persistence/migrations.py).
MODULES = [
    ModuleSchema("audit", audit.SCHEMA),
    ModuleSchema("knowledge", knowledge.SCHEMA),
    ModuleSchema("outbox_queue", outbox_queue.SCHEMA),
    ModuleSchema("ingestion", ingestion.SCHEMA),
    ModuleSchema("scheduler", scheduler.SCHEMA),
    ModuleSchema("lead_core", lead_core.SCHEMA, tuple(lead_core.MIGRATIONS)),
    ModuleSchema("orders", orders.SCHEMA, tuple(orders.MIGRATIONS)),
    ModuleSchema("contact_policy", contact_policy.SCHEMA),
    ModuleSchema("staff_accounts", staff_accounts.SCHEMA),
    ModuleSchema("handover_tasks", handover_tasks.SCHEMA, tuple(handover_tasks.MIGRATIONS)),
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
    foundry_agents: FoundryAgents | None = None,
    token_verifier: auth.EntraTokenVerifier | None = None,
) -> FastAPI:
    """``adapters``, ``gateways``, ``clock`` and ``foundry_agents`` let tests substitute the
    channel adapters, the model, the time and Foundry; otherwise they are built from settings."""
    settings = settings or get_settings()
    observability.configure_logging(settings.log_level)
    db = Database(settings.database_url, auth=settings.database_auth)
    applied = db.migrate(MODULES)
    if applied:
        logger.info("database migrated: %s", "; ".join(applied))
    catalogue = Catalogue.load(settings.catalogue_path)
    profiles = ProfileStore(settings.business_profile_path, db)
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

    def offering() -> str:
        profile = profiles.current()
        return profile.offering[profile.default_language]

    gateways = gateways or build_gateways(settings, offering)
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
        AgentRuntime(gateways.text, catalogue, profiles.current, clock),
        PolicyEngine(settings.channel_outbound_allowed, policy_key, rules, templates),
        Dispatcher(adapters, policy_key, clock),
        gateways.voice,
        FollowupConfig(
            tuple(settings.followup_delays_minutes) if settings.followup_enabled else (),
            timedelta(minutes=settings.followup_max_late_minutes),
        ),
        clock,
        HandoverConfig(
            timedelta(minutes=settings.handover_wait_minutes),
            timedelta(minutes=settings.staff_idle_minutes),
            settings.default_timezone,
            sales_staff=tuple(u.name for u in local_users.USERS if u.role == "sales"),
            managers=tuple(u.name for u in local_users.USERS if u.role == "manager"),
        ),
    )
    foundry_client: httpx.Client | None = None
    if foundry_agents is None and settings.foundry_project_endpoint:
        foundry_client = httpx.Client(timeout=30.0)
        foundry_agents = FoundryAgents(
            settings.foundry_project_endpoint,
            entra_token_provider(
                cli_only=settings.voice_agent_auth == "azure_cli", scope=FOUNDRY_SCOPE
            ),
            foundry_client,
        )
    voice_agent = VoicePublisher(
        foundry_agents,
        settings.voice_agent_name,
        lambda profile: build_definition(
            profile, catalogue, settings.voice_agent_model, settings.voice_agent_voice
        ),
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
            if foundry_client:
                foundry_client.close()

    app = FastAPI(title="AI Sales Agent", version="0.1.0", lifespan=lifespan)
    if settings.cors_allowed_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_allowed_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    @app.middleware("http")
    async def correlate(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        with observability.bind(request.headers.get(observability.HEADER)) as correlation_id:
            response = await call_next(request)
        response.headers[observability.HEADER] = correlation_id
        return response

    app.state.settings = settings
    app.state.container = Container(
        settings, db, flow, catalogue, profiles, voice_agent, clock,
        _login_key(settings),
        staff_accounts.SessionPolicy(
            idle=timedelta(minutes=settings.session_idle_minutes),
            absolute=timedelta(hours=settings.session_absolute_hours),
        ),
    )  # fmt: skip
    app.state.worker = worker
    _bootstrap_admin(settings, db, clock)
    if token_verifier is not None:
        app.state.token_verifier = token_verifier
    elif settings.entra_tenant_id and settings.entra_audience:
        app.state.token_verifier = auth.EntraTokenVerifier(
            settings.entra_tenant_id,
            settings.entra_audience,
            settings.entra_issuer,
        )
    app.include_router(health.router)
    # Inbound capture is live wherever a webhook secret exists, even before outbound is set up.
    if settings.simulator_enabled or settings.simulator_webhook_secret is not None:
        app.include_router(webhooks.router)
    app.include_router(internal_agent.router)
    app.include_router(staff_auth.auth_router)
    app.include_router(staff_auth.accounts_router)
    app.include_router(local.staff_router)
    if settings.env == "local":
        app.include_router(local.router)
    return app


def _login_key(settings: Settings) -> staff_accounts.LoginKey:
    if settings.login_private_key is not None and settings.login_private_key.get_secret_value():
        return staff_accounts.LoginKey.from_pem(settings.login_private_key.get_secret_value())
    if settings.env != "local":
        logger.warning(
            "SALESAGENT_LOGIN_PRIVATE_KEY is not set; using an in-memory sign-in key, "
            "which only works with a single replica"
        )
    return _process_login_key()


@cache
def _process_login_key() -> staff_accounts.LoginKey:
    """One generated key per process: key generation is slow and apps may be built repeatedly."""
    return staff_accounts.LoginKey.generate()


def _bootstrap_admin(settings: Settings, db: Database, clock: Callable[[], datetime]) -> None:
    password = settings.bootstrap_admin_password
    if not settings.bootstrap_admin_username or password is None:
        return
    try:
        with db.transaction() as conn:
            admin = staff_accounts.bootstrap_admin(
                conn, settings.bootstrap_admin_username, password.get_secret_value(), clock()
            )
    except (staff_accounts.AccountError, staff_accounts.PasswordPolicyError) as exc:
        raise RuntimeError(f"Cannot create the bootstrap admin: {exc}") from exc
    if admin is not None:
        logger.info("created bootstrap admin account %s", admin.username)
