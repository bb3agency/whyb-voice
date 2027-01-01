"""Proof a client can check for themselves: how fast their agent answered over a range of IST days,
whole and week by week, and what each answered call, lead and reached goal cost them (D-944).

REPLY SPEED. The figure is the voice platform's answer time (`CallQuality.answer_ms_*`,
D-902): the caller falling silent to the first word of the actual answer. Aggregated with the
admin Response time screen's rules (`ops/reply_times`): the typical wait is the median of the
calls' own medians, the slow wait the 90th percentile of their p90s, withheld below
`P90_MIN_CALLS` calls. `percentile_cont` interpolates as that screen's `_percentile` does. A call
with no answer time is not measured, never zero. Weeks are IST Monday-to-Sunday, the first and the
last cut to the range. Grouped per language: the call's summary language when the after-call work
found one, else its agent's main language. The range as a whole is measured over the calls
themselves in the same statement: a median of weekly medians is not the range's median.

Postgres does the sorting: a year of a busy account is tens of thousands of calls, and reading
them into this process to rank them held every other request of the api meanwhile.

No stored roll-up: the per-call figures already live on `calls`, and a second copy could
disagree with them (D-770's reason). The client's read is one indexed scan of their own
calls under RLS; the fleet read is `call_speed_scan` (migrations f7b3e9a1c254,
d1412a7c3e58), the `call_reply_scan` pattern.

RUPEES PER RESULT. The rupees are what left the client's wallet (`billing/history.
spend_series`, the Spend screen's reader), not `usage_events.unit_cost_paid`, which is OUR
cost and not what the client pays. Divided by answered calls (`crm/performance` rule), the
people who became a lead (`crm/lead_definition`, each person once) and the calls that reached
the business's own goal, in the same IST days. A goal is a business outcome (D-836) the
account's agents mark as moving the lead to hot; its NAME is the owner's own outcome label,
returned as `goal_labels`, because "booking" is one trade's word and most businesses' goal is
something else. An account with no such outcome has no goal to price, and says so. A figure
with nothing to divide by is null, never zero. Every amount is `Decimal`, rounded once by
`billing/service.to_paise`.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.languages import LANGUAGES

from apps.api.agents.call_outcomes import account_outcomes, outcome_lead_move, outcomes_in_use
from apps.api.agents.lead_fields import MAX_JOBS
from apps.api.analytics.window import (
    DEFAULT_RANGE_DAYS,
    Window,
    resolve_window,
    today_ist,
)
from apps.api.billing.history import spent_between
from apps.api.billing.plans import IST
from apps.api.billing.rates import CLIENT_PULSE_SECONDS
from apps.api.billing.service import to_paise
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings
from apps.api.crm.lead_definition import BECAME_LEADS_SQL, REAL_CALL_SQL
from apps.api.crm.performance import CONNECTED_SQL, IST_ZONE
from apps.api.ops.reply_times import P90_MIN_CALLS

MAX_WEEKS: Final = 12
#: The row that sums every language.
ALL_LANGUAGES: Final = "all"
UNKNOWN_LANGUAGE: Final = "unknown"
#: Calls read for the fleet's report; a run that hits it says so (`complete=False`).
MAX_SPEED_CALLS: Final = 100_000
#: The windows Billing's cost card offers, in IST days: what a read that names none is given.
COST_WINDOWS: Final = (7, 30)


class LanguageSpeed(Strict):
    #: A BCP-47 tag (`te-IN`), `all` for every call, or `unknown`.
    language: str
    calls: int
    answered: int
    #: Answered over calls; null for a week with no calls.
    answered_share: float | None
    #: Mean length of the answered calls, seconds; null with none.
    average_call_s: float | None
    #: Calls the platform sent an answer time for.
    calls_measured: int
    #: Median of the calls' own median wait for the answer.
    reply_typical_ms: float | None
    #: 90th percentile of the calls' own p90 wait; null below `p90_min_calls`.
    reply_slow_ms: float | None


class WeekSpeed(LanguageSpeed):
    #: The IST Monday the week starts on. The range's first and last week hold only its own days.
    week_start: date


class ReplySpeedOut(Strict):
    """Per IST week, oldest first: the week's `all` row, then one per language."""

    weeks: list[WeekSpeed]
    #: The range as one: its `all` row, then one per language, busiest first. Measured over the
    #: calls, never averaged from the weeks.
    whole: list[LanguageSpeed]
    typical_target_ms: int
    slow_target_ms: int
    p90_min_calls: int
    #: The newest week is still running.
    current_week_partial: bool


