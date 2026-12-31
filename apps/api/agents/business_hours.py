"""FLOWS §3's after-hours flag: the reader for a business's opening hours.

FLOWS.md:100 says it in one sentence — *"agent runs 24/7 by default; `after_hours` flag
set from business_hours → dashboard 'after-hours captured' metric; escalation rules can
differ after hours"*. The hours are the client's business profile
(`business_profiles.hours`, D-695), shared by every agent of the client.

**Whose timezone is the window in? IST — `Asia/Kolkata`, by name, never by a fixed
offset.**

The stored value is a human answer to a human question ("what time do you open?") typed
by an Indian SMB. It is wall-clock local time, and it carries no zone of its own:
`{"mon": {"opens": "09:30", "closes": "18:00"}}` is 09:30 in the shop, not 09:30 UTC.
Three facts make IST the correct and only defensible reading:

1. Every tenant is an Indian SMB (BRD §1, Telugu-first), and India is one zone.
2. No table holds a timezone (DATA-MODEL §2/§3), so
   there is no per-tenant zone to prefer even if we wanted one. A tenant outside IST is
   a schema change plus a migration, not a default to guess at here.
3. The repo already made this choice everywhere else time meets a human: `crm.performance`
   renders its busiest-hours histogram `AT TIME ZONE 'Asia/Kolkata'`, and billing months
   are IST months. A second convention would put two different "days" on one dashboard.

The stored windows are read in `whyb_shared.calling_window.IST`, the named zone
`Asia/Kolkata` rather than `+05:30`, for the same reason `IST_HOUR_SQL` uses
the name: an offset is a fact about today, a zone is a fact about the calendar. India
has not changed its offset since 1945, but a comparison written as arithmetic is one
that silently encodes "the DB session is in UTC" — the exact bug this docstring exists
to keep out.

**The three answers.** `is_after_hours` returns a THREE-valued result, and the third
value is the point:

* `False` — the instant falls inside a recorded open window.
* `True`  — the instant falls outside every recorded window for a day whose hours we
  actually know (including a day recorded closed).
* `None`  — *we do not know*: `business_hours` is NULL/empty, or the relevant day has no
  entry. FLOWS §3's default is that the agent runs 24/7, so an agent nobody gave hours
  to must never be reported as shut; and `DayHours` itself draws the line — "we do not
  open on Sunday" and "nobody filled Sunday in" are different answers. Callers count
  `True`, and count nothing for `None`.

**Midnight-spanning windows.** `{"sat": {"opens": "18:00", "closes": "02:00"}}` means
Saturday evening until Sunday morning. 01:00 on Sunday is INSIDE Saturday's window even
when Sunday itself is recorded closed, so every evaluation looks at the previous day's
window as well as today's. A same-day `opens <= t < closes` comparison — the obvious
implementation — reports that bar as shut during its busiest hour.

**A day with two openings.** A clinic open 10:00 to 13:00 and 17:00 to 21:00 is stored as
`{"opens": "10:00", "shut_from": "13:00", "opens_again": "17:00", "closes": "21:00"}`: the day
as it always was, first opening to last closing, and the gap inside it. A reader that knows
nothing of the gap (`ingest/starting_hours`, whose hours are for calls we place, not for people
who come in) goes on reading the whole day; every reader that asks "open now?" asks here.

`opens` is inclusive, `closes` is exclusive: a call landing exactly at closing time is
after-hours, which is the reading that makes "18:00" mean "we stop at 18:00". "23:59" is
the one exception: it is the latest time an hours box takes, so it is how a business says
"until midnight", and its last minute is inside. Read literally, a business open round the
clock was shut for a minute every night, with nobody on duty to take a caller.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any, Final, Literal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

# `tenancy.business_profile.DAYS`' order, indexed the way `datetime.weekday()` counts:
# Monday = 0. Duplicated rather than imported: this module is on the call pipeline's read
# path and stays free of the profile module's imports.
DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


#: The latest closing time an hours box takes: the end of the day.
UNTIL_MIDNIGHT = time(23, 59)


def _window(raw: Any) -> tuple[time, time] | None:
    """One day's `{"opens": "09:30", "closes": "18:00"}` → the pair, or None if the
    value cannot be read as a window.

    The column is JSONB written by an admin form, so a malformed value must degrade
    rather than raise inside a worker mid-pipeline — and it degrades to UNKNOWN, not to
    closed. The stored `null` that means "closed" is recognised by the caller before it
    ever gets here; a shape we cannot parse is a shape we cannot draw conclusions from.
    """
    if not isinstance(raw, Mapping):
        return None
    opens, closes = raw.get("opens"), raw.get("closes")
    if not isinstance(opens, str) or not isinstance(closes, str):
        return None
    try:
        return time.fromisoformat(opens), time.fromisoformat(closes)
    except ValueError:
        return None


def day_sittings(raw: Any) -> tuple[tuple[time, time], ...] | None:
    """One day's opening and closing pairs in order: one, or two for a day that shuts in
    between. None when the day cannot be read (`_window`). Only the last can run past midnight.
    A gap that cannot be read, or does not lie inside the day, is no gap."""
    whole = _window(raw)
    if whole is None:
        return None
    opens, closes = whole
    gap = _window({"opens": raw.get("shut_from"), "closes": raw.get("opens_again")})
    if gap is None or not opens < gap[0] < gap[1] or (opens < closes <= gap[1]):
        return (whole,)
    return (opens, gap[0]), (gap[1], closes)


def _covers(window: tuple[time, time], at: time, *, from_previous_day: bool) -> bool:
    """Does `window` contain the local time `at`?

    A window whose `closes` is not after its `opens` spans midnight. Read from the day
    it STARTS on, it covers `opens..24:00`; read from the following day it covers
    `00:00..closes`. A window that does not span midnight covers nothing on the next
    day, which is why `from_previous_day` is not a symmetric flag.
    """
    opens, closes = window
    spans_midnight = closes <= opens
    if from_previous_day:
        return spans_midnight and at < closes
    if spans_midnight:
        return at >= opens
    return opens <= at and (at < closes or closes == UNTIL_MIDNIGHT)


def is_after_hours(business_hours: Mapping[str, Any] | None, at: datetime) -> bool | None:
    """Was `at` outside this agent's business hours? `None` when we cannot know.

    `at` is an instant — the timezone-aware `calls.started_at` the DB stores in UTC. It
    is converted to IST before anything is compared, because the stored window is IST
    wall clock (module docstring). A NAIVE datetime is refused rather than assumed: the
    two plausible assumptions (UTC, IST) are 5h30m apart and both are silent, which is
    precisely how a call at 03:00 gets filed as a lunchtime enquiry.
    """
    if at.tzinfo is None or at.utcoffset() is None:
        raise ValueError("is_after_hours needs an aware datetime; calls.started_at is timestamptz")
    if not business_hours:
        return None

    local = at.astimezone(IST)
    today_key = DAYS[local.weekday()]
    yesterday_key = DAYS[(local.weekday() - 1) % 7]
    clock = local.timetz().replace(tzinfo=None)

    # Yesterday's window first: it is the one that can still be running past midnight,
    # and it wins even over a day recorded closed.
    spill = day_sittings(business_hours.get(yesterday_key))
    if spill is not None and any(_covers(s, clock, from_previous_day=True) for s in spill):
        return False

    if today_key not in business_hours:
        # Nobody filled this day in. Not open, not closed — unknown (FLOWS §3: 24/7 by
        # default), so the caller counts it as neither.
        return None
    raw_today = business_hours[today_key]
    if raw_today is None:
        return True  # recorded closed, and no window spilled over into it
    today = day_sittings(raw_today)
    if today is None:
        return None  # stored shape we cannot read — unknown, never "closed"
    return not any(_covers(s, clock, from_previous_day=False) for s in today)


#: A call an agent took (alias `c`): somebody rang the business and was answered.
TAKEN_CALL_SQL: Final = "c.direction = 'inbound' AND c.status = 'completed'"


#: The hours a business that has given none is judged by: open from 9am to 9pm every day.
HOURS_UNTIL_GIVEN: Final[Mapping[str, Any]] = {
    day: {"opens": "09:00", "closes": "21:00"} for day in DAYS
}

AfterHoursBasis = Literal["business_hours", "default_window"]


@dataclass(frozen=True, slots=True)
class ClosedStretches:
    """A run of days cut where the business opens or shuts, for a query to count calls by.

    `width_bucket(started_at, edges)` gives the piece a call fell in, and `closed` holds the
    pieces outside opening hours. So `is_after_hours` stays the one rule and is asked once per
    piece, where asking it of every call read a year's calls into Python."""

    edges: tuple[datetime, ...]
    closed: frozenset[int]
    basis: AfterHoursBasis


