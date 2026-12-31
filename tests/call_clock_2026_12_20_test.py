"""The closing minute of the founder's test call of 20 Dec 2026, 1:56 to 1:58 PM (D-1163).

"What time is it?" was answered "I can't tell the time", "in ten minutes" became 16:10, said aloud
as 16:10, and three corrections to 2:10 left 4:10 PM booked: nothing booked again on the call, and
the reading after it left alone any call that had a booking.
"""

from __future__ import annotations

import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents import own_stack_chat
from apps.api.callbacks import service as callbacks
from apps.api.core.settings import get_settings
from apps.api.crm import service as crm
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine.in_call_actions import SECRET_HEADER
from apps.api.ingest.lead_policy import DEFAULT_PLAN
from apps.api.reliability.engine_actions import ACTION_NAMES, CALLBACK, definitions
from apps.api.worker import engine_actions, in_call_tools
from apps.api.worker.engine_actions import CALL_ID_HEADER
from apps.workers import extraction as extraction_module
from apps.workers.after_call_callbacks import book_requested_callback, named_another_time
from sqlalchemy import text
from tests.after_call_quality_test import SPEC, _Runner
from tests.own_call_loop_test import (  # noqa: F401  (fixtures)
    SECRET,
    Place,
    carrier,
    loop,
    place,
    rings,
)
from tests.pipeline_audit_test import _completed_call, _run_pipeline
from tests.pipeline_audit_test import _stub_storage as _stub_storage
from whyb_shared import spoken_numbers, spoken_style, spoken_times
from whyb_shared.call_clock import (
    booked_on_this_call,
    clock_line,
    read_when,
    speaks_of_time,
    told_at,
    with_clock,
)
from whyb_shared.calling_window import (
    DEFAULT_PARTS_OF_DAY,
    IST,
    Slot,
    SlotRefusal,
    offer_in_part,
    parse_clock,
    parse_day,
    resolve_slot,
    slot_after,
    today_in_india,
)
from whyb_shared.engine import EXAMPLE_LED_GUIDANCE, VOICE_STYLE_GUIDANCE
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionOutput, build_extraction_prompt
from whyb_shared.said_aloud import Wording, said_aloud
from whyb_shared.spoken_numbers import spoken_clock, twelve_hour
from whyb_shared.turn_checks import tells_the_time, turn_problems
from whyb_shared.worker_api import CallbackBookIn

#: 1:56:31 PM, when the caller asked for ten minutes.
ASKED = datetime(2026, 12, 20, 13, 56, 31, tzinfo=IST)
TEN_MINUTES = "ఆ నాకు ఒక. 10 మినిట్స్లో కాల్ చేయగలుగుతావా?"


def _at(hour: int, minute: int) -> datetime:
    return datetime(2026, 12, 20, hour, minute, tzinfo=IST)


# --- the clock ---------------------------------------------------------------------------


def test_the_time_is_told_before_the_callers_last_words() -> None:
    line = clock_line(ASKED.astimezone(UTC))
    assert (
        line
        == "For you only: now 1:56 PM, Sunday 20 December, India. Say the time only if they ask."
    )
    said = [{"role": "system", "content": "x"}, {"role": "user", "content": "What time is it?"}]
    clocked = with_clock(said, {"role": "developer", "content": line})
    assert [m["role"] for m in clocked] == ["system", "developer", "user"]
    assert len(said) == 2, "nothing of it is kept"
    noted = with_clock([*said, {"role": "developer", "content": "note"}], {"role": "developer"})
    assert [m.get("content") for m in noted] == ["x", None, "What time is it?", "note"]
    tool = [*said, {"role": "tool", "content": "{}"}]
    assert with_clock(tool, {"role": "developer"}) == tool
    assert told_at({"say": "Yes."}, ASKED) == {"say": "Yes.", "time_in_india": "1:56 PM"}


def test_a_booking_stands_in_the_clock_until_it_is_called_off() -> None:
    booked = ("arrange_return_call", '{"status": "booked", "booked_for": "Sunday at 2:10 PM"}')
    others = [
        ("book_visit", '{"status": "booked", "booked_for": "x"}'),
        ("arrange_return_call", "{"),
    ]
    assert booked_on_this_call([booked, *others]) == "Sunday at 2:10 PM"
    assert booked_on_this_call([booked, ("cancel_return_call", '{"status": "cancelled"}')]) == ""
    never_again = ("add_number_to_do_not_call", '{"status": "recorded", "say": "Done"}')
    assert booked_on_this_call([booked, never_again]) == "", "the list calls the booking off too"
    assert booked_on_this_call([("arrange_return_call", "[]")]) == ""
    line = clock_line(ASKED, booked_for="Sunday at 2:10 PM")
    assert "Call back booked for Sunday at 2:10 PM. If they want another time" in line


@pytest.mark.parametrize("guidance", [VOICE_STYLE_GUIDANCE, EXAMPLE_LED_GUIDANCE])
def test_the_instructions_let_it_tell_the_time_when_asked(guidance: str) -> None:
    assert "never say the time now" not in guidance
    assert 'say times as "4:10 pm".' in guidance


