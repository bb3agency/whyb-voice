"""A raw list of people, whatever file it came in, as columns and rows (D-1313).

A client's list is an exhibition sheet with a title over it, a PDF somebody printed, a page of a
register, or a message pasted from a phone. Each reader (`workers/contact_lists`) hands over what
the file holds as grids of cells or lines of text, and this makes one table of it: which row names
the columns, which column is the phone and which the name, and a line of plain text taken apart
round its phone number. `list_check` then judges each row.

Only the phone and the name are ever expected. Any other column is the client's own and is there
only when their file has it.

Pure: no database, no file, no log. The words that head columns are data (`contact_headers.json`).
"""

from __future__ import annotations

import csv
import io
import json
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Final

from apps.api.campaigns.list_numbers import digits_of, numbers_in, whole_numbers
from apps.api.crm.import_columns import HEADER_MAX_CHARS, ColumnRole, fold

#: The details one person may carry on a campaign (`campaigns/routes.MAX_CONTACT_CUSTOM_FIELDS`).
MAX_DETAILS: Final = 10
#: Columns kept of one list. No contact sheet is wider; one stray far cell makes a sheet look so.
MAX_COLUMNS: Final = 60
#: The people one list may hold; a longer file is refused with this in the sentence.
MAX_ROWS: Final = 20_000
#: How far down a sheet its column names may start, under a title, a date or an empty line.
TOP_ROWS: Final = 10
#: The rows of a sheet to stop reading after. Those over its people are not people, so a sheet cut
#: at `MAX_ROWS` would look like a list that just fits, with its last people gone.
MOST_ROWS_READ: Final = MAX_ROWS + TOP_ROWS

PHONE, NAME, DETAILS = "Phone", "Name", "Details"
#: A column header that would overwrite the row's own phone or name when it is dialled.
RESERVED: Final = frozenset({"phone", "name"})

_WORDS: Final[dict[str, list[str]]] = {
    key: value
    for key, value in json.loads(
        Path(__file__).with_name("contact_headers.json").read_text(encoding="utf-8")
    ).items()
    if isinstance(value, list)
}


def _heads(words: Sequence[str]) -> re.Pattern[str]:
    """Any of the words, as a word: "ph" heads "Ph. No" and not "Photo". A script without
    spaces between a word and its ending ("ఫోన్‌నంబర్") is matched anywhere."""
    latin = [re.escape(word) for word in words if word.isascii()]
    other = [re.escape(word) for word in words if not word.isascii()]
    return re.compile("|".join([rf"\b(?:{'|'.join(latin)})s?\b", *other]))


_STRONG_PHONE: Final = _heads(_WORDS["phone"])
_ANY_PHONE: Final = _heads([*_WORDS["phone"], *_WORDS["phone_maybe"]])
_NAME: Final = _heads(_WORDS["name"])
_NOT_THE_PERSON: Final = _heads(_WORDS["not_the_person"])
_PERSON: Final = frozenset(_WORDS["person"])
_SERIAL: Final = frozenset(_WORDS["serial"])


@dataclass(slots=True)
class PeopleTable:
    """One list. Every row has as many cells as there are columns."""

    columns: list[str] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)
    #: Sheets, pages or pictures that gave at least one row.
    parts: int = 0

    def add(self, other: PeopleTable) -> None:
        """Another sheet or page of the same file. Its columns join ours by name, so a workbook
        with a tab per month is one list and not five half-empty tables; its phone and its name
        join ours whatever each tab calls them ("Cust." on one, "Name" on the next)."""
        if not other.rows:
            return
        places: list[int] = []
        known = {fold(column): index for index, column in enumerate(self.columns)}
        if self.rows:
            ours, theirs = guess_roles(self), guess_roles(other)
            for role in ("phone", "name"):
                if role in ours and role in theirs:
                    known[fold(other.columns[theirs.index(role)])] = ours.index(role)
        for column in other.columns:
            if fold(column) not in known:
                known[fold(column)] = len(self.columns)
                self.columns.append(column)
            places.append(known[fold(column)])
        width = len(self.columns)
        for row in self.rows:
            row.extend([""] * (width - len(row)))
        for cells in other.rows:
            row = [""] * width
            for place, cell in zip(places, cells, strict=True):
                row[place] = cell
            self.rows.append(row)
        self.parts += max(1, other.parts)


