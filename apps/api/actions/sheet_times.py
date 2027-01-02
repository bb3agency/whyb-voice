"""The free times a business keeps in its own Google Sheet: one row is one time, and a row with
nobody's name in it is free (D-1427).

Pure: a tab as Google answers it goes in, its times come out. `sheet_booking` talks to Google.

NOTHING IS GUESSED. A caller is sent to a place at the time read here, so a cell that may be read
two ways is settled by the other rows or by the file's own language, or the row is counted as
unreadable and its owner is told which:

* "05/01" is January or May. A row such as "13/01" says which comes first in this sheet, else the
  file's language does (`sheet_times.json`). Where the two disagree, what Google itself made a date
  of may be the other one, so such a date is unreadable while it is shown in figures alone.
* "4:30" is morning or afternoon. It is read only in a sheet that writes some time past 12:59.
* A time with no day beside it has one only where the day's cell is merged over it.

INDIA TIME. A cell holds the clock its owner wrote, whatever time zone their file is in, and what
they wrote is the time at their own door.
"""

from __future__ import annotations

import json
import math
import re
from collections.abc import Callable, Iterator, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any, Final, Literal

from whyb_shared.calling_window import IST
from whyb_shared.languages import LANGUAGES
from whyb_shared.spoken_style import has_spoken_dates, spoken_dates, spoken_days

_DATA: Final[Mapping[str, Any]] = json.loads(
    Path(__file__).with_name("sheet_times.json").read_text(encoding="utf-8")
)
#: "Dates, Times and DateTimes are represented as doubles": the whole part counts the days since
#: 30 December 1899 and the rest is the part of a day (ExtendedValue in the Sheets v4 discovery
#: document, revision 20261216, and …/sheets/api/guides/formats, both read 2 Jan 2027).
DAY_ZERO: Final = datetime(1899, 12, 30)
#: The dates a sheet of visits can hold: a smaller or larger figure in a day's column is a count.
_SERIALS: Final = range(36_526, 73_051)  # 1 Jan 2000 to 1 Jan 2100
#: Cell formats that make a number a date or a time, and those that make it a plain figure.
_DATED: Final = frozenset({"DATE", "TIME", "DATE_TIME"})
_PLAIN: Final = frozenset({"TEXT", "NUMBER", "PERCENT", "CURRENCY", "SCIENTIFIC"})
#: As much of a cell as an owner needs to find it.
_SHOWN_MAX: Final = 40

Part = Literal["day", "time", "name", "phone"]
PARTS: Final[tuple[Part, ...]] = ("day", "time", "name", "phone")
Columns = Mapping[Part, int]
#: How a sheet we make for a business is headed, and its one tab.
NEW_SHEET: Final[Mapping[str, str]] = _DATA["new_sheet"]
Order = Literal["day_first", "month_first"]


@dataclass(frozen=True, slots=True)
class Cell:
    #: A number for a date, a time or a figure; None for an empty cell.
    value: str | float | None = None
    #: As its owner sees it.
    shown: str = ""
    #: `NumberFormatType`, where the cell has one.
    format: str | None = None

    @property
    def empty(self) -> bool:
        """Nothing in it. A formula that answers "" is somebody's, and is not."""
        return self.value is None or (
            isinstance(self.value, str) and self.value != "" and not self.value.strip()
        )

    @property
    def text(self) -> str:
        return " ".join((self.shown or str("" if self.value is None else self.value)).split())


NOTHING: Final = Cell()


@dataclass(frozen=True, slots=True)
class Grid:
    """The cells of one tab, by 0-based row and column."""

    cells: Mapping[tuple[int, int], Cell]
    locale: str | None = None
    #: `GridProperties.sheetId`, which a request that adds rows names the tab by.
    sheet_id: int | None = None
    #: First row, past the last, first column, past the last.
    merges: tuple[tuple[int, int, int, int], ...] = ()

    def at(self, row: int, column: int) -> Cell:
        """The cell as a person sees it: one merged into another holds what that one does."""
        for top, bottom, left, right in self.merges:
            if top <= row < bottom and left <= column < right:
                return self.cells.get((top, left), NOTHING)
        return self.cells.get((row, column), NOTHING)

    def anchor(self, row: int, column: int) -> int:
        """The row that holds what this cell shows."""
        for top, bottom, left, right in self.merges:
            if top <= row < bottom and left <= column < right:
                return top
        return row

    def shared(self, row: int, column: int) -> bool:
        """Part of a cell merged over other rows, or not the first of its own."""
        return any(
            top <= row < bottom and left <= column < right and (bottom - top > 1 or column != left)
            for top, bottom, left, right in self.merges
        )

    def rows(self) -> list[int]:
        return sorted({row for row, _ in self.cells})


