"""What a caller told us is not lost on the way to the page (two test calls of 2 Jan 2027: six
details thrown out for naming the agent's question, and a budget given as a range refused)."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

import pytest
from apps.api.crm.captured import _said
from apps.workers.extraction import extract_call
from whyb_shared.extraction import (
    ExtractionField,
    ExtractionSchemaSpec,
    MomentsBrief,
    answered_lines,
    several_numbers,
    validate_extraction,
)
from whyb_shared.lead_fields import with_core

WHEN = ExtractionField(key="timeline", label="When they want it", type="text")
WHY = ExtractionField(key="purpose", label="What it is for", type="text")
BUDGET = ExtractionField(key="budget", label="Budget (lakhs)", type="number")
SPEC = ExtractionSchemaSpec(fields=[WHEN, WHY, BUDGET])

CALL = (
    "agent: Is it to live in, or to invest?\n"
    "caller: To live in.\n"
    "agent: When are you planning to buy?\n"
    "caller: In two or three months.\n"
    "agent: What is your budget?\n"
    "caller: One or one point five crore.\n"
    "agent: Our team will call you. Shall I send the address?\n"
    "caller: What did you say?\n"
)


class _Answers:
    """A runner that gives these answers, one a reading, and keeps what it was asked."""

    model_name = "stand-in"
    reads_moments = True
    reads_unlisted = True
    reads_goal = True
    reads_setting = True
    last_usage = None

    def __init__(self, *raws: dict[str, Any] | Exception) -> None:
        self._raws = list(raws)
        self.asked: list[dict[str, Any]] = []

    async def run(
        self, spec: ExtractionSchemaSpec, transcript: str, **asked: Any
    ) -> dict[str, Any]:
        self.asked.append(asked)
        return {"summary": "They want a home.", "outcome_tag": "answered", **self._next()}

    async def answer(self, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
        self.asked.append({"prompt": prompt, "schema": schema})
        return self._next() if self._raws else {"details": []}

    def _next(self) -> dict[str, Any]:
        raw = self._raws.pop(0)
        if isinstance(raw, Exception):
            raise raw
        return raw


def _told(*entries: tuple[str, int, str]) -> dict[str, Any]:
    return {"details": [{"key": k, "line": n, "value": v} for k, n, v in entries]}


def _raw(lines: Sequence[int] | None, **values: Any) -> dict[str, Any]:
    return {**values, "evidence": {key: list(lines or []) for key in values}}


async def test_naming_the_question_names_the_answer_under_it() -> None:
    """FAILS IF: a detail the caller gave is lost because the reading named the line that asked."""
    raw = {
        "timeline": "two or three months",
        "purpose": "to live in",
        "evidence": {"timeline": [3], "purpose": [1]},
    }
    read = await extract_call(SPEC, CALL, extractor=_Answers(raw), moments=MomentsBrief())
    assert read.data == {"timeline": "two or three months", "purpose": "to live in"}


async def test_a_question_whose_answer_is_another_details_proves_nothing() -> None:
    """FAILS IF: a value nobody said comes in by naming a question that was about something else."""
    raw = {
        "timeline": "two or three months",
        "purpose": "investment",
        "evidence": {"timeline": [4], "purpose": [3]},
    }
    read = await extract_call(SPEC, CALL, extractor=_Answers(raw), moments=MomentsBrief())
    assert read.data == {"timeline": "two or three months"}
    both = {**raw, "evidence": {"timeline": [3], "purpose": [3]}}
    runner = _Answers(both, both)
    read = await extract_call(SPEC, CALL, extractor=runner, moments=MomentsBrief())
    assert read.data == {}


def test_a_question_with_no_answer_under_it_still_proves_nothing() -> None:
    """FAILS IF: an agent's line counts although they asked back, said nothing, or it asked
    nothing."""
    assert answered_lines(CALL) == {1, 3, 5}
    assert answered_lines("agent: Is it for you?\ncaller: .\n") == frozenset()
    assert answered_lines("agent: It is near the lake.\ncaller: Okay.\n") == frozenset()
    assert answered_lines("agent: Is it for you?\n") == frozenset()


@pytest.mark.parametrize(
    ("reply", "answers"),
    [
        ("ఉండడానికి, ఇది correct గా ఏ area లో వస్తుందండి, ఎక్కడ ఉంటుంది?", True),
        ("To live in. Where is it?", True),
        ("रहने के लिए, ये कहाँ है?", True),
        ("ఎక్కడ ఉంటుంది, ఏ area?", False),
        ("Okay, where is it?", False),
        ("Sorry, what did you say?", False),
        ("What is the price?", False),
    ],
)
def test_an_answer_with_a_question_behind_it_is_an_answer(reply: str, answers: bool) -> None:
    """FAILS IF: what a caller told us is lost because they asked something in the same breath."""
    call = f"agent: Is it to live in, or to invest?\ncaller: {reply}\n"
    assert answered_lines(call) == ({1} if answers else frozenset())


async def test_details_the_first_reading_left_out_are_asked_for_alone() -> None:
    """FAILS IF: a call with a right summary and no detail keeps none (three calls of 2 Jan 2027),
    the second request carries the first one's judgements, or the first summary is lost."""
    runner = _Answers(
        _raw(None),
        _told(
            ("purpose", 2, "to live in"),
            ("timeline", 4, "two or three months"),
            ("budget", 6, "1 to 1.5 crore"),
        ),
    )
    read = await extract_call(
        SPEC, CALL, extractor=runner, moments=MomentsBrief(), goal="Agree a visit."
    )
    assert read.data == {"purpose": "to live in", "timeline": "two or three months"}
    assert read.unlisted == {"budget": "1 to 1.5 crore"}
    assert read.summary == "They want a home." and read.valid
    asked = runner.asked[1]["prompt"]
    assert "[4] caller: In two or three months." in asked and "Agree a visit" not in asked


