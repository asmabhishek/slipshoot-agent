"""Staff endpoints, mounted twice: ``/api/staff`` (every environment) and ``/local`` (ENV=local).

``/api/staff/*`` requires a signed-in staff account (see ``auth``). ``/local/*`` is the loopback
automation harness for tests and scripts: it names a stand-in user in ``X-Local-User`` (see
``local_users``). Every ``/local`` route refuses requests whose Host is not loopback (DNS
rebinding) and every state-changing request must carry ``X-Local-Admin: 1``, which a web page on
another origin cannot send without a CORS preflight this API never allows.
"""

from __future__ import annotations

import base64
import re
from datetime import UTC, date, timedelta
from typing import Annotated, Any, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import AwareDatetime, BaseModel, Field

from salesagent import (
    audit,
    handover_tasks,
    ingestion,
    lead_core,
    orders,
    outbox_queue,
    scheduler,
    staff_accounts,
)
from salesagent.agent_runtime import cart_changed_by_staff
from salesagent.api.auth import StaffUser, current_staff_user, require_roles
from salesagent.api.local_users import USERS
from salesagent.config import LOOPBACK_HOSTS
from salesagent.contact_policy import list_switches, set_switch
from salesagent.container import Container
from salesagent.conversation_flow import (
    DeliveryRetry,
    LeadFilter,
    VoiceUnavailable,
    can_see_lead,
    conversation_detail,
    lead_detail,
    list_conversations,
    list_leads,
    ownership_status,
    staff_roster,
    workday,
)
from salesagent.conversation_flow.reporting import Period, team_overview
from salesagent.knowledge import BusinessProfile, ProfileConflict, ProfileError, profile_warnings
from salesagent.llm_gateway import LlmError, LlmUnavailable
from salesagent.persistence import DbConnection
from salesagent.staff_accounts import Account

AnyUser = Annotated[StaffUser, Depends(current_staff_user)]
Manager = Annotated[StaffUser, Depends(require_roles("admin", "manager"))]
Admin = Annotated[StaffUser, Depends(require_roles("admin"))]
ADMIN_HEADER = "x-local-admin"


def local_only(request: Request) -> None:
    if (request.url.hostname or "") not in LOOPBACK_HOSTS:
        raise HTTPException(status_code=403, detail="Use a loopback address")
    if request.method not in ("GET", "HEAD") and request.headers.get(ADMIN_HEADER) != "1":
        raise HTTPException(status_code=403, detail="Missing X-Local-Admin header")
    request.state.local_harness = True


_routes = APIRouter()

MAX_AUDIO_BYTES = 10_000_000
FIRST_VISIT_LOOKBACK = timedelta(days=7)


def _container(request: Request) -> Container:
    container: Container = request.app.state.container
    return container


def _own_lead(conn: DbConnection, lead_id: int, user: StaffUser) -> None:
    """A salesperson changes only leads that are theirs. Managers and admins change any."""
    if user.scope is None:
        return
    detail = lead_detail(conn, lead_id, user.scope)
    if detail is None:
        raise LookupError(f"No lead {lead_id}")
    if detail["assigned_to"] != user.name:
        raise HTTPException(status_code=403, detail="A manager must assign this customer first")


@_routes.get("/me")
def me(request: Request, user: AnyUser) -> dict[str, Any]:
    account: Account | None = getattr(request.state, "account", None)
    if account is None:
        return {"id": user.id, "name": user.name, "role": user.role, "auth_mode": "local"}
    return {
        "id": user.id,
        "name": user.name,
        "role": user.role,
        "auth_mode": "password",
        "account_id": account.id,
        "full_name": account.full_name,
        "must_change_password": account.must_change_password,
    }


