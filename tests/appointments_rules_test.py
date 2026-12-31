"""When a booking's calls go out (docs/APPOINTMENTS.md section 3): arithmetic only."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, time, timedelta

import pytest
from apps.api.appointments import calls, rules
from apps.api.appointments.rules import Figures, Planned
from whyb_shared.calling_window import IST
from whyb_shared.spoken_numbers import said_at, said_when
from whyb_shared.spoken_style import booking_line_in

FIGURES = Figures(
    reminder_on=True,
    reminder_minutes=120,
    evening_at=time(19, 0),
    tries=1,
    retry_minutes=20,
    late_on=False,
    late_minutes=10,
    after_talk_minutes=180,
    reminder_by="call",
    reply_wait_minutes=30,
    late_by="call",
    after_on=False,
    after_by="whatsapp",
    after_days=1,
    after_at=time(11),
    least_notice_percent=50,
    late_lasts_minutes=30,
)


def _at(clock: str, day: int = 29) -> datetime:
    hour, minute = clock.split(":")
    return datetime(2026, 12, day, int(hour), int(minute), tzinfo=IST)


def _plan(starts_at: datetime, now: datetime, **over: object) -> Planned | str:
    given = {
        "state": "booked",
        "figures": FIGURES,
        "has_number": True,
        "reminded": False,
        "called_late": False,
        **over,
    }
    return rules.plan(starts_at=starts_at, now=now, **given)  # type: ignore[arg-type]


@pytest.mark.parametrize(
    ("starts", "now", "goes"),
    [
        # Two hours before.
        (_at("16:30"), _at("10:00"), _at("14:30")),
        # Two hours before 9:30 is before calls may be placed: the evening before.
        (_at("9:30", 30), _at("10:00"), _at("19:00")),
        # Added after its minute, with most of the notice left: at once.
        (_at("16:30"), _at("15:00"), _at("15:00")),
        # Added at night for the morning, too late for the evening before: as calls open.
        (_at("10:30", 30), _at("22:00"), _at("9:00", 30)),
    ],
)
def test_a_reminder_goes_out_when_calls_may_be_placed(
    starts: datetime, now: datetime, goes: datetime
) -> None:
    assert _plan(starts, now) == Planned("reminder", goes)


@pytest.mark.parametrize(
    ("talked", "starts", "goes"),
    [
        # The founder's cases, 31 Dec 2026. In the morning for the afternoon: as ever.
        (_at("11:00"), _at("16:30"), _at("14:30")),
        # An hour, or an hour and a half, after they booked: not at all.
        (_at("13:00"), _at("16:30"), None),
        (_at("13:30"), _at("16:30"), None),
        # In the evening for tomorrow at 9:30, with the evening's reminder an hour away.
        (_at("18:00"), _at("9:30", 30), None),
        # For a little later tomorrow there is time as calls open.
        (_at("18:00"), _at("10:30", 30), _at("9:00", 30)),
        (_at("17:55"), _at("10:00", 30), _at("9:00", 30)),
        # The same evening is not used instead, however late it would still be allowed.
        (_at("15:00"), _at("9:30", 30), _at("19:00")),
        (_at("16:30"), _at("9:30", 30), None),
        # Too soon at its own minute, and helpful a little later.
        (_at("12:00"), _at("16:30"), _at("15:00")),
        # Days ahead nothing changes.
        (_at("18:00"), _at("9:30", 31), _at("19:00", 30)),
    ],
)
def test_nobody_is_reminded_of_a_time_they_have_just_taken(
    talked: datetime, starts: datetime, goes: datetime | None
) -> None:
    """FAILS IF: somebody books at 1:30 pm for 4:30 pm and is rung about it at 2:30 pm."""
    planned = _plan(starts, talked, talked_at=talked)
    assert planned == ("just_told" if goes is None else Planned("reminder", goes))
    # Looked at again later, by a sweep or a changed setting, the answer is the same.
    assert _plan(starts, talked + timedelta(minutes=20), talked_at=talked) == planned


def test_how_long_is_too_soon_is_a_setting() -> None:
    soon = replace(FIGURES, after_talk_minutes=60)
    planned = _plan(_at("16:30"), _at("13:00"), talked_at=_at("13:00"), figures=soon)
    assert planned == Planned("reminder", _at("14:30"))


def test_one_added_minutes_before_is_not_reminded() -> None:
    assert _plan(_at("16:30"), _at("16:00")) == "too_late"


@pytest.mark.parametrize(
    ("over", "why"),
    [
        ({"figures": replace(FIGURES, reminder_on=False)}, "off"),
        ({"has_number": False}, "no_number"),
        ({"state": "cancelled"}, "over"),
        ({"state": "arrived"}, "over"),
        ({"state": "coming"}, "answered"),
        ({"reminded": True}, "answered"),
    ],
)
def test_why_there_is_no_call(over: dict[str, object], why: str) -> None:
    assert _plan(_at("16:30"), _at("10:00"), **over) == why


def test_the_late_call_is_for_somebody_who_should_be_here() -> None:
    late = replace(FIGURES, late_on=True)
    now = _at("15:00")
    for state in ("booked", "coming", "no_answer"):
        planned = _plan(_at("16:30"), now, state=state, reminded=True, figures=late)
        assert planned == Planned("late", _at("16:40"))
    assert _plan(_at("16:30"), now, state="wants_time", figures=late) == "answered"
    assert _plan(_at("16:30"), now, state="coming", called_late=True, figures=late) == "answered"
    # Ten minutes after a time near nine at night is past the hour calls stop.
    assert _plan(_at("20:55"), now, state="coming", figures=late) == "answered"


def test_a_reminder_nobody_answers_is_tried_again_only_while_it_helps() -> None:
    first = Planned("reminder", _at("14:30"))
    again = rules.next_try(first, starts_at=_at("16:30"), figures=FIGURES, now=_at("14:31"))
    assert again == Planned("reminder", _at("14:51"), 1)
    assert again is not None
    assert rules.next_try(again, starts_at=_at("16:30"), figures=FIGURES, now=_at("14:52")) is None
    assert rules.next_try(first, starts_at=_at("14:45"), figures=FIGURES, now=_at("14:31")) is None
    late = Planned("late", _at("16:40"))
    assert rules.next_try(late, starts_at=_at("16:30"), figures=FIGURES, now=_at("16:41")) is None


def test_every_figure_is_the_caller_s() -> None:
    """FAILS IF: a time or a count is written into the rules instead of read from the settings."""
    own = replace(FIGURES, reminder_minutes=45, evening_at=time(18, 0), tries=0)
    assert _plan(_at("16:30"), _at("10:00"), figures=own) == Planned("reminder", _at("15:45"))
    assert _plan(_at("9:15", 30), _at("10:00"), figures=own) == Planned("reminder", _at("18:00"))
    first = Planned("reminder", _at("15:45"))
    assert rules.next_try(first, starts_at=_at("16:30"), figures=own, now=_at("15:46")) is None
    assert rules.late_at(_at("16:30"), replace(own, late_minutes=25), now=_at("16:00")) == _at(
        "16:30"
    ) + timedelta(minutes=25)


@pytest.mark.parametrize(
    ("language", "reminder", "late"),
    [
        (
            "te-IN",
            "Sri Clinic లో మీ appointment ఈ రోజు సాయంత్రం నాలుగున్నరకి ఉంది అండి. వస్తున్నారా?",
            "మీ appointment ఉంది కదా అండి సాయంత్రం నాలుగున్నరకి, వస్తున్నారా లేదా reschedule చేయమంటారా?",
        ),
        (
            "hi-IN",
            "Sri Clinic में आज शाम साढ़े चार बजे आपके नाम से appointment बुक है जी। आप आ रहे हैं ना?",
            "आपके नाम से आज शाम साढ़े चार बजे appointment बुक है जी, आप रास्ते में हैं क्या?",
        ),
        (
            "en-IN",
            "Your appointment at Sri Clinic is today at 4:30 pm. Are you coming?",
            "We expected you today at 4:30 pm. Are you on your way?",
        ),
    ],
)
def test_the_lines_are_said_as_the_founder_approved_them(
    language: str, reminder: str, late: str
) -> None:
    at, now = _at("16:30"), _at("14:30")
    when = said_when(at, language, now=now) or calls._when(at, now)
    for kind, line in (("reminder", reminder), ("late", late)):
        said = booking_line_in(
            language,
            kind,
            booking="appointment",
            business="Sri Clinic",
            when=when,
            time=said_at(at, language),
        )
        assert said == line
