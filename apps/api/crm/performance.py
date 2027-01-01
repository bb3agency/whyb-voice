"""Performance analytics (teardown §5 feature floor, SURFACES §2).

The competitor's Performance tab is connect rate, a Calls→Connected→Qualified funnel,
outcome splits, and busiest hours. All of it is derivable from `calls` and `leads`
rows we already write, so this module is queries and definitions — no new tables, no
new writes.

The definitions matter more than the SQL and are stated here once:

- **Connected** = the call reached a conversation: status `completed`, OR a duration
  above zero on a call that later dropped. `no_answer`/`busy`/`failed`/`voicemail` are
  dials, not conversations, and counting voicemail as "connected" is how a competitor
  demo inflates its connect rate. The status exclusion is the load-bearing half: an
  answering machine gives a `voicemail` a perfectly real duration, so "duration > 0"
  alone readmits exactly the calls the definition rules out.
- **Qualified** = a person with a connected call in the window who became a lead
  (`crm/lead_definition`: reached interested, hot or won). `contacted` is not: it means
  only that someone spoke to them. Lead-level, not call-level: three calls that qualify
  one lead are one qualified outcome, and the funnel exists to show conversion, not
  activity. Drawn from the connected calls, so it can never exceed them.
- **Busiest hours are IST.** The histogram exists so the owner can staff the counter
  and pick campaign windows; a UTC histogram of an Indian business day is off by 5.5
  hours, which is worse than no histogram.
"""

from __future__ import annotations

from datetime import UTC, datetime, time, timedelta
from typing import Any, Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.events import CallStatus

from apps.api.billing.plans import IST
from apps.api.core.shares import rounded_seconds, whole_percent
from apps.api.crm.lead_definition import BECAME_LEADS_SQL

# Statuses that are a dial and never a conversation, whatever the clock says.
#
# TYPED, because both tuples below are interpolated into SQL and a typo in one is
# SILENT: `status NOT IN ('no_ansewr', ...)` is valid SQL that matches every row, so a
# misspelt member does not fail — it quietly moves the connect rate on every client's
# dashboard. The annotation is what turns that into an error on this line.
DIAL_ONLY_STATUSES: tuple[CallStatus, ...] = ("no_answer", "busy", "failed", "voicemail")
CONNECTED_SQL = (
    "(status = 'completed' OR (duration_s IS NOT NULL AND duration_s > 0 "
    f"AND status NOT IN {DIAL_ONLY_STATUSES!r}))"
)
#: A call that has not ended is neither answered nor missed yet.
UNENDED_SQL = f"(status IN ('queued', 'ringing', 'in_progress') AND NOT {CONNECTED_SQL})"

# `started_at` is `timestamptz`; EXTRACT renders one in the SESSION's TimeZone, so
# shifting by a fixed interval only yields IST on a database that happens to be set to
# UTC. `AT TIME ZONE` names the zone we mean and is correct on any of them.
#
# The zone is NAMED once, here, and every IST-shaped expression in the codebase is
# built from this constant. A second literal 'Asia/Kolkata' somewhere else is not a
# duplicate string, it is a second answer to "which zone is IST" waiting to drift.
IST_ZONE = "Asia/Kolkata"
# The instant rendered as IST wall clock. Parenthesised because `::` binds tighter than
# `AT TIME ZONE`, so `x AT TIME ZONE 'z'::date` would cast the ZONE NAME to a date.
IST_STARTED_AT_SQL = f"(started_at AT TIME ZONE '{IST_ZONE}')"
IST_HOUR_SQL = f"EXTRACT(HOUR FROM {IST_STARTED_AT_SQL})"
# The IST CALENDAR DAY a call started on, and today's. An Indian business day runs
# 00:00-24:00 IST, which is 18:30-18:30 UTC — bucketing by the UTC date files the
# evening half of every working day under the day before.
IST_DAY_SQL = f"{IST_STARTED_AT_SQL}::date"
IST_TODAY_SQL = f"(now() AT TIME ZONE '{IST_ZONE}')::date"
#: "The last 7 days", wherever it is said: seven IST calendar days ending today, the days
#: `analytics.service.resolve_window` gives the figures that stand beside it. A rolling 168
#: hours counted part of an eighth day, so two figures under the same words disagreed.
LAST_DAYS: Final = 7
#: The instant those days begin: 00:00 IST, six days back.
IST_WEEK_START_SQL = f"(({IST_TODAY_SQL} - 6)::timestamp AT TIME ZONE '{IST_ZONE}')"