@dataclass(frozen=True, slots=True)
class Slot:
    #: 1-based, as the sheet numbers its rows.
    row: int
    at: datetime
    free: bool
    #: Whose it is. For finding a caller's own booking again; never shown, sent or logged.
    name: str = ""
    phone: str = ""


@dataclass(frozen=True, slots=True)
class Unread:
    row: int
    holds: str


@dataclass(frozen=True, slots=True)
class Times:
    slots: tuple[Slot, ...] = ()
    unread: tuple[Unread, ...] = ()


# --- what Google answers -------------------------------------------------------------------


def _cell(raw: object) -> Cell:
    if not isinstance(raw, Mapping):
        return NOTHING
    held = raw.get("effectiveValue")
    value: str | float | None = None
    if isinstance(held, Mapping):
        number = held.get("numberValue")
        if isinstance(number, (int, float)) and not isinstance(number, bool):
            value = float(number) if math.isfinite(number) else None
        elif "stringValue" in held:
            value = str(held["stringValue"])
        elif held:
            value = "?"  # A tick box or an error: something is there.
    shape = raw.get("effectiveFormat")
    number_format = shape.get("numberFormat") if isinstance(shape, Mapping) else None
    kind = number_format.get("type") if isinstance(number_format, Mapping) else None
    return Cell(value, str(raw.get("formattedValue") or ""), str(kind) if kind else None)


def _whole(raw: object) -> int:
    return raw if isinstance(raw, int) else 0


def grid_of(body: object) -> Grid | None:
    """The one tab of a `sheets.read_cells` answer; None for an answer we cannot read."""
    sheets = body.get("sheets") if isinstance(body, Mapping) else None
    if not isinstance(body, Mapping) or not isinstance(sheets, list) or not sheets:
        return None
    sheet, about = sheets[0], body.get("properties")
    if not isinstance(sheet, Mapping):
        return None
    cells: dict[tuple[int, int], Cell] = {}
    for block in sheet.get("data") or []:
        top, left = _whole(block.get("startRow")), _whole(block.get("startColumn"))
        for down, row in enumerate(block.get("rowData") or []):
            for across, raw in enumerate(row.get("values") or []):
                cell = _cell(raw)
                if cell != NOTHING and (cell.value is not None or cell.shown):
                    cells[top + down, left + across] = cell
    named = sheet.get("properties")
    locale = about.get("locale") if isinstance(about, Mapping) else None
    return Grid(
        cells,
        locale=locale if isinstance(locale, str) else None,
        sheet_id=_whole(named.get("sheetId")) if isinstance(named, Mapping) else None,
        merges=tuple(
            (
                _whole(one.get("startRowIndex")),
                _whole(one.get("endRowIndex")),
                _whole(one.get("startColumnIndex")),
                _whole(one.get("endColumnIndex")),
            )
            for one in sheet.get("merges") or []
        ),
    )


# --- a day ---------------------------------------------------------------------------------


def _names(which: Literal["months", "weekdays"]) -> Iterator[tuple[str, int]]:
    """Every month or weekday (Monday 0) as it is named in each language the names are kept in."""
    for language in LANGUAGES.values():
        days = spoken_days(language.bcp47) or {}
        dates = spoken_dates(language.bcp47) if has_spoken_dates(language.bcp47) else None
        for names in (days.get(which) or (), getattr(dates, which, ())):
            for number, name in enumerate(names):
                yield str(name).casefold(), number


def _month_names() -> dict[str, int]:
    names = {name: number + 1 for name, number in _names("months")}
    for number, name in enumerate(spoken_dates(None).months, start=1):
        names[name[:3].casefold()] = number
    return names | {"sept": 9}


def _weekday_names() -> dict[str, int]:
    names = dict(_names("weekdays"))
    for number, name in enumerate(spoken_dates(None).weekdays):
        names |= {name[:length].casefold(): number for length in (3, 4, 5)}
    return names