def _one_line(cell: object) -> str:
    return "" if cell is None else " ".join(str(cell).replace("\x00", "").split())


def _names_phone(cell: str) -> bool:
    return bool(_ANY_PHONE.search(fold(cell)))


def _is_header(cells: Sequence[str]) -> bool:
    """It names a phone column and holds no phone number itself."""
    return any(map(_names_phone, cells)) and not any(whole_numbers(cell) for cell in cells)


def _header_at(grid: Sequence[Sequence[str]]) -> int | None:
    """The row that names the columns: of those in the first rows that could, the fullest."""
    best: int | None = None
    for index, cells in enumerate(grid[:TOP_ROWS]):
        if any(whole_numbers(cell) for cell in cells):
            break
        if _is_header(cells) and (
            best is None or sum(map(bool, cells)) > sum(map(bool, grid[best]))
        ):
            best = index
    return best


def _named(header: Sequence[str], width: int) -> list[str]:
    """Column names, each different: a file with two "Phone" columns keeps both."""
    names: list[str] = []
    taken: set[str] = set()
    for index in range(width):
        base = (header[index] if index < len(header) else "")[:HEADER_MAX_CHARS]
        base = base or f"Column {index + 1}"
        name, again = base, 2
        while fold(name) in taken:
            name, again = f"{base[: HEADER_MAX_CHARS - 4]} {again}", again + 1
        taken.add(fold(name))
        names.append(name)
    return names


def from_grid(grid: Iterable[Sequence[object]]) -> PeopleTable:
    """One sheet, table or CSV file. Empty when nobody in it can be found."""
    rows = [[_one_line(cell) for cell in cells][:MAX_COLUMNS] for cells in grid]
    rows = [cells for cells in rows if any(cells)]
    if not rows:
        return PeopleTable()
    width = max(map(len, rows))
    at = _header_at(rows)
    if at is not None:
        body = [cells + [""] * (width - len(cells)) for cells in rows[at + 1 :]]
        return _without_empty(_named(rows[at], width), body)
    phone = _column_of_numbers(rows, width)
    if phone is None:
        return from_lines(["\t".join(cells) for cells in rows])
    body = [cells + [""] * (width - len(cells)) for cells in rows]
    header = [""] * width
    header[phone] = PHONE
    name = next(
        (
            index
            for index in range(width)
            if index != phone and any(re.search(r"[^\W\d_]", cells[index]) for cells in body)
        ),
        None,
    )
    if name is not None:
        header[name] = NAME
    return _without_empty(_named(header, width), body)


def _without_empty(columns: list[str], rows: list[list[str]]) -> PeopleTable:
    """A column nobody named and nobody filled is a sheet's margin, not the client's."""
    kept = [
        index
        for index, column in enumerate(columns)
        if not column.startswith("Column ") or any(cells[index] for cells in rows)
    ]
    return PeopleTable(
        columns=[columns[index] for index in kept],
        rows=[[cells[index] for index in kept] for cells in rows],
        parts=1 if rows else 0,
    )


def _column_of_numbers(rows: Sequence[Sequence[str]], width: int) -> int | None:
    """The column holding a phone number and nothing else in most of its filled cells."""
    best: tuple[int, int] | None = None
    for index in range(width):
        cells = [row[index] for row in rows if index < len(row) and row[index]]
        numbers = sum(1 for cell in cells if whole_numbers(cell))
        if numbers and 2 * numbers >= len(cells) and (best is None or numbers > best[0]):
            best = (numbers, index)
    return None if best is None else best[1]


