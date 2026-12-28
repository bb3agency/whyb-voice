"""A stretch of IST calendar days, which is how every analytics figure is asked for (D-869).

Apart from the reads in `service`, so that a shape which only carries days (`data_query`, a pinned
card) can be imported without them."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Final

from whyb_shared.calling_window import IST

from apps.api.analytics.schemas import RangeOut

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


__all__ = ["EARLIEST_RANGE_END", "Window", "today_ist"]
