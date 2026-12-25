"""How the signed-in admin is warned that an outside service is running out (D-1169).

    GET    /v1/ops/warnings                  my switches, my number (masked), our WhatsApp at Meta
    PUT    /v1/ops/warnings                  switch email and WhatsApp on or off, for me
    POST   /v1/ops/warnings/number           add or change my number, and send it a code
    POST   /v1/ops/warnings/number/confirm   the code
    DELETE /v1/ops/warnings/number           forget my number
    POST   /v1/ops/warnings/test             send me one by every way I have on
    POST   /v1/ops/warnings/templates        send Meta our three messages for approval

Every route but the last touches only the caller's own settings, so both admin tiers may use it:
`admin:tenants` is the write permission both hold (`core/rbac`). Submitting templates acts on the
platform's own account at Meta and is `ops:manage`.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import global_db
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.rbac import permission_meta
from apps.api.core.redis import get_redis
from apps.api.db.session import untenanted_session
from apps.api.ops import admin_warnings as warnings

log = get_logger(__name__)

router = APIRouter(prefix="/v1/ops/warnings", tags=["ops"])

GlobalSession = Annotated[AsyncSession, Depends(global_db, scope="function")]
Reader = Annotated[Principal, Depends(requires("org:read", realm="admin"))]
Writer = Annotated[Principal, Depends(requires("admin:tenants", realm="admin"))]
Manager = Annotated[Principal, Depends(requires("ops:manage", realm="admin"))]

#: Between two tests by one admin, so a stuck button is not a stream of messages.
TEST_WAIT_S = 60


class WarningMessageOut(BaseModel):
    """One of our messages as Meta is asked to approve it."""

    model_config = ConfigDict(extra="forbid")

    key: Literal["service_low", "service_fine", "admin_code"]
    name: str
    #: Null for the code, whose words Meta writes.
    header: str | None
    body: str | None
    footer: str | None
    button: str | None
    status: Literal["not_sent", "waiting", "approved", "refused", "unknown"]


class OwnWhatsAppOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    state: Literal["not_set_up", "number_waiting", "not_sent", "waiting", "refused", "ready"]
    #: Console settings still to fill in, by name.
    missing: list[str]
    number_connected: bool
    #: Meta did not answer, so `state` is the cautious one.
    unread: bool
    checked_at: datetime | None
    messages: list[WarningMessageOut]


class LastToldOut(BaseModel):
    """The last warning sent to you one way. `sent`: taken by the carrier, not yet reported on."""

    model_config = ConfigDict(extra="forbid")

    at: datetime
    state: Literal["sending", "sent", "arrived", "failed"]


class AdminWarningsOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str | None
    email_on: bool
    whatsapp_on: bool
    #: The number with its middle hidden, or null when none was added.
    number_masked: str | None
    number_confirmed: bool
    #: A code is on its way and can still be entered.
    code_waiting: bool
    #: How many admin accounts are told by each way now, this one included.
    told_by_email: int
    told_by_whatsapp: int
    last_email: LastToldOut | None
    last_whatsapp: LastToldOut | None
    whatsapp: OwnWhatsAppOut


class SwitchesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email_on: bool
    whatsapp_on: bool


class NumberIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    number: str = Field(min_length=3, max_length=32)


class CodeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=4, max_length=12)


class TestSentOut(BaseModel):
    """What became of the test, per way. `off`: that way is switched off for you."""

    model_config = ConfigDict(extra="forbid")

    email: Literal["sent", "failed", "off"]
    whatsapp: Literal["sent", "failed", "off", "waiting_for_meta"]


def _me(principal: Principal) -> UUID:
    if principal.user_id is None:
        raise ProblemError.unauthorized("Your session is not valid. Sign in again.")
    return principal.user_id


def _status(
    own: warnings.OwnWhatsApp, key: warnings.TemplateKey
) -> Literal["not_sent", "waiting", "approved", "refused", "unknown"]:
    if own.unread or own.missing:
        return "unknown"
    word = own.status(key)
    if word is None:
        return "not_sent"
    if word == "APPROVED":
        return "approved"
    return "refused" if word in warnings.REFUSED_WORDS else "waiting"


def _own_out(own: warnings.OwnWhatsApp) -> OwnWhatsAppOut:
    drafts = warnings.templates()
    return OwnWhatsAppOut(
        state=own.state,
        missing=list(own.missing),
        number_connected=own.number_connected,
        unread=own.unread,
        checked_at=datetime.fromtimestamp(own.checked_at, UTC) if own.checked_at else None,
        messages=[
            WarningMessageOut(
                key=key,
                name=warnings.template_name(key),
                header=drafts[key].get("header"),
                body=drafts[key].get("body"),
                footer=drafts[key].get("footer"),
                button=(drafts[key].get("button") or {}).get("text"),
                status=_status(own, key),
            )
            for key in warnings.TEMPLATE_KEYS
        ],
    )


def _last_out(told: warnings.LastTold | None) -> LastToldOut | None:
    return None if told is None else LastToldOut(at=told.at, state=told.state)


async def _out(me: UUID, own: warnings.OwnWhatsApp) -> AdminWarningsOut:
    async with untenanted_session() as session:
        everybody = await warnings.everybody(session)
        mine = await warnings.mine(session, me)
        last = await warnings.last_told(session, me)
    ready = own.can_send("service_low")
    return AdminWarningsOut(
        email=mine.email,
        email_on=mine.email_on,
        whatsapp_on=mine.whatsapp_on,
        number_masked=mine.masked,
        number_confirmed=mine.verified_at is not None,
        code_waiting=mine.code_waiting,
        told_by_email=sum(1 for a in everybody if a.email and a.email_on),
        told_by_whatsapp=sum(1 for a in everybody if a.whatsapp_to) if ready else 0,
        last_email=_last_out(last.get("email")),
        last_whatsapp=_last_out(last.get("whatsapp")),
        whatsapp=_own_out(own),
    )


@router.get(
    "",
    response_model=AdminWarningsOut,
    summary="How you are warned when an outside service is running out",
    openapi_extra=permission_meta("org:read"),
)
async def read_my_warnings(principal: Reader) -> AdminWarningsOut:
    # Meta is asked before the session opens, so no pooled connection waits on it.
    return await _out(_me(principal), await warnings.own_whatsapp())


@router.put(
    "",
    response_model=AdminWarningsOut,
    summary="Switch your own warnings on or off",
    openapi_extra=permission_meta("admin:tenants"),
)
async def set_my_warnings(
    payload: SwitchesIn, request: Request, principal: Writer
) -> AdminWarningsOut:
    me = _me(principal)
    own = await warnings.own_whatsapp()
    async with untenanted_session() as session:
        await warnings.set_switches(
            session,
            principal,
            me,
            email_on=payload.email_on,
            whatsapp_on=payload.whatsapp_on,
            ip=client_request_ip(request),
        )
    return await _out(me, own)


@router.post(
    "/number",
    response_model=AdminWarningsOut,
    summary="Add or change your WhatsApp number, and send it a code",
    openapi_extra=permission_meta("admin:tenants"),
)
async def add_my_number(payload: NumberIn, request: Request, principal: Writer) -> AdminWarningsOut:
    me = _me(principal)
    await warnings.start_number(principal, me, payload.number, ip=client_request_ip(request))
    return await _out(me, await warnings.own_whatsapp())


@router.post(
    "/number/confirm",
    response_model=AdminWarningsOut,
    summary="Confirm your WhatsApp number with the code",
    openapi_extra=permission_meta("admin:tenants"),
)
async def confirm_my_number(
    payload: CodeIn, request: Request, principal: Writer
) -> AdminWarningsOut:
    me = _me(principal)
    verdict = await warnings.confirm_number(
        principal, me, payload.code, ip=client_request_ip(request)
    )
    if verdict != "right":
        raise warnings.refuse_code(verdict)
    return await _out(me, await warnings.own_whatsapp())


@router.delete(
    "/number",
    response_model=AdminWarningsOut,
    summary="Forget your WhatsApp number",
    openapi_extra=permission_meta("admin:tenants"),
)
async def remove_my_number(request: Request, principal: Writer) -> AdminWarningsOut:
    me = _me(principal)
    async with untenanted_session() as session:
        await warnings.remove_number(session, principal, me, ip=client_request_ip(request))
    return await _out(me, await warnings.own_whatsapp())


async def _may_test(me: UUID) -> bool:
    try:
        key = f"whyb:service-warnings:test:{me}"
        return bool(await get_redis().set(key, "1", nx=True, ex=TEST_WAIT_S))
    except Exception as exc:
        log.warning("warning_test_wait_unavailable", extra={"error": type(exc).__name__})
        return True


@router.post(
    "/test",
    response_model=TestSentOut,
    summary="Send yourself a test by every way you have on",
    openapi_extra=permission_meta("admin:tenants"),
)
async def send_me_a_test(session: GlobalSession, principal: Writer) -> TestSentOut:
    # Deferred: the worker module composes and sends, and nothing else here needs it.
    from apps.workers.service_warnings import compose_test, send_email
    from apps.workers.whatsapp import Destination

    me = _me(principal)
    mine = await warnings.mine(session, me)
    # Given back before the sends: a pooled connection must not wait on Meta or the mail server.
    await session.commit()
    if not await _may_test(me):
        raise ProblemError.conflict(
            "warning_test_just_sent",
            "A test was sent a moment ago.",
            remediation="Wait a minute, then send another.",
        )
    email, variables = compose_test()
    by_email: Literal["sent", "failed", "off"] = "off"
    if mine.email and mine.email_on:
        by_email = "sent" if (await send_email(mine.email, email)).taken else "failed"
    by_whatsapp: Literal["sent", "failed", "off", "waiting_for_meta"] = "off"
    if mine.whatsapp_to:
        result = await warnings.send_whatsapp(
            Destination(to_e164=mine.whatsapp_to, opt_in_at=mine.verified_at),
            "service_low",
            variables,
        )
        by_whatsapp = (
            "sent"
            if result.delivered
            else "waiting_for_meta"
            if result.reason == "waiting_for_meta"
            else "failed"
        )
    return TestSentOut(email=by_email, whatsapp=by_whatsapp)


@router.post(
    "/templates",
    response_model=OwnWhatsAppOut,
    summary="Send our warning messages to Meta for approval",
    openapi_extra=permission_meta("ops:manage"),
)
async def submit_warning_templates(request: Request, principal: Manager) -> OwnWhatsAppOut:
    return _own_out(await warnings.submit_templates(principal, ip=client_request_ip(request)))


__all__ = ["AdminWarningsOut", "router"]