_MONTHS: Final = _month_names()
_WEEKDAYS: Final = _weekday_names()
_FIGURES: Final = re.compile(r"(\d{1,2})([/.\-])(\d{1,2})(?:\2(\d{4}|\d{2}))?")
_ISO: Final = re.compile(r"(\d{4})-(\d{1,2})-(\d{1,2})")
_DAY_THEN_MONTH: Final = re.compile(
    r"(\d{1,2})(?:st|nd|rd|th)?[\s\-/]+(\D+?)(?:[\s\-/]+(\d{4}|\d{2}))?"
)
_MONTH_THEN_DAY: Final = re.compile(r"(\D+?)[\s\-/]+(\d{1,2})(?:st|nd|rd|th)?(?:[\s\-/]+(\d{4}))?")


def _date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _dated(day: int, month: int, year: str | None, today: date) -> date | None:
    """Without a year, the next such day."""
    if year is not None:
        return _date(int(year) + (2000 if len(year) == 2 else 0), month, day)
    # Nine years reach the next 29 February across a century that has none.
    for ahead in range(9):
        found = _date(today.year + ahead, month, day)
        if found is not None and found >= today:
            return found
    return None


def _split_weekday(said: str) -> tuple[int | None, str]:
    """ "Sun 3 Jan" and "3 Jan (Sunday)" as the weekday named and the day without it."""
    weekday = None
    left = []
    for word in said.split():
        named = _WEEKDAYS.get(word.strip("().,:-"))
        if named is None:
            left.append(word)
        elif weekday is None:
            weekday = named
        else:
            return None, said
    return weekday, " ".join(left).strip(" ,")


def _figures(said: str) -> re.Match[str] | None:
    return _FIGURES.fullmatch(_split_weekday(said)[1])


def written_day(said: str, *, today: date, order: Order | None) -> date | None:
    """A day as it is typed, or None for one that says no day or might be another."""
    weekday, text = _split_weekday(" ".join(said.casefold().split()))
    found: date | None = None
    if (iso := _ISO.fullmatch(text)) is not None:
        found = _date(int(iso[1]), int(iso[2]), int(iso[3]))
    elif (figures := _FIGURES.fullmatch(text)) is not None:
        first, second, year = int(figures[1]), int(figures[3]), figures[4]
        if first > 12 or (first != second and second <= 12 and order == "day_first"):
            found = _dated(first, second, year, today)
        elif second > 12 or (first != second and order == "month_first"):
            found = _dated(second, first, year, today)
        elif first == second:
            found = _dated(first, second, year, today)
    else:
        text = text.replace(",", " ").strip()
        text = " ".join(text.split())
        if (named := _DAY_THEN_MONTH.fullmatch(text)) is not None:
            month = _MONTHS.get(named[2].strip(" ."))
            found = _dated(int(named[1]), month, named[3], today) if month else None
        elif (named := _MONTH_THEN_DAY.fullmatch(text)) is not None:
            month = _MONTHS.get(named[1].strip(" ."))
            found = _dated(int(named[2]), month, named[3], today) if month else None
    # "Mon 3 Jan" where the 3rd is a Sunday: one of the two is a slip, and we cannot say which.
    if found is not None and weekday is not None and found.weekday() != weekday:
        return None
    return found


def _order_of(texts: Sequence[str], locale: str | None) -> tuple[Order | None, bool]:
    """Which figure of a day comes first in this sheet, and whether its rows say otherwise than
    the file's language, by which Google read what was typed."""
    firsts = [(int(m[1]), int(m[3])) for text in texts if (m := _figures(text.casefold()))]
    day_first = any(first > 12 >= second for first, second in firsts)
    month_first = any(second > 12 >= first for first, second in firsts)
    by_file: Order | None = (
        "month_first"
        if locale in _DATA["month_first"]
        else "day_first"
        if locale in _DATA["day_first"]
        else None
    )
    if day_first and month_first:
        return None, True
    if not day_first and not month_first:
        return by_file, False
    by_rows: Order = "day_first" if day_first else "month_first"
    return by_rows, by_file is not None and by_rows != by_file


# --- a time --------------------------------------------------------------------------------