@pytest.mark.parametrize(
    "asked", ["నాకు ఇప్పుడు టైం ఎంత అయింది?", "अभी कितने बजे हैं?", "What time is it now?"]
)
def test_the_time_is_told_when_asked_and_never_otherwise(asked: str) -> None:
    told = "It is now 1:57 PM."
    assert speaks_of_time(asked)
    assert not tells_the_time(told, asked)
    assert tells_the_time(told, "I need two kilos.")
    assert tells_the_time("Now 1:57 PM, Sunday 20 December, India.", "okay")
    assert not tells_the_time("We open at 9:30 AM.", "okay")
    assert [p.kind for p in turn_problems(told, caller_said=asked)] == []
    assert "time" in {p.kind for p in turn_problems(told, caller_said="okay")}


async def test_the_practice_chat_is_told_the_time_too(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[Any] = []

    async def complete(_leg: Any, messages: Any, **_kw: Any) -> Any:
        asked.extend(messages)
        return None

    monkeypatch.setattr(own_stack_chat, "complete", complete)
    monkeypatch.setattr(own_stack_chat.get_settings(), "gemini_api_key", "k")
    chat = own_stack_chat.OwnStackChat.__new__(own_stack_chat.OwnStackChat)
    history = [{"role": "user", "content": "What time is it?"}]
    await chat._ask(history, [], model="m", loop=None, told="note")
    assert asked[0]["content"].startswith("For you only: now ")
    assert [m["content"] for m in asked[1:]] == ["What time is it?", "note"]


# --- a wait is worked out by our clock --------------------------------------------------------


def test_ten_minutes_from_1_56_is_2_10() -> None:
    slot = slot_after(10, now=ASKED, round_minutes=5)
    assert isinstance(slot, Slot) and slot.spoken == "Sunday 20 December at 2:10 PM"
    hour = slot_after(60, now=ASKED, round_minutes=5)
    assert isinstance(hour, Slot) and hour.at_ist == _at(15, 0)
    six = slot_after(6, now=ASKED, round_minutes=5)
    assert isinstance(six, Slot) and six.at_ist == _at(14, 4)
    later = resolve_slot("today", "2:04 PM", now=ASKED + timedelta(seconds=90))
    assert isinstance(later, Slot), "still bookable once it is read back and agreed to"


def test_a_wait_that_cannot_be_kept_says_what_to_offer() -> None:
    soon = slot_after(2, now=ASKED, round_minutes=5)
    assert isinstance(soon, SlotRefusal) and soon.code == "too_soon"
    assert soon.alternative is not None and soon.alternative.at_ist == _at(14, 5)
    night = slot_after(600, now=ASKED, round_minutes=5)
    assert isinstance(night, SlotRefusal) and night.alternative is not None
    assert night.alternative.spoken == "Monday 21 December at 9:00 AM"
    assert "between 9:00 AM and 9:00 PM" in night.say
    far, none = (
        slot_after(60 * 24 * 90, now=ASKED, round_minutes=5),
        slot_after(0, now=ASKED, round_minutes=5),
    )
    assert isinstance(far, SlotRefusal) and far.code == "too_far_ahead"
    assert isinstance(none, SlotRefusal) and none.code == "too_soon"


def test_a_clock_time_is_read_as_people_say_it() -> None:
    read = {
        "4:10 PM": (16, 10),
        "4 pm": (16, 0),
        "9:30 a.m.": (9, 30),
        "12 am": (0, 0),
        "12:15 PM": (12, 15),
        "16:10": (16, 10),
        "04:00": (4, 0),
        # Nobody may be rung at 2:10 in the morning, so it has one meaning.
        "2:10": (14, 10),
    }
    for written, (hour, minute) in read.items():
        at = parse_clock(written)
        assert at is not None and (at.hour, at.minute) == (hour, minute), written
    assert [parse_clock(t) for t in ("4", "25:00", "tea time", "13:75")] == [None] * 4
    assert parse_day("Tomorrow", ASKED) == _at(0, 0).date() + timedelta(days=1)
    assert parse_day("next week", ASKED) is None


def test_a_part_of_a_day_gets_one_time_to_offer() -> None:
    def offered(day: Any, part: str, now: datetime = ASKED) -> str:
        slot = offer_in_part(day, DEFAULT_PARTS_OF_DAY[part], now=now, round_minutes=30)
        assert isinstance(slot, Slot)
        return slot.spoken

    today = ASKED.date()
    assert offered(None, "evening") == "Sunday 20 December at 6:00 PM"
    assert offered(today + timedelta(days=1), "morning") == "Monday 21 December at 10:00 AM"
    assert offered(None, "morning") == "Monday 21 December at 10:00 AM", "this morning has gone"
    assert offered(today, "evening", _at(18, 20)) == "Sunday 20 December at 6:30 PM"
    assert offered(today, "evening", _at(20, 50)) == "Monday 21 December at 6:00 PM"
    past = offer_in_part(
        _at(0, 0).date() - timedelta(days=3),
        DEFAULT_PARTS_OF_DAY["evening"],
        now=ASKED,
        round_minutes=30,
    )
    assert isinstance(past, SlotRefusal)


def test_a_part_of_a_day_stays_inside_the_businesss_hours() -> None:
    def offered(part: str, opens: int, closes: int, day: Any = None, **kw: Any) -> datetime:
        hours = (time(opens), time(closes))
        part_at = DEFAULT_PARTS_OF_DAY[part]
        slot = offer_in_part(day, part_at, now=ASKED, round_minutes=30, window=hours, **kw)
        assert isinstance(slot, Slot)
        return slot.at_ist

    tomorrow = ASKED.date() + timedelta(days=1)
    assert offered("evening", 10, 17) == _at(16, 30), "the last half hour they call in"
    assert offered("morning", 11, 20, tomorrow).time() == time(11, 0)
    shut = offered("morning", 9, 18, tomorrow, open_on=lambda day: day.weekday() > 0)
    assert shut == _at(10, 0) + timedelta(days=2), "the next day they call on"


def test_rounding_never_carries_a_wait_past_the_last_minute_we_may_ring() -> None:
    late = slot_after(10, now=_at(20, 47), round_minutes=15)
    assert isinstance(late, Slot) and late.at_ist == _at(20, 57)
    to_ten = slot_after(30, now=ASKED, round_minutes=10)
    assert isinstance(to_ten, Slot) and to_ten.at_ist == _at(14, 30)


def test_the_hours_and_the_rounding_are_the_consoles() -> None:
    cfg = get_settings().model_copy(
        update={"callback_evening_hour": 19, "callback_morning_hour": 11}
    )
    assert cfg.parts_of_day["evening"] == time(19, 0)
    assert get_settings().parts_of_day == DEFAULT_PARTS_OF_DAY
    prompt = build_extraction_prompt(SPEC, "caller: later", parts_of_day=cfg.parts_of_day)
    assert "morning 11:00, afternoon 15:00, evening 19:00." in " ".join(prompt.split())


def test_what_the_agent_reads_of_a_time_is_never_24_hour() -> None:
    assert "it is 1:56 PM in India" in today_in_india(ASKED)
    unread = resolve_slot("2026-12-20", "soon", now=ASKED)
    gone = resolve_slot("2026-12-20", "1:00 PM", now=ASKED)
    assert isinstance(unread, SlotRefusal) and isinstance(gone, SlotRefusal)
    note = callbacks.context_note(_at(16, 10), None)
    assert note == "This is the call-back they asked for on 20 Dec at 4:10 PM."
    tool = next(d for d in definitions("pipecat", "a") if d.name == ACTION_NAMES[CALLBACK])
    words = " ".join([tool.description, *(p.description for p in tool.parameters)])
    for told in (unread.say, gone.say, words, today_in_india(ASKED)):
        assert twelve_hour(told) == told and "24-hour" not in told


# --- the tool --------------------------------------------------------------------------------


@pytest.fixture
def at_the_time(monkeypatch: pytest.MonkeyPatch) -> None:
    class Then(datetime):
        @classmethod
        def now(cls, tz: Any = None) -> datetime:
            return ASKED.astimezone(tz)

    async def nobody(_session: Any, *, tenant_id: UUID) -> None:
        return None

    monkeypatch.setattr(in_call_tools, "datetime", Then)

    async def ordinary(_session: Any) -> Any:
        return DEFAULT_PLAN

    monkeypatch.setattr(in_call_tools, "call_backs_off", nobody)
    monkeypatch.setattr(in_call_tools, "load_plan", ordinary)


async def _checked(**given: Any) -> Any:
    return await in_call_tools.callback_before_booking(uuid.uuid4(), CallbackBookIn(**given))


async def test_the_tool_works_a_wait_out_and_says_how_to_confirm_it(at_the_time: None) -> None:
    answer = await _checked(wait_minutes=10, said_when=TEN_MINUTES)
    assert answer.status == "needs_confirmation"
    assert answer.booked_for == "Sunday 20 December at 2:10 PM"
    assert "callback_date 2026-12-20, callback_time 2:10 PM and confirmed yes" in answer.say
    booked = await _checked(callback_date="2026-12-20", callback_time="2:10 PM", confirmed=True)
    assert isinstance(booked, Slot) and booked.at_ist == _at(14, 10)


async def test_a_time_made_up_for_a_wait_gives_way_to_the_wait(at_the_time: None) -> None:
    """What the call did: they said ten minutes, and the agent gave 16:10, already confirmed."""
    answer = await _checked(
        callback_date="2026-12-20", callback_time="16:10", confirmed=True, said_when=TEN_MINUTES
    )
    assert answer.status == "needs_confirmation", "a time they never heard is not confirmed"
    assert answer.booked_for == "Sunday 20 December at 2:10 PM"
    late = await _checked(
        callback_date="today", callback_time="4:10 PM", said_when="call me after 600 minutes"
    )
    assert late.status == "not_booked" and late.reason == "outside_calling_hours"


async def test_a_time_that_is_not_the_one_they_said_is_refused(at_the_time: None) -> None:
    given = {"callback_date": "today", "callback_time": "4:10 PM", "confirmed": True}
    refused = await _checked(**given, said_when="16 వద్దు, 2:10 కి చేయండి")
    assert refused.status == "not_booked" and refused.reason == "not_what_they_said"
    assert "ask them which time once" in refused.say
    for words in ("4:10 కి", "in the evening after 10 minutes", "", "whenever"):
        assert isinstance(await _checked(**given, said_when=words), Slot), words


async def test_a_time_with_no_day_is_the_next_one(at_the_time: None) -> None:
    assert (await _checked(callback_time="2:10")).booked_for == "Sunday 20 December at 2:10 PM"
    assert (await _checked(callback_time="9:30 am")).booked_for == ("Monday 21 December at 9:30 AM")
    assert (await _checked(callback_time="soon")).reason == "unreadable_time"


async def test_a_part_of_the_day_is_offered_as_one_time(at_the_time: None) -> None:
    this = await _checked(callback_time="evening")
    next_day = await _checked(callback_date="tomorrow", callback_time="Morning", confirmed=True)
    assert this.booked_for == "Sunday 20 December at 6:00 PM"
    assert next_day.status == "needs_confirmation"
    assert next_day.booked_for == "Monday 21 December at 10:00 AM"


async def test_the_tool_says_when_a_part_of_the_day_is_outside_their_hours(
    at_the_time: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def short_day(_session: Any) -> Any:
        return replace(DEFAULT_PLAN, hours_start=time(10), hours_end=time(17))

    monkeypatch.setattr(in_call_tools, "load_plan", short_day)
    answer = await _checked(callback_time="evening")
    assert answer.booked_for == "Sunday 20 December at 4:30 PM"
    assert "this is the nearest time to it that we can call" in answer.say
    inside = await _checked(callback_time="afternoon")
    assert "nearest" not in inside.say


def test_minutes_and_hours_are_read_as_a_model_writes_them() -> None:
    read = engine_actions._wait_minutes
    assert read({"in_minutes": "10"}) == 10 and read({"in_minutes": "10 minutes"}) == 10
    assert read({"in_hours": "1.5"}) == 90 and read({"in_hours": "2", "in_minutes": "15"}) == 135
    assert read({}) is None and read({"in_minutes": "soon"}) is None
    once = engine_actions._once_args
    assert once(CALLBACK, {"in_minutes": "10"})["now"] and not once(CALLBACK, {})["now"]
    assert "said_when" not in once(CALLBACK, {"said_when": "call at 4:10"})


def test_a_wait_is_told_from_a_time_of_day() -> None:
    assert read_when(TEN_MINUTES).wait == 10
    assert read_when("2 గంటల్లో").wait == 120 and read_when("2 घंटे बाद").wait == 120
    assert read_when("in 1.5 hours").wait == 90
    assert read_when("2 గంటలకు").wait is None, "two o'clock"
    assert read_when("10 minutes or 20 minutes").wait is None
    assert read_when("2:10 కి, 16:10 కాదు").clocks == {(2, 10), (4, 10)}


# --- what is said aloud ------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("written", "said", "language"),
    [
        ("ఈ రోజు మధ్యాహ్నం 16:10 కి కాల్ చేయమంటారా అండి?", "ఈ రోజు మధ్యాహ్నం ఫోర్ టెన్ కి కాల్ చేయమంటారా అండి?", "te-IN"),
        ("14:10 కి కాల్ చేస్తాను.", "మధ్యాహ్నం టూ టెన్ కి కాల్ చేస్తాను.", "te-IN"),
        ("14:10కి కాల్ చేస్తాను.", "మధ్యాహ్నం టూ టెన్ కి కాల్ చేస్తాను.", "te-IN"),
        ("మేము 10:00 నుండి 18:30 వరకు ఉంటాం.", "మేము పది గంటల నుండి సాయంత్రం ఆరున్నర వరకు ఉంటాం.", "te-IN"),
        ("16 గంటలకు వస్తాం.", "సాయంత్రం నాలుగు గంటలకి వస్తాం.", "te-IN"),
        ("शाम 18 बजे फोन करेंगे.", "शाम छह बजे फोन करेंगे.", "hi-IN"),
        ("18 बजे फोन करेंगे.", "शाम छह बजे फोन करेंगे.", "hi-IN"),
        ("நாளை 17:00 மணிக்கு.", "நாளை 5:00 PM மணிக்கு.", "ta-IN"),
        ("We open 09:00 to 17:30.", "We open 9:00 to 5:30 PM.", "en-IN"),
        ("It closes at 00:15.", "It closes at 12:15 AM.", "en-IN"),
        ("See you at 14:10 PM.", "See you at 2:10 PM.", "en-IN"),
        ("See you at 4:10 PM.", "See you at 4:10 PM.", "en-IN"),
        ("మధ్యాహ్నం 12:30 కి.", "మధ్యాహ్నం పన్నెండున్నరకి.", "te-IN"),
    ],
)
def test_no_24_hour_time_reaches_the_voice(written: str, said: str, language: str) -> None:
    assert said_aloud(written, language) == said
    assert twelve_hour(said) == said


#: A language written for the test alone, with the three that Telugu leaves out.
MADE_UP: dict[str, Any] = {
    "parts": {"04:00": "Dawn", "12:00": "Noon", "16:00": "Dusk", "20:00": "Dark"},
    "hours": [f"h{n}" for n in range(1, 12)] + [""],
    "hour": {"at": "{part} {hour} sharp-at", "told": "{part} {hour} sharp"},
    "quarter_past": {"at": "{part} {hour} and-quarter", "told": "{part} {hour} and-quarter"},
    "half_past": {"at": "{part} {hour}-half", "told": "{part} {hour}-half"},
    "quarter_to": {"at": "{part} quarter-to {next_hour}", "told": "quarter-to {next_hour}"},
    "other": {"at": "{part} {hour} {minute} ki", "told": "{part} {hour} {minute}"},
    "at_words": ["ki", "gantaki"],
    "at_words_of_an_hour": ["gantaki"],
}


def test_a_languages_own_way_of_saying_a_time_is_data(monkeypatch: pytest.MonkeyPatch) -> None:
    assert spoken_times.problems(MADE_UP) == []
    made_up = spoken_times.SpokenTimes(MADE_UP, spoken_numbers.whole_in_words)
    monkeypatch.setattr(spoken_numbers, "times_in", lambda _tag: made_up)
    said = {
        "Come at 16:00 ki.": "Come at Dusk h4 sharp-at.",
        "Come 4 gantaki.": "Come h4 sharp-at.",
        "It is 2:15 PM.": "It is Noon h2 and-quarter.",
        "It is 21:30.": "It is Dark h9-half.",
        "It is 12:45 PM.": "It is quarter-to h1.",
        "It is 2:10 PM.": "It is Noon h2 ten.",
        "It is 1:00 AM.": "It is Dark h1 sharp.",
        "Noon 14:10 it is.": "Noon h2 ten it is.",
        "Maybe 2:10 then, 4 ki.": "Maybe h2 ten then, 4 ki.",
        # A word still to come leaves the time in figures.
        "It is 12:20 PM.": "It is 12:20 PM.",
    }
    for written, words in said.items():
        assert spoken_clock(written, "te-IN") == words, written


def test_a_block_that_cannot_be_used_says_why() -> None:
    for wrong in (
        {"hours": ["h"]},
        {"minutes": ["m"]},
        {"parts": {"noon": "x"}},
        {"other": {"at": "{part} {next_hour}", "told": ""}},
        {"hour": {"at": "{part", "told": ""}},
        {"hour": "{hour}"},
    ):
        assert len(spoken_times.problems({**MADE_UP, **wrong})) == 1, wrong


#: The founder's own lines (20 Dec 2026), by the clock.
TELUGU = {
    (14, 0): "మధ్యాహ్నం రెండు గంటలకి",
    (14, 30): "మధ్యాహ్నం రెండున్నరకి",
    (14, 10): "మధ్యాహ్నం టూ టెన్ కి",
    (14, 15): "మధ్యాహ్నం టూ ఫిఫ్టీన్ కి",
    (14, 45): "మధ్యాహ్నం టూ ఫార్టీ ఫైవ్ కి",
    (9, 5): "ఉదయం నైన్ ఓ ఫైవ్ కి",
}


async def test_a_time_is_the_same_wherever_it_is_said(at_the_time: None) -> None:
    """The tool's answer, the model's figures in any form, and its words said back."""
    for (hour, minute), words in TELUGU.items():
        assert spoken_numbers.said_at(_at(hour, minute), "te-IN") == words
        twelve = f"{hour % 12 or 12}:{minute:02d}"
        for written in (
            f"{hour:02d}:{minute:02d}{' AM' if hour < 12 else ''} కి",
            f"{twelve} {'AM' if hour < 12 else 'PM'}కి",
            words,
        ):
            assert said_aloud(f"{written} కాల్ చేస్తాం.", "te-IN") == f"{words} కాల్ చేస్తాం.", written
    answer = await _checked(wait_minutes=10, language="te-IN")
    assert answer.booked_for == "ఈ రోజు మధ్యాహ్నం టూ టెన్ కి"
    assert answer.booked_for in answer.say and "callback_time 2:10 PM" in answer.say
    offered = await _checked(callback_time="afternoon", language="te-IN")
    assert offered.booked_for == "ఈ రోజు మధ్యాహ్నం మూడు గంటలకి"
    assert said_aloud("మధ్యాహ్నం 16:00 గంటలకు", "te-IN") == "మధ్యాహ్నం నాలుగు గంటలకి"


def test_the_time_now_is_told_without_the_ending_of_a_time_to_come() -> None:
    assert said_aloud("ఇప్పుడు టైమ్ 2:10 PM అండి.", "te-IN") == "ఇప్పుడు టైమ్ మధ్యాహ్నం టూ టెన్ అండి."
    assert said_aloud("ఇప్పుడు 2:30 PM.", "te-IN") == "ఇప్పుడు మధ్యాహ్నం రెండున్నర."


def _telugu_only(said: str) -> bool:
    return not any(ch.isdigit() or (ch.isascii() and ch.isalpha()) for ch in said)


def test_every_minute_of_a_day_is_said_in_telugu_and_one_way() -> None:
    for minute_of_day in range(24 * 60):
        hour, minute = divmod(minute_of_day, 60)
        at = spoken_numbers.said_at(_at(hour, minute), "te-IN")
        assert _telugu_only(at), (hour, minute, at)
        figures = f"{hour % 12 or 12}:{minute:02d} {'AM' if hour < 12 else 'PM'}"
        told = said_aloud(f"ఇప్పుడు {figures}.", "te-IN")
        assert _telugu_only(told) and told != f"ఇప్పుడు {at}.", told
        day_clock = f"{hour:02d}:{minute:02d}"
        for written in (figures, at, *((day_clock,) if not 1 <= hour <= 12 else ())):
            ending = "" if written == at else " కి"
            assert said_aloud(f"{written}{ending}.", "te-IN") == f"{at}.", written
        assert _telugu_only(said_aloud(f"{day_clock} కి.", "te-IN"))


def test_every_day_of_a_year_is_said_in_telugu_however_it_is_written() -> None:
    days = spoken_numbers.days_in("te-IN")
    assert days is not None
    for n in range(366):
        day = date(2028, 1, 1) + timedelta(days=n)
        said = days.dated(day)
        assert _telugu_only(said)
        for written in (
            f"{day:%A} {day.day} {day:%B}",
            f"{day:%A}, {day:%B} {day.day}th",
            f"{day:%a} {day.day} {day:%b}",
            day.isoformat(),
            said,
        ):
            assert said_aloud(f"{written} కి.", "te-IN") == f"{said} కి.", written
        alone = said_aloud(f"{day:%A} రండి.", "te-IN")
        assert alone == f"{said.split(',')[0]} రండి."


@pytest.mark.parametrize("others", [[], ["en-IN"]])
def test_an_english_sentence_keeps_its_english_day_and_time(others: list[str]) -> None:
    """One Telugu word in it is neither language. A day or time alone is the call's own."""
    said = Wording("te-IN", others).reply
    assert said("Yes, on Sunday.") == "Yes, on Sunday."
    assert said("We are closed on 14 August 2026.") == "We are closed on 14 August 2026."
    assert said("Can we call you at 16:10?") == "Can we call you at 4:10 PM?"
    assert _telugu_only(said("Sunday?")) and _telugu_only(said("4:10 PM."))


def test_near_days_are_named_and_later_ones_dated() -> None:
    def said(ahead: int, now: datetime = ASKED) -> str | None:
        return spoken_numbers.said_when(
            _at(14, 10) + timedelta(days=ahead), "te-IN", now=now.astimezone(UTC)
        )

    time_said = "మధ్యాహ్నం టూ టెన్ కి"
    assert [said(n) for n in range(4)] == [
        f"ఈ రోజు {time_said}",
        f"రేపు {time_said}",
        f"ఎల్లుండి {time_said}",
        f"బుధవారం, డిసెంబర్ ట్వంటీ త్రీ, {time_said}",
    ]
    # 12:30 in the night in India is the evening before in UTC.
    assert said(1, _at(0, 30) + timedelta(days=1)) == f"ఈ రోజు {time_said}"
    assert spoken_numbers.said_when(ASKED, "mr-IN", now=ASKED) is None
    tomorrow = _at(14, 10) + timedelta(days=1)
    assert spoken_numbers.said_when(tomorrow, "hi-IN", now=ASKED.astimezone(UTC)) == (
        "कल दोपहर दो बजकर दस मिनट पर"
    )


def test_a_number_beside_no_month_is_no_date() -> None:
    for left in ("మే నెలలో రండి.", "December 2026 లో.", "మాకు 2 May ఐదు."):
        assert "ఆదివారం" not in said_aloud(left, "te-IN")
    assert said_aloud("December 2026", "te-IN") == "December 2026"
    assert said_aloud("See you on Monday 21 December.", "en-IN") == "See you on Monday 21 December."
    assert said_aloud("40 May", "te-IN") == "40 May"


def test_every_language_has_its_place_and_what_is_written_in_it_can_be_used() -> None:
    for tag in spoken_style.languages():
        row = spoken_style._raw()["languages"][tag]
        block = row.get("spoken_times")
        if tag == spoken_style.SPOKEN_DATES_FALLBACK:
            assert block is None, "English keeps its figures"
        elif not block.get("missing"):
            assert spoken_times.problems(block) == [], tag
        else:
            assert spoken_style.spoken_times(tag) is None


async def test_the_read_back_is_in_the_calls_language_once_it_is_written(
    at_the_time: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(in_call_tools, "said_when", lambda *_args, **_kw: None)
    monkeypatch.setattr(in_call_tools, "has_spoken_dates", lambda tag: tag == "te-IN")
    monkeypatch.setattr(in_call_tools, "spoken_time", lambda at, tag: f"{tag} words")
    ours = await _checked(wait_minutes=10, language="te-IN")
    assert "whether it suits them: te-IN words. If" in ours.say
    assert (
        "as a question: te-IN words. If"
        in (await _checked(callback_time="evening", language="te-IN")).say
    )


def test_the_practice_checker_names_a_24_hour_time() -> None:
    assert "time" in {p.kind for p in turn_problems("14:10 కి కాల్ చేస్తాను.", language="te-IN")}


# --- a correction moves the booking -----------------------------------------------------------

#: The closing minute as it was written down: when each line began, in ms from the answer.
CLOSING = (
    ("caller", 266_000, TEN_MINUTES),
    ("agent", 288_000, "శ్రీనివాస్ గారు, ఈ రోజు మధ్యాహ్నం 16:10 కి మీకు కాల్ చేయమంటారా అండి?"),
    ("caller", 296_000, "ఓకే అండి. ఓకే థ్యాంక్ యూ. 2:10 కి చేయండి, 2:10 కి."),
    ("agent", 303_000, "2:10 కి కాల్ చేస్తాం, thanks అండి, ఉంటాను."),
    ("caller", 306_000, "ఆ. 1610 నీకు ఎక్కడి నుంచి వచ్చింది 1610?"),
    ("caller", 313_000, "16:10 కాదు కదా, ఇంకా ఇప్పుడు టైం 2 అవుతుంది కదా."),
    ("agent", 319_000, "sorry అండి, మీరు చెప్పిన సమయం 14:10 కి కాల్ చేస్తాను."),
    ("caller", 341_000, "సరే ఓకే బాయ్."),
)
BOOKED_MS = 302_000
CORRECTED = _at(14, 10)


def _turns(lines: Any = CLOSING, *, timed: bool = True) -> list[TranscriptTurn]:
    return [
        TranscriptTurn(call_id="c", idx=i, speaker=who, text=said, start_ms=ms if timed else None)
        for i, (who, ms, said) in enumerate(lines)
    ]


def _another(turns: list[TranscriptTurn], named: datetime = CORRECTED) -> bool:
    return named_another_time(turns, booked=_at(16, 10), named=named, after_ms=BOOKED_MS)


def test_only_the_callers_own_words_move_a_booking() -> None:
    assert _another(_turns()) and _another(_turns(timed=False))
    agreed = [
        ("agent", 1000, "Shall we call at 4:10 PM?"),
        ("caller", 2000, "Yes please."),
        ("caller", BOOKED_MS + 1, "Thank you, bye."),
    ]
    assert not _another(_turns(agreed))
    evening = [*agreed, ("caller", BOOKED_MS + 2, "Okay, evening then.")]
    assert not _another(_turns(evening), _at(18, 0))
    assert _another(_turns([*agreed, ("caller", BOOKED_MS + 2, "No, at 5 o'clock")]), _at(17, 0))
    # Named before the agent offered the booked one, which they then took.
    before = [("caller", 500, "Maybe 2:10"), *agreed]
    assert not _another(_turns(before))


async def _with_a_booking(
    label: str, *, booked: datetime, began: datetime
) -> tuple[UUID, str, UUID, UUID]:
    tenant_id, execution_id, call_id = await _completed_call(label)
    async with tenant_session(tenant_id) as session:
        agent = (
            await session.execute(text("SELECT agent_id FROM calls WHERE id = :c"), {"c": call_id})
        ).scalar_one()
        made = await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=agent,
            source_call_id=call_id,
            source_execution_id=execution_id,
            lead_id=None,
            phone_e164="+919812345678",
            requested_at=booked,
            booked_at=began + timedelta(milliseconds=BOOKED_MS),
            note="About the app.",
            language="te-IN",
        )
        assert made is not None
        # Made during the call, which has ended by the time it is read.
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET updated_at = now() - interval '1 hour' "
                "WHERE source_call_id = :c"
            ),
            {"c": call_id},
        )
    return tenant_id, execution_id, call_id, UUID(str(agent))


