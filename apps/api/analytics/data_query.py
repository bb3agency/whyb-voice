"""A question about an account's own numbers, as a closed, typed query (D-1317).

Pip turns "compare the answer rate of my two campaigns by hour last month" into one
`DataQuery`: which measures, split by what, over which days, narrowed to what. Nothing in it is
SQL and nothing in it is a table or a column: `data_figures` owns those, so a model can only ask
for a figure this product already defines.

THE DAYS ARE KEPT AS THE PERSON SAID THEM. A pinned card stores the query, and "last month" on a
card is the month before today whenever it is looked at; two typed dates stay those dates.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Annotated, Final, Literal, get_args

from pydantic import BaseModel, ConfigDict, Field

from apps.api.analytics.window import EARLIEST_RANGE_END, Window

Measure = Literal[
    "calls",
    "answered",
    "answer_rate",
    "missed",
    "people",
    "people_answered",
    "talk_minutes",
    "average_seconds",
    "leads",
    "reached_goal",
    "conversion_rate",
    "goal_calls",
    "campaign_goal_met",
    "contacts",
    "callbacks",
    "callbacks_kept",
    "opt_outs",
    "cut_short",
    "not_known",
    "mistakes",
    "spent",
    "cost_per_answered",
    "cost_per_lead",
    "cost_per_goal",
]
Dimension = Literal[
    "hour",
    "weekday",
    "day",
    "week",
    "month",
    "campaign",
    "line",
    "agent",
    "direction",
    "outcome",
    "stage",
    "list",
    "language",
    "mood",
    "source",
    "owner",
    "try",
    "detail",
]
Weekday = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
Sort = Literal["highest", "lowest"]

MEASURES: Final[tuple[Measure, ...]] = get_args(Measure)
DIMENSIONS: Final[tuple[Dimension, ...]] = get_args(Dimension)
WEEKDAYS: Final[tuple[Weekday, ...]] = get_args(Weekday)

#: The dimensions that are the clock or the calendar, in their own order rather than by size.
TIME_DIMENSIONS: Final[frozenset[Dimension]] = frozenset(
    {"hour", "weekday", "day", "week", "month"}
)
#: Those that run along the calendar, so a missing one is a zero and a line can join them.
CALENDAR: Final[frozenset[Dimension]] = frozenset({"day", "week", "month"})

MAX_MEASURES: Final = 4
MAX_DIMENSIONS: Final = 2
#: The most names one filter takes, and the longest one.
MAX_NAMES: Final = 10
MAX_NAME_CHARS: Final = 120
#: The longest stretch one question covers: three years and a day.
MAX_QUERY_DAYS: Final = 1097

Name = Annotated[str, Field(min_length=1, max_length=MAX_NAME_CHARS)]
Names = Annotated[tuple[Name, ...], Field(min_length=1, max_length=MAX_NAMES)]

DEFAULT_DATES: Final = "last_30_days"
ALL_TIME: Final = "all"
PREVIOUS: Final = "previous"


class DataWhere(BaseModel):
    """What the question is narrowed to. Names as the person says them, or ids once resolved."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    campaign: Names | None = None
    line: Names | None = None
    agent: Names | None = None
    list: Names | None = None
    outcome: Names | None = None
    stage: Names | None = None
    language: Names | None = None
    #: The values of `DataQuery.detail` to keep.
    detail: Names | None = None
    direction: Literal["inbound", "outbound"] | None = None
    weekday: Annotated[tuple[Weekday, ...], Field(min_length=1, max_length=7)] | None = None
    #: "18-24": from 6 pm up to midnight. "21-6" runs over midnight.
    hours: Annotated[str, Field(max_length=5)] | None = None

    @property
    def narrowed(self) -> bool:
        return any(value is not None for value in self.model_dump().values())


class DataQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    measures: Annotated[tuple[Measure, ...], Field(min_length=1, max_length=MAX_MEASURES)]
    by: Annotated[tuple[Dimension, ...], Field(max_length=MAX_DIMENSIONS)] = ()
    dates: Annotated[str, Field(min_length=1, max_length=40)] = DEFAULT_DATES
    #: "previous", or a stretch written the way `dates` is.
    compare: Annotated[str, Field(min_length=1, max_length=40)] | None = None
    where: DataWhere = DataWhere()
    #: Which detail the calls note (`detail` in `by` or `where`), by its name.
    detail: Name | None = None
    sort: Sort | None = None
    top: Annotated[int, Field(ge=1, le=50)] | None = None


class DataQueryError(Exception):
    """A question that cannot be answered as asked. `reason` says what to ask instead; it is
    read by the model and may be shown, so it names no internals."""

    def __init__(self, reason: str) -> None:
        self.reason = reason
        super().__init__(reason)


# --- days ---------------------------------------------------------------------------------

DATES_HELP: Final = (
    "today, yesterday, this_week, last_week, this_month, last_month, this_year, last_year, "
    "last_N_days, all, a month YYYY-MM, a day YYYY-MM-DD, or YYYY-MM-DD..YYYY-MM-DD (India time)"
)
_LAST_N: Final = re.compile(r"^last_(\d{1,4})_days?$")
_MONTH: Final = re.compile(r"^(\d{4})-(\d{2})$")
_DAY: Final = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_RANGE: Final = re.compile(r"^(\d{4}-\d{2}-\d{2})(?:\.\.|_to_|/)(\d{4}-\d{2}-\d{2})$")


@dataclass(frozen=True, slots=True)
class Days:
    """The IST days a phrase means today, and what to tell the person about them."""

    window: Window
    note: str = ""


def _month_end(day: date) -> date:
    return (day.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1)


def _parsed(raw: str) -> date:
    try:
        return date.fromisoformat(raw)
    except ValueError:
        raise DataQueryError(f"There is no day {raw}. Dates are {DATES_HELP}.") from None


