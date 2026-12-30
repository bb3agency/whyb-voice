"""A clinic's days across the year's end: what the desk pastes, and what every place then says."""

from __future__ import annotations

from datetime import date, datetime

import pytest
from apps.api.appointments import lists
from apps.api.campaigns.list_table import from_text
from whyb_shared.calling_window import IST

#: Tuesday, with the list for that day.
NOW = datetime(2026, 12, 29, 8, 30, tzinfo=IST)


def _read(text: str) -> tuple[list[tuple[str | None, str]], list[str]]:
    found = lists.read(from_text(text), now=NOW, day=date(2026, 12, 29), person="patient")
    return (
        [(b.name, f"{b.starts_at.astimezone(IST):%d %b %Y %H:%M}") for b in found.bookings],
        [one.why for one in found.left_out],
    )


@pytest.mark.parametrize(
    ("line", "booked"),
    [
        ("11 am Baby Anil 9876543212", ("Baby Anil", "29 Dec 2026 11:00")),
        ("1 Jan 11 am Hari Rao 9876543212", ("Hari Rao", "01 Jan 2027 11:00")),
        ("2 January Hari Rao 9876543212 4 pm", ("Hari Rao", "02 Jan 2027 16:00")),
        ("12 noon Hari Rao 9876543212", ("Hari Rao", "29 Dec 2026 12:00")),
        ("Hari Rao - 98765 43212 - 10 am", ("Hari Rao", "29 Dec 2026 10:00")),
        ("5:15 pm - 98765 43212 - Hari Rao", ("Hari Rao", "29 Dec 2026 17:15")),
        # A row's own number still goes, whatever name follows it.
        ("12 Mary George 5 pm 9876543212", ("Mary George", "29 Dec 2026 17:00")),
        ("1. June Thomas 4 pm 9876543212", ("June Thomas", "29 Dec 2026 16:00")),
    ],
)
def test_a_line_keeps_its_hour_and_its_day(line: str, booked: tuple[str, str]) -> None:
    """FAILS IF: "1 Jan 11 am" loses its 1 as the row's number, and the person is rung this
    morning about a visit on New Year's Day."""
    assert _read(f"{line}\nSita 9876543211 6 pm") == (
        [booked, ("Sita", "29 Dec 2026 18:00")],
        [],
    )


def test_a_day_written_over_rows_is_theirs() -> None:
    text = (
        "Tuesday 29 Dec\n4 pm Ravi 9876543210\nWed 30 Dec\n10 am Asha 9876543211\n"
        "31/12/2026\n11 am Uma 9876543212\nSat 2 Jan\n4 pm Om 9876543213"
    )
    assert _read(text) == (
        [
            ("Ravi", "29 Dec 2026 16:00"),
            ("Asha", "30 Dec 2026 10:00"),
            ("Uma", "31 Dec 2026 11:00"),
            ("Om", "02 Jan 2027 16:00"),
        ],
        [],
    )
    assert _read("Appointments for tomorrow\n10 am Ravi 9876543210") == (
        [("Ravi", "30 Dec 2026 10:00")],
        [],
    )


def test_under_another_weekday_alone_nobody_is_put_on_the_day_on_screen() -> None:
    text = "Tue\n4 pm Ravi 9876543210\nFriday\n10 am Asha 9876543211\n1/1 11 am Uma 9876543212"
    assert _read(text) == (
        [("Ravi", "29 Dec 2026 16:00"), ("Uma", "01 Jan 2027 11:00")],
        ["no_day"],
    )


def test_somebody_with_no_number_gives_nobody_else_their_day() -> None:
    text = "5 pm Ravi 9876543210\nSita 2 Jan\n6 pm Uma 9876543212"
    assert _read(text) == (
        [("Ravi", "29 Dec 2026 17:00"), ("Uma", "29 Dec 2026 18:00")],
        ["no_phone"],
    )