class FleetReplySpeedOut(ReplySpeedOut):
    #: Clients with a call in the window.
    clients: int
    #: False when the window held more than `MAX_SPEED_CALLS` calls.
    complete: bool
    #: The console flag for a public page (`public_quality_page_enabled`). Nothing public
    #: serves these figures; the field says whether one may.
    public_page_enabled: bool


def _language_tags() -> Mapping[str, str]:
    """Every spelling a call or an agent may hold, to its BCP-47 tag (`find_language`'s rule: the
    first language that knows the spelling)."""
    tags: dict[str, str] = {}
    for language in LANGUAGES.values():
        for code in (language.id, language.bcp47, *language.codes.values()):
            tags.setdefault(code, language.bcp47)
    return tags


LANGUAGE_TAGS: Final = _language_tags()


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def weeks_window(weeks: int, now: datetime | None = None) -> Window:
    """The `weeks` IST weeks ending with the one running now, up to today."""
    today = today_ist(now)
    return Window(start=week_start(today) - timedelta(weeks=weeks - 1), end=today)


def asked_window(*, days: int | None, to: date | None, weeks: int | None) -> Window:
    """The range a reply-speed request names: its dates, or the whole weeks the earlier form asked
    for, which only a request naming no dates gets."""
    if weeks is not None and days is None and to is None:
        return weeks_window(weeks)
    return resolve_window(days=days or DEFAULT_RANGE_DAYS, to=to)


def _ist_midnight(day: date) -> datetime:
    return datetime.combine(day, time.min, tzinfo=IST)


_MEASURED = "answer_median IS NOT NULL"


def _figures_sql(beside: str = "") -> str:
    """From `s`, the calls asked about, to their figures: per week and language, per week, per
    language and as one. The weeks and the whole are one reading, so they cannot disagree."""
    return (
        "r AS MATERIALIZED (SELECT date_trunc('week', started_at AT TIME ZONE "
        f"'{IST_ZONE}')::date AS week, COALESCE(tag, '{UNKNOWN_LANGUAGE}') AS language, "
        f"{CONNECTED_SQL} AS answered, duration_s, answer_median, answer_p90 FROM s "
        "LEFT JOIN unnest(CAST(:codes AS text[]), CAST(:tags AS text[])) AS l(code, tag) "
        "ON l.code = s.spoken) "
        "SELECT week, language, GROUPING(week) AS every_week, "
        "GROUPING(language) AS every_language, count(*) AS calls, "
        "count(*) FILTER (WHERE answered) AS answered, "
        "avg(duration_s) FILTER (WHERE answered) AS average_s, "
        "count(answer_median) AS measured, "
        "percentile_cont(0.5) WITHIN GROUP (ORDER BY answer_median) AS typical, "
        f"count(answer_p90) FILTER (WHERE {_MEASURED}) AS slow_measured, "
        "percentile_cont(0.9) WITHIN GROUP (ORDER BY answer_p90) "
        f"FILTER (WHERE {_MEASURED}) AS slow{beside} "
        "FROM r GROUP BY GROUPING SETS ((week, language), (week), (language), ()) "
        "ORDER BY week, every_language DESC, calls DESC, language"
    )


