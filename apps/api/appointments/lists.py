"""A list of bookings as somebody has it, read into rows to check (docs/APPOINTMENTS.md §5).

The people half is the campaign list's reader (`campaigns/list_table`), so a phone number and a
name are found the same way everywhere. This adds the day and the time: from a column headed so,
else from whatever the row says beside the number. Nothing is saved here.

Pure. The words that head columns are data (`list_headers.json`).
"""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from pathlib import Path
from typing import Final, Literal

from whyb_shared.calling_window import IST, ist_wall_clock, parse_clock

from apps.api.appointments.rules import two_people
from apps.api.campaigns.list_numbers import whole_numbers
from apps.api.campaigns.list_table import PeopleTable, guess_roles
from apps.api.crm.import_columns import fold

#: What a column of a list of bookings may be.
Part = Literal["name", "phone", "day", "time", "with_whom"]
PARTS: Final[tuple[Part, ...]] = ("name", "phone", "day", "time", "with_whom")
#: Why a row is left out: a code, worded on the page.
LeftOut = Literal["no_phone", "no_time", "no_day", "past", "twice"]
#: The most bookings one list may add: weeks of a busy desk.
MAX_BOOKINGS: Final = 1000

_HEADS: Final[Mapping[str, frozenset[str]]] = {
    part: frozenset(fold(word) for word in words)
    for part, words in json.loads(
        Path(__file__).with_name("list_headers.json").read_text(encoding="utf-8")
    ).items()
}
_CLOCK_IN: Final = re.compile(
    r"(?<![\d/.\-])(\d{1,2})(?:[:.]([0-5]\d))?(?::[0-5]\d)?\s*([ap]\.?\s?m\.?)?(?![\d/])", re.I
)
_NUMERIC_DAY: Final = re.compile(r"(?<!\d)(\d{1,2})[/.\-](\d{1,2})(?:[/.\-](\d{2,4}))?(?!\d)")
#: The same with its year, which no clock has: "05.01.2027" is not one minute past five.
_WHOLE_DAY: Final = re.compile(
    r"(?<!\d)(?:\d{4}-\d{1,2}-\d{1,2}|\d{1,2}([/.\-])\d{1,2}\1(?:\d{4}|\d{2}))(?!\d)"
)
#: "1.5" beside a booking is a fee or a dose more often than the first of May.
_SMALL_FIGURE: Final = re.compile(r"(?<![\d.])(?:\d\.\d{1,2}|\d{1,2}\.\d)(?![\d.])")
_ISO_DAY: Final = re.compile(r"(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)")
_NAMED_DAY: Final = re.compile(
    r"(?<!\d)(\d{1,2})(?:st|nd|rd|th)?[\s\-]+([a-z]{3,9})\.?(?:[\s,\-]+(\d{4}))?", re.I
)
_MONTH_FIRST: Final = re.compile(
    r"(?<![a-z])([a-z]{3,9})\.?[\s\-]+(\d{1,2})(?:st|nd|rd|th)?(?![\d:])(?:[\s,\-]+(\d{4})(?!\d))?",
    re.I,
)
#: A moment as another program writes one, with its own distance from UTC.
_INSTANT: Final = re.compile(
    r"(?<!\d)\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s?(?:Z\b|[+-]\d{2}:?\d{2}(?!\d))"
)
#: A short one only beside the figures of a time or a day: "Sat Pal" is somebody's name.
_WEEKDAY: Final = re.compile(
    r"\b(?:(mon|tues|wednes|thurs|fri|satur|sun)day"
    r"|(mon|tue|wed|thu|fri|sat|sun)(?=[.,]?\s*\d)|(?<=\dam |\dpm | am | pm )"
    r"(mon|tue|wed|thu|fri|sat|sun))\b",
    re.I,
)
#: A line that is a weekday and nothing else, over the rows of that day.
_ONE_WEEKDAY: Final = re.compile(
    r"\W*(mon|tue|wed|thu|fri|sat|sun)(?:s|nes|rs|ur)?(?:day)?\W*", re.I
)
_NOON: Final = re.compile(r"\b(?:12(?:[:.]00)?\s*)?noon\b", re.I)
_NEAR_DAY: Final = re.compile(r"\b(?:day after tomorrow|tomorrow|today)\b", re.I)
#: As much of a name as a booking keeps (`schemas.Name`).
_NAME_MAX: Final = 120
_MONTHS: Final = (
    "january", "february", "march", "april", "may", "june", "july", "august", "september",
    "october", "november", "december",
)  # fmt: skip


@dataclass(frozen=True, slots=True)
class Booking:
    row: int
    name: str | None
    phone_e164: str
    starts_at: datetime
    with_whom: str | None


@dataclass(frozen=True, slots=True)
class Skipped:
    row: int
    why: LeftOut
    #: What the row says, for the person to find it in their own file.
    said: str


@dataclass(frozen=True, slots=True)
class Read:
    headers: tuple[str, ...]
    columns: Mapping[Part, int | None]
    bookings: tuple[Booking, ...]
    left_out: tuple[Skipped, ...]