async def _rows(tenant_id: UUID, call_id: UUID) -> list[Any]:
    async with tenant_session(tenant_id) as session:
        return list(
            (
                await session.execute(
                    text(
                        "SELECT requested_at, status, note FROM scheduled_callbacks "
                        "WHERE source_call_id = :c"
                    ),
                    {"c": call_id},
                )
            ).all()
        )


async def _read(ids: tuple[UUID, str, UUID, UUID], said: ExtractionOutput, **over: Any) -> Any:
    tenant_id, execution_id, call_id, agent_id = ids
    began = ASKED - timedelta(milliseconds=266_000)
    async with tenant_session(tenant_id) as session:
        return await book_requested_callback(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            call_id=call_id,
            engine_call_id=execution_id,
            phone_e164="+919812345678",
            call_at=began,
            extraction=said,
            opted_out=False,
            **{"turns": _turns(), "now": ASKED + timedelta(minutes=3), **over},
        )


SAID = ExtractionOutput(
    callback_requested=True,
    next_step_by="business",
    requested_callback_date="2026-12-20",
    requested_callback_time="14:10",
)


async def test_the_corrected_time_is_the_one_kept_and_there_is_one_call_back() -> None:
    began = ASKED - timedelta(milliseconds=266_000)
    ids = await _with_a_booking("clockfix", booked=_at(16, 10), began=began)
    moved = await _read(ids, SAID.model_copy(update={"requested_callback_date": None}))
    assert moved is not None and moved.at == _at(14, 10)
    assert [tuple(r) for r in await _rows(ids[0], ids[2])] == [
        (_at(14, 10).astimezone(UTC), "scheduled", "About the app.")
    ]
    assert await _read(ids, SAID) is None, "a second reading changes nothing"


