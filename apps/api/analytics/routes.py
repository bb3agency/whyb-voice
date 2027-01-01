"""`/v1/analytics/*` — the client realm's charts over a chosen IST range (D-869).

All reads are `calls:read`, the permission the dashboard and `/v1/performance` already
require: these are the same numbers drawn differently, and a reader who may see one may
see the other. Each route takes `days` (1-366, bounded here so `check_list_bounds` can see
the ceiling) and an optional `to` (an IST date, today by default).
"""

from __future__ import annotations

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.analytics import proof, service, speed, today
from apps.api.analytics.forecast import forecast
from apps.api.analytics.schemas import (
    AgentsTodayOut,
    CallGroupBy,
    CallGroupsOut,
    CallResultsOut,
    CampaignTimelinesOut,
    DurationGroupBy,
    DurationsOut,
    ForecastOut,
    HeatmapMetric,
    HeatmapOut,
    LastHourOut,
    QualityWeeksOut,
    SpeedPeriod,
    SpeedToLeadOut,
    StatsOut,
    SummaryBucket,
    SummaryOut,
    TimelineOut,
)
from apps.api.core.auth import requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta, role_has
from apps.api.crm.call_results import call_results
from apps.api.crm.lens import CallDirection

router = APIRouter(prefix="/v1/analytics", tags=["analytics"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("calls:read"))]
Days = Annotated[
    int,
    Query(
        ge=1,
        le=service.MAX_RANGE_DAYS,
        description=f"How many IST calendar days, 1-{service.MAX_RANGE_DAYS}, ending on `to`.",
    ),
]
To = Annotated[
    date | None,
    Query(description="The last IST day of the range (YYYY-MM-DD). Today when left out."),
]
#: `days` for a read that still answers a request naming its period the earlier way.
DaysIfAny = Annotated[
    int | None,
    Query(
        ge=1,
        le=service.MAX_RANGE_DAYS,
        description=f"How many IST calendar days, 1-{service.MAX_RANGE_DAYS}, ending on `to`; "
        f"{service.DEFAULT_RANGE_DAYS} when left out.",
    ),
]
AgentFilter = Annotated[UUID | None, Query(description="Only this agent's calls and leads.")]


def narrowing(
    campaign_id: Annotated[UUID | None, Query(description="Only this campaign's calls.")] = None,
    line_id: Annotated[
        UUID | None, Query(description="Only the calls this inbound line took.")
    ] = None,
    direction: Annotated[
        CallDirection | None, Query(description="Only calls made (outbound) or taken (inbound).")
    ] = None,
) -> service.Narrowing:
    """The Performance screen's filters beside the agent (W8.2). A lead follows the call
    that first reached them."""
    return service.Narrowing(campaign_id=campaign_id, line_id=line_id, direction=direction)


Narrow = Annotated[service.Narrowing, Depends(narrowing)]


def _may_see_spend(principal: Principal) -> bool:
    return principal.role is not None and role_has(principal.role, "billing:read")


TestCalls = Annotated[
    bool,
    Query(
        description="True counts the owner's own test calls too (D-697, D-859); left out by "
        "default, as on the dashboard (founder, 8 Nov 2026)."
    ),
]


@router.get(
    "/heatmap",
    response_model=HeatmapOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Calls or new leads per IST weekday and hour — always 168 cells",
)
async def get_heatmap(
    session: Session,
    _: Reader,
    narrow: Narrow,
    days: Days = service.DEFAULT_RANGE_DAYS,
    to: To = None,
    metric: Annotated[HeatmapMetric, Query()] = "calls",
    agent_id: AgentFilter = None,
    test_calls: TestCalls = False,
) -> HeatmapOut:
    window = service.resolve_window(days=days, to=to)
    return await service.heatmap(
        session,
        window=window,
        metric=metric,
        agent_id=agent_id,
        test_calls=test_calls,
        narrow=narrow,
    )


