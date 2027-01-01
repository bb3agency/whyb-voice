"""What one person answered a campaign, from the model's reply to the row (D-1413).

No model is asked: each case is a fixed reply over a short call, and what is tested is what our
code makes of it. FAILS IF: a verdict stands on a line that is not there or is the agent's; the
rest of the same reading says otherwise and the verdict still stands; the larger question costs a
call its reading; a call of no campaign is asked; or a "call me later" makes somebody interested.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any

import pytest
from apps.workers import extraction as extraction_module
from apps.workers.extraction import CallSetting, build_response_schema, extract_call
from apps.workers.pipeline import after_call_status
from whyb_shared.call_answer import (
    ANSWER_KEY,
    AnswerBrief,
    CallAnswer,
    answer_section,
    consistent_answer,
    with_answer,
)
from whyb_shared.calling_window import IST
from whyb_shared.extraction import (
    ExtractionSchemaSpec,
    MomentsBrief,
    build_extraction_prompt,
    said_no,
)

SPEC = ExtractionSchemaSpec(version=1, fields=[])
BRIEF = AnswerBrief(
    purpose="our free check-up day",
    goal="they book a slot",
    reasons={"undecided": {"t_must_ask_family": "Must ask family"}},
)
CALLED = datetime(2026, 12, 29, 11, 0, tzinfo=IST)


class _Fixed:
    """A model that always says the same, and keeps how it was asked."""

    model_name = "fixed"
    reads_moments = reads_goal = reads_outcomes = reads_setting = reads_unlisted = True

    def __init__(self, *answers: dict[str, Any] | Exception) -> None:
        self.answers = list(answers)
        self.asked: list[dict[str, Any]] = []

    async def run(
        self, spec: ExtractionSchemaSpec, transcript: str, **context: Any
    ) -> dict[str, Any]:
        self.asked.append(context)
        answer = self.answers.pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer


def _reply(
    group: str,
    *,
    accepts: list[Any] | None = None,
    against: list[Any] | None = None,
    who: str = "the_person",
    why: str = "said so",
    known: str | None = None,
    new: str | None = None,
    again_on: str | None = None,
    **rest: Any,
) -> dict[str, Any]:
    return {
        "summary": "They spoke.",
        "outcome_tag": "answered",
        **rest,
        ANSWER_KEY: {
            "who": who,
            "lines_for": accepts or [],
            "lines_against": against or [],
            "group": group,
            "why": why,
            "known_reason": known,
            "new_reason": new,
            "again_on": again_on,
        },
    }


async def _read(transcript: str, reply: dict[str, Any]) -> CallAnswer:
    """As the pipeline reads it: the request's own checks, then the rest of the reading's."""
    found = await extract_call(
        SPEC,
        transcript,
        extractor=_Fixed(reply),
        moments=MomentsBrief(),
        goal=BRIEF.goal,
        setting=CallSetting(answer=BRIEF, called_at=CALLED),
    )
    answer = consistent_answer(
        found.campaign_answer,
        goal_reached=found.goal_reached,
        refused=said_no(found.refusal_reason),
        plainly_refused=found.refusal_reason == "not_interested",
        callback_requested=found.callback_requested,
    )
    assert answer is not None
    return answer


OFFER = "agent: We have a free check-up day on Sunday. Shall I keep a slot for you?\n"

CASES: dict[str, tuple[str, dict[str, Any], str, str | None]] = {
    "nice, we will see later": (
        OFFER + "caller: Nice, we'll see later.",
        _reply("undecided", against=[2], new="Will decide later"),
        "undecided",
        None,
    ),
    "a soft but real no": (
        OFFER + "caller: It is all right, somebody else can take it, we have no need.",
        _reply("not_interested", against=[2], refusal_reason="not_interested"),
        "not_interested",
        None,
    ),
    "call me later": (
        OFFER + "caller: Call me later.",
        _reply("undecided", against=[2], callback_requested=True),
        "undecided",
        None,
    ),
    "a wrong person": (
        OFFER + "caller: Wrong number, no Ramesh here.",
        _reply("not_interested", against=[2], who="someone_else"),
        "unclear",
        "someone_else",
    ),
    "a relative who likes it": (
        OFFER + "caller: My father is out. Sounds good, he may come.",
        _reply("interested", accepts=[2], who="someone_else"),
        "unclear",
        "someone_else",
    ),
    "asks only who is calling": (
        "agent: Hello, this is the clinic.\ncaller: Who is this?",
        _reply("unclear"),
        "unclear",
        None,
    ),
    "a call that was cut": (
        OFFER + "caller: Yes, tell me, what is",
        _reply("unclear"),
        "unclear",
        None,
    ),
    "yes and then no": (
        OFFER + "caller: Yes.\nagent: Ten on Sunday?\ncaller: No, leave it, I do not want it.",
        _reply("not_interested", accepts=[2], against=[4], refusal_reason="not_interested"),
        "not_interested",
        None,
    ),
    "no and then yes": (
        OFFER + "caller: No.\nagent: It is free of charge.\ncaller: Oh, then book me for ten.",
        _reply("interested", accepts=[4], against=[2], goal_reached="yes", goal_reason="Booked."),
        "interested",
        None,
    ),
    "a bare yes read as interest with nothing under it": (
        "agent: Can you hear me?\ncaller: Haan.",
        _reply("interested"),
        "unclear",
        "no_line",
    ),
    "a line that does not exist": (
        OFFER + "caller: Maybe.",
        _reply("undecided", against=[9]),
        "unclear",
        "no_line",
    ),
    "a line of the agent's": (
        OFFER + "caller: Maybe.",
        _reply("interested", accepts=[1]),
        "unclear",
        "no_line",
    ),
    "interest beside a refusal": (
        OFFER + "caller: Good, but I have one already, no.",
        _reply("interested", accepts=[2], refusal_reason="already_has"),
        "unclear",
        "disagrees",
    ),
    "a no beside a call back asked for": (
        OFFER + "caller: Not now, ring me at five.",
        _reply("not_interested", against=[2], callback_requested=True),
        "unclear",
        "disagrees",
    ),
    "undecided over the price": (
        OFFER + "caller: The fee is a little high, let me think.",
        _reply("undecided", against=[2], refusal_reason="price"),
        "undecided",
        None,
    ),
    "interested with the goal still to come": (
        OFFER + "caller: Yes, send me the address, I will tell you the day.",
        _reply("interested", accepts=[2], goal_reached="no", goal_reason="No slot yet."),
        "interested",
        None,
    ),
}


@pytest.mark.parametrize("case", list(CASES))
async def test_what_the_reply_comes_to(case: str) -> None:
    transcript, reply, group, because = CASES[case]
    answer = await _read(transcript, reply)
    assert (answer.group, answer.because) == (group, because)


async def test_it_keeps_the_lines_the_day_and_a_reason_the_campaign_has() -> None:
    transcript = OFFER + "caller: I must ask my son first.\ncaller: Call after the fourth."
    reply = _reply(
        "undecided",
        against=[2, 3, 2],
        why="  Must ask   her son  ",
        known="t_must_ask_family",
        new="Ignored",
        again_on="2027-01-05",
    )
    answer = await _read(transcript, reply)
    assert answer.lines == [2, 3]
    assert answer.why == "Must ask her son"
    assert (answer.reason_key, answer.reason_name) == ("t_must_ask_family", None)
    assert answer.again_on == "2027-01-05"


async def test_a_reason_of_another_group_and_a_day_gone_by_are_not_taken() -> None:
    reply = _reply(
        "not_interested",
        against=[2],
        known="t_must_ask_family",
        new="Already done",
        again_on="2026-12-01",
    )
    answer = await _read(OFFER + "caller: No, I had it done.", reply)
    assert (answer.reason_key, answer.reason_name) == (None, "Already done")
    assert answer.again_on is None


@pytest.mark.parametrize("raw", [None, "interested", {}, {"group": "keen"}])
async def test_a_reply_without_an_answer_is_a_call_read_without_the_question(raw: Any) -> None:
    found = await extract_call(
        SPEC,
        OFFER + "caller: Yes.",
        extractor=_Fixed({"summary": "x", "outcome_tag": "answered", ANSWER_KEY: raw}),
        moments=MomentsBrief(),
        setting=CallSetting(answer=BRIEF),
    )
    assert found.campaign_answer is None and found.summary == "x"


async def test_a_reading_that_fails_with_the_question_is_asked_once_more() -> None:
    runner = _Fixed(ValueError("cut off"), {"summary": "Read.", "outcome_tag": "answered"})
    found = await extract_call(
        SPEC,
        OFFER + "caller: Yes.",
        extractor=runner,
        moments=MomentsBrief(),
        retry_without_unlisted=True,
        setting=CallSetting(answer=BRIEF),
    )
    assert found.summary == "Read." and found.campaign_answer is None
    assert [asked.get("unlisted", True) for asked in runner.asked] == [True, False]


async def test_the_second_request_leaves_the_question_out(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[tuple[str, dict[str, Any]]] = []

    async def ask(self: Any, prompt: str, schema: dict[str, Any], effort: Any) -> Any:
        sent.append((prompt, schema))
        raise ValueError("no answer")

    monkeypatch.setattr(extraction_module.SarvamExtractor, "_ask", ask)
    await extract_call(
        SPEC,
        OFFER + "caller: Yes.",
        extractor=extraction_module.SarvamExtractor("key"),
        moments=MomentsBrief(),
        retry_without_unlisted=True,
        setting=CallSetting(answer=BRIEF),
    )
    (first, asked), (second, plain) = sent
    assert ANSWER_KEY in first and ANSWER_KEY in asked["required"]
    assert ANSWER_KEY not in second and ANSWER_KEY not in plain["properties"]


def test_only_a_campaigns_call_is_asked_and_in_its_own_words() -> None:
    plain = build_extraction_prompt(SPEC, OFFER, moments=MomentsBrief())
    assert ANSWER_KEY not in plain and answer_section(None) == ""
    asked = build_extraction_prompt(SPEC, OFFER, moments=MomentsBrief(), answer=BRIEF)
    for words in (BRIEF.purpose, BRIEF.goal, "t_must_ask_family = Must ask family"):
        assert words in asked
    schema = with_answer(build_response_schema(SPEC, moments=True), BRIEF)
    answer = schema["properties"][ANSWER_KEY]
    # The evidence is written before what rests on it, and the whole after the goal.
    assert list(answer["properties"])[:4] == ["who", "lines_for", "lines_against", "group"]
    assert list(schema["properties"])[-1] == ANSWER_KEY
    assert answer["properties"]["known_reason"]["enum"] == ["t_must_ask_family", None]
    assert schema["required"] == list(schema["properties"])


def test_call_me_later_makes_nobody_interested() -> None:
    moved = after_call_status(
        outcome="call_back_booked", connected=True, sentiment="neutral", purpose="sales"
    )
    assert moved == "contacted"
    keen = after_call_status(
        outcome="call_back_booked", connected=True, sentiment="positive", purpose="sales"
    )
    assert keen == "interested"