def _month(word: str) -> int | None:
    """Which month a word is, short, whole or misspelt in its middle ("Sept", "Febuary"). Not by its
    first letters alone: "Janaki 52" and "Mary 30" are people with their age."""
    said = word.lower()
    for number, month in enumerate(_MONTHS, start=1):
        if said[:3] == month[:3] and (month.startswith(said) or said.endswith(month[-2:])):
            return number
    return None


def day_in(text: str, *, today: date) -> date | None:
    """A day as an Indian desk writes one: 30/12, 30-12-2026, 30 Dec, 2026-12-30, tomorrow."""
    said = " ".join(text.lower().split())
    for word, ahead in (("day after tomorrow", 2), ("tomorrow", 1), ("today", 0)):
        if word in said:
            return today + timedelta(days=ahead)
    if (iso := _ISO_DAY.search(said)) is not None:
        return _day(int(iso[1]), int(iso[2]), int(iso[3]))
    if (named := _NAMED_DAY.search(said)) is not None and (month := _month(named[2])) is not None:
        return _coming(int(named[1]), month, named[3], today)
    for first in _MONTH_FIRST.finditer(said):
        if (month := _month(first[1])) is not None:
            return _coming(int(first[2]), month, first[3], today)
    if (numeric := _NUMERIC_DAY.search(said)) is not None:
        return _coming(int(numeric[1]), int(numeric[2]), numeric[3], today)
    return None


def _over(said: str, day: date | None, *, today: date, first: bool) -> tuple[date | None, bool]:
    """The day the rows below a line are for, and whether the line is one that says it: "Wed 30
    Dec" over that day's rows, or "Appointments 2 Jan" at the top of the list.

    A weekday alone says only that they are not for the day on screen, so they have none."""
    on = day_in(said, today=today)
    if on is not None:
        return (on, True) if first or not _name_alone(said) else (day, False)
    if (named := _ONE_WEEKDAY.fullmatch(said)) is not None:
        return (day if day is not None and f"{day:%a}".lower() == named[1].lower() else None), True
    return day, False


def _names_another(cell: str, day: date) -> bool:
    """Whether a day's own cell says something we could not read, and not merely the weekday of
    the day the list is for. Taken as that day, the person would be rung on the wrong one."""
    left = _CLOCK_IN.sub(" ", cell).lower()
    words = re.findall(r"[^\W_]+", left)
    return bool(words) and not all(f"{day:%A}".lower().startswith(word) for word in words)


def _another_weekday(text: str, day: date) -> bool:
    """Whether `text` names a weekday, and not the one `day` is."""
    named = {found[0][:3].lower() for found in _WEEKDAY.finditer(text)}
    return bool(named) and f"{day:%a}".lower() not in named


def _in_india(cell: str) -> str:
    """A cell with every moment in it written as India's own day and time."""

    def local(found: re.Match[str]) -> str:
        try:
            at = datetime.fromisoformat(found[0].replace(" ", "T", 1).replace(" ", ""))
        except ValueError:
            return found[0]
        return f"{ist_wall_clock(at):%Y-%m-%d %H:%M}"

    return _INSTANT.sub(local, cell)


def _name_alone(said: str) -> str:
    """A name without the time and the day written beside it, which a call would read out as part
    of who it asks for."""
    left = said
    for clock in reversed(_clocks_in(left)):
        left = _blank(left, *clock[1])
    for pattern in (_WHOLE_DAY, _ISO_DAY, _NEAR_DAY, _WEEKDAY):
        left = pattern.sub(" ", left)
    for pattern, month in ((_NAMED_DAY, 2), (_MONTH_FIRST, 1)):
        for found in reversed(list(pattern.finditer(left))):
            if _month(found[month]) is not None:
                left = _blank(left, *found.span())
    if left != said:
        left = _NUMERIC_DAY.sub(" ", left)
    return " ".join(left.split()).strip(" ,;:|-/.") if left != said else said


