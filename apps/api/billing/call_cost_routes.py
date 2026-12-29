"""What a minute of call costs us, week by week and month by month (D-1325). Admin realm only:
every figure is our own cost, and no client's screen says it.

The sums are `platform_call_costs`, which `workers/call_costs` makes again every hour; the list of
the dearest calls is read from the ledger when somebody asks for it, one account at a time.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing import call_costs
from apps.api.billing.call_costs import Because, CallKind, Costs, DayCosts, Part, Unit, money
from apps.api.billing.list_rates import card_at, card_with_rates
from apps.api.billing.rates import VOICE_TIERS, VoiceTier
from apps.api.core.auth import requires
from apps.api.core.context import Principal
from apps.api.core.deps import admin_db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings
from apps.api.db.session import enter_tenant, untenanted_session

router = APIRouter(prefix="/v1/admin/spend/cost-per-minute", tags=["admin"])

AdminSession = Annotated[AsyncSession, Depends(admin_db, scope="function")]
SpendReader = Annotated[Principal, Depends(requires("billing:read", realm="admin"))]

DEAREST_SHOWN = 20
#: The longest stretch the list of calls may be asked for: a month and a little.
MAX_DAYS = 31


class PartOut(Strict):
    """One part of a minute, now and in the days it is judged beside. Rupees as exact strings."""

    part: Part
    inr_per_min: str | None
    before_inr_per_min: str | None
    change_pct: str | None
    #: Within a few percent, so a screen says it is the same.
    same: bool
    because: Because | None


class MinuteOut(Strict):
    """What a minute cost over some calls. `inr_per_min` is null where no minute was sold."""

    calls: int
    minutes: str
    inr_per_min: str | None
    before_inr_per_min: str | None
    change_pct: str | None
    same: bool
    #: Why it moved, and the part that moved it most. Both null while it is about the same.
    because: Because | None
    moved: Part | None
    parts: list[PartOut]
    #: The standard price of a minute at the end of the period, and what it left. Null on `all`,
    #: which has no one price.
    sells_inr_per_min: str | None
    keeps_inr_per_min: str | None
    #: Calls with a part nobody had a price for: they cost more than is counted.
    unpriced_calls: int


class PeriodOut(Strict):
    """One IST week or month, both days counted. `running` while it is not over."""

    start: date
    end: date
    running: bool
    all: MinuteOut
    clear: MinuteOut
    studio: MinuteOut
    #: Number rent, which is owed whether or not anybody calls, so it is in no minute.
    fixed_inr: str


class RiseOut(Strict):
    """What costs more than usual: the last seven whole days beside the four weeks before."""

    voice: CallKind
    part: Part | None
    inr_per_min: str
    usual_inr_per_min: str
    rise_pct: str
    because: Because | None
    start: date
    end: date


class CostPerMinuteOut(Strict):
    unit: Unit
    #: Oldest first; the last one is running.
    periods: list[PeriodOut]
    rise: RiseOut | None
    #: When the sums were last made. Null before the first time.
    computed_at: datetime | None
    #: The two settings a warning waits for.
    rise_pct: int
    rise_min_minutes: int


class DearCallOut(Strict):
    call_id: str
    tenant_id: str
    client: str
    ended_at: datetime
    voice: CallKind
    minutes: str
    inr: str
    inr_per_min: str


class DearCallsOut(Strict):
    calls: list[DearCallOut]


async def _standard(session: AsyncSession, *, at: datetime) -> Mapping[VoiceTier, Decimal]:
    first = card_with_rates(await card_at(session, at=at))[0]
    return {voice: first.inr_per_min(voice) for voice in VOICE_TIERS}


def _minute_out(
    now: Mapping[str, Costs],
    before: Mapping[str, Costs],
    kind: Literal["all", "clear", "studio"],
    *,
    prices: Mapping[VoiceTier, Decimal],
) -> MinuteOut:
    change = call_costs.minute_change(now, before, kind)
    costs, total = now[kind], change.total
    price = None if kind == "all" else prices[kind]
    return MinuteOut(
        calls=costs.calls,
        minutes=call_costs.said_minutes(costs.minutes),
        inr_per_min=money(total.now),
        before_inr_per_min=money(total.before),
        change_pct=None if total.pct is None else str(total.pct),
        same=total.same,
        because=total.because,
        moved=change.moved,
        parts=[
            PartOut(
                part=part,
                inr_per_min=money(moved.now),
                before_inr_per_min=money(moved.before),
                change_pct=None if moved.pct is None else str(moved.pct),
                same=moved.same,
                because=moved.because,
            )
            for part, moved in change.parts.items()
        ],
        sells_inr_per_min=money(price),
        keeps_inr_per_min=(
            None if price is None or total.now is None else money(price - total.now)
        ),
        unpriced_calls=costs.unpriced,
    )


def _rise_out(days: DayCosts, *, today: date) -> RiseOut | None:
    settings = get_settings()
    found = call_costs.rises(
        days,
        today=today,
        over_pct=Decimal(settings.call_cost_rise_pct),
        min_minutes=Decimal(settings.call_cost_rise_min_minutes),
    )
    if not found:
        return None
    rise = found[0]
    return RiseOut(
        voice=rise.kind,
        part=rise.part,
        inr_per_min=money(rise.change.now) or "0",
        usual_inr_per_min=money(rise.change.before) or "0",
        rise_pct=str(rise.pct),
        because=rise.change.because,
        start=rise.first,
        end=rise.last,
    )


@router.get(
    "",
    response_model=CostPerMinuteOut,
    openapi_extra=permission_meta("billing:read"),
    summary="What a minute of call cost us in each of the last twelve weeks or months",
)
async def cost_per_minute(
    directory: AdminSession, _: SpendReader, unit: Unit = "month"
) -> CostPerMinuteOut:
    settings, now = get_settings(), datetime.now(UTC)
    today = call_costs.ist_today(now)
    spans = call_costs.spans(unit, today=today)
    usual = call_costs.recent_and_usual(today)[1]
    days, computed_at = await call_costs.held_days(
        directory, since=min(spans[0][1].first, usual.first)
    )
    periods: list[PeriodOut] = []
    for span, beside in spans:
        held = call_costs.between(days, span.first, span.last)
        before = call_costs.between(days, beside.first, beside.last)
        over = call_costs.day_start(span.last + timedelta(days=1)) - timedelta(microseconds=1)
        prices = await _standard(directory, at=min(now, over))
        periods.append(
            PeriodOut(
                start=span.first,
                end=span.last,
                running=span.last >= today,
                all=_minute_out(held, before, "all", prices=prices),
                clear=_minute_out(held, before, "clear", prices=prices),
                studio=_minute_out(held, before, "studio", prices=prices),
                fixed_inr=money(held["fixed"].service_inr) or "0",
            )
        )
    return CostPerMinuteOut(
        unit=unit,
        periods=periods,
        rise=_rise_out(days, today=today),
        computed_at=computed_at,
        rise_pct=settings.call_cost_rise_pct,
        rise_min_minutes=settings.call_cost_rise_min_minutes,
    )


@router.get(
    "/calls",
    response_model=DearCallsOut,
    openapi_extra=permission_meta("billing:read"),
    summary="The calls that cost us most for each minute between two days",
)
async def dearest_calls(
    directory: AdminSession,
    _: SpendReader,
    start: date,
    end: date,
    voice: Annotated[CallKind | None, Query()] = None,
) -> DearCallsOut:
    if not timedelta(0) <= end - start < timedelta(days=MAX_DAYS):
        raise ProblemError(
            kind="validation",
            code="cost_per_minute_days",
            title="Choose up to a month",
            detail=f"The last day must be on or after the first, at most {MAX_DAYS} days in all.",
        )
    since = call_costs.day_start(start)
    until = call_costs.day_start(end + timedelta(days=1))
    accounts = (
        await directory.execute(
            text(
                "SELECT id, name FROM organizations "
                "WHERE deleted_at IS NULL OR deleted_at >= :since"
            ),
            {"since": since},
        )
    ).all()
    found: list[tuple[UUID, str, call_costs.DearCall]] = []
    async with untenanted_session() as scoped:
        for row in accounts:
            tenant_id = UUID(str(row[0]))
            await enter_tenant(scoped, tenant_id)
            found += [
                (tenant_id, str(row[1]), call)
                for call in await call_costs.dearest_calls(
                    scoped,
                    tenant_id=tenant_id,
                    since=since,
                    until=until,
                    kind=voice,
                    limit=DEAREST_SHOWN,
                )
            ]
    found.sort(key=lambda held: held[2].per_min, reverse=True)
    return DearCallsOut(
        calls=[
            DearCallOut(
                call_id=str(call.call_id),
                tenant_id=str(tenant_id),
                client=name,
                ended_at=call.ended_at,
                voice="studio" if call.kind == "studio" else "clear",
                minutes=call_costs.said_minutes(call.minutes),
                inr=money(call.inr) or "0",
                inr_per_min=money(call.per_min) or "0",
            )
            for tenant_id, name, call in found[:DEAREST_SHOWN]
        ]
    )


__all__ = ["router"]