async def test_one_thing_said_is_one_detail() -> None:
    """FAILS IF: when they will buy is filed as when to ring them too."""
    spec = ExtractionSchemaSpec(fields=with_core([WHEN, WHY]))
    runner = _Answers(
        _raw(None),
        _told(("timeline", 4, "two or three months"), ("preferred_time", 4, "two or three months")),
    )
    read = await extract_call(spec, CALL, extractor=runner, moments=MomentsBrief())
    assert read.data == {"timeline": "two or three months"}


async def test_a_choice_is_asked_for_by_what_it_means() -> None:
    choice = ExtractionField(
        key="use", label="Use", type="enum", enum_values=["Self-use", "Investment"]
    )
    runner = _Answers(_raw(None), _told(("use", 2, "Self-use")))
    spec = ExtractionSchemaSpec(fields=[choice, WHEN])
    read = await extract_call(spec, CALL, extractor=runner, moments=MomentsBrief())
    assert read.data == {"use": "Self-use"}
    assert "means what they said: Self-use, Investment" in runner.asked[1]["prompt"]


VISIT = ExtractionField(key="visit", label="Visit timing", type="text")
BUYING = ExtractionField(key="buying", label="Timeline to buy", type="text")
VISIT_CALL = (
    "agent: మీరు ఎప్పుడు buy చేయాలనుకుంటున్నారు?\n"
    "caller: {buying}\n"
    "agent: సైట్ విజిట్ కి ఏ రోజు వస్తారు అండి?\n"
    "caller: రేపు afternoon two కి వస్తాను.\n"
)


@pytest.mark.parametrize("second", [False, True])
async def test_the_day_of_a_visit_is_not_when_they_will_buy(second: bool) -> None:
    """FAILS IF: "tomorrow", said of the visit, is filed as their time to buy too (6:43 pm)."""
    spec = ExtractionSchemaSpec(fields=[BUYING, VISIT])
    both = {"visit": "రేపు afternoon two", "buying": "రేపు"}
    answers = (
        (_raw(None), _told(*((key, 4, value) for key, value in both.items())))
        if second
        else (_raw([4], **both),)
    )
    call = VISIT_CALL.format(buying="ఇంకా చూడలేదు.")
    read = await extract_call(
        spec, call, extractor=_Answers(*answers), moments=MomentsBrief(), languages=["te-IN"]
    )
    assert read.data == {"visit": "రేపు afternoon two"}


