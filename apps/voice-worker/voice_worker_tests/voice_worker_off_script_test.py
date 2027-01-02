"""Callers who say what no step of the script lists (D-1153), in two kinds of business, through the
whole loop with a scripted model.

What is shown is the loop's half: that an answer to such a line is heard as the model wrote it, and
that a model which hangs up on one is made to think again, once, while a real close is let go at
once. How often the real model gives the good answer is measured, not shown
(`scripts/eval_off_script.py`)."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Any, Literal

import pytest
from whyb_shared.engine import (
    ANYTHING_SAID_RULE,
    WAYS_OUT_RULE,
    AgentConfig,
    compose_engine_prompt,
)

from voice_worker_tests.conftest import Stand, report_of, said_by
from voice_worker_tests.doubles import CallWorld, Reply
from voice_worker_tests.fake_carrier import FakePhone

ON = {"repeats": True, "steps": True, "wording": True, "guesses": True}
ENGLISH: dict[str, Any] = {
    "speech": ON,
    "speaking": {"language": "en-IN"},
    "hearing": {"language": "en-IN"},
}
BYE = Reply(["Thank you for your time. ", "Goodbye."], calls=[("end_call", {})])


@dataclass(frozen=True)
class Business:
    name: str
    direction: Literal["inbound", "outbound"]
    opening: str
    script: str
    caller: str
    step: str


HOMES = Business(
    "Lake View Homes",
    "outbound",
    "Hello, this is Asha from Lake View Homes. Can we talk now?",
    "1. Ask if they still look for a flat.\n2. Ask which day suits a visit.\n"
    "Not interested or wrong number: end the call. A visit is free.",
    "yes go ahead",
    "Are you still looking for a flat?",
)
CLINIC = Business(
    "Sunrise Clinic",
    "inbound",
    "Hello, this is Asha from Sunrise Clinic. How can I help?",
    "1. Ask which day suits them.\n2. Ask the name.\nAnything else: end the call politely.",
    "I want to see the doctor for my son",
    "Which day suits you?",
)

#: What the caller says in place of an answer, and an answer to it.
OFF_SCRIPT = [
    pytest.param(
        HOMES, "is the visit free or not", "The visit is free. Which day suits you?", id="known"
    ),
    pytest.param(
        HOMES,
        "people say your company delays every project",
        "The team will share that. Are you still looking?",
        id="homes-worry",
    ),
    pytest.param(
        HOMES,
        "first tell me who gave you my number",
        "I do not have that detail. We call about new flats.",
        id="suspicion",
    ),
    pytest.param(
        HOMES,
        "you people call every single day it is too much",
        "I can stop these calls for you. Shall I?",
        id="anger",
    ),
    pytest.param(
        CLINIC,
        "somebody told me the doctor there is always in a hurry",
        "You can ask the doctor everything. Which day is better?",
        id="clinic-worry",
    ),
    pytest.param(
        CLINIC,
        "it has not stopped raining in our street since morning",
        "Take care on the road. Which day is easier for you?",
        id="off-topic",
    ),
    pytest.param(
        CLINIC,
        "my son has a cough also my wife wants her report",
        "Let us book your son first. Which day is good?",
        id="several",
    ),
    pytest.param(
        CLINIC,
        "that one only it is there",
        "Did you mean a day this week?",
        id="unclear",
    ),
]


def told(business: Business) -> str:
    return compose_engine_prompt(
        AgentConfig(
            tenant_id="t",
            agent_id="a",
            name="Asha",
            business=business.name,
            direction=business.direction,
            language_primary="en-IN",
            system_prompt=business.script,
            opening_line="",
            call_is_recorded=True,
        )
    )


async def _call(
    stand: Stand, business: Business, *replies: Reply | str, said: str
) -> tuple[FakePhone, CallWorld]:
    key, call = stand.call(
        business.step,
        *replies,
        words=(business.caller, said),
        direction=business.direction,
        first_words=business.opening,
        system_prompt=told(business),
        **ENGLISH,
    )
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.0)
    return phone, call


@pytest.mark.parametrize(("business", "said", "answer"), OFF_SCRIPT[::2])
async def test_what_no_step_lists_is_answered_and_the_call_goes_on(
    stand: Stand, business: Business, said: str, answer: str
) -> None:
    phone, call = await _call(stand, business, answer, said=said)
    assert not phone.closed.is_set()
    await phone.hang_up()
    report = await report_of(call)
    heard = " ".join(said_by(report, "agent"))
    assert heard == f"{business.opening} {business.step} {answer}", "as the model wrote it"
    assert len(call.asked) == 2, "with no second request, so nobody waits longer"
    asked = str(call.asked[1])
    assert "comes first, even as a remark" in asked and "needs words that plainly mean it" in asked


@pytest.mark.parametrize(("business", "said", "answer"), OFF_SCRIPT)
async def test_a_way_out_taken_on_it_is_thought_over(
    stand: Stand, business: Business, said: str, answer: str
) -> None:
    phone, call = await _call(stand, business, BYE, answer, said=said)
    await asyncio.sleep(1.5)
    assert not phone.closed.is_set(), "the line is still theirs"
    await phone.hang_up()
    report = await report_of(call)
    heard = " ".join(said_by(report, "agent"))
    assert heard.endswith(answer) and "Goodbye" not in heard
    assert "answer it as your instructions say" in str(call.asked[2]["contents"][-1])


@pytest.mark.parametrize("business", [HOMES, CLINIC], ids=["homes", "clinic"])
@pytest.mark.parametrize("said", ["not interested", "no thanks bye"])
async def test_a_real_no_is_let_go_at_once(stand: Stand, business: Business, said: str) -> None:
    phone, call = await _call(stand, business, BYE, said=said)
    await asyncio.wait_for(phone.closed.wait(), 5)
    report = await report_of(call)
    assert report["end_reason"] == "agent_finished"
    assert len(call.asked) == 2, "and the model is not asked again"


@pytest.mark.parametrize("begun", ["", "The", "Which day"])
async def test_an_answer_the_knowledge_holds_is_searched_for_first(
    stand: Stand, begun: str
) -> None:
    """FAILS IF: the word or two the model wrote before it looked something up are heard alone
    ("When", three times on two calls of 2 Jan 2027)."""
    lookup = ("search_knowledge", {"question": "consultation fee"})
    key, call = stand.call(
        CLINIC.step,
        Reply([begun] if begun else [], calls=[lookup]),
        "It is five hundred rupees. Which day suits you?",
        words=(CLINIC.caller, "they said there is some fee to see him"),
        direction="inbound",
        first_words=CLINIC.opening,
        system_prompt=told(CLINIC),
        **ENGLISH,
    )
    call.session["tools"] = [
        {
            "name": "search_knowledge",
            "description": "Search.",
            "properties": {"question": {"type": "string", "description": "What to look up"}},
            "required": ["question"],
            "url": f"{stand.doubles}/tools/{key}/search_knowledge",
            "headers": {},
        }
    ]
    call.tool_answers["search_knowledge"] = {"status": "found", "facts": ["Five hundred rupees."]}
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.2)
    assert not phone.closed.is_set()
    await phone.hang_up()
    heard = " ".join(said_by(await report_of(call), "agent"))
    assert not begun or f" {begun} It is" not in heard
    assert "five hundred rupees" in heard and [t[0] for t in call.tools] == ["search_knowledge"]


def test_the_rule_is_said_whatever_the_business_and_the_direction() -> None:
    for business in (HOMES, CLINIC):
        prompt = told(business)
        assert prompt.count(ANYTHING_SAID_RULE) == prompt.count(WAYS_OUT_RULE) == 1
        assert prompt.index(business.script) < prompt.index(ANYTHING_SAID_RULE), "read under it"