def last_days_start(now: datetime, days: int = LAST_DAYS) -> datetime:
    """Where the last `days` IST calendar days begin, `now`'s own day the last of them. For seven
    it is `IST_WEEK_START_SQL`, for a clock held in Python."""
    first = now.astimezone(IST).date() - timedelta(days=days - 1)
    return datetime.combine(first, time.min, tzinfo=IST)


#: A call's outcome group, the business's own outcome label first (D-836) and `{platform}` (a
#: SQL expression for the platform's word) for a call that has none. Shared by "How calls
#: ended" and the durations chart, so the two group one call the same way. The label, not
#: the key: keys are per agent, and an owner reads one "Interested" across agents.
OUTCOME_GROUP_SQL: Final = "COALESCE(NULLIF(btrim(c.business_outcome_label), ''), {platform})"
#: Whose word `OUTCOME_GROUP_SQL` picked: 'business' or 'platform'.
OUTCOME_SOURCE_SQL: Final = (
    "CASE WHEN NULLIF(btrim(c.business_outcome_label), '') IS NULL "
    "THEN 'platform' ELSE 'business' END"
)

#: A call's platform outcome as the "How calls ended" panel counts it: the bare status for a
#: call never tagged.
_PLATFORM_OUTCOME: Final = "COALESCE(c.outcome_tag, c.status)"

#: The calls the panel covers, by when they started, as the stats band and the dashboard
#: window them (L3-20). `:until` NULL is "up to now"; `:test` False leaves out
#: free-trial and paid test calls (D-697, D-859), the owner ringing their own agent.
_CALLS_IN_WINDOW = (
    "started_at >= :since AND (CAST(:until AS timestamptz) IS NULL OR started_at < :until) "
    "AND (CAST(:test AS boolean) OR NOT (trial_call OR paid_test_call)) "
    "AND forwarding_test_id IS NULL"
)


