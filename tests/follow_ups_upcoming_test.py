"""When each step of a Follow-up would go (D-1418), by a clock that stands still: Monday 4 January
2027, 11 in the morning in India."""

from __future__ import annotations

from dataclasses import replace
from datetime import datetime, time, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.follow_ups import deciding, upcoming
from apps.api.follow_ups import definition as d
from apps.api.ingest.lead_policy import DEFAULT_PLAN
from whyb_shared.calling_window import IST

NOON = datetime(2027, 1, 4, 11, 0, tzinfo=IST)
OFFER, SECOND, THIRD = uuid4(), uuid4(), uuid4()
WORLD = upcoming.World(
    now=NOON,
    hours=DEFAULT_PLAN,
    quiet=timedelta(hours=3),
    connected=True,
    messages={OFFER: "offer", SECOND: "second", THIRD: "third"},
    new_people_again=True,
)
ASHA = upcoming.Person("+919800000001", agreed_to_whatsapp=True)


def _at(day: int, clock: str) -> datetime:
    hour, minute = clock.split(":")
    return datetime(2027, 1, day, int(hour), int(minute), tzinfo=IST)


def _way(*steps: dict[str, Any], **more: Any) -> upcoming.Journey:
    loaded = d.load_steps(list(steps))
    return upcoming.Journey(
        steps=loaded,
        trigger=d.ManualTrigger(kind="manual"),
        settings=d.Settings(max_days=30),
        started_at=NOON,
        step_id=loaded[0].id,
        at=more.pop("at", NOON),
        **more,
    )


def _write(step: str = "s1", template: UUID = OFFER, **more: Any) -> dict[str, Any]:
    return {"id": step, "kind": "whatsapp", "template_id": str(template), **more}


def _ring(step: str = "s1", **more: Any) -> dict[str, Any]:
    return {"id": step, "kind": "call", "agent_id": None, **more}


def _next(
    journey: upcoming.Journey, person: upcoming.Person = ASHA, world: upcoming.World = WORLD
) -> tuple[str, datetime, str | None] | None:
    moment = upcoming.next_contact(world, person, journey)
    return None if moment is None else (str(moment.by), moment.at, moment.moved)


@pytest.mark.parametrize(
    ("person", "expected"),
    [
        (ASHA, (NOON, None)),
        (replace(ASHA, heard_at=_at(4, "10:30")), (_at(4, "13:30"), "quiet")),
        (replace(ASHA, heard_at=_at(4, "07:00")), (NOON, None)),
        (replace(ASHA, asked_at=_at(5, "17:00")), (_at(5, "17:30"), "their_time")),
        (
            replace(ASHA, asked_at=_at(4, "12:00"), heard_at=_at(4, "10:30")),
            (_at(4, "13:30"), "quiet"),
        ),
    ],
)
def test_what_comes_first_moves_a_call_and_a_message_alike(
    person: upcoming.Person, expected: tuple[datetime, str | None]
) -> None:
    """FAILS IF: the page names a minute at which something else of ours, or of theirs, stands."""
    for step in (_write(), _ring()):
        found = _next(_way(step), person)
        assert found is not None and found[1:] == expected


def test_a_message_due_at_night_goes_in_the_morning() -> None:
    late = _way({"id": "s1", "kind": "wait", "hours": 11, "next": "s2"}, _write("s2"), at=NOON)
    assert _next(late) == ("whatsapp", _at(5, "09:00"), "hours")


def test_calls_keep_to_the_business_hours_and_days() -> None:
    hours = replace(
        DEFAULT_PLAN, hours_start=time(10), hours_end=time(18), days=("mon", "wed", "fri")
    )
    world = replace(WORLD, hours=hours)
    wait = {"id": "s1", "kind": "wait", "hours": 8, "next": "s2"}
    assert _next(_way(wait, _ring("s2")), world=world) == ("call", _at(6, "10:00"), "hours")
    [ring] = upcoming.walk(world, ASHA, _way(_ring(retries=3, retry_minutes=240)))
    assert ring.tries == (_at(4, "15:00"), _at(6, "10:00"), _at(6, "14:00"))


@pytest.mark.parametrize(
    ("person", "world", "why"),
    [
        (replace(ASHA, agreed_to_whatsapp=False), WORLD, "not_agreed"),
        (ASHA, replace(WORLD, connected=False), "not_connected"),
        (ASHA, replace(WORLD, messages={}), "not_approved"),
        (replace(ASHA, never=True), WORLD, "do_not_call"),
    ],
)
def test_a_message_that_would_be_refused_is_never_what_is_next(
    person: upcoming.Person, world: upcoming.World, why: str
) -> None:
    """FAILS IF: WhatsApp is off, or they never agreed, and the page still promises a message."""
    way = _way(_write(next={"sent": None, "not_sent": "s2"}), _ring("s2"))
    first, *rest = upcoming.walk(world, person, way)
    assert first.why_not == why
    found = _next(way, person, world)
    assert found == (None if why == "do_not_call" else ("call", NOON, None))
    assert len(rest) == 1