@_routes.get("/users")
def local_users(request: Request, _: AnyUser) -> list[dict[str, str]]:
    """Everyone a lead can be assigned to or a chat handed to."""
    if getattr(request.state, "local_harness", False):
        return [{"id": u.id, "name": u.name, "role": u.role} for u in USERS]
    with _container(request).db.transaction() as conn:
        accounts = staff_accounts.list_accounts(conn)
    return [
        {"id": a.username, "name": a.display_name, "role": a.role} for a in accounts if a.active
    ]


@_routes.get("/workday")
def my_workday(request: Request, user: AnyUser) -> dict[str, Any]:
    """What needs this person now, who is approaching, and what the agent did since last time."""
    container = _container(request)
    now = container.clock()
    with container.db.transaction() as conn:
        seen = handover_tasks.seen_at(conn, user.id)
        since = seen or now - FIRST_VISIT_LOOKBACK
        view = workday(
            conn, user.scope, since, now.astimezone(ZoneInfo(container.settings.default_timezone))
        )
    return {
        "generated_at": now.astimezone(UTC).isoformat(timespec="microseconds"),
        "since": since.isoformat(),
        "first_visit": seen is None,
        **view,
    }


@_routes.get("/team-overview")
def overview(request: Request, user: Manager, period: Period = "7d") -> dict[str, Any]:
    container = _container(request)
    now = container.clock().astimezone(ZoneInfo(container.settings.default_timezone))
    with container.db.transaction() as conn:
        sales = staff_roster(conn, container.flow.handover).sales
        report = team_overview(conn, now, period, list(sales))
    if user.role == "admin":
        jobs = outbox_queue.count_by_status(container.db)
        state = switches(request, user)
        report["health"] = {
            "queue": jobs.get("pending", 0) + jobs.get("running", 0),
            "dead": jobs.get("dead", 0),
            "outbound_enabled": state["armed"]["outbound_enabled"],
            "engaged_scopes": [s["scope"] for s in state["switches"] if s["engaged"]],
        }
    return report


class CaughtUp(BaseModel):
    up_to: AwareDatetime  # generated_at of the view that was read, so later events stay new


@_routes.post("/workday/seen")
def caught_up(body: CaughtUp, request: Request, user: AnyUser) -> dict[str, str]:
    container = _container(request)
    up_to = min(body.up_to, container.clock())
    with container.db.transaction() as conn:
        handover_tasks.mark_seen(conn, user.id, up_to)
    return {"seen_at": up_to.isoformat()}


@_routes.post("/tasks/{task_id}/done")
def finish_task(task_id: int, request: Request, user: AnyUser) -> dict[str, str]:
    try:
        with _container(request).db.transaction() as conn:
            _own_lead(conn, handover_tasks.task_lead_id(conn, task_id), user)
            handover_tasks.finish_task(conn, task_id, user.name)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No such task") from exc
    return {"status": "done"}


@_routes.get("/conversations")
def conversations(request: Request, user: Manager) -> list[dict[str, Any]]:
    with _container(request).db.transaction() as conn:
        return list_conversations(conn)


@_routes.get("/simulator/chat")
def simulator_chat(request: Request, user: AnyUser, message_id: str) -> dict[str, Any]:
    """Match an actual inbound receipt, never a name or a masked phone suffix."""
    container = _container(request)
    if not container.settings.simulator_enabled:
        raise HTTPException(status_code=404, detail="Simulator disabled")
    with container.db.transaction() as conn:
        row = conn.execute(
            "SELECT c.id, c.lead_id, l.assigned_to FROM message m "
            "JOIN conversation c ON m.conversation_id = c.id JOIN lead l ON l.id = c.lead_id "
            "WHERE m.provider_message_id = ? AND m.direction = 'in' AND c.channel = 'whatsapp'",
            (message_id,),
        ).fetchone()
        if not row or not can_see_lead(conn, row["lead_id"], user.scope):
            return {"accessible": False}
        cid = row["id"]
        authors = conn.execute(
            "SELECT provider_message_id, purpose, author FROM message WHERE conversation_id = ? "
            "AND direction = 'out' AND provider_message_id IS NOT NULL ORDER BY id DESC LIMIT 500",
            (cid,),
        )
        trace = conn.execute(
            "SELECT at, actor, action, detail FROM audit_event WHERE subject = ? "
            "AND action LIKE 'conversation.%' ORDER BY id DESC LIMIT 30",
            (f"conversation:{cid}",),
        )
        return {
            **dict(row),
            "accessible": True,
            "answering": ownership_status(conn, cid, container.flow.handover, container.clock()),
            "authors": {
                m["provider_message_id"]: m["author"] if m["purpose"] == "staff" else "AI Agent"
                for m in authors
            },
            "trace": [dict(event) for event in trace],
        }