@router.get(
    "/durations",
    response_model=DurationsOut,
    openapi_extra=permission_meta("calls:read"),
    summary="How long completed calls lasted, binned per agent or per outcome",
)
async def get_durations(
    session: Session,
    _: Reader,
    narrow: Narrow,
    days: Days = service.DEFAULT_RANGE_DAYS,
    to: To = None,
    group_by: Annotated[DurationGroupBy, Query()] = "agent",
    bin_s: Annotated[int, Query(description="Bin width in seconds: 15, 30, 60 or 120.")] = 30,
    limit: Annotated[int, Query(ge=1, le=service.MAX_DURATION_GROUPS)] = 8,
    agent_id: AgentFilter = None,
    test_calls: TestCalls = False,
) -> DurationsOut:
    if bin_s not in service.DURATION_BIN_WIDTHS:
        raise ProblemError(
            kind="validation",
            code="analytics_bin_width",
            title="That bin width is not offered",
            detail="`bin_s` is 15, 30, 60 or 120 seconds.",
            remediation="Send `bin_s` as one of 15, 30, 60 or 120.",
        )
    window = service.resolve_window(days=days, to=to)
    return await service.durations(
        session,
        window=window,
        group_by=group_by,
        bin_s=bin_s,
        limit=limit,
        agent_id=agent_id,
        test_calls=test_calls,
        narrow=narrow,
    )


@router.get(
    "/timeline",
    response_model=TimelineOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Calls, answered calls and new leads per IST day, zero-filled",
)
async def get_timeline(
    session: Session,
    _: Reader,
    narrow: Narrow,
    days: Days = 90,
    to: To = None,
    agent_id: AgentFilter = None,
    test_calls: TestCalls = False,
) -> TimelineOut:
    window = service.resolve_window(days=days, to=to)
    return await service.timeline(
        session, window=window, agent_id=agent_id, test_calls=test_calls, narrow=narrow
    )


@router.get(
    "/campaigns",
    response_model=CampaignTimelinesOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Dials, connected calls and new leads per IST day for each campaign",
)
async def get_campaign_timelines(
    session: Session,
    _: Reader,
    days: Days = 90,
    to: To = None,
    campaign_id: Annotated[
        UUID | None, Query(description="One campaign; otherwise the busiest in the range.")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=service.MAX_CAMPAIGN_SERIES)] = 5,
) -> CampaignTimelinesOut:
    window = service.resolve_window(days=days, to=to)
    return await service.campaign_timelines(
        session, window=window, campaign_id=campaign_id, limit=limit
    )


@router.get(
    "/stats",
    response_model=StatsOut,
    openapi_extra=permission_meta("calls:read"),
    summary="The stats band for a range, each figure beside the same length of time before",
    description=(
        "`spent_inr` is what left the wallet, added only for a reader holding `billing:read` "
        "on a read of the whole account; otherwise `spend_withheld` says why it is absent."
    ),
)
async def get_stats(
    session: Session,
    principal: Reader,
    narrow: Narrow,
    days: Days = 7,
    to: To = None,
    agent_id: AgentFilter = None,
    test_calls: TestCalls = False,
) -> StatsOut:
    window = service.resolve_window(days=days, to=to)
    return await service.stats(
        session,
        window=window,
        agent_id=agent_id,
        test_calls=test_calls,
        narrow=narrow,
        tenant_id=principal.tenant_id,
        may_see_spend=_may_see_spend(principal),
    )