def _said(phrase: str) -> str:
    return "_".join(phrase.strip().lower().split())


def is_all_time(phrase: str | None) -> bool:
    return phrase is not None and _said(phrase) == ALL_TIME


def resolve_days(phrase: str, *, today: date, first_day: date | None = None) -> Days:
    """The days `phrase` means on `today`. `first_day` is the account's first, for "all"."""
    said = _said(phrase)
    monday = today - timedelta(days=today.weekday())
    january = today.replace(month=1, day=1)
    last_month = today.replace(day=1) - timedelta(days=1)
    named: dict[str, tuple[date, date]] = {
        "today": (today, today),
        "yesterday": (today - timedelta(days=1), today - timedelta(days=1)),
        "this_week": (monday, today),
        "last_week": (monday - timedelta(days=7), monday - timedelta(days=1)),
        "this_month": (today.replace(day=1), today),
        "last_month": (last_month.replace(day=1), last_month),
        "this_year": (january, today),
        "last_year": (january.replace(year=january.year - 1), january - timedelta(days=1)),
    }
    if said in named:
        start, end = named[said]
    elif said == ALL_TIME:
        start, end = min(first_day or today, today), today
    elif found := _LAST_N.match(said):
        count = int(found.group(1))
        if count < 1:
            raise DataQueryError(f"`dates` covers at least one day. Dates are {DATES_HELP}.")
        start, end = today - timedelta(days=min(count, MAX_QUERY_DAYS) - 1), today
        if count > MAX_QUERY_DAYS:
            return Days(Window(start, end), f"Only the last {MAX_QUERY_DAYS} days are counted.")
    elif found := _MONTH.match(said):
        start = _parsed(f"{said}-01")
        end = _month_end(start)
    elif _DAY.match(said):
        start = end = _parsed(said)
    elif found := _RANGE.match(said):
        start, end = _parsed(found.group(1)), _parsed(found.group(2))
    else:
        raise DataQueryError(f"`{phrase}` is not a stretch of days. Dates are {DATES_HELP}.")
    return _within(start, end, today)


def _within(start: date, end: date, today: date) -> Days:
    if end < start:
        raise DataQueryError("Those dates end before they start.")
    if start > today:
        raise DataQueryError(f"Those days have not happened yet: today is {today:%d %b %Y}.")
    if end < EARLIEST_RANGE_END:
        raise DataQueryError("Those days are before there were any calls.")
    note = ""
    if end > today:
        end, note = today, "Counted up to today."
    if (end - start).days + 1 > MAX_QUERY_DAYS:
        start = end - timedelta(days=MAX_QUERY_DAYS - 1)
        note = f"Only the last {MAX_QUERY_DAYS} days are counted."
    return Days(Window(start, end), note)


def days_before(phrase: str, window: Window) -> Window:
    """What "previous" means beside `window`: a whole calendar month against the calendar month
    before it, this month or week so far against the same days of the one before, and any other
    stretch against the same number of days just before (`Window.previous`, as the Performance
    screen compares)."""
    said = _said(phrase)
    if said == ALL_TIME:
        raise DataQueryError("There is nothing before all time to compare with. Pick dates.")
    if said == "this_week":
        return Window(window.start - timedelta(days=7), window.end - timedelta(days=7))
    whole_month = window.start.day == 1 and window.end == _month_end(window.start)
    if whole_month or said == "this_month":
        before = window.start - timedelta(days=1)
        first = before.replace(day=1)
        last = before if whole_month else min(first + timedelta(days=window.days - 1), before)
        return Window(first, last)
    return window.previous()


def hours_of(raw: str) -> tuple[int, ...]:
    """The hours of the day "18-24" keeps: 18 up to but not including 24."""
    found = re.fullmatch(r"([01]?\d|2[0-4])-([01]?\d|2[0-4])", raw.replace(" ", ""))
    if found is None:
        raise DataQueryError("`hours` is two hours of the day, like 9-13 or 18-24.")
    first, last = int(found.group(1)) % 24, int(found.group(2))
    if first == last % 24:
        raise DataQueryError("`hours` starts and ends at the same hour. Leave it out for all day.")
    return tuple(range(first, last)) if first < last else (*range(first, 24), *range(last))


def hour_name(hour: int) -> str:
    """9 as "9am", 0 as "12am", as the console writes an hour (`lib/clock.ts`)."""
    return f"{hour % 12 or 12}{'am' if hour % 24 < 12 else 'pm'}"


def day_span(window: Window) -> str:
    """ "1 Nov 2026", "1 to 30 Nov 2026", "28 Oct to 3 Nov 2026"."""
    start, end = window.start, window.end
    if start == end:
        return f"{end.day} {end:%b %Y}"
    if (start.year, start.month) == (end.year, end.month):
        return f"{start.day} to {end.day} {end:%b %Y}"
    head = f"{start.day} {start:%b}" + ("" if start.year == end.year else f" {start.year}")
    return f"{head} to {end.day} {end:%b %Y}"


__all__ = [
    "ALL_TIME",
    "CALENDAR",
    "DATES_HELP",
    "DEFAULT_DATES",
    "DIMENSIONS",
    "MAX_DIMENSIONS",
    "MAX_MEASURES",
    "MAX_NAMES",
    "MAX_QUERY_DAYS",
    "MEASURES",
    "PREVIOUS",
    "TIME_DIMENSIONS",
    "WEEKDAYS",
    "DataQuery",
    "DataQueryError",
    "DataWhere",
    "Days",
    "Dimension",
    "Measure",
    "Sort",
    "Weekday",
    "day_span",
    "days_before",
    "hour_name",
    "hours_of",
    "is_all_time",
    "resolve_days",
]