def _day(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _coming(day: int, month: int, year: str | None, today: date) -> date | None:
    """Without a year, the next time that day comes, or came within the month: "2/1" written in
    December is January's, and "31/12" on New Year's Day was yesterday, not a year away."""
    if year is not None:
        return _day(int(year) + (2000 if len(year) == 2 else 0), month, day)
    for of_year in (today.year - 1, today.year, today.year + 1):
        found = _day(of_year, month, day)
        if found is not None and found >= today - timedelta(days=31):
            return found
    return None


def _blank(text: str, start: int, end: int) -> str:
    return text[:start] + " " * (end - start) + text[end:]


def _clocks_in(text: str) -> list[tuple[time, tuple[int, int], bool]]:
    """Every clock time in `text`, where it stands, and whether it can be nothing else: "4.30" may
    also be a day of a month."""
    plain = _WHOLE_DAY.sub(lambda day: " " * len(day[0]), text)
    out = []
    for found in _CLOCK_IN.finditer(plain):
        if found[2] is None and found[3] is None:
            continue
        half = f" {found[3]}" if found[3] else ""
        clock = parse_clock(f"{found[1]}:{found[2] or '00'}{half}")
        if clock is not None:
            out.append((clock, found.span(), found[3] is not None or ":" in found[0]))
    return out


def _time_and_rest(text: str, *, known: time | None = None) -> tuple[time | None, str]:
    """The clock time in `text`, and `text` without its times, for the day in it: read twice,
    "4.10 pm" is ten past four and the fourth of October. `known`: the row's time was found in
    another cell, so what may be a day is one."""
    clocks = [one for one in _clocks_in(text) if one[2] or known is None]
    if not clocks:
        return known, text
    said = next((one for one in clocks if one[2]), clocks[0])
    for clock in clocks:
        if clock[2] or clock is said:
            text = _blank(text, *clock[1])
    return known or said[0], text


def guess(table: PeopleTable, *, person: str | None) -> dict[Part, int | None]:
    """Which column holds which, from the headings and, for a phone, from what stands under them.
    `person`: what this business calls the people it books."""
    roles = guess_roles(table, caller_noun=person)
    found: dict[Part, int | None] = {
        "phone": next((i for i, role in enumerate(roles) if role == "phone"), None),
        "name": next((i for i, role in enumerate(roles) if role == "name"), None),
    }
    taken = {index for index in found.values() if index is not None}
    for part in ("day", "time", "with_whom"):
        exact = _HEADS[part]
        words = [fold(column) for column in table.columns]
        at = next((i for i, w in enumerate(words) if i not in taken and w in exact), None)
        if at is None:
            at = next(
                (
                    i
                    for i, w in enumerate(words)
                    if i not in taken and any(re.search(rf"\b{re.escape(h)}\b", w) for h in exact)
                ),
                None,
            )
        found[part] = at
        if at is not None and part != "day":
            taken.add(at)
    return found


def read(
    table: PeopleTable,
    *,
    now: datetime,
    day: date | None,
    person: str | None,
    columns: Mapping[Part, int | None] | None = None,
) -> Read:
    """`day`: the day the list is for, when neither its rows nor a line over them names one.
    `columns`: as a person set them."""
    where = dict(columns) if columns is not None else guess(table, person=person)
    today = ist_wall_clock(now).date()
    bookings: list[Booking] = []
    left: list[Skipped] = []
    seen: dict[tuple[str, datetime], list[str | None]] = {}

    def cell(row: Sequence[str], part: Part) -> str:
        index = where.get(part)
        return row[index].strip() if index is not None and index < len(row) else ""

    for number, given in enumerate(table.rows, start=1):
        row = [_NOON.sub("12:00 pm", _in_india(value)) for value in given]
        if not any(value.strip() for value in row):
            continue
        said = " ".join(value for value in row if value.strip())[:80]
        phones = whole_numbers(cell(row, "phone")) or next(
            (n for value in row if (n := whole_numbers(value))), []
        )
        clock, dated = _time_and_rest(cell(row, "time"))
        if where.get("day") == where.get("time"):
            own_day = dated
        else:
            clock, own_day = _time_and_rest(cell(row, "day"), known=clock)
        if not phones and clock is None:
            day, says_it = _over(said, day, today=today, first=not bookings and not left)
            if says_it:
                continue
        apart = {where.get("phone"), where.get("time"), where.get("day")}
        # A row's own words beside its number, for a list with no column of its own for them.
        others = " ".join(value for i, value in enumerate(row) if i not in apart)
        clock, rest = _time_and_rest(f"{dated} {others}", known=clock)
        on = day_in(own_day.strip() or _SMALL_FIGURE.sub(" ", rest), today=today)
        if (
            on is None
            and day is not None
            and not _names_another(cell(row, "day"), day)
            and not _another_weekday(" ".join(row), day)
        ):
            on = day
        why: LeftOut | None = (
            "no_phone"
            if not phones
            else "no_time"
            if clock is None
            else "no_day"
            if on is None
            else None
        )
        if why is not None or clock is None or on is None:
            left.append(Skipped(number, why or "no_time", said))
            continue
        starts_at = datetime.combine(on, clock, IST).astimezone(UTC)
        phone = phones[0].e164
        if starts_at <= now:
            left.append(Skipped(number, "past", said))
            continue
        # "10 am, 98765 43210, Ravi": what stands before the number is not always who it is.
        found = _name_alone(cell(row, "name"))
        if not found and cell(row, "name"):
            found = _name_alone(others)
        name = found[:_NAME_MAX].strip() or None
        already = seen.setdefault((phone, starts_at), [])
        if any(not two_people(one, name) for one in already):
            left.append(Skipped(number, "twice", said))
            continue
        already.append(name)
        bookings.append(
            Booking(
                number,
                name,
                phone,
                starts_at,
                cell(row, "with_whom")[:_NAME_MAX].strip() or None,
            )
        )
    return Read(tuple(table.columns), where, tuple(bookings), tuple(left))


__all__ = [
    "MAX_BOOKINGS",
    "PARTS",
    "Booking",
    "LeftOut",
    "Part",
    "Read",
    "Skipped",
    "day_in",
    "guess",
    "read",
]