_CLIENT_SQL: Final = text(
    "WITH s AS (SELECT c.started_at, COALESCE(c.summary_language, a.language_primary) AS spoken, "
    "c.status, c.duration_s, (c.engine_quality ->> 'answer_ms_median')::float8 AS answer_median, "
    "(c.engine_quality ->> 'answer_ms_p90')::float8 AS answer_p90 "
    "FROM calls c LEFT JOIN agents a ON a.id = c.agent_id "
    "WHERE c.started_at >= :since AND c.started_at < :until "
    # A dial that was never placed rang nobody, so it is not a call that went unanswered.
    f"AND c.not_placed_reason IS NULL AND {REAL_CALL_SQL}), {_figures_sql()}"
)

#: `held` is counted before the cap, so a report that read only the newest calls says so.
_FLEET_SQL: Final = text(
    "WITH held AS MATERIALIZED (SELECT x.scanned_tenant_id, x.started_at, x.language AS spoken, "
    "x.status, x.duration_s, x.answer_median, x.answer_p90 "
    "FROM call_speed_scan(:since, :until) AS x WHERE NOT x.test_call), "
    "s AS MATERIALIZED (SELECT * FROM held ORDER BY started_at DESC LIMIT :cap), "
    + _figures_sql(
        ", (SELECT count(*) FROM held) AS held, "
        "(SELECT count(DISTINCT scanned_tenant_id) FROM s) AS clients"
    )
)


def _speed(row: Any) -> dict[str, Any]:
    calls, answered = int(row.calls), int(row.answered)
    return {
        "language": ALL_LANGUAGES if int(row.every_language) else str(row.language),
        "calls": calls,
        "answered": answered,
        "answered_share": round(answered / calls, 4) if calls else None,
        "average_call_s": None if row.average_s is None else round(float(row.average_s), 1),
        "calls_measured": int(row.measured),
        "reply_typical_ms": row.typical,
        "reply_slow_ms": row.slow if int(row.slow_measured) >= P90_MIN_CALLS else None,
    }


_NOTHING: Final[dict[str, Any]] = {
    "language": ALL_LANGUAGES,
    "calls": 0,
    "answered": 0,
    "answered_share": None,
    "average_call_s": None,
    "calls_measured": 0,
    "reply_typical_ms": None,
    "reply_slow_ms": None,
}


def _report(rows: Sequence[Any], window: Window, now: datetime | None) -> dict[str, Any]:
    """`ReplySpeedOut`'s fields. Every week of the range has its `all` row, zero-filled; a language
    row stands only where it had calls."""
    settings = get_settings()
    by_week: dict[date, list[WeekSpeed]] = {}
    for row in rows:
        if not int(row.every_week):
            by_week.setdefault(row.week, []).append(WeekSpeed(week_start=row.week, **_speed(row)))
    last = week_start(window.end)
    weeks: list[WeekSpeed] = []
    week = week_start(window.start)
    while week <= last:
        weeks += by_week.get(week) or [WeekSpeed(week_start=week, **_NOTHING)]
        week += timedelta(weeks=1)
    return {
        "weeks": weeks,
        "whole": [LanguageSpeed(**_speed(row)) for row in rows if int(row.every_week)],
        "typical_target_ms": settings.reply_time_typical_target_ms,
        "slow_target_ms": settings.reply_time_slow_target_ms,
        "p90_min_calls": P90_MIN_CALLS,
        "current_week_partial": last <= today_ist(now) < last + timedelta(days=6),
    }


def _binds(window: Window) -> dict[str, Any]:
    return {
        "since": window.start_at,
        "until": window.end_at,
        "codes": list(LANGUAGE_TAGS),
        "tags": list(LANGUAGE_TAGS.values()),
    }


async def client_reply_speed(
    session: AsyncSession, *, window: Window, now: datetime | None = None
) -> ReplySpeedOut:
    """The caller's own account, under its RLS session. The owner's own test calls are left
    out: they are the owner ringing their agent, not callers."""
    rows = (await session.execute(_CLIENT_SQL, _binds(window))).all()
    return ReplySpeedOut(**_report(rows, window, now))