async def test_a_booking_stands_when_nothing_says_otherwise() -> None:
    began = ASKED - timedelta(milliseconds=266_000)
    ids = await _with_a_booking("clockkeep", booked=_at(16, 10), began=began)
    same = SAID.model_copy(update={"requested_callback_time": "16:10"})
    unnamed = SAID.model_copy(update={"requested_callback_time": None})
    assert await _read(ids, same) is None and await _read(ids, unnamed) is None
    assert await _read(ids, SAID, turns=()) is None, "a reading alone moves nothing"
    assert await _read(ids, SAID, now=_at(17, 0)) is None, "long past the time they named"
    async with tenant_session(ids[0]) as session:
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET updated_at = now() + interval '1 hour' "
                "WHERE source_call_id = :c"
            ),
            {"c": ids[2]},
        )
    assert await _read(ids, SAID) is None, "a person has moved it since"
    assert [(r[0], r[1]) for r in await _rows(ids[0], ids[2])] == [
        (_at(16, 10).astimezone(UTC), "scheduled")
    ]


async def test_the_call_page_shows_the_corrected_time(monkeypatch: pytest.MonkeyPatch) -> None:
    """Through the pipeline itself, with the booking made on the call."""
    day = (datetime.now(IST) + timedelta(days=1)).replace(second=0, microsecond=0)
    wrong, right = day.replace(hour=16, minute=10), day.replace(hour=14, minute=10)
    ids = await _with_a_booking(
        "clockpage", booked=wrong, began=datetime.now(UTC) - timedelta(hours=1)
    )
    tenant_id, execution_id, call_id, _agent = ids
    runner = _Runner(
        {
            "summary": "They asked to be called at 2:10 PM.",
            "next_step": "Call them back.",
            "next_step_by": "business",
            "outcome_tag": "answered",
            "callback_requested": True,
            "requested_callback_date": right.date().isoformat(),
            "requested_callback_time": "14:10",
        }
    )
    monkeypatch.setattr(extraction_module, "get_extractor", lambda: runner)
    from apps.workers import pipeline

    book = pipeline.book_requested_callback

    async def with_the_closing(session: Any, **given: Any) -> Any:
        assert given["turns"], "the pipeline hands the conversation over"
        return await book(session, **{**given, "turns": _turns(timed=False)})

    monkeypatch.setattr(pipeline, "book_requested_callback", with_the_closing)
    await _run_pipeline(tenant_id, call_id, execution_id)
    async with tenant_session(tenant_id) as session:
        page = await crm.get_call(session, call_id)
    assert page.callback is not None and page.callback.due_at == right
    assert page.next_step is not None and "2:10 pm" in page.next_step
    assert len(await _rows(tenant_id, call_id)) == 1