def test_an_enquiry_allows_calls_for_seven_days_and_not_on_the_eighth() -> None:
    """FAILS IF: a call is shown as next that the gate will refuse (TCCCPR cl. 2(bb)(ii))."""
    person = replace(ASHA, call_until=NOON + timedelta(days=7))
    for days, rings in ((6, True), (8, False)):
        way = _way({"id": "s1", "kind": "wait", "days": days, "next": "s2"}, _ring("s2"))
        assert (_next(way, person) is not None) is rings
    [refused] = upcoming.walk(
        WORLD,
        person,
        _way({"id": "s1", "kind": "wait", "days": 8, "next": "s2"}, _ring("s2"), _write("s3")),
    )
    assert refused.why_not == "permission_over"


def test_both_ways_out_of_a_call_are_told_and_neither_is_next() -> None:
    """FAILS IF: what follows a call nobody has made is shown as sure to come."""
    way = _way(
        _ring(next={"answered": "s2", "not_reached": "s3"}, retries=1, retry_minutes=60),
        _write("s2"),
        _write("s3", SECOND),
    )
    ring, answered, missed = upcoming.walk(WORLD, ASHA, way)
    assert ring.tries == (_at(4, "12:00"),)
    assert answered.after == upcoming.Branch("s1", "answered") and answered.at == NOON
    assert missed.after == upcoming.Branch("s1", "not_reached") and missed.at == _at(4, "12:00")
    alone = _way(_ring(next={"answered": "s2", "not_reached": None}), _write("s2"))
    refused = upcoming.next_contact(WORLD, replace(ASHA, never=True), alone)
    assert refused is None


def test_a_decided_call_goes_one_way() -> None:
    way = _way(
        {"id": "s1", "kind": "decide", "on": {"interested": "s2"}, "other": "s3"},
        _write("s2"),
        _write("s3", SECOND),
        outcomes=("something", "interested"),
    )
    assert [one.step.id for one in upcoming.walk(WORLD, ASHA, way)] == ["s2"]


def test_still_deciding_has_its_days_and_an_end() -> None:
    """FAILS IF: the three messages and the word to the owner do not fall on the days said."""
    trigger, steps, settings = deciding.definition_for(
        [
            deciding.Message(day, template, [])
            for day, template in ((3, OFFER), (7, SECOND), (14, THIRD))
        ]
    )
    assert isinstance(trigger, d.CallEndedTrigger) and trigger.answers == ["undecided"]
    assert d.shape_problems(trigger, steps, settings) == []
    way = replace(_way(_write()), steps=steps, settings=settings, step_id="w1", once_only=True)
    told = list(upcoming.walk(WORLD, ASHA, way))
    assert [(one.at - NOON).days for one in told] == [3, 7, 14, 14]
    assert isinstance(told[-1].step, d.TellTeamStep)
    had = replace(ASHA, had=frozenset({"second"}))
    assert [one.why_not for one in upcoming.walk(WORLD, had, way)] == [
        None,
        "already_had",
        None,
        None,
    ]


@pytest.mark.parametrize(
    "days", [(), (3, 3), (7, 3), (0,), (1, 2, 3, 4, 5, 6)], ids=lambda days: str(days)
)
def test_days_that_make_no_sense_are_refused(days: tuple[int, ...]) -> None:
    from apps.api.core.errors import ProblemError

    with pytest.raises(ProblemError) as refused:
        deciding.definition_for([deciding.Message(day, uuid4(), []) for day in days])
    assert refused.value.code == "situation_choice_invalid"


def test_the_same_message_on_two_days_is_refused() -> None:
    from apps.api.core.errors import ProblemError

    with pytest.raises(ProblemError, match="same message twice"):
        deciding.definition_for([deciding.Message(day, OFFER, []) for day in (3, 7)])


def test_a_trigger_that_says_nothing_of_answers_reads_as_it_did() -> None:
    """FAILS IF: a release before this one could not read a Follow-up saved by it."""
    old = d.dump_trigger(d.CallEndedTrigger(kind="call_ended"))
    assert "answers" not in old and d.load_trigger(old).kind == "call_ended"
    new = d.dump_trigger(d.CallEndedTrigger(kind="call_ended", answers=["undecided"]))
    assert new["answers"] == ["undecided"]