@router.get(
    "/call-groups",
    response_model=CallGroupsOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Every call in a range counted per caller, outcome or agent, most calls first",
    description=(
        "`min_calls=2` with `by=caller` lists repeat callers. The totals count every call; "
        "only `groups` is cut to `limit`. A caller is shown by lead and the number's last "
        "two digits, never the number."
    ),
)
async def get_call_groups(
    session: Session,
    _: Reader,
    narrow: Narrow,
    by: Annotated[CallGroupBy, Query(description="caller, outcome or agent")] = "caller",
    days: Days = 7,
    to: To = None,
    agent_id: AgentFilter = None,
    test_calls: TestCalls = False,
    min_calls: Annotated[int, Query(ge=1, le=100)] = 1,
    limit: Annotated[int, Query(ge=1, le=service.MAX_CALL_GROUPS)] = 25,
) -> CallGroupsOut:
    window = service.resolve_window(days=days, to=to)
    return await service.call_groups(
        session,
        window=window,
        by=by,
        agent_id=agent_id,
        test_calls=test_calls,
        min_calls=min_calls,
        limit=limit,
        narrow=narrow,
    )


@router.get(
    "/summary",
    response_model=SummaryOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Calls, answered calls, new leads and spend per IST day, week or month",
    description=(
        "Weeks start on Monday; the first and last bucket are cut to the range. Spend is "
        "what left the wallet and is null with `spend_withheld` when the reader does not "
        "hold `billing:read`, one agent is picked, or the calls are narrowed."
    ),
)
async def get_summary(
    session: Session,
    principal: Reader,
    narrow: Narrow,
    days: Days = 30,
    to: To = None,
    bucket: Annotated[SummaryBucket, Query(description="day, week or month")] = "week",
    agent_id: AgentFilter = None,
    test_calls: TestCalls = False,
) -> SummaryOut:
    assert principal.tenant_id is not None
    window = service.resolve_window(days=days, to=to)
    return await service.summary(
        session,
        tenant_id=principal.tenant_id,
        window=window,
        bucket=bucket,
        agent_id=agent_id,
        test_calls=test_calls,
        may_see_spend=_may_see_spend(principal),
        narrow=narrow,
    )


@router.get(
    "/reply-speed",
    response_model=proof.ReplySpeedOut,
    openapi_extra=permission_meta("calls:read"),
    summary="How fast the agent answered over a range, whole and per IST week, by language",
    description=(
        "The wait for the first word of the answer: typical (median of the calls' medians) "
        "and slow (90th percentile of their p90s, withheld below `p90_min_calls` calls), "
        "with answered share and average call length. `whole` is measured over the range's "
        "calls, not averaged from `weeks`. Test calls are left out. `weeks` in the request is "
        "the earlier way to ask, and `days` or `to` wins over it."
    ),
)
async def get_reply_speed(
    session: Session,
    _: Reader,
    days: DaysIfAny = None,
    to: To = None,
    weeks: Annotated[int | None, Query(ge=1, le=proof.MAX_WEEKS, deprecated=True)] = None,
) -> proof.ReplySpeedOut:
    return await proof.client_reply_speed(
        session, window=proof.asked_window(days=days, to=to, weeks=weeks)
    )


@router.get(
    "/cost-per-result",
    response_model=proof.CostPerResultOut,
    openapi_extra=permission_meta("billing:read"),
    summary="Rupees per answered call, captured lead and booked result over a range",
    description=(
        "What left the wallet in the IST days, divided by answered calls, new leads and calls "
        "whose business outcome is a booking. Null where there is nothing to divide by. One "
        "window for the `days` asked for; the last 7 and the last 30 when none are named."
    ),
)
async def get_cost_per_result(
    session: Session,
    principal: Annotated[Principal, Depends(requires("billing:read"))],
    days: Annotated[
        int | None,
        Query(
            ge=1,
            le=service.MAX_RANGE_DAYS,
            description=f"How many IST calendar days, 1-{service.MAX_RANGE_DAYS}, ending on `to`.",
        ),
    ] = None,
    to: To = None,
) -> proof.CostPerResultOut:
    assert principal.tenant_id is not None
    lengths = proof.COST_WINDOWS if days is None else (days,)
    return await proof.cost_per_result(
        session,
        tenant_id=principal.tenant_id,
        windows=[service.resolve_window(days=length, to=to) for length in lengths],
    )