#: What stands between two values on a line of text: a tab, a bar, or the gap a PDF leaves.
_GAP: Final = re.compile(r"\t|\s*\|\s*|\s{2,}")
#: A row's own number in front of a name: "12.", "12)", "#12". Never the hour of "9.10 am Ravi" or
#: "11 am Ravi", nor the day of "1 Jan 11 am Ravi": without it they are put down for another day.
_ITS_PLACE: Final = re.compile(
    r"^(?!\s*\d{1,2}\s*(?:[ap]\.?m|noon|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?"
    r"|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b)"
    r"(?:\s*#?\d{1,4}\s*[.)\]:-]*\s+(?=\D)|\s*\d{1,4}[.)](?!\d)\s*)",
    re.IGNORECASE,
)
#: A word that only says a number follows, and the marks round it. A gap is taken whole ("*+"):
#: shared out between the three places for one, a long gap would hold every request for minutes.
_LABEL: Final = re.compile(
    r"\b(?:ph(?:one)?|mob(?:ile)?|cell|tel|contact|whats\s?app|wa|no|num(?:ber)?)\b\.?"
    r"\s*+(?:no\.?)?\s*+[:=-]*+\s*+$",
    re.IGNORECASE,
)
_EDGES: Final = " \t,;:|/-–—.()[]*•"  # noqa: RUF001 -- the dashes a list is typed with


#: A whole mobile with only a space or a dash between it and the figures of a day or a time, either
#: side: "98480 01212 31 Dec", "98480 01212 - 10 am", "4.30 98480 01212". Read together they are no
#: number.
_MOBILE: Final = r"(?:(?:\+?91[\s-]?)|0)?[6-9]\d{4}[\s-]?\d{5}"
_SPACE_OR_DASH: Final = r"\s+(?:[-–—]\s*)?|[-–—]\s*"  # noqa: RUF001 -- as a list is typed
_THEN_WHEN: Final = re.compile(
    rf"(?<![\d+])({_MOBILE})({_SPACE_OR_DASH})(?=\d{{1,2}}\s*(?:[:/.-]\s*\d|[ap]\.?\s?m\b|(?:st|nd|rd|th)\b"
    r"|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)))",
    re.IGNORECASE,
)
_AFTER_WHEN: Final = re.compile(rf"(\d[:/.-]\d{{1,4}})({_SPACE_OR_DASH})(?={_MOBILE}(?!\d))")


def _when_apart(line: str) -> str:
    """The line with a comma between a number and the day or time beside it, and the gap kept."""
    return _AFTER_WHEN.sub(r"\1,\2", _THEN_WHEN.sub(r"\1,\2", line))


def from_lines(lines: Iterable[str]) -> PeopleTable:
    """Plain text: a page of a PDF, a pasted message, a reader's transcription.

    Lines that keep the columns of the header over them are a table. Otherwise each line is
    taken apart on its own round its number, because in text a blank cell leaves nothing behind
    and the values after it would land under the wrong heading."""
    kept = [_without_its_place(_when_apart(line.rstrip("\r\n"))) for line in lines]
    kept = [line for line in kept if line.strip()]
    cells = [[_one_line(part) for part in _GAP.split(line)] for line in kept]
    at = _header_at(cells)
    if at is not None and len(cells[at]) > 1:
        header = cells[at]
        # Printed again at the top of each page.
        left = [n for n in range(at + 1, len(cells)) if cells[n] != header]
        kept, cells = [kept[n] for n in left], [cells[n] for n in left]
        if cells and all(len(row) == len(header) for row in cells):
            return from_grid([header, *cells])
    rows: list[list[str]] = []
    waiting = ""
    for line, parts in zip(kept, cells, strict=True):
        found = [(n.start, n.end) for n in numbers_in(line)] or _broken_number(line)
        if not found:
            if waiting:
                rows.append(["", waiting, ""])
            waiting = _one_line(line).strip(_EDGES)
            continue
        name, details = _round_the_number(line, parts, found[0][0], found[-1][1])
        if not name and waiting:
            # A name on one line and its number on the next, as a card or a chat has them.
            name, waiting = waiting, ""
        if waiting:
            rows.append(["", waiting, ""])
            waiting = ""
        rows.append([" / ".join(line[start:end].strip() for start, end in found), name, details])
    if waiting:
        rows.append(["", waiting, ""])
    if not any(row[0] for row in rows):
        return PeopleTable()
    return _drop_blank_details(rows)


