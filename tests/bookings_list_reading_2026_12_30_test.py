"""A list of bookings as desks paste, print and export one."""

from __future__ import annotations

from datetime import date, datetime

import pytest
from apps.api.appointments import lists
from apps.api.campaigns.list_table import from_text
from tests.appointments_routes_test import BASE
from tests.appointments_support import RAVI, book, clinic, google, soon
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.lead_columns_test import _client
from whyb_shared.calling_window import IST

__all__ = ["_daytime", "google"]

NOW = datetime(2026, 12, 30, 10, 0, tzinfo=IST)


def _at(moment: datetime) -> str:
    return f"{moment.astimezone(IST):%d %b %H:%M}"


def _read(text: str, *, day: date | None = date(2026, 12, 31)) -> list[tuple[str | None, str]]:
    found = lists.read(from_text(text), now=NOW, day=day, person="Patient")
    return [(one.name, f"{one.starts_at.astimezone(IST):%d %b %H:%M}") for one in found.bookings]


@pytest.mark.parametrize(
    ("line", "when"),
    [
        ("9.10 am Ravi 9876543210", "31 Dec 09:10"),
        ("5.00 pm Ravi 9876543210", "31 Dec 17:00"),
        ("4.05 pm Ravi 9876543210", "31 Dec 16:05"),
        ("3. Ravi 9876543210 5 pm", "31 Dec 17:00"),
    ],
)
def test_a_line_that_begins_with_its_time_keeps_all_of_it(line: str, when: str) -> None:
    assert _read(f"{line}\nSita 9876543211 6 pm") == [("Ravi", when), ("Sita", "31 Dec 18:00")]


def test_a_row_that_names_another_weekday_is_not_booked_on_the_day_on_screen() -> None:
    # The list is for Thursday the 31st.
    text = "Ravi 9876543210 Friday 4:30 pm\nSita 9876543211 Thu 5 pm\nUma 9876543212 6 pm"
    found = lists.read(from_text(text), now=NOW, day=date(2026, 12, 31), person=None)
    assert [one.name for one in found.bookings] == ["Sita", "Uma"]
    assert [one.why for one in found.left_out] == ["no_day"]


def test_the_time_and_day_beside_a_name_are_no_part_of_it() -> None:
    text = "9876543210 Ravi 4:30pm\n9876543211 Sita Devi 1/1 11 am\n9876543212 Uma tomorrow 5 pm"
    assert _read(text) == [
        ("Ravi", "31 Dec 16:30"),
        ("Sita Devi", "01 Jan 11:00"),
        ("Uma", "31 Dec 17:00"),
    ]


def test_a_name_that_begins_like_a_month_is_not_a_day() -> None:
    text = (
        "Name,Phone,Time\nJanaki 52,9876543210,4 pm\nMayuri 12,9876543211,5 pm\n"
        "Mary 30,9876543212,6 pm\nUma Sept 3 2027,9876543213,7 pm\n"
    )
    assert _read(text) == [
        ("Janaki 52", "31 Dec 16:00"),
        ("Mayuri 12", "31 Dec 17:00"),
        ("Mary 30", "31 Dec 18:00"),
        ("Uma", "03 Sep 19:00"),
    ]


@pytest.mark.parametrize("day", ["3 Febuary", "Feb 3", "3rd february", "3-FEB"])
def test_a_month_is_read_short_whole_or_misspelt(day: str) -> None:
    assert lists.day_in(day, today=date(2026, 12, 30)) == date(2027, 2, 3)


def test_a_day_right_after_the_number_is_not_read_into_it() -> None:
    text = (
        "Ravi 9876543210 31 Dec 4:30 pm\nSita 98765 43211 2/1 5 pm\n"
        "Uma +91 9876543212 3 Jan 11 am\nDev 31/12 16:45 9876543213"
    )
    found = lists.read(from_text(text), now=NOW, day=None, person=None)
    assert [(b.name, b.phone_e164[-1], _at(b.starts_at)) for b in found.bookings] == [
        ("Ravi", "0", "31 Dec 16:30"),
        ("Sita", "1", "02 Jan 17:00"),
        ("Uma", "2", "03 Jan 11:00"),
        ("Dev", "3", "31 Dec 16:45"),
    ]


def test_a_printed_page_keeps_the_day_and_time_of_each_row() -> None:
    text = "Ravi   98765 43210   31/12/2026   16:30\nUma Rao  9876543212  1/1/2027  17:00"
    assert _read(text, day=None) == [("Ravi", "31 Dec 16:30"), ("Uma Rao", "01 Jan 17:00")]


def test_somebody_called_sat_is_not_saturday() -> None:
    assert _read("Sat Pal 9876543210 5 pm") == [("Sat Pal", "31 Dec 17:00")]


def test_an_instant_another_program_wrote_is_read_in_india_time() -> None:
    text = (
        "Name,Phone,Start\nRavi,9876543210,2026-12-31T11:00:00Z\n"
        "Uma,9876543211,2026-12-31T16:30:00+05:30\n"
    )
    assert _read(text) == [("Ravi", "31 Dec 16:30"), ("Uma", "31 Dec 16:30")]


async def test_one_long_name_does_not_refuse_the_whole_list() -> None:
    tenant_id, _, _ = await clinic()
    owner = await _owner(tenant_id)
    text = (
        f"Name,Phone,Date,Time,Doctor\n{'R' * 130},9876543210,{soon():%d/%m/%Y},4 pm,{'x ' * 90}\n"
    )
    async with _client() as client:
        read = await client.post(f"{BASE}/list/read", data={"pasted": text}, headers=owner)
        rows = [{k: v for k, v in row.items() if k != "row"} for row in read.json()["rows"]]
        added = await client.post(f"{BASE}/list", json={"rows": rows}, headers=owner)
    assert (added.status_code, added.json().get("added")) == (200, 1)


async def test_a_second_child_at_one_time_is_added_beside_the_first() -> None:
    """Until D-1371 one number held one booking a minute, and the second child was left out."""
    tenant_id, _, _ = await clinic()
    await book(tenant_id, soon(), name="Anu")
    owner = await _owner(tenant_id)
    rows = [{"name": n, "phone": RAVI, "starts_at": soon().isoformat()} for n in ("Anu", "Bala")]
    async with _client() as client:
        done = await client.post(f"{BASE}/list", json={"rows": rows}, headers=owner)
    assert done.json() == {"added": 1, "already_there": 1, "left_out": 0}