async def fleet_reply_speed(
    session: AsyncSession, *, window: Window, now: datetime | None = None
) -> FleetReplySpeedOut:
    """Every client, by language. Must be handed an `admin_session()`: only it can enumerate
    the tenants `call_speed_scan` enters one by one."""
    rows = (await session.execute(_FLEET_SQL, {**_binds(window), "cap": MAX_SPEED_CALLS})).all()
    # The range as one is a row even when it held no call.
    return FleetReplySpeedOut(
        **_report(rows, window, now),
        clients=int(rows[0].clients),
        complete=int(rows[0].held) <= MAX_SPEED_CALLS,
        public_page_enabled=get_settings().public_quality_page_enabled,
    )


# --- rupees per result ----------------------------------------------------------------


class CostWindowOut(Strict):
    days: int
    from_date: date
    to_date: date
    #: What left the wallet in these IST days (calls, number rental, AI help, corrections).
    spent_inr: Decimal
    answered_calls: int
    #: People who became a lead in these days (`crm/lead_definition`), each counted once.
    leads: int
    #: Calls that reached the business's goal: an outcome named in `goal_labels`.
    goals_reached: int
    per_answered_call_inr: Decimal | None
    per_lead_inr: Decimal | None
    per_goal_inr: Decimal | None


class CostPerResultOut(Strict):
    windows: list[CostWindowOut]
    #: The owner's own names for a call that reached the goal: the labels of the outcomes
    #: their campaigns and lines mark as making a lead hot, each once, newest first. Empty
    #: when none has one, and then there is no goal to price.
    goal_labels: list[str]
    #: Calls are billed in steps of this many seconds, rounded up (D-681).
    billing_step_seconds: int


def per_unit(spent: Decimal, count: int) -> Decimal | None:
    return None if count <= 0 else to_paise(spent / Decimal(count))


def reaches_goal(outcomes: object, key: str | None) -> bool:
    """A call whose business outcome its job's own list marks as making the lead hot."""
    return outcome_lead_move(outcomes, key) == "hot"


def goal_labels(lists: Iterable[object]) -> list[str]:
    """The hot outcomes' labels across the lists, each once (case ignored, as
    `outcome_problems` compares them), first spelling kept."""
    seen: set[str] = set()
    labels: list[str] = []
    for raw in lists:
        for outcome in outcomes_in_use(raw)[0]:
            fold = outcome.label.casefold()
            if outcome.lead_status == "hot" and fold not in seen:
                seen.add(fold)
                labels.append(outcome.label)
    return labels


@dataclass(frozen=True, slots=True)
class ResultCounts:
    answered_calls: int
    leads: int
    goals_reached: int


#: The owner ringing their own agent (D-697, D-859) is neither an answered call nor a
#: goal reached, as on every other result count (`crm/performance`, the daily summary).
_NOT_TEST_CALL: Final = REAL_CALL_SQL
_ANSWERED_SQL: Final = text(
    "SELECT count(*) FROM calls c WHERE c.started_at >= :start AND c.started_at < :end "
    f"AND {CONNECTED_SQL} AND {_NOT_TEST_CALL}"
)
_LEADS_SQL: Final = text(
    f"SELECT count(*) FROM {BECAME_LEADS_SQL} AS bl "
    "WHERE bl.became_lead_at >= :start AND bl.became_lead_at < :end"
)
#: Grouped by list and outcome key, so the rows are bounded by the jobs' lists x 8 outcomes.
_OUTCOMES_SQL: Final = text(
    # `call_outcomes.CALL_OUTCOMES_SQL`'s rule, over joins: a job with no list of its own is on
    # the starting set, not on what its agent's list was.
    "SELECT CASE WHEN c.campaign_id IS NOT NULL THEN g.business_outcomes "
    "WHEN c.inbound_line_id IS NOT NULL THEN l.business_outcomes "
    "ELSE a.business_outcomes END AS list, c.business_outcome, sum(c.n) "
    # Counted before the lists are joined: a list is a document, and grouping by it hashed
    # the whole of it once per call.
    "FROM (SELECT c.agent_id, c.campaign_id, c.inbound_line_id, c.business_outcome, "
    "count(*) AS n FROM calls c "
    "WHERE c.started_at >= :start AND c.started_at < :end AND c.business_outcome IS NOT NULL "
    f"AND {_NOT_TEST_CALL} GROUP BY 1, 2, 3, 4) c JOIN agents a ON a.id = c.agent_id "
    # A test call is no result, so a call's own campaign is the whole answer here.
    "LEFT JOIN campaigns g ON g.id = c.campaign_id "
    "LEFT JOIN inbound_lines l ON l.id = c.inbound_line_id GROUP BY list, c.business_outcome"
)