_CLOCK: Final = re.compile(r"(\d{1,2})(?:[:.](\d{2}))?(?::\d{2})?\s*([ap])?\.?\s?(m\.?)?")
#: "10 AM - 11 AM", "4:30 to 5:30 PM": a visit begins at the first.
_UNTIL: Final = re.compile(r"\s*(?:-|\u2013|\u2014|\bto\b|\btill\b|\buntil\b)\s*")


def _clock(said: str, *, bare: bool = False) -> tuple[int, int, str | None] | None:
    """Hour, minute and which half of the day, as written. `bare`: an hour alone will do."""
    found = _CLOCK.fullmatch(said.strip())
    if found is None or bool(found[3]) != bool(found[4]):
        return None
    if not (found[2] or found[3] or bare):
        return None
    hour, minute, half = int(found[1]), int(found[2] or 0), found[3]
    if minute > 59 or hour > 23 or (half is not None and not 1 <= hour <= 12):
        return None
    return hour, minute, half


def _starts(said: str) -> tuple[int, int, str | None] | None:
    text = " ".join(said.casefold().split())
    if text in _DATA["noon"]:
        return 12, 0, "p"
    parts = _UNTIL.split(text)
    if len(parts) == 1:
        return _clock(text)
    first, last = _clock(parts[0], bare=True), _clock(parts[1])
    if len(parts) > 2 or first is None or last is None:
        return None
    if first[2] is None and last[2] is not None:
        # "4:30 to 5:30 PM": the half said once is the half of both, unless noon falls between.
        same_half = 1 <= first[0] <= 12 and first[0] % 12 < last[0] % 12
        return (first[0], first[1], last[2]) if same_half else None
    return first if _clock(parts[0]) is not None else None


def _past_noon(said: str) -> bool:
    """A time only a 24-hour clock writes."""
    text = " ".join(said.casefold().split())
    return any(
        found is not None and found[2] is None and found[0] > 12
        for found in map(_clock, _UNTIL.split(text))
    )


def written_time(said: str, *, all_day_clock: bool) -> time | None:
    """A time as it is typed. `all_day_clock`: this sheet writes the afternoon as 16:30, so a time
    with neither AM nor PM is that time and not twelve hours later."""
    found = _starts(said)
    if found is None:
        return None
    hour, minute, half = found
    if half is None:
        return time(hour, minute) if hour > 12 or hour == 0 or all_day_clock else None
    return time(hour % 12 + (12 if half == "p" else 0), minute)


# --- a tab ---------------------------------------------------------------------------------


def _serial_day(cell: Cell) -> date | None:
    if not isinstance(cell.value, float) or cell.format in _PLAIN:
        return None
    return (
        (DAY_ZERO + timedelta(days=int(cell.value))).date() if int(cell.value) in _SERIALS else None
    )