@router.get(
    "/call-results",
    response_model=CallResultsOut,
    openapi_extra=permission_meta("calls:read"),
    summary="How a range's calls ended, how callers sounded, and calls taken after hours",
    description=(
        "Test calls are left out. After hours is the business's own opening hours, or 9am to "
        "9pm India time while it has given none; `after_hours_basis` says which."
    ),
)
async def get_call_results(
    session: Session, _: Reader, days: Days = service.DEFAULT_RANGE_DAYS, to: To = None
) -> CallResultsOut:
    window = service.resolve_window(days=days, to=to)
    found = await call_results(session, window=window)
    return CallResultsOut(
        window=window.out(),
        calls=found.calls,
        spoke=found.spoke,
        missed=found.missed,
        outcome_split=dict(found.outcomes),
        sentiment_split=dict(found.sentiments),
        after_hours=found.after_hours,
        after_hours_basis=found.after_hours_basis,
    )


@router.get(
    "/forecast",
    response_model=ForecastOut,
    openapi_extra=permission_meta("calls:read"),
    summary="What the next IST month comes to if it goes on like the last whole weeks",
    description=(
        "A span for calls, new leads and spend, worked out from the account's own complete "
        "Monday-to-Sunday weeks. A line is null, with the reason beside it, when there are too "
        "few weeks or the span is too wide to help; spend also needs `billing:read`."
    ),
)
async def get_forecast(session: Session, principal: Reader) -> ForecastOut:
    assert principal.tenant_id is not None
    return await forecast(
        session, tenant_id=principal.tenant_id, may_see_spend=_may_see_spend(principal)
    )


@router.get(
    "/speed-to-lead",
    response_model=SpeedToLeadOut,
    openapi_extra=permission_meta("calls:read"),
    summary="How fast new leads from lead sources were called, in total and per source",
    description=(
        "From the moment a delivery reached us (or, after hours, its release or the opening "
        "it was booked for) to our first call to the person. `compare` is null below "
        "`compare_min_leads` called leads. `period` is the earlier way to ask (`24h` is the last "
        "24 hours), and `days` or `to` wins over it."
    ),
)
async def get_speed_to_lead(
    session: Session,
    _: Reader,
    days: DaysIfAny = None,
    to: To = None,
    period: Annotated[
        SpeedPeriod | None, Query(description="24h, 7d, 30d or 90d", deprecated=True)
    ] = None,
) -> SpeedToLeadOut:
    if period is not None and days is None and to is None:
        return await speed.speed_to_lead(session, speed.speed_span(period))
    window = service.resolve_window(days=days or service.DEFAULT_RANGE_DAYS, to=to)
    return await speed.speed_to_lead(session, speed.dated_span(window))


@router.get(
    "/agents-today",
    response_model=AgentsTodayOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Each agent's calls, answered calls and new leads today (IST)",
)
async def get_agents_today(session: Session, _: Reader) -> AgentsTodayOut:
    return await today.agents_today(session)


@router.get(
    "/last-hour",
    response_model=LastHourOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Calls started in each five minutes of the last hour, and how many are live now",
)
async def get_last_hour(
    session: Session,
    _: Reader,
    narrow: Narrow,
    agent_id: AgentFilter = None,
) -> LastHourOut:
    return await today.last_hour(session, agent_id=agent_id, narrow=narrow)


@router.get(
    "/quality-weeks",
    response_model=QualityWeeksOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Per IST week: calls read, goal reached, questions not known, calls with a mistake",
)
async def get_quality_weeks(
    session: Session,
    _: Reader,
    weeks: Annotated[int, Query(ge=1, le=today.MAX_QUALITY_WEEKS)] = today.DEFAULT_QUALITY_WEEKS,
) -> QualityWeeksOut:
    return await today.quality_weeks(session, weeks=weeks)


__all__ = ["router"]
