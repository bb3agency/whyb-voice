"""How a stretch of calls went: how they ended, how callers sounded, and how many came in after
hours (the dashboard's folded rows, D-1407).

One pass over the stretch's calls answers all three, so the parts are counted from the same calls
and a year of them is read once. The owner's own test calls are left out (`REAL_CALL_SQL`), and a
call is filed under the day it began, as every figure beside these is.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.business_hours import (
    TAKEN_CALL_SQL,
    AfterHoursBasis,
    read_closed_stretches,
)
from apps.api.analytics.window import Window
from apps.api.crm.lead_definition import REAL_CALL_SQL
from apps.api.crm.performance import CONNECTED_SQL, DIAL_ONLY_STATUSES

#: One row per outcome, per mood and per stretch of open or shut hours, and one for them all.
#: `width_bucket` numbers the stretches from 1 (`business_hours.ClosedStretches`).
_RESULTS_SQL: Final = (
    "SELECT outcome_tag, sentiment, stretch, "
    "GROUPING(outcome_tag) AS no_outcome, GROUPING(sentiment) AS no_mood, "
    "GROUPING(stretch) AS no_stretch, count(*) AS n, "
    "count(*) FILTER (WHERE spoke) AS spoke, count(*) FILTER (WHERE missed) AS missed "
    "FROM (SELECT c.outcome_tag, c.sentiment, "
    f"CASE WHEN {TAKEN_CALL_SQL} THEN "
    "width_bucket(c.started_at, CAST(:edges AS timestamptz[])) END AS stretch, "
    f"{CONNECTED_SQL} AS spoke, c.status = ANY(:missed) AS missed "
    "FROM calls c WHERE c.started_at >= :start AND c.started_at < :end "
    f"AND {REAL_CALL_SQL}) calls "
    "GROUP BY GROUPING SETS ((), (outcome_tag), (sentiment), (stretch))"
)


@dataclass(frozen=True, slots=True)
class CallResults:
    calls: int
    #: Calls that reached a conversation (`performance.CONNECTED_SQL`).
    spoke: int
    #: Rang and nobody spoke. A call still on the phone is in neither.
    missed: int
    outcomes: Mapping[str, int]
    sentiments: Mapping[str, int]
    #: Calls an agent took outside opening hours, and which hours those were.
    after_hours: int
    after_hours_basis: AfterHoursBasis


async def call_results(session: AsyncSession, *, window: Window) -> CallResults:
    """The window's calls of the session's own account."""
    hours = await read_closed_stretches(session, start=window.start, end=window.end)
    rows = (
        await session.execute(
            text(_RESULTS_SQL),
            {
                "start": window.start_at,
                "end": window.end_at,
                "edges": list(hours.edges),
                "missed": list(DIAL_ONLY_STATUSES),
            },
        )
    ).all()
    # The empty grouping set answers with one row even over no calls.
    [every] = [r for r in rows if r.no_outcome and r.no_mood and r.no_stretch]
    return CallResults(
        calls=int(every.n),
        spoke=int(every.spoke),
        missed=int(every.missed),
        outcomes={
            str(r.outcome_tag): int(r.n)
            for r in rows
            if not r.no_outcome and r.outcome_tag is not None
        },
        sentiments={
            str(r.sentiment): int(r.n) for r in rows if not r.no_mood and r.sentiment is not None
        },
        after_hours=sum(int(r.n) for r in rows if not r.no_stretch and r.stretch in hours.closed),
        after_hours_basis=hours.basis,
    )


__all__ = ["CallResults", "call_results"]
