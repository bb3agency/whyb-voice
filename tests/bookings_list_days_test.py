"""A list whose day is written another way books the day it says, or nobody."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest
from apps.api.appointments import lists
from apps.api.campaigns.list_table import from_text
from whyb_shared.calling_window import IST

TODAY = date(2026, 12, 29)
NOW = datetime(2026, 12, 29, 9, 0, tzinfo=IST).astimezone(UTC)


@pytest.mark.parametrize(
    ("said", "day"),
    [
        ("Dec 31", date(2026, 12, 31)),
        ("Jan 2, 2027", date(2027, 1, 2)),
        ("Dec 31 4:30 pm", date(2026, 12, 31)),
        ("Tuesday", TODAY),
        ("", TODAY),
        ("Friday", None),
        ("31/02/2027", None),
        ("Dusshera", None),
    ],
)
def test_the_day_of_a_row_is_the_one_it_says(said: str, day: date | None) -> None:
    """FAILS IF: a day we cannot read is taken as the day on screen, and rung on it."""
    table = from_text(f"Name\tPhone\tDate\tTime\nRavi\t9876543210\t{said}\t4:30 pm\n")
    found = lists.read(table, now=NOW, day=TODAY, person=None)
    if day is None:
        assert [one.why for one in found.left_out] == ["no_day"] and not found.bookings
        return
    (one,) = found.bookings
    assert one.starts_at.astimezone(IST).date() == day
