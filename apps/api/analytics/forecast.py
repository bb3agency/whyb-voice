"""What next month comes to if it goes on as the last whole weeks have been going (D-1407).

THE METHOD. The account's last complete IST weeks, Monday to Sunday, counted by `service.summary`,
so a week here is the week Performance shows. A straight line is fitted through them by least
squares and carried on to the next IST month, which is k = days / 7 such weeks. With n weeks of
mean m, the line's slope b, the weeks' standard deviation s about the line (n - 2 degrees of
freedom), S the sum of squared distances of the weeks from their middle, and d the distance from
that middle to the middle of the month:

    middle = (m + b * d) * k          spread = t * s * sqrt(k + k * k / n + k * k * d * d / S)

which is the usual prediction interval for the sum of k further weeks: `k` is how much those weeks
vary themselves, `k * k / n` how far off the level may be, the last term how far off the slope. t is
Student's, for the sureness the console sets.

A plain mean of the weeks was refused: a business growing 2% a week outran its span more often than
not, and was told of too little credit. The line costs a wider span, so it looks back over more
weeks. Growth much faster than that is not a straight line and still comes out above.

A LINE IS LEFT OUT, and the read says why, when there are too few whole weeks to go by, or when the
span is too wide to plan with: its low end is 0, or its high end is more than the set multiple of
the low one. Weeks before the account's first counted call are not weeks without calls and are left
out; a quiet week after it is a 0. The four numbers are live console settings
(`forecast_weeks_back`, `forecast_fewest_weeks`, `forecast_sure_pct`, `forecast_widest_span`).

Money is what `/summary` calls spend: everything that left the calling credit (calls, number rent,
AI help, corrections), so it is the credit a client will need. The monthly platform fee is paid
apart from the credit (`billing/platform_fee`) and is not in it. `Decimal` throughout.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import ROUND_CEILING, ROUND_FLOOR, Decimal
from statistics import NormalDist
from typing import Final
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.analytics.schemas import (
    ForecastMoneyOut,
    ForecastOut,
    ForecastSpanOut,
    ForecastWithheld,
    SpendWithheld,
    SummaryRowOut,
)
from apps.api.analytics.service import first_counted_day, summary
from apps.api.analytics.window import Window, today_ist
from apps.api.core.settings import get_settings

WEEK: Final = 7
_WHOLE: Final = Decimal(1)
_ZERO: Final = Decimal(0)


@dataclass(frozen=True, slots=True)
class Rules:
    """The console's four numbers."""

    weeks_back: int
    fewest_weeks: int
    sure_pct: int
    widest_span: Decimal


@dataclass(frozen=True, slots=True)
class Span:
    """Whole calls, people or rupees, each end rounded away from the middle, so rounding never
    makes the estimate sound surer than it is."""

    low: Decimal
    high: Decimal


def rules_in_force() -> Rules:
    settings = get_settings()
    return Rules(
        weeks_back=settings.forecast_weeks_back,
        fewest_weeks=settings.forecast_fewest_weeks,
        sure_pct=settings.forecast_sure_pct,
        widest_span=settings.forecast_widest_span,
    )


def student_t(sure_pct: int, degrees: int) -> Decimal:
    """How many standard errors either side hold `sure_pct` of Student's t with `degrees` degrees
    of freedom.

    Abramowitz & Stegun 26.7.5, the expansion of t about the normal quantile. Within 0.3% of the
    published tables from 3 degrees up at 95% and closer below it, which is why the sureness
    stops at 95%."""
    z = Decimal(repr(NormalDist().inv_cdf(0.5 + sure_pct / 200)))
    v = Decimal(degrees)
    terms = (
        (z**3 + z) / 4,
        (5 * z**5 + 16 * z**3 + 3 * z) / 96,
        (3 * z**7 + 19 * z**5 + 17 * z**3 - 15 * z) / 384,
        (79 * z**9 + 776 * z**7 + 1482 * z**5 - 1920 * z**3 - 945 * z) / 92160,
    )
    return z + sum((term / v ** (i + 1) for i, term in enumerate(terms)), _ZERO)