@_routes.get("/conversations/{conversation_id}")
def conversation(conversation_id: int, request: Request, user: AnyUser) -> dict[str, Any]:
    with _container(request).db.transaction() as conn:
        detail = conversation_detail(conn, conversation_id)
        if detail and not can_see_lead(conn, detail["lead_id"], user.scope):
            detail = None  # the same answer as for one that does not exist
    if detail is None:
        raise HTTPException(status_code=404, detail="No such conversation")
    with _container(request).db.transaction() as conn:
        detail["answering"] = ownership_status(
            conn, conversation_id, _container(request).flow.handover, _container(request).clock()
        )
        detail["cart"] = _cart_view(conn, detail["lead_id"], _container(request))
    return detail


def _cart_view(conn: DbConnection, lead_id: int, container: Container) -> dict[str, Any]:
    """The open cart and any deal on it, as the salesperson sees it."""
    draft = orders.get_draft(conn, lead_id)
    if draft is None:
        return {"lines": [], "discount_pct": 0, "deal_by": None, "deal_note": None,
                "subtotal": 0, "discount": 0, "shipping": 0, "total": 0}  # fmt: skip
    shipping = container.catalogue.shipping
    amounts = orders.order_totals(draft, shipping.free_above, shipping.fee)
    return {
        "lines": [{**vars(line), "amount": line.amount} for line in draft.lines],
        "discount_pct": draft.discount_pct,
        "deal_by": draft.deal_by,
        "deal_note": draft.deal_note,
        **vars(amounts),
    }


@_routes.get("/catalogue")
def catalogue_items(request: Request, user: AnyUser) -> list[dict[str, Any]]:
    """Products and sizes, for recording a deal."""
    return [
        {
            "id": p.id,
            "name": p.name,
            "variants": [{"id": v.id, "label": v.label, "price": v.price} for v in p.variants],
        }
        for p in _container(request).catalogue.products
    ]


class DealLine(BaseModel):
    product_id: str = Field(min_length=1, max_length=80)
    variant_id: str = Field(min_length=1, max_length=80)
    quantity: int = Field(ge=1, le=10_000)


class Deal(BaseModel):
    lines: list[DealLine] = Field(min_length=1, max_length=20)
    discount_pct: int = Field(ge=0, le=orders.MAX_DISCOUNT_PCT)
    note: str | None = Field(default=None, max_length=300)


@_routes.put("/conversations/{conversation_id}/deal")
def record_deal(
    conversation_id: int, body: Deal, request: Request, user: AnyUser
) -> dict[str, Any]:
    """What the salesperson agreed with the customer. The agent quotes and confirms only this."""
    container = _container(request)
    catalogue = container.catalogue
    lines: list[orders.Line] = []
    for item in body.lines:
        product = catalogue.get(item.product_id)
        variant = product.variant(item.variant_id) if product else None
        if product is None or variant is None:
            raise HTTPException(status_code=422, detail=f"Unknown item {item.product_id}")
        lines.append(orders.Line(product.id, variant.id, product.name, variant.label,
                                 variant.price, item.quantity))  # fmt: skip
    with container.db.transaction() as conn:
        lead_id = _conversation_lead(conn, conversation_id, user)
        order = orders.set_deal(conn, lead_id, tuple(lines), body.discount_pct, user.name,
                                body.note or None)  # fmt: skip
        cart_changed_by_staff(conn, conversation_id)
        summary = ", ".join(f"{line.quantity} x {line.name} ({line.variant_label})"
                            for line in order.lines)  # fmt: skip
        audit.record(conn, user.name, "order.deal", f"lead:{lead_id}",
                     f"{summary} at {body.discount_pct}% off")  # fmt: skip
    return conversation(conversation_id, request, user)