async def test_two_details_each_given_on_its_own_line_both_stand() -> None:
    spec = ExtractionSchemaSpec(fields=[BUYING, VISIT])
    call = VISIT_CALL.format(buying="రేపు.")
    raw = {"visit": "రేపు", "buying": "రేపు", "evidence": {"visit": [4], "buying": [2]}}
    read = await extract_call(spec, call, extractor=_Answers(raw), moments=MomentsBrief())
    assert read.data == {"visit": "రేపు", "buying": "రేపు"}


async def test_a_line_that_names_neither_keeps_both() -> None:
    """FAILS IF: a detail is dropped on a guess."""
    call = "agent: When?\ncaller: Tomorrow at two.\n"
    raw = _raw([2], visit="tomorrow", buying="tomorrow")
    spec = ExtractionSchemaSpec(fields=[BUYING, VISIT])
    read = await extract_call(spec, call, extractor=_Answers(raw), moments=MomentsBrief())
    assert read.data == {"visit": "tomorrow", "buying": "tomorrow"}


async def test_the_second_reading_adds_and_never_replaces() -> None:
    first = {"timeline": "two or three months", "evidence": {"timeline": [4]}}
    runner = _Answers(first, _told(("timeline", 2, "now"), ("purpose", 2, "to live in")))
    read = await extract_call(SPEC, CALL, extractor=runner, moments=MomentsBrief())
    assert read.data == {"timeline": "two or three months", "purpose": "to live in"}


async def test_what_the_second_reading_cannot_show_is_not_taken_either() -> None:
    """FAILS IF: asking again lets in a detail no line of the caller's holds."""
    runner = _Answers(_raw(None), _told(("purpose", 7, "investment"), ("timeline", 99, "soon")))
    read = await extract_call(SPEC, CALL, extractor=runner, moments=MomentsBrief())
    assert read.data == {} and len(runner.asked) == 2


async def test_a_second_reading_that_fails_costs_nothing() -> None:
    runner = _Answers(_raw(None), ValueError("no answer"))
    read = await extract_call(SPEC, CALL, extractor=runner, moments=MomentsBrief())
    assert read.data == {} and read.valid and read.summary == "They want a home."


FULL = {
    "purpose": "to live in",
    "timeline": "two or three months",
    "budget": 100,
    "evidence": {"purpose": [2], "timeline": [4], "budget": [6]},
}


@pytest.mark.parametrize(
    ("call", "raw"),
    [("agent: Is now a good time?\ncaller: No, not interested.\n", _raw(None)), (CALL, FULL)],
)
async def test_a_call_that_told_nothing_or_was_read_whole_is_not_read_twice(
    call: str, raw: dict[str, Any]
) -> None:
    """FAILS IF: every short or well-read call buys a second reading."""
    runner = _Answers(raw)
    await extract_call(SPEC, call, extractor=runner, moments=MomentsBrief())
    assert len(runner.asked) == 1


async def test_a_range_in_a_number_detail_is_shown_in_their_words() -> None:
    """FAILS IF: "1 to 1.5 crore" reads as a budget nobody gave."""
    runner = _Answers(_raw([6], budget="1 to 1.5 crore"))
    read = await extract_call(SPEC, CALL, extractor=runner, moments=MomentsBrief())
    assert "budget" not in read.data
    assert read.unlisted == {"budget": "1 to 1.5 crore"}
    assert _said(BUDGET, read.data, read.unlisted) == "1 to 1.5 crore"


@pytest.mark.parametrize("answer", ["not sure", "98480 12345 and 5", "unknown", 3, None])
def test_only_words_with_a_figure_that_are_no_phone_number_are_kept(answer: Any) -> None:
    raw = {"budget": answer}
    assert several_numbers(SPEC, raw, validate_extraction(SPEC, raw).errors) == {}