def span(weeks: Sequence[Decimal], *, ahead: int, days: int, sure_pct: int) -> Span:
    """What the `days` days that begin `ahead` days after the last of these whole weeks come to,
    from at least three weeks' totals."""
    n = Decimal(len(weeks))
    k = Decimal(days) / WEEK
    total = sum(weeks, _ZERO)
    mean = total / n
    centre = (n - 1) / 2
    away = [Decimal(i) - centre for i in range(len(weeks))]
    squares = sum((a * a for a in away), _ZERO)
    slope = sum((a * week for a, week in zip(away, weeks, strict=True)), _ZERO) / squares
    left = sum(((week - mean - slope * a) ** 2 for a, week in zip(away, weeks, strict=True)), _ZERO)
    variance = left / (n - 2)
    # Weeks from the middle of these to the middle of the month; the last week ends half a week
    # after its own middle.
    reach = centre + Decimal("0.5") + (Decimal(ahead) + Decimal(days) / 2) / WEEK
    spread = (
        student_t(sure_pct, len(weeks) - 2)
        * (variance * (k + k * k / n + k * k * reach * reach / squares)).sqrt()
    )
    # Multiplied out before the one division, so weeks that divide evenly give a whole figure.
    middle = total * days / (n * WEEK) + slope * reach * k
    return Span(
        low=max(_ZERO, middle - spread).quantize(_WHOLE, rounding=ROUND_FLOOR),
        high=max(_ZERO, middle + spread).quantize(_WHOLE, rounding=ROUND_CEILING),
    )


def estimate(
    weeks: Sequence[Decimal], *, ahead: int, days: int, rules: Rules
) -> tuple[Span | None, ForecastWithheld | None]:
    """One line of the estimate, or why it is not given."""
    if len(weeks) < rules.fewest_weeks:
        return None, "too_few_weeks"
    found = span(weeks, ahead=ahead, days=days, sure_pct=rules.sure_pct)
    if found.low == 0 or found.high > found.low * rules.widest_span:
        return None, "too_wide"
    return found, None


def next_month(today: date) -> tuple[date, int]:
    """The first day of the next calendar month, and how many days that month has."""
    first = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    after = (first + timedelta(days=32)).replace(day=1)
    return first, (after - first).days


def whole_weeks(today: date, *, began: date | None, back: int) -> Window | None:
    """The last `back` Monday-to-Sunday weeks that are over, none of them starting before the
    account's first counted call; None when there is no such week."""
    this_monday = today - timedelta(days=today.weekday())
    if began is None:
        return None
    first_monday = began + timedelta(days=-began.weekday() % WEEK)
    start = max(this_monday - timedelta(weeks=back), first_monday)
    if start >= this_monday:
        return None
    return Window(start=start, end=this_monday - timedelta(days=1))


async def forecast(
    session: AsyncSession, *, tenant_id: UUID, may_see_spend: bool, now: datetime | None = None
) -> ForecastOut:
    """The next IST month's estimate for the session's own account."""
    today = today_ist(now)
    rules = rules_in_force()
    month, days = next_month(today)
    window = whole_weeks(today, began=await first_counted_day(session), back=rules.weeks_back)
    rows: list[SummaryRowOut] = []
    withheld: SpendWithheld | None = None if may_see_spend else "no_billing_access"
    if window is not None:
        past = await summary(
            session,
            tenant_id=tenant_id,
            window=window,
            bucket="week",
            agent_id=None,
            test_calls=False,
            may_see_spend=may_see_spend,
        )
        rows = past.rows
        withheld = past.spend_withheld

    ahead = 0 if window is None else (month - window.end).days - 1

    def line(weeks: list[Decimal]) -> tuple[Span | None, ForecastWithheld | None]:
        return estimate(weeks, ahead=ahead, days=days, rules=rules)

    calls, no_calls = line([Decimal(r.calls) for r in rows])
    leads, no_leads = line([Decimal(r.leads) for r in rows])
    spent, no_spend = line([Decimal(r.spent_inr or 0) for r in rows])
    return ForecastOut(
        month=month,
        window=None if window is None else window.out(),
        weeks=len(rows),
        sure_pct=rules.sure_pct,
        calls=_people(calls),
        calls_withheld=no_calls,
        leads=_people(leads),
        leads_withheld=no_leads,
        spent_inr=(
            None
            if spent is None or withheld is not None
            else ForecastMoneyOut(low=str(spent.low), high=str(spent.high))
        ),
        spend_withheld=withheld or no_spend,
    )


def _people(found: Span | None) -> ForecastSpanOut | None:
    return None if found is None else ForecastSpanOut(low=int(found.low), high=int(found.high))


__all__ = [
    "Rules",
    "Span",
    "estimate",
    "forecast",
    "next_month",
    "rules_in_force",
    "span",
    "student_t",
    "whole_weeks",
]
