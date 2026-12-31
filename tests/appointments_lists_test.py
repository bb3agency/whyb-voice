"""A desk's own list read into bookings (`appointments/lists`)."""

from __future__ import annotations

from datetime import date, datetime, time

import pytest
from apps.api.appointments import lists
from apps.api.campaigns.list_table import from_text
from whyb_shared.calling_window import IST

NOW = datetime(2026, 12, 29, 10, 0, tzinfo=IST)


def _read(text: str, **over: object) -> lists.Read:
    return lists.read(from_text(text), now=NOW, **{"day": None, "person": None, **over})  # type: ignore[arg-type]


def _local(read: lists.Read) -> list[tuple[str | None, str, str]]:
    return [
        (b.name, b.phone_e164, f"{b.starts_at.astimezone(IST):%d %b %H:%M}") for b in read.bookings
    ]


def test_a_sheet_with_a_column_for_each() -> None:
    read = _read(
        "Patient Name,Mobile,Date,Time,Doctor\n"
        "Ravi Kumar,9876543210,30/12/2026,10:30 AM,Dr Rao\n"
        "Lakshmi,9876543211,30-12-2026,4.15 pm,\n"
    )
    assert _local(read) == [
        ("Ravi Kumar", "+919876543210", "30 Dec 10:30"),
        ("Lakshmi", "+919876543211", "30 Dec 16:15"),
    ]
    assert [b.with_whom for b in read.bookings] == ["Dr Rao", None]
    assert read.left_out == ()


def test_a_day_s_list_takes_the_day_it_is_for() -> None:
    read = _read("Name,Phone,Time\nRavi,9876543210,4:30 pm\n", day=date(2026, 12, 30))
    assert _local(read) == [("Ravi", "+919876543210", "30 Dec 16:30")]
    assert [s.why for s in _read("Name,Phone,Time\nRavi,9876543210,4:30 pm\n").left_out] == [
        "no_day"
    ]


def test_what_cannot_be_a_booking_is_left_out_with_its_reason() -> None:
    read = _read(
        "Name,Phone,Date,Time\n"
        "No number,,30/12/2026,10:00 am\n"
        "No time,9876543210,30/12/2026,\n"
        "Gone,9876543211,28/12/2026,10:00 am\n"
        "Twice,9876543212,30/12/2026,11:00 am\n"
        "Twice,9876543212,30/12/2026,11:00 am\n"
    )
    assert [s.why for s in read.left_out] == ["no_phone", "no_time", "past", "twice"]
    assert len(read.bookings) == 1


def test_the_columns_a_person_chose_are_used() -> None:
    text = "A,B,C,D\nRavi,9876543210,30/12/2026,10:00 am\n"
    columns = {"name": 0, "phone": 1, "day": 2, "time": 3, "with_whom": None}
    assert _local(_read(text, columns=columns)) == [("Ravi", "+919876543210", "30 Dec 10:00")]


@pytest.mark.parametrize(
    ("said", "day"),
    [
        ("30/12", date(2026, 12, 30)),
        ("2/1", date(2027, 1, 2)),
        ("30 Dec", date(2026, 12, 30)),
        ("2nd January 2027", date(2027, 1, 2)),
        ("2026-12-31", date(2026, 12, 31)),
        ("tomorrow", date(2026, 12, 30)),
        ("31/02/2027", None),
        ("soon", None),
    ],
)
def test_a_day_as_people_write_it(said: str, day: date | None) -> None:
    assert lists.day_in(said, today=date(2026, 12, 29)) == day


@pytest.mark.parametrize(
    ("said", "today", "day"),
    [
        ("31/12", date(2027, 1, 1), date(2026, 12, 31)),
        ("30 Dec", date(2027, 1, 2), date(2026, 12, 30)),
        ("Dec 15", date(2027, 1, 10), date(2026, 12, 15)),
        ("2/1", date(2027, 1, 1), date(2027, 1, 2)),
        ("31/12", date(2027, 2, 15), date(2027, 12, 31)),
        ("29/2", date(2027, 12, 20), date(2028, 2, 29)),
        ("29/2", date(2026, 12, 29), None),
    ],
)
def test_a_day_without_its_year_across_new_year(said: str, today: date, day: date | None) -> None:
    assert lists.day_in(said, today=today) == day


@pytest.mark.parametrize(
    ("head", "row", "when"),
    [
        ("Name,Phone,Time", "Asha,9876500201,4.10 pm", "30 Dec 16:10"),
        ("Name,Phone,Time", "Asha,9876500201,16.10", "30 Dec 16:10"),
        ("Name,Phone,Time,Fee", "Asha,9876500201,5 pm,1.5", "30 Dec 17:00"),
        ("Name,Phone,Time", "Asha,9876500201,31.12 4.10 pm", "31 Dec 16:10"),
        ("Name,Phone,Date", "Asha,9876500201,05.01.2027 4:30 pm", "05 Jan 16:30"),
        ("Name,Phone,Date", "Asha,9876500201,31.12 4.30 pm", "31 Dec 16:30"),
        ("Name,Phone,Date,Time", "Asha,9876500201,2.1,4.10 pm", "02 Jan 16:10"),
        ("Name,Phone,Date and time", "Asha,9876500201,4.30 31/12", "31 Dec 16:30"),
        ("Name,Phone,Note", "Asha,9876500201,31/12 at 11.05 am", "31 Dec 11:05"),
    ],
)
def test_a_time_written_with_a_dot_is_not_also_the_day(head: str, row: str, when: str) -> None:
    """FAILS IF: "4.10 pm" on a list for tomorrow is booked for the fourth of October."""
    read = lists.read(
        from_text(f"{head}\n{row}\n"),
        now=datetime(2026, 12, 29, 9, 0, tzinfo=IST),
        day=date(2026, 12, 30),
        person=None,
    )
    assert _local(read) == [("Asha", "+919876500201", when)]


def test_yesterday_s_booking_is_not_booked_for_next_december() -> None:
    read = lists.read(
        from_text("Name,Phone,Date,Time\nAsha,9876500201,31/12,4:30 pm\n"),
        now=datetime(2027, 1, 1, 9, 0, tzinfo=IST),
        day=None,
        person=None,
    )
    assert read.bookings == ()
    assert [row.why for row in read.left_out] == ["past"]


@pytest.mark.parametrize(
    ("said", "clock"),
    [
        ("4:30 pm", time(16, 30)),
        ("16:30", time(16, 30)),
        ("10:30:00", time(10, 30)),
        ("4 PM", time(16, 0)),
        ("30/12/2026 10.15 am", time(10, 15)),
        ("Room 4", None),
    ],
)
def test_a_time_as_people_write_it(said: str, clock: time | None) -> None:
    assert lists._time_and_rest(said)[0] == clock