#: Something written as a phone number whose digits are not all there, "?" where a reader could
#: not make one out. Not a date.
_BROKEN: Final = re.compile(r"\+?\d[\d\s?.\-]{6,}\d")
_DATE: Final = re.compile(r"\d{1,4}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{1,4}")


#: The row's own number right in front of a phone number: "12. 98480 01212".
_COUNTED: Final = re.compile(r"^\s*#?\d{1,4}\s*[.)\]:]+\s*(?=[+(]?\d)")


def _without_its_place(line: str) -> str:
    """The line without its own number where that would be read as part of the phone number."""
    rest = _COUNTED.sub("", line)
    return rest if rest != line and not numbers_in(line) and numbers_in(rest) else line


def _broken_number(line: str) -> list[tuple[int, int]]:
    for found in _BROKEN.finditer(line):
        if not _DATE.fullmatch(found.group().strip()) and len(digits_of(found.group())) >= 7:
            return [found.span()]
    return []


def _round_the_number(line: str, parts: Sequence[str], start: int, end: int) -> tuple[str, str]:
    """The name and whatever else stands round a line's number."""
    if len(parts) > 2:
        words = [part.strip(_EDGES) for part in parts if part and not numbers_in(part)]
        # A day or a time has no letters and is still worth keeping; a serial number is not.
        words = [word for word in words if re.search(r"[^\W\d_]|\d[:/.-]\d", word)]
        name = next((word for word in words if re.search(r"[^\W\d_]", word)), "")
        if name:
            words.remove(name)
        return name, ", ".join(words)
    before = _LABEL.sub("", _ITS_PLACE.sub("", line[:start])).strip(_EDGES)
    after = line[end:].strip(_EDGES)
    if re.search(r"[^\W\d_]", before):
        return _one_line(before), _one_line(after)
    first, _, rest = after.partition(",")
    return _one_line(first.strip(_EDGES)), _one_line(rest.strip(_EDGES))


def _drop_blank_details(rows: list[list[str]]) -> PeopleTable:
    width = 3 if any(row[2] for row in rows) else 2
    return PeopleTable(
        columns=[PHONE, NAME, DETAILS][:width], rows=[row[:width] for row in rows], parts=1
    )


def from_text(text: str) -> PeopleTable:
    """Pasted text, or a .txt or .csv file: a table when it is delimited, else lines."""
    lines = text.lstrip("\ufeff").splitlines()
    first = next((line for line in lines[:TOP_ROWS] if re.search(r"[,;\t]", line)), "")
    counts = {mark: first.count(mark) for mark in ("\t", ",", ";")}
    mark = max(counts, key=lambda key: counts[key])
    if counts[mark]:
        with_limit = csv.field_size_limit(1_000_000)
        try:
            grid = list(csv.reader(io.StringIO("\n".join(lines)), delimiter=mark))
        except csv.Error:
            grid = []
        finally:
            csv.field_size_limit(with_limit)
        # Commas in a message are its own; in a list they stand between the same columns.
        filled = [row for row in grid if any(cell.strip() for cell in row)]
        cells = [cell for row in filled for cell in row if cell.strip()]
        if len(cells) > len(filled) and all(whole_numbers(_one_line(cell)) for cell in cells):
            # "98480 01212, 98480 01213" or "Ravi 98480 01212, Padma 98480 01213": each its own
            # person, and not one with a column of somebody else's number.
            return from_lines(cells)
        wide = sum(1 for row in filled if len(row) > 1)
        if (
            filled
            and 5 * wide >= 4 * len(filled)
            and (
                _header_at([[_one_line(c) for c in row] for row in filled[:TOP_ROWS]]) is not None
                or _column_of_numbers(filled, max(map(len, filled))) is not None
            )
        ):
            return from_grid(filled)
    return from_lines(lines)


