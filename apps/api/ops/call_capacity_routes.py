"""The lines every client's calls share, for the operator: what there is, who is waiting, what the
phone company counts, and how often a campaign's finish time was right (D-1210)."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.auth import requires
from apps.api.core.context import Principal
from apps.api.core.deps import global_db
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Instant
from apps.api.core.settings import get_settings
from apps.api.engine.dial_lines import outbound_line_pool
from apps.api.engine.line_capacity import carrier_setting, read_capacity
from apps.api.engine.line_pool import read_pool

router = APIRouter(prefix="/v1/ops/call-capacity", tags=["ops"])

GlobalSession = Annotated[AsyncSession, Depends(global_db, scope="function")]
Operator = Annotated[Principal, Depends(requires("ops:manage", realm="admin"))]

#: The most clients named as waiting; `clients_waiting` counts them all.
WAITING_NAMED = 100


class WaitingClientOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tenant_id: UUID
    #: Its calls on now, in and out, the calls out it is waiting to place, and its most.
    calls_on: int
    calls_waiting: int
    most: int


class CarrierLinesOut(BaseModel):
    """The phone company's lines. Every figure but `setting` is what came back from it."""

    model_config = ConfigDict(extra="forbid")

    #: The number set in Platform configuration, and the one worked to now: lower for a while after
    #: the phone company refused calls below the setting.
    setting: int
    working: int
    working_until: Instant | None
    last_refused_at: Instant | None
    #: Its own count of the lines on now against ours, when they were last compared, and the
    #: accounts that could not be read.
    listed: int | None
    counted: int | None
    accounts_unread: int
    compared_at: Instant | None


class FinishAccuracyOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: Finished campaigns whose first estimate was scored, and how many ended inside its range.
    campaigns: int
    inside_range: int
    #: `inside_range` over `campaigns`, 0 to 1; null while there are none.
    share_inside: Decimal | None
    #: How much wider than the simulation's own the range is said, to hold 8 in 10.
    widened_by: Decimal
    scored_at: Instant | None


class CallCapacityOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: Calls at once there can be, the lines of them kept for callers now, the calls on now and the
    #: phone lines they hold, and the calls out that may start now.
    lines: int
    kept_for_callers: int
    calls_on: int
    phone_lines_on: int
    free_for_calls_out: int
    #: No call out starts for a few seconds after the phone company refused one for its limit.
    paused: bool
    guaranteed_per_client: int
    most_per_client: int
    clients_calling: int
    clients_waiting: int
    #: Clients that cannot be given their guarantee until more lines are bought.
    clients_short: int
    waiting: list[WaitingClientOut] = Field(max_length=WAITING_NAMED)
    #: Lines our busiest hour of four weeks needs for callers, and the calls it had at once on
    #: average; null until worked out.
    callers_need: int | None
    callers_busiest: Decimal | None
    callers_worked_out_at: Instant | None
    #: Null when calls do not go over our Plivo account.
    carrier: CarrierLinesOut | None
    finish_times: FinishAccuracyOut


@router.get(
    "",
    response_model=CallCapacityOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="The lines every client shares now, and how right finish times have been",
)
async def read_call_capacity(session: GlobalSession, principal: Operator) -> CallCapacityOut:
    del principal
    pool = await read_pool(session, outbound=outbound_line_pool())
    capacity = await read_capacity(session)
    widened, scored, inside, scored_at = (
        await session.execute(
            text(
                "SELECT finish_widening, finishes_scored, finishes_inside, finishes_scored_at "
                "FROM call_capacity WHERE id = 1"
            )
        )
    ).one()
    now = datetime.now(UTC)
    waiting = [c for c in pool.clients.values() if c.wants]
    setting = carrier_setting()
    working = None if setting is None else capacity.carrier_lines(setting, now)
    return CallCapacityOut(
        lines=pool.lines,
        kept_for_callers=pool.kept,
        calls_on=pool.calls_on,
        phone_lines_on=pool.phone_lines,
        free_for_calls_out=pool.free,
        paused=pool.paused,
        guaranteed_per_client=pool.guaranteed,
        most_per_client=get_settings().client_lines_most,
        clients_calling=sum(1 for c in pool.clients.values() if c.on),
        clients_waiting=len(waiting),
        clients_short=len(pool.short_of_guarantee()),
        waiting=[
            WaitingClientOut(tenant_id=c.id, calls_on=c.on, calls_waiting=c.wants, most=c.most)
            for c in sorted(waiting, key=lambda c: (c.on, c.since))[:WAITING_NAMED]
        ],
        callers_need=capacity.inbound_lines,
        callers_busiest=capacity.inbound_busiest,
        callers_worked_out_at=capacity.inbound_at,
        carrier=None
        if setting is None or working is None
        else CarrierLinesOut(
            setting=setting,
            working=working,
            working_until=capacity.carrier_working_until if working < setting else None,
            last_refused_at=capacity.carrier_refused_at,
            listed=capacity.carrier_listed,
            counted=capacity.carrier_counted,
            accounts_unread=capacity.carrier_unread,
            compared_at=capacity.carrier_compared_at,
        ),
        finish_times=FinishAccuracyOut(
            campaigns=int(scored),
            inside_range=int(inside),
            share_inside=round(Decimal(inside) / Decimal(scored), 3) if scored else None,
            widened_by=widened,
            scored_at=scored_at,
        ),
    )


__all__ = ["router"]