def closed_stretches(
    hours: Mapping[str, Any] | None, holidays: Collection[date], *, start: date, end: date
) -> ClosedStretches:
    """Pure: the IST days `start`..`end` under these weekly hours and holidays, or under
    `HOURS_UNTIL_GIVEN` for a business that gave none."""
    from apps.api.tenancy.closed_days import hours_in_force

    weekly = hours or HOURS_UNTIL_GIVEN
    # The answer changes only at midnight and at a time some sitting opens or closes.
    clocks = {time.min}
    for raw in weekly.values():
        for sitting in day_sittings(raw) or ():
            clocks.update(sitting)
    edges: list[datetime] = []
    closed: set[int] = set()
    before: bool | None = None
    day = start
    while day <= end:
        for clock in sorted(clocks):
            at = datetime.combine(day, clock, tzinfo=IST)
            now = is_after_hours(hours_in_force(weekly, holidays if hours else (), at=at), at)
            if not edges or now is not before:
                edges.append(at)
                before = now
                if now is True:
                    closed.add(len(edges))
        day += timedelta(days=1)
    return ClosedStretches(
        edges=tuple(edges),
        closed=frozenset(closed),
        basis="business_hours" if hours else "default_window",
    )


async def read_closed_stretches(
    session: AsyncSession, *, start: date, end: date
) -> ClosedStretches:
    """`closed_stretches` for the session's own account: its one business profile (D-695) and
    the holidays it told callers about."""
    from apps.api.tenancy.closed_days import closed_on

    raw = (await session.execute(text("SELECT hours FROM business_profiles LIMIT 1"))).scalar()
    hours = raw if isinstance(raw, dict) and raw else None
    holidays = await closed_on(session) if hours else frozenset()
    return closed_stretches(hours, holidays, start=start, end=end)


__all__ = [
    "DAYS",
    "HOURS_UNTIL_GIVEN",
    "TAKEN_CALL_SQL",
    "UNTIL_MIDNIGHT",
    "AfterHoursBasis",
    "ClosedStretches",
    "closed_stretches",
    "day_sittings",
    "is_after_hours",
    "read_closed_stretches",
]
