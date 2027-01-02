"""Days and times read out of a business's own Google Sheet (D-1427, `actions/sheet_times`).

FAILS IF: a cell that may be read two ways is guessed at, a date Google made the wrong way round is
offered, a time is moved by the file's time zone, a time that has passed is offered, or a row that
cannot be read is lost without its owner being told which.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any

import pytest
from apps.api.actions import sheet_times
from apps.api.actions.execution import spoken_time
from apps.api.actions.sheet_times import Cell, Grid, grid_of, read, written_day, written_time
from tests.sheet_times_support import Kept, a_date, a_time, raw
from whyb_shared.calling_window import IST

#: A Saturday.
NOW = datetime(2027, 1, 2, 9, 0, tzinfo=IST)
TODAY = NOW.date()
COLUMNS: sheet_times.Columns = {"day": 0, "time": 1, "name": 2, "phone": 3}


def _grid(rows: list[list[Any]], *, locale: str | None = "en_IN", merges: Any = ()) -> Grid:
    found = grid_of(
        {
            "properties": {"locale": locale},
            "sheets": [
                {
                    "merges": list(merges),
                    "data": [
                        {
                            "rowData": [
                                {"values": [raw(cell) for cell in row]}
                                for row in [["Day", "Time", "Name", "Phone"], *rows]
                            ]
                        }
                    ],
                }
            ],
        }
    )
    assert found is not None
    return found


def _read(rows: list[list[Any]], **how: Any) -> tuple[list[str], list[tuple[int, str]]]:
    times = read(_grid(rows, **how), COLUMNS, now=NOW)
    return (
        [f"{one.at:%d %b %Y %H:%M}{'' if one.free else ' taken'}" for one in times.slots],
        [(one.row, one.holds) for one in times.unread],
    )


@pytest.mark.parametrize(
    ("said", "day"),
    [
        ("5 Jan", date(2027, 1, 5)),
        ("5th January 2027", date(2027, 1, 5)),
        ("Jan 5, 2027", date(2027, 1, 5)),
        ("Tue 5 Jan", date(2027, 1, 5)),
        ("5-Jan-27", date(2027, 1, 5)),
        ("2027-01-05", date(2027, 1, 5)),
        ("05/01/2027", date(2027, 1, 5)),
        ("13/01", date(2027, 1, 13)),
        ("01/13/2027", date(2027, 1, 13)),
        ("5 జనవరి", date(2027, 1, 5)),
        ("5 जनवरी 2027", date(2027, 1, 5)),
        # A year left out is the next such day.
        ("1 Jan", date(2028, 1, 1)),
        ("2 Jan", date(2027, 1, 2)),
        # The fifth is a Tuesday, so one of the two words is wrong.
        ("Mon 5 Jan", None),
        ("tomorrow", None),
        ("Sunday", None),
        ("31 Feb", None),
        ("evening", None),
        ("", None),
    ],
)
def test_a_typed_day(said: str, day: date | None) -> None:
    assert written_day(said, today=TODAY, order="day_first") == day


@pytest.mark.parametrize(
    ("said", "at"),
    [
        ("4:30 PM", time(16, 30)),
        ("4.30pm", time(16, 30)),
        ("4 p.m.", time(16, 0)),
        ("16:30", time(16, 30)),
        ("12:15 AM", time(0, 15)),
        ("12 noon", time(12, 0)),
        ("10 AM - 11 AM", time(10, 0)),
        ("10-11 am", time(10, 0)),
        ("4:30 to 5:30 PM", time(16, 30)),
        ("11:30 - 12:30 PM", None),
        ("4:30", None),
        ("4", None),
        ("25:00", None),
        ("evening", None),
    ],
)
def test_a_typed_time(said: str, at: time | None) -> None:
    assert written_time(said, all_day_clock=False) == at


def test_a_time_without_am_or_pm_is_read_in_a_sheet_that_counts_to_24() -> None:
    assert _read([["5 Jan", "10:00"], ["5 Jan", "16:30"]])[0] == [
        "05 Jan 2027 10:00",
        "05 Jan 2027 16:30",
    ]
    # Alone it is morning or afternoon, and a caller is never told one of the two by chance.
    assert _read([["5 Jan", "4:30"]]) == ([], [(2, "4:30")])


def test_real_date_and_time_cells() -> None:
    rows = [
        [a_date(date(2027, 1, 5)), a_time(time(16, 30)), None, None],
        [a_date(date(2027, 1, 5)), a_time(time(11, 0)), "Uma", "98765 43210"],
    ]
    assert _read(rows)[0] == ["05 Jan 2027 11:00 taken", "05 Jan 2027 16:30"]


def test_half_past_four_kept_as_the_morning_and_shown_without_am_is_not_offered() -> None:
    """FAILS IF: "4:30" typed into Google, which keeps it as 4:30 in the morning, is offered as
    half past four in the morning."""
    bare = a_time(time(4, 30), shown="4:30")
    assert _read([[a_date(date(2027, 1, 5)), bare]]) == ([], [(2, "4:30")])
    afternoon = a_time(time(16, 30), shown="16:30")
    day = a_date(date(2027, 1, 6))
    assert _read([[a_date(date(2027, 1, 5)), bare], [day, afternoon]])[0] == [
        "05 Jan 2027 04:30",
        "06 Jan 2027 16:30",
    ]


def test_which_figure_is_the_month_is_settled_by_the_rows_then_by_the_file() -> None:
    row = ["05/02/2027", "4 PM"]
    assert _read([row], locale="en_IN")[0] == ["05 Feb 2027 16:00"]
    assert _read([row], locale="en_US")[0] == ["02 May 2027 16:00"]
    assert _read([row, ["13/02/2027", "4 PM"]], locale="en_US")[0][0] == "05 Feb 2027 16:00"
    # Nothing says which, or the rows say both.
    assert _read([row], locale="en_CA") == ([], [(2, "05/02/2027")])
    both = [row, ["13/02/2027", "4 PM"], ["02/14/2027", "4 PM"]]
    assert _read(both)[1] == [(2, "05/02/2027")]
    # The same figure twice is one day either way.
    assert _read([["03/03/2027", "4 PM"]], locale="en_CA")[0] == ["03 Mar 2027 16:00"]


def test_a_date_google_read_the_other_way_round_is_not_offered() -> None:
    """A file in American English makes the 2nd of May of a typed 05/02, and leaves 13/02 as the
    words they are. Its owner writes the day first, so the first is not in May."""
    swapped = a_date(date(2027, 5, 2), shown="5/2/2027")
    rows = [[swapped, "4 PM"], ["13/02/2027", "4 PM"]]
    assert _read(rows, locale="en_US") == (["13 Feb 2027 16:00"], [(2, "5/2/2027")])
    # Shown with its month in letters, its owner has seen what it says.
    rows[0][0] = a_date(date(2027, 5, 2), shown="2 May 2027")
    assert _read(rows, locale="en_US")[1] == []


def test_a_day_and_time_in_one_column() -> None:
    columns: sheet_times.Columns = {"day": 0, "time": 0, "name": 2, "phone": 3}
    seventh = float((date(2027, 1, 7) - date(1899, 12, 30)).days)
    rows = [
        ["Tue 5 Jan, 4:30 PM"],
        ["4 pm 6 Jan"],
        ["evening"],
        [Kept(seventh + 0.6875, "7/1/2027 4:30 PM", "DATE_TIME")],
        [Kept(seventh + 0.1875, "7/1/2027 4:30", "DATE_TIME")],
        [a_date(date(2027, 1, 8))],
    ]
    times = read(_grid(rows), columns, now=NOW)
    assert [f"{one.at:%d %H:%M}" for one in times.slots] == ["05 16:30", "06 16:00", "07 16:30"]
    # Figures alone hide which half of the day it is, and a date with no time is not midnight.
    assert [one.row for one in times.unread] == [4, 6, 7]


def test_rows_that_cannot_be_read_are_named_by_the_cell_to_put_right() -> None:
    rows = [
        ["5 Jan", "evening"],
        ["next week", "4 PM"],
        [None, "5 PM"],
        ["closed", "closed today"],
        [None, None, "Uma", "98765 43210"],
        ["1 Jan 2027", "evening"],
    ]
    free, unread = _read(rows)
    assert free == []
    # A row with neither is no time at all, and one that is over needs no mending.
    assert unread == [(2, "evening"), (3, "next week"), (4, ""), (5, "closed closed today")]


def test_a_day_merged_over_its_times_is_the_day_of_each() -> None:
    rows = [["5 Jan", "10 AM"], [None, "4 PM"], [None, "5 PM"]]
    over = {"startRowIndex": 1, "endRowIndex": 3, "startColumnIndex": 0, "endColumnIndex": 1}
    free, unread = _read(rows, merges=[over])
    assert free == ["05 Jan 2027 10:00", "05 Jan 2027 16:00"]
    assert [row for row, _ in unread] == [4]


def test_what_is_over_is_never_offered() -> None:
    rows = [["2 Jan 2027", "8:59 AM"], ["2 Jan 2027", "9 AM"], ["2 Jan 2027", "9:30 AM"]]
    assert _read(rows)[0] == ["02 Jan 2027 09:30"]


def test_free_is_a_row_with_nobody_in_it() -> None:
    at = ["5 Jan", "4 PM"]
    assert _read([[*at, None, None]])[0] == ["05 Jan 2027 16:00"]
    assert _read([[*at, "  ", None]])[0] == ["05 Jan 2027 16:00"]
    # A number with no name, and a formula that shows nothing, are both somebody's.
    assert _read([[*at, None, "98765 43210"]])[0] == ["05 Jan 2027 16:00 taken"]
    assert _read([[*at, "", None]])[0] == ["05 Jan 2027 16:00 taken"]


def test_figures_in_a_day_column_are_not_dates() -> None:
    plain = Kept(46027.0, "46,027", "NUMBER")
    assert _read([[plain, "4 PM"], [Kept(5.0, "5", None), "4 PM"]])[1] == [(2, "46,027"), (3, "5")]


def test_an_answer_that_is_no_sheet_reads_as_none() -> None:
    assert grid_of(None) is None and grid_of({"sheets": []}) is None and grid_of({"a": 1}) is None
    assert Cell(None).empty and not Cell("").empty


@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "en-IN"])
def test_a_time_is_offered_in_the_words_of_the_call(language: str) -> None:
    """The same words a calendar's times are said in, in each language's own letters."""
    [slot] = read(_grid([["12 Jan", "4:30 PM"]]), COLUMNS, now=NOW).slots
    said = spoken_time(slot.at, language)
    letters = {"te-IN": "\u0c00\u0c7f", "hi-IN": "\u0900\u097f", "en-IN": "az"}[language]
    assert any(letters[0] <= letter <= letters[1] for letter in said)
    assert said == spoken_time(NOW + timedelta(days=10, hours=7, minutes=30), language)