async def performance(
    session: AsyncSession,
    *,
    days: int = 30,
    window: tuple[datetime, datetime] | None = None,
    test_calls: bool = True,
) -> dict[str, Any]:
    """The whole tab in aggregate queries over tenant-scoped tables.

    `window` is a half-open instant range (the screen's IST calendar days, resolved by
    the route); without one the panel covers the last `days` IST calendar days, today included.
    """
    days = max(1, min(days, 366))
    since, until = window if window else (last_days_start(datetime.now(UTC), days), None)
    params = {"since": since, "until": until, "test": test_calls}

    # How every call ended, each ending split by whether somebody picked up: an outcome tag does not
    # say (a call-back can be booked on a missed call). The counts beside it are summed from these
    # rows, so how calls ended always adds up to how many there were and how many were answered.
    endings = (
        await session.execute(
            text(
                "SELECT COALESCE(outcome_tag, status) AS key, "
                f"  CASE WHEN {CONNECTED_SQL} THEN 'answered' WHEN {UNENDED_SQL} THEN 'running' "
                "    ELSE 'not_answered' END AS pickup, count(*) AS calls, "
                "  count(*) FILTER (WHERE direction = 'inbound') AS inbound, "
                "  count(*) FILTER (WHERE direction = 'outbound') AS outbound "
                f"FROM calls WHERE {_CALLS_IN_WINDOW} GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2"
            ),
            params,
        )
    ).all()
    calls = sum(int(row.calls) for row in endings)
    connected = sum(int(row.calls) for row in endings if row.pickup == "answered")
    outcomes: dict[str, int] = {}
    for row in endings:
        outcomes[str(row.key)] = outcomes.get(str(row.key), 0) + int(row.calls)

    average = (
        await session.execute(
            text(
                "SELECT avg(duration_s) FROM calls "
                f"WHERE status = 'completed' AND played_s IS NULL AND {_CALLS_IN_WINDOW}"
            ),
            params,
        )
    ).scalar()

    # The funnel's last step is drawn from its middle one: a lead counts when one of ITS
    # connected calls is in the window. Counting qualified leads by `updated_at` instead
    # filed any edit to an old lead (a rename, a reassignment) under this window, ignored
    # the test-call switch, and let a bulk status change push the rate past 100%.
    qualified = (
        await session.execute(
            text(
                f"SELECT count(*) FROM {BECAME_LEADS_SQL} AS l "
                # `IN`, not a correlated EXISTS: `calls` has no `lead_id` index, so the
                # window's calls are read once through `ix_calls_tenant_started`.
                "WHERE l.id IN (SELECT lead_id FROM calls "
                f"  WHERE {CONNECTED_SQL} AND {_CALLS_IN_WINDOW})"
            ),
            params,
        )
    ).scalar()

    # The same calls by the business's own outcome (D-836), the platform's word standing in
    # for a call that has none: one grouping rule with the durations chart's.
    group = OUTCOME_GROUP_SQL.format(platform=_PLATFORM_OUTCOME)
    source = OUTCOME_SOURCE_SQL
    by_business = (
        await session.execute(
            text(
                f"SELECT {group}, min({source}), count(*) FROM calls c "
                f"WHERE {_CALLS_IN_WINDOW} GROUP BY 1 ORDER BY 3 DESC, 1"
            ),
            params,
        )
    ).all()

    # 24 buckets, always all 24: a chart that omits silent hours reads as data loss,
    # and the owner is exactly the reader who notices 3am is missing.
    hours = dict.fromkeys(range(24), 0)
    for hour, count in (
        await session.execute(
            text(
                f"SELECT {IST_HOUR_SQL}::int, "
                f"count(*) FROM calls WHERE started_at IS NOT NULL AND {_CALLS_IN_WINDOW} "
                "GROUP BY 1"
            ),
            params,
        )
    ).all():
        hours[int(hour)] = int(count)

    # Rates as whole-number percentages, None when the denominator is zero — "0%" and
    # "no calls yet" are different facts (same doctrine as the margin panel).
    connect_rate = whole_percent(connected, calls) if calls else None
    qualify_rate = whole_percent(int(qualified or 0), connected) if connected else None

    return {
        "days": days,
        "funnel": {
            "calls": calls,
            "connected": connected,
            "qualified": int(qualified or 0),
        },
        "connect_rate_pct": connect_rate,
        "qualify_rate_pct": qualify_rate,
        "inbound": sum(int(row.inbound) for row in endings),
        "outbound": sum(int(row.outbound) for row in endings),
        "avg_duration_s": rounded_seconds(average),
        "outcomes": outcomes,
        "endings": [
            {"key": str(row.key), "pickup": str(row.pickup), "calls": int(row.calls)}
            for row in endings
        ],
        "business_outcomes": [
            {"key": str(k), "source": str(src), "calls": int(n)} for k, src, n in by_business
        ],
        "busiest_hours_ist": [hours[h] for h in range(24)],
    }


__all__ = [
    "CONNECTED_SQL",
    "DIAL_ONLY_STATUSES",
    "IST_DAY_SQL",
    "IST_HOUR_SQL",
    "IST_STARTED_AT_SQL",
    "IST_TODAY_SQL",
    "IST_WEEK_START_SQL",
    "IST_ZONE",
    "LAST_DAYS",
    "OUTCOME_GROUP_SQL",
    "OUTCOME_SOURCE_SQL",
    "UNENDED_SQL",
    "last_days_start",
    "performance",
]
