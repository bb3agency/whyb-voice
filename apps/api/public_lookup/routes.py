"""Looking public facts up on calls: the owner's switch and the operator's view (D-1164).

GET  /v1/agents/{id}/public-lookups   the switch, its limits and this month's use
PUT  /v1/agents/{id}/public-lookups   switch it; live calls follow from the next one
GET  /v1/ops/public-lookups           what is ready, and every client's use and cost
"""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import assert_view_as_may, client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db, global_db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings
from apps.api.engine.hosted_platform import PUBLIC_LOOKUP_ENGINES
from apps.api.public_lookup import books, offer
from apps.api.reliability.engine_actions import sync_client_actions_now

router = APIRouter(prefix="/v1/agents", tags=["agents"])
ops_router = APIRouter(prefix="/v1/ops/public-lookups", tags=["ops"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]


class PublicLookupsOut(Strict):
    enabled: bool
    #: The account's agents can use it now. While false the screen shows nothing.
    available: bool
    #: What it can look up: the web, the weather, or both.
    web: bool
    weather: bool
    per_call: int
    per_month: int
    #: Every agent of the account, this month.
    used_this_month: int


class PublicLookupsIn(Strict):
    enabled: bool


class PublicLookupsStateOut(Strict):
    #: Switched on for every client.
    enabled: bool
    web_ready: bool
    weather_ready: bool
    test_accounts: int
    #: The engine calls run on now can offer it.
    engine_offers_it: bool
    #: What is still to do before it can be switched on for every client, in order.
    missing: list[str]
    month: str
    web_lookups: int
    weather_lookups: int
    web_cost_inr: Decimal
    month_cap_inr: Decimal
    cap_reached: bool
    weather_plan_inr: Decimal | None


async def _enabled(session: AsyncSession, agent_id: UUID) -> bool:
    row = (
        await session.execute(
            text("SELECT looks_up_public_facts FROM agents WHERE id = :id AND deleted_at IS NULL"),
            {"id": agent_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Agent")
    return bool(row[0])


def _engine_offers_it() -> bool:
    return get_settings().engine in PUBLIC_LOOKUP_ENGINES


@router.get(
    "/{agent_id}/public-lookups",
    response_model=PublicLookupsOut,
    openapi_extra=permission_meta("org:read"),
    summary="Whether this agent looks public facts up on a call",
)
async def read_public_lookups(
    agent_id: UUID, session: Session, principal: Principal = Depends(requires("org:read"))
) -> PublicLookupsOut:
    assert principal.tenant_id is not None
    settings = get_settings()
    month = await books.month_use(session)
    return PublicLookupsOut(
        enabled=await _enabled(session, agent_id),
        available=_engine_offers_it() and offer.offered_to(principal.tenant_id),
        web=offer.web_source() is not None,
        weather=offer.weather_source() is not None,
        per_call=settings.public_lookup_per_call,
        per_month=settings.public_lookup_client_month_max,
        used_this_month=await books.client_month_count(
            session, tenant_id=principal.tenant_id, month=month.month
        ),
    )


@router.put(
    "/{agent_id}/public-lookups",
    response_model=PublicLookupsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Let this agent look public facts up, or stop it",
)
async def set_public_lookups(
    agent_id: UUID,
    payload: PublicLookupsIn,
    session: Session,
    request: Request,
    principal: Principal = Depends(requires("org:manage")),
) -> PublicLookupsOut:
    assert principal.tenant_id is not None
    await _enabled(session, agent_id)
    if payload.enabled:
        # The caller's questions go to another company: the owner's to allow.
        assert_view_as_may(principal, "actions.switch_on")
        if not (_engine_offers_it() and offer.offered_to(principal.tenant_id)):
            raise ProblemError.business_rule(
                "public_lookups_not_available",
                "Looking things up on a call is not available yet.",
                remediation="Ask us to tell you when it is.",
            )
    await session.execute(
        text("UPDATE agents SET looks_up_public_facts = :on, updated_at = now() WHERE id = :id"),
        {"on": payload.enabled, "id": agent_id},
    )
    await sync_client_actions_now(session, agent_id=agent_id)
    await write_audit(
        session,
        action="agent.public_lookups_set",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="agent",
        object_id=str(agent_id),
        ip=client_request_ip(request),
        summary={"enabled": str(payload.enabled)},
    )
    return await read_public_lookups(agent_id, session, principal)


@ops_router.get(
    "",
    response_model=PublicLookupsStateOut,
    openapi_extra=permission_meta("platform:config"),
    summary="Public facts looked up on calls: what is ready, and this month's use and cost",
)
async def read_public_lookups_state(
    session: Annotated[AsyncSession, Depends(global_db, scope="function")],
    _: Principal = Depends(requires("platform:config", realm="admin")),
) -> PublicLookupsStateOut:
    settings = get_settings()
    use = await books.month_use(session)
    return PublicLookupsStateOut(
        enabled=settings.public_lookup_enabled,
        web_ready=offer.web_source() is not None,
        weather_ready=offer.weather_source() is not None,
        test_accounts=len(offer.test_accounts()),
        engine_offers_it=_engine_offers_it(),
        missing=offer.missing(everyone=True),
        month=use.month,
        web_lookups=use.web,
        weather_lookups=use.weather,
        web_cost_inr=use.cost_inr,
        month_cap_inr=settings.public_lookup_month_cap_inr,
        cap_reached=use.cost_inr >= settings.public_lookup_month_cap_inr,
        weather_plan_inr=settings.public_lookup_weather_inr_per_month,
    )


__all__ = ["ops_router", "router"]