def _serial_time(cell: Cell) -> time | None:
    value = cell.value
    if not isinstance(value, float) or cell.format in _PLAIN or value < 0:
        return None
    if value >= 1 and (
        int(value) not in _SERIALS or cell.format == "DATE" or (value % 1 == 0 and not cell.format)
    ):
        return None  # A day alone, which is not midnight.
    minutes = round((value % 1) * 24 * 60)
    return time(minutes // 60 % 24, minutes % 60) if minutes < 24 * 60 else None


def _both_in_one(text: str) -> Iterator[tuple[str, str]]:
    """ "5 Jan, 4:30 PM" as every day and time it may be made of, either first."""
    words = text.replace(",", " ").split()
    for at in range(1, len(words)):
        first, last = " ".join(words[:at]), " ".join(words[at:])
        yield first, last
        yield last, first


@dataclass(frozen=True, slots=True)
class _Reader:
    today: date
    order: Order | None
    #: What the rows say of the order is not what Google went by.
    at_odds: bool
    all_day_clock: bool

    def day(self, cell: Cell) -> date | None:
        kept = _serial_day(cell)
        if kept is None:
            return (
                written_day(cell.text, today=self.today, order=self.order)
                if isinstance(cell.value, str)
                else None
            )
        figures = _figures(cell.text.casefold()) if self.at_odds else None
        if figures is not None and int(figures[1]) != int(figures[3]):
            return None
        return kept

    def time(self, cell: Cell) -> time | None:
        if isinstance(cell.value, str):
            return written_time(cell.text, all_day_clock=self.all_day_clock)
        kept = _serial_time(cell)
        if kept is None or not 1 <= kept.hour <= 12 or self.all_day_clock:
            return kept
        # Typed "4:30", Google keeps half past four in the morning. Shown without AM or PM, that
        # is as likely to be the afternoon its owner meant. Letters are its AM or PM, in the file's
        # own language.
        return kept if re.search(r"[^\W\d_]", cell.text) else None

    def moment(self, grid: Grid, row: int, columns: Columns) -> datetime | None:
        day_cell, time_cell = grid.at(row, columns["day"]), grid.at(row, columns["time"])
        if columns["day"] != columns["time"]:
            day, clock = self.day(day_cell), self.time(time_cell)
        elif isinstance(day_cell.value, str):
            read = {
                (one, at)
                for said_day, said_time in _both_in_one(day_cell.text)
                if (one := written_day(said_day, today=self.today, order=self.order)) is not None
                and (at := written_time(said_time, all_day_clock=self.all_day_clock)) is not None
            }
            day, clock = read.pop() if len(read) == 1 else (None, None)
        else:
            day = self.day(day_cell)
            clock = self.time(day_cell) if day_cell.format != "DATE" else None
        return datetime.combine(day, clock, IST) if day is not None and clock is not None else None


def _reader(grid: Grid, rows: Sequence[int], columns: Columns, today: date) -> _Reader:
    def texts(part: Part, wanted: Callable[[Cell], bool]) -> list[str]:
        return [cell.text for row in rows if wanted(cell := grid.at(row, columns[part]))]

    days = texts("day", lambda cell: isinstance(cell.value, str))
    times = texts("time", lambda cell: cell.value is not None)
    if columns["day"] == columns["time"]:
        days = [one for text in days for one, _ in _both_in_one(text)]
        times = [one for text in times for _, one in _both_in_one(text)]
    order, at_odds = _order_of(days, grid.locale)
    return _Reader(today, order, at_odds, any(_past_noon(text) for text in times))


def read(grid: Grid, columns: Columns, *, now: datetime) -> Times:
    """Every time still to come, soonest first, and the rows that say a day or a time we cannot
    read. Row 1 holds the headings. A row whose day has passed is left out of both."""
    today = now.astimezone(IST).date()
    rows = [row for row in grid.rows() if row > 0]
    reader = _reader(grid, rows, columns, today)
    slots: list[Slot] = []
    unread: list[Unread] = []
    for row in rows:
        said = [grid.at(row, columns[part]) for part in ("day", "time")]
        if all(cell.empty for cell in said):
            continue
        at = reader.moment(grid, row, columns)
        if at is None:
            day = reader.day(said[0])
            if day is None or day >= today:
                unread.append(Unread(row + 1, _wrong(reader, said)))
            continue
        if at <= now:
            continue
        name, phone = grid.at(row, columns["name"]), grid.at(row, columns["phone"])
        slots.append(
            Slot(
                row=row + 1,
                at=at,
                # A number with no name beside it is somebody's all the same: written over, the
                # business would have nobody to ring. So is a name cell that is part of another.
                free=name.empty and phone.empty and not grid.shared(row, columns["name"]),
                name=name.text,
                phone=as_number(phone),
            )
        )
    return Times(tuple(sorted(slots, key=lambda one: (one.at, one.row))), tuple(unread))


def as_number(cell: Cell) -> str:
    """A phone number as typed, also one kept as a figure, which the sheet may show as
    9.19877E+11."""
    if isinstance(cell.value, str):
        return cell.text
    return "" if cell.value is None else f"{cell.value:.0f}"


def _wrong(reader: _Reader, said: Sequence[Cell]) -> str:
    """The cell to put right: the time where the day is well, the day where the time is, else
    both."""
    day, clock = said
    if day is clock or day == clock:
        holds = day.text
    elif reader.day(day) is not None:
        holds = clock.text
    elif reader.time(clock) is not None:
        holds = day.text
    else:
        holds = " ".join(one for one in (day.text, clock.text) if one)
    return holds[:_SHOWN_MAX]


__all__ = [
    "DAY_ZERO",
    "NEW_SHEET",
    "PARTS",
    "Cell",
    "Columns",
    "Grid",
    "Part",
    "Slot",
    "Times",
    "Unread",
    "as_number",
    "grid_of",
    "read",
    "written_day",
    "written_time",
]