async def result_counts(session: AsyncSession, *, start: date, end: date) -> ResultCounts:
    """Answered calls, people who became a lead and goals reached on IST days `start`..`end`
    inclusive."""
    binds = {"start": _ist_midnight(start), "end": _ist_midnight(end + timedelta(days=1))}
    answered = int((await session.execute(_ANSWERED_SQL, binds)).scalar_one())
    leads = int((await session.execute(_LEADS_SQL, binds)).scalar_one())
    goals = sum(
        int(row[2])
        for row in (await session.execute(_OUTCOMES_SQL, binds)).all()
        if reaches_goal(row[0], row[1])
    )
    return ResultCounts(answered_calls=answered, leads=leads, goals_reached=goals)


async def account_goal_labels(session: AsyncSession) -> list[str]:
    return goal_labels(await account_outcomes(session, limit=MAX_JOBS))


async def cost_window(
    session: AsyncSession, *, tenant_id: UUID, days: int, today: date
) -> CostWindowOut:
    start = today - timedelta(days=days - 1)
    spent = await spent_between(
        session,
        tenant_id=tenant_id,
        start=_ist_midnight(start),
        end=_ist_midnight(today + timedelta(days=1)),
    )
    counts = await result_counts(session, start=start, end=today)
    return CostWindowOut(
        days=days,
        from_date=start,
        to_date=today,
        spent_inr=spent,
        answered_calls=counts.answered_calls,
        leads=counts.leads,
        goals_reached=counts.goals_reached,
        per_answered_call_inr=per_unit(spent, counts.answered_calls),
        per_lead_inr=per_unit(spent, counts.leads),
        per_goal_inr=per_unit(spent, counts.goals_reached),
    )


async def cost_per_result(
    session: AsyncSession, *, tenant_id: UUID, windows: Sequence[Window]
) -> CostPerResultOut:
    return CostPerResultOut(
        windows=[
            await cost_window(session, tenant_id=tenant_id, days=window.days, today=window.end)
            for window in windows
        ],
        goal_labels=await account_goal_labels(session),
        billing_step_seconds=int(CLIENT_PULSE_SECONDS),
    )


__all__ = [
    "ALL_LANGUAGES",
    "COST_WINDOWS",
    "LANGUAGE_TAGS",
    "MAX_SPEED_CALLS",
    "MAX_WEEKS",
    "UNKNOWN_LANGUAGE",
    "CostPerResultOut",
    "CostWindowOut",
    "FleetReplySpeedOut",
    "LanguageSpeed",
    "ReplySpeedOut",
    "ResultCounts",
    "WeekSpeed",
    "account_goal_labels",
    "asked_window",
    "client_reply_speed",
    "cost_per_result",
    "cost_window",
    "fleet_reply_speed",
    "goal_labels",
    "per_unit",
    "reaches_goal",
    "result_counts",
    "week_start",
    "weeks_window",
]