def _conversation_lead(conn: DbConnection, conversation_id: int, user: StaffUser) -> int:
    """The lead behind a chat this user may act on; 404 if they cannot see it."""
    detail = conversation_detail(conn, conversation_id)
    if detail is None or not can_see_lead(conn, detail["lead_id"], user.scope):
        raise HTTPException(status_code=404, detail="No such conversation")
    _own_lead(conn, detail["lead_id"], user)
    return int(detail["lead_id"])


@_routes.post("/conversations/{conversation_id}/takeover")
def take_over(conversation_id: int, request: Request, user: AnyUser) -> dict[str, Any]:
    """This person answers the customer from now on. The agent covers when they are away."""
    container = _container(request)
    with container.db.transaction() as conn:
        _conversation_lead(conn, conversation_id, user)
    container.flow.take_over(conversation_id, user.name, user.name)
    return conversation(conversation_id, request, user)


@_routes.post("/conversations/{conversation_id}/handback")
def hand_back(conversation_id: int, request: Request, user: AnyUser) -> dict[str, Any]:
    container = _container(request)
    with container.db.transaction() as conn:
        _conversation_lead(conn, conversation_id, user)
        owner = conn.execute(
            "SELECT owner, owner_staff FROM conversation WHERE id = ?", (conversation_id,)
        ).fetchone()
    if user.scope is not None and owner["owner"] == "staff" and owner["owner_staff"] != user.name:
        raise HTTPException(status_code=403, detail=f"{owner['owner_staff']} is handling this chat")
    will_answer = container.flow.hand_back(conversation_id, user.name)
    return {**conversation(conversation_id, request, user), "agent_will_answer": will_answer}


class StaffMessage(BaseModel):
    body: str = Field(min_length=1, max_length=1000)


