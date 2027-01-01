"""A stretch of IST calendar days, which is how every analytics figure is asked for (D-869).

Apart from the reads in `service`, so that a shape which only carries days (`data_query`, a pinned
card) can be imported without them."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Final

from whyb_shared.calling_window import IST

from apps.api.analytics.schemas import RangeOut
from apps.api.core.errors import ProblemError

#: A year and a leap day: the longest window a brush chart offers, and the ceiling that
#: keeps every aggregate inside one year of one account's rows.
MAX_RANGE_DAYS: Final = 366
DEFAULT_RANGE_DAYS: Final = 30

#: The earliest day a range may end on: before this platform held any call.
EARLIEST_RANGE_END: Final = date(2020, 1, 1)


@dataclass(frozen=True, slots=True)
class Window:
    """Inclusive IST calendar days and the half-open instant range they span."""

    start: date
    end: date

    @property
    def days(self) -> int:
        return (self.end - self.start).days + 1

    @property
    def start_at(self) -> datetime:
        return datetime.combine(self.start, time.min, tzinfo=IST)

    @property
    def end_at(self) -> datetime:
        return datetime.combine(self.end + timedelta(days=1), time.min, tzinfo=IST)

    def previous(self) -> Window:
        """The same number of days immediately before."""
        return Window(
            start=self.start - timedelta(days=self.days), end=self.start - timedelta(days=1)
        )

    def out(self) -> RangeOut:
        return RangeOut(from_date=self.start, to_date=self.end, days=self.days)

    def calendar(self) -> list[date]:
        return [self.start + timedelta(days=i) for i in range(self.days)]


def today_ist(now: datetime | None = None) -> date:
    return (now or datetime.now(UTC)).astimezone(IST).date()


def last_days(days: int, now: datetime | None = None) -> Window:
    """The `days` IST days that end today. For records kept `days` days, its start is the first
    day that is still whole."""
    today = today_ist(now)
    return Window(start=today - timedelta(days=days - 1), end=today)


def resolve_window(*, days: int, to: date | None, now: datetime | None = None) -> Window:
    """`days` IST days ending on `to` (today when absent). The route bounds `days`; this
    refuses an end in the future, which would be a range of empty buckets that reads as a
    collapse rather than as "has not happened yet"."""
    today = today_ist(now)
    end = to or today
    if end > today:
        raise ProblemError(
            kind="validation",
            code="analytics_range_in_future",
            title="That range has not happened yet",
            detail="`to` is after today in India time.",
            remediation="Send `to` as today's date or earlier (YYYY-MM-DD, IST), or leave it out.",
        )
    if not 1 <= days <= MAX_RANGE_DAYS:
        raise ProblemError(
            kind="validation",
            code="analytics_range_too_long",
            title="That range is too long",
            detail=f"A range covers 1 to {MAX_RANGE_DAYS} days.",
            remediation=f"Send `days` between 1 and {MAX_RANGE_DAYS}.",
        )
    if end < EARLIEST_RANGE_END:
        # A window and the one before it (`Window.previous`) step back up to two ranges
        # from `end`; near `date.min` that subtraction raises `OverflowError`, a 500.
        raise ProblemError(
            kind="validation",
            code="analytics_range_too_early",
            title="That range is too early",
            detail=f"`to` is before {EARLIEST_RANGE_END}, when no call exists.",
            remediation="Send a later `to` (YYYY-MM-DD, IST), or leave it out.",
        )
    return Window(start=end - timedelta(days=days - 1), end=end)


__all__ = [
    "DEFAULT_RANGE_DAYS",
    "EARLIEST_RANGE_END",
    "MAX_RANGE_DAYS",
    "Window",
    "last_days",
    "resolve_window",
    "today_ist",
]