async def test_a_correction_on_the_call_moves_the_same_booking(
    place: Place,  # noqa: F811
    loop: httpx.AsyncClient,  # noqa: F811
) -> None:
    """Booked, corrected, agreed: one row, at the last time."""
    call = (await rings(loop, place.e164, caller="+919812345670"))["engine_call_id"]
    day = (datetime.now(IST) + timedelta(days=1)).date().isoformat()

    async def ask(**given: str) -> dict[str, Any]:
        answer = await loop.post(
            "/v1/worker/engine-actions/pipecat/callback",
            params={"agent": place.ref},
            json={"callback_date": day, **given},
            headers={SECRET_HEADER: SECRET, CALL_ID_HEADER: call},
        )
        return dict(answer.json())

    first = await ask(callback_time="4:10 PM", confirmed="yes")
    assert (
        first["status"] == "booked" and "call this again with it before you agree" in first["say"]
    )
    corrected = await ask(callback_time="2:10 PM", confirmed="yes", said_when="2:10 కి చేయండి")
    assert corrected["status"] == "booked"
    assert corrected["booked_for"].endswith(TELUGU[14, 10]), "in the agent's own language"
    # Refused as not what they said, then said: the refusal is not answered again.
    wrong = await ask(callback_time="5:00 PM", confirmed="yes", said_when="2:10 అన్నాను")
    assert wrong["status"] == "not_booked"
    agreed = await ask(callback_time="5:00 PM", confirmed="yes", said_when="సరే 5:00 కి")
    back = await ask(callback_time="2:10 PM", confirmed="yes", said_when="వద్దు, 2:10")
    assert (agreed["status"], back["status"]) == ("booked", "booked")
    async with tenant_session(place.tenant) as session:
        rows = (await session.execute(text("SELECT requested_at FROM scheduled_callbacks"))).all()
    assert [r[0].astimezone(IST).strftime("%H:%M") for r in rows] == ["14:10"]