@_routes.post("/conversations/{conversation_id}/messages")
def send_message(
    conversation_id: int, body: StaffMessage, request: Request, user: AnyUser
) -> dict[str, Any]:
    """A person writes to the customer on the same chat. Writing takes the chat over."""
    container = _container(request)
    with container.db.transaction() as conn:
        _conversation_lead(conn, conversation_id, user)
    try:
        outcome = container.flow.staff_send(conversation_id, user.name, body.body, user.name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except DeliveryRetry as exc:
        raise HTTPException(status_code=503, detail="WhatsApp is unavailable, try again") from exc
    return {**conversation(conversation_id, request, user), "outcome": outcome}


class HoursChange(BaseModel):
    days: list[str] = Field(min_length=1, max_length=7)
    start: str
    end: str


class PresenceChange(BaseModel):
    hours: HoursChange | None = None
    # Minutes from now; 0 ends a meeting. Omit to leave the meeting as it is.
    meeting_minutes: int | None = Field(default=None, ge=0, le=480)


@_routes.get("/me/presence")
def my_presence(request: Request, user: AnyUser) -> dict[str, object]:
    container = _container(request)
    with container.db.transaction() as conn:
        presence = handover_tasks.get_presence(conn, user.name, container.settings.default_timezone)
    return presence.view(container.clock())


@_routes.put("/me/presence")
def change_presence(body: PresenceChange, request: Request, user: AnyUser) -> dict[str, object]:
    """Working hours and meetings decide when the agent covers this person's chats."""
    container = _container(request)
    now, tz = container.clock(), container.settings.default_timezone
    try:
        with container.db.transaction() as conn:
            if body.hours is not None:
                handover_tasks.set_hours(
                    conn, user.name, body.hours.days, body.hours.start, body.hours.end, tz, now
                )
            if body.meeting_minutes is not None:
                minutes = body.meeting_minutes
                until = now + timedelta(minutes=minutes) if minutes else None
                handover_tasks.set_meeting(conn, user.name, until, tz, now)
            presence = handover_tasks.get_presence(conn, user.name, tz)
            audit.record(conn, user.name, "presence.change", f"staff:{user.name}",
                         body.model_dump_json(exclude_none=True))  # fmt: skip
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return presence.view(now)


@_routes.get("/orders")
def confirmed_orders(request: Request, user: Manager) -> list[dict[str, object]]:
    with _container(request).db.transaction() as conn:
        return orders.list_confirmed(conn)


@_routes.get("/leads")
def leads(
    request: Request,
    user: AnyUser,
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
        statuses,
        source or None,
        channel or None,
        assigned or None,
        created_from,
        created_to,
        q,
        user.scope,
    )
    with _container(request).db.transaction() as conn:
        return list_leads(conn, lead_filter, limit)


@_routes.get("/leads/{lead_id}")
def lead(lead_id: int, request: Request, user: AnyUser) -> dict[str, Any]:
    with _container(request).db.transaction() as conn:
        detail = lead_detail(conn, lead_id, user.scope)
    if detail is None:
        raise HTTPException(status_code=404, detail="No such lead")
    return detail


@_routes.get("/identity-reviews")
def identity_reviews(request: Request, user: Manager) -> list[dict[str, Any]]:
    with _container(request).db.transaction() as conn:
        return lead_core.list_identity_reviews(conn)


class IdentityReviewDecision(BaseModel):
    decision: Literal["confirm", "separate"]


@_routes.put("/identity-reviews/{review_id}")
def decide_identity_review(
    review_id: int, body: IdentityReviewDecision, request: Request, user: Manager
) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            return lead_core.decide_identity_review(conn, review_id, body.decision, user.name)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No such identity review") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@_routes.put("/identity-merges/{merge_id}/split")
def split_identity_merge(merge_id: int, request: Request, user: Manager) -> dict[str, str]:
    try:
        with _container(request).db.transaction() as conn:
            lead_core.split_customer_merge(conn, merge_id, user.name)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No active customer merge") from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"status": "split"}


class LeadStatusChange(BaseModel):
    status: lead_core.LeadStatus
    note: str = Field(default="", max_length=lead_core.MAX_NOTE)


@_routes.put("/leads/{lead_id}/status")
def change_lead_status(
    lead_id: int, body: LeadStatusChange, request: Request, user: AnyUser
) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            _own_lead(conn, lead_id, user)
            lead_core.staff_update(conn, lead_id, body.status, user.name, body.note)
            detail = lead_detail(conn, lead_id, user.scope)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No such lead") from exc
    return detail or {}


class LeadAssignment(BaseModel):
    assigned_to: str | None = Field(default=None, max_length=lead_core.MAX_ASSIGNEE)


@_routes.put("/leads/{lead_id}/assignee")
def assign_lead(
    lead_id: int, body: LeadAssignment, request: Request, user: Manager
) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            lead_core.assign(conn, lead_id, body.assigned_to, user.name)
            detail = lead_detail(conn, lead_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail="No such lead") from exc
    return detail or {}


@_routes.get("/queue")
def queue(request: Request, user: Admin) -> dict[str, int]:
    return outbox_queue.count_by_status(_container(request).db)


@_routes.get("/jobs/dead")
def dead_jobs(request: Request, user: Admin) -> list[dict[str, Any]]:
    return outbox_queue.list_dead(_container(request).db)


class ReplayJobs(BaseModel):
    id: int | None = None


@_routes.post("/jobs/dead/replay")
def replay_dead_jobs(body: ReplayJobs, request: Request, user: Admin) -> dict[str, int]:
    return {"requeued": outbox_queue.requeue_dead(_container(request).db, user.name, body.id)}


@_routes.get("/quarantine")
def quarantine(request: Request, user: Admin) -> list[dict[str, Any]]:
    with _container(request).db.transaction() as conn:
        return ingestion.list_quarantine(conn)


@_routes.post("/quarantine/{quarantine_id}/replay")
def replay_quarantine(quarantine_id: int, request: Request, user: Admin) -> dict[str, int]:
    try:
        with _container(request).db.transaction() as conn:
            result = ingestion.replay_quarantined(
                conn,
                quarantine_id,
                user.name,
                ingestion.OwnedChannels.from_settings(_container(request).settings),
            )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {"accepted": result.accepted, "duplicates": result.duplicates}


@_routes.get("/switches")
def switches(request: Request, user: Admin) -> dict[str, Any]:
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


@_routes.post("/switches/{scope}")
def change_switch(scope: str, body: SwitchChange, request: Request, user: Admin) -> dict[str, Any]:
    try:
        with _container(request).db.transaction() as conn:
            switch = set_switch(conn, scope, body.engaged, user.name, body.reason)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return vars(switch)


@_routes.get("/followups")
def followups(request: Request, user: Manager, include_cancelled: bool = False) -> dict[str, Any]:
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


@_routes.get("/audit")
def audit_trail(
    request: Request, user: Admin, limit: Annotated[int, Query(ge=1, le=200)] = 50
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


@_routes.get("/profile")
def business_profile(request: Request, user: Admin) -> dict[str, Any]:
    return _profile_view(_container(request))


class ProfileSave(BaseModel):
    expected_version: int = Field(ge=1)
    profile: dict[str, Any]


def _saved(
    container: Container, user: StaffUser, action: str, profile: BusinessProfile
) -> dict[str, Any]:
    with container.db.transaction() as conn:
        audit.record(conn, user.name, action, f"business_profile:{profile.business_id}",
                     f"version {profile.version}")  # fmt: skip
    container.voice_agent.publish(profile)
    return _profile_view(container)


@_routes.put("/profile")
def save_business_profile(body: ProfileSave, request: Request, user: Admin) -> dict[str, Any]:
    """Saves a new version, then starts publishing the voice agent in the background."""
    container = _container(request)
    try:
        profile = container.profiles.save(body.profile, body.expected_version, user.name)
    except ProfileConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ProfileError as exc:
        raise HTTPException(status_code=422, detail={"errors": exc.errors}) from exc
    return _saved(container, user, "profile.save", profile)


@_routes.get("/profile/history")
def business_profile_history(request: Request, user: Admin) -> list[dict[str, Any]]:
    return _container(request).profiles.history()


class ProfileRestore(BaseModel):
    expected_version: int = Field(ge=1)


@_routes.post("/profile/restore/{version}")
def restore_business_profile(
    version: int, body: ProfileRestore, request: Request, user: Admin
) -> dict[str, Any]:
    container = _container(request)
    try:
        profile = container.profiles.restore(version, body.expected_version, user.name)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ProfileConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ProfileError as exc:
        raise HTTPException(status_code=422, detail={"errors": exc.errors}) from exc
    return _saved(container, user, "profile.restore", profile)


@_routes.get("/profile/voice")
def voice_agent_status(request: Request, user: Admin) -> dict[str, Any]:
    return _container(request).voice_agent.status()


@_routes.post("/profile/voice/publish")
def publish_voice_agent(request: Request, user: Admin) -> dict[str, Any]:
    container = _container(request)
    return container.voice_agent.publish(container.profiles.current())


@_routes.post("/voice/turn")
async def voice_turn(
    request: Request, user: Admin, phone: Annotated[str, Query(pattern=r"^\+?[1-9]\d{6,14}$")]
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


router = APIRouter(prefix="/local", tags=["local"], dependencies=[Depends(local_only)])
router.include_router(_routes)

staff_router = APIRouter(prefix="/api/staff", tags=["staff"])
staff_router.include_router(_routes)