def guess_roles(
    table: PeopleTable,
    *,
    saved: Mapping[str, ColumnRole] | None = None,
    caller_noun: str | None = None,
) -> list[ColumnRole]:
    """What each column holds: as the business last chose for that heading, else a guess.

    The phone is the column whose cells read as numbers most often among those whose heading
    could name one, so "Registration number" never wins over "Mobile". One phone and one name at
    most, and the first ten other named columns are told to the agent."""
    chosen = saved or {}
    phone = _phone_column(table)
    name = _name_column(table.columns, phone, caller_noun)
    roles: list[ColumnRole] = []
    for index, column in enumerate(table.columns):
        words = fold(column)
        own = chosen.get(words)
        if own is not None:
            roles.append(own)
        elif index == phone:
            roles.append("phone")
        elif index == name:
            roles.append("name")
        elif words in _SERIAL or words in RESERVED or column.startswith("Column "):
            roles.append("skip")
        else:
            roles.append("detail")
    one: ColumnRole
    for one in ("phone", "name"):
        held = [i for i, role in enumerate(roles) if role == one]
        saved_at = next((i for i in held if chosen.get(fold(table.columns[i])) == one), None)
        for index in held:
            if index != (held[0] if saved_at is None else saved_at):
                roles[index] = "detail"
    if "phone" not in roles and phone is not None:
        roles[phone] = "phone"
    details = 0
    for index, role in enumerate(roles):
        if role == "detail":
            details += 1
            if details > MAX_DETAILS:
                roles[index] = "skip"
    return roles


def _phone_column(table: PeopleTable) -> int | None:
    best: tuple[int, int] | None = None
    for index, column in enumerate(table.columns):
        if not _names_phone(column):
            continue
        readable = sum(1 for row in table.rows if whole_numbers(row[index]))
        score = 2 * readable + bool(_STRONG_PHONE.search(fold(column)))
        if best is None or score > best[0]:
            best = (score, index)
    if best is not None and best[0] > 1:
        return best[1]
    # The headings name no phone that holds one: go by what the cells hold.
    by_cells = _column_of_numbers(table.rows, len(table.columns))
    return by_cells if by_cells is not None else (best[1] if best is not None else None)


def _name_column(columns: Sequence[str], phone: int | None, caller_noun: str | None) -> int | None:
    """The person called: a column headed exactly "name", then one that names the person (or the
    business's own word for them, "Farmer"), then a "name" that is not a village's, a shop's or a
    father's, and only then any heading with the word in it."""
    noun = fold(caller_noun or "")
    words = [fold(column) for column in columns]
    exact = frozenset(_WORDS["name"])
    ranks: tuple[Callable[[str], bool], ...] = (
        lambda w: w in exact,
        lambda w: w in _PERSON or (bool(noun) and w in (noun, f"{noun} name")),
        lambda w: bool(_NAME.search(w)) and not _NOT_THE_PERSON.search(w),
        lambda w: bool(_NAME.search(w)),
    )
    for matches in ranks:
        for index, word in enumerate(words):
            if index != phone and matches(word):
                return index
    return None


def also_phones(columns: Sequence[str], roles: Sequence[ColumnRole]) -> list[int]:
    """The other columns headed as phones ("Alternate mobile"), tried when the first is empty."""
    return [
        index
        for index, column in enumerate(columns)
        if roles[index] != "phone" and _STRONG_PHONE.search(fold(column))
    ]


__all__ = [
    "MAX_COLUMNS",
    "MAX_DETAILS",
    "MAX_ROWS",
    "MOST_ROWS_READ",
    "RESERVED",
    "PeopleTable",
    "also_phones",
    "from_grid",
    "from_lines",
    "from_text",
    "guess_roles",
]
