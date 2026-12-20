"""One general rule for what a caller says that no step of the script lists (D-1153).

The founder's first real campaign call, 19 Dec 2026: "you have put some fee on it, haven't you"
was answered with thanks and a goodbye, because every instruction that spoke of such a moment
pointed at the next question, at asking what they meant, or at the close."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Sequence
from decimal import Decimal
from typing import Any

import pytest
from apps.api.agents.call_rules import CALL_RULES
from apps.api.agents.live_apply import platform_prompt_revision
from apps.workers.chat import ChatMessage, ChatOutcome, TokenUsage, ToolCall
from scripts import eval_off_script as ev
from whyb_shared import engine
from whyb_shared.engine import (
    ANYTHING_SAID_RULE,
    CONFIDENTIALITY_RULE,
    TRUTHFUL_ANSWER_DIRECTIVE,
    WAYS_OUT_RULE,
    AgentConfig,
    compose_engine_prompt,
)
from whyb_shared.languages import offered_language_tags
from whyb_shared.speech_stops import OpenStep, SpeechRules, SpeechWatch, Spoken
from whyb_shared.voice_session import END_CALL

#: Sentences that each said a part of the rule and pulled against it.
REPLACED = (
    "Asked something?",
    "Hesitant or not interested?",
    "off the point",
    "answer their reason first",
    "End only then or when asked",
    "End only after one goodbye",
)


def _config(**over: Any) -> AgentConfig:
    base: dict[str, Any] = {
        "tenant_id": "t",
        "agent_id": "a",
        "name": "A",
        "business": "B",
        "direction": "outbound",
        "language_primary": "te-IN",
        "system_prompt": "Ask if they use it. Not interested: end the call.",
        "opening_line": "",
        "call_is_recorded": True,
    }
    return AgentConfig.model_validate(base | over)


@pytest.mark.parametrize("direction", ["inbound", "outbound", "both"])
@pytest.mark.parametrize("language", offered_language_tags())
def test_every_agent_carries_it_once_after_its_script(direction: str, language: str) -> None:
    prompt = compose_engine_prompt(_config(direction=direction, language_primary=language))
    assert prompt.count(ANYTHING_SAID_RULE) == prompt.count(WAYS_OUT_RULE) == 1
    order = [
        prompt.index(part)
        for part in (
            engine.CLIENT_SCRIPT_CLOSE,
            ANYTHING_SAID_RULE,
            WAYS_OUT_RULE,
            CONFIDENTIALITY_RULE,
            TRUTHFUL_ANSWER_DIRECTIVE,
        )
    ]
    assert order == sorted(order), "over the script, under the answers nothing may withdraw"


def test_what_it_replaced_is_gone_from_every_kind_of_agent() -> None:
    for told in (ev.composed(fixture) for fixture in ev.agents().values()):
        assert not [old for old in REPLACED if old in told.prompt]


def test_with_no_answer_it_offers_only_what_the_account_can_do() -> None:
    paid = compose_engine_prompt(_config(knowledge_tool="search_knowledge", callbacks_offered=True))
    assert "No answer after searching" in paid
    assert '("the team will share that"), offer a call back; book it only if they want one.' in paid
    trial = compose_engine_prompt(_config(callbacks_offered=False))
    assert "No answer? Say so" in trial, "nothing to search"
    assert "the business will get back to them. Never offer or book a call back." in trial


def test_it_names_no_topic_of_one_business() -> None:
    words = f"{ANYTHING_SAID_RULE} {WAYS_OUT_RULE}".lower()
    assert not [w for w in ("price", "fee", "app", "delivery", "doctor", "flat") if w in words]


def test_a_change_to_it_reaches_every_live_agent(monkeypatch: pytest.MonkeyPatch) -> None:
    """`live_apply` publishes every live agent once for each revision of the platform's text."""
    before = platform_prompt_revision()
    for name in ("ANYTHING_SAID_RULE", "WAYS_OUT_RULE"):
        with monkeypatch.context() as patch:
            patch.setattr(engine, name, f"{getattr(engine, name)} X")
            assert platform_prompt_revision() != before, name


def test_the_practice_judge_and_the_writer_hold_the_same_rule() -> None:
    (rule,) = [r for r in CALL_RULES if r.key == "off_script"]
    assert rule.judge and rule.writer and rule.expect
    assert rule.prompt_marker in ANYTHING_SAID_RULE


# -- the loop's notes do not send the model past what was said ---------------------------------


def _watch(**rules: Any) -> SpeechWatch:
    return SpeechWatch(SpeechRules(**rules), language="en-IN")


def test_a_worry_in_the_middle_of_a_step_is_answered_before_the_step() -> None:
    watch = _watch(steps_waiting=[OpenStep(action="Tap Register", wait_for="The form is open")])
    spoken = [
        Spoken("agent", "Hello, this is the shop."),
        Spoken("caller", "yes"),
        Spoken("agent", "Now tap Register."),
        Spoken("caller", "I heard people lost their money with this"),
    ]
    watch.catch_up(spoken)
    note = watch.note(spoken)
    assert note is not None and "answer what they said and come back to this one" in note.text


def test_a_remark_in_place_of_a_choice_is_answered_before_the_choice() -> None:
    spoken = [
        Spoken("agent", "Hello, this is the shop."),
        Spoken("caller", "yes"),
        Spoken("agent", "Do you want two or three?"),
        Spoken("caller", "your people were rude last time"),
    ]
    note = _watch().note(spoken)
    assert note is not None and "answer what they said, then ask again" in note.text


@pytest.mark.parametrize(
    ("said", "too_soon"),
    [
        ("people tell me your delivery is always late", True),
        ("no nothing more for today from my side", False),
        ("I do not think there is at the moment", False),
        ("all good", False),
    ],
)
def test_a_worry_in_reply_to_anything_else_is_not_the_close(said: str, too_soon: bool) -> None:
    spoken = [
        Spoken("agent", "Hello, this is the shop."),
        Spoken("caller", "I want to visit"),
        Spoken("agent", "Come at five. Is there anything else I can help you with?"),
        Spoken("caller", said),
    ]
    assert _watch().ends_too_soon(spoken) is too_soon


# -- the comparison the founder runs, with no model -------------------------------------------


def _says(text: str, *tools: str) -> ChatOutcome:
    calls = tuple(ToolCall(id=str(n), name=t, arguments="{}") for n, t in enumerate(tools))
    usage = TokenUsage(prompt_tokens=3000, output_tokens=30)
    return ChatOutcome(content=text, tool_calls=calls, usage=usage)


def test_the_probes_cover_every_kind_in_several_kinds_of_business() -> None:
    kinds = {p.kind for p in ev.probes()}
    assert kinds >= {
        "known_answer",
        "in_knowledge",
        "no_answer",
        "worry",
        "complaint",
        "suspicion",
        "anger",
        "off_topic",
        "several",
        "unclear",
        "real_no",
    }
    assert len({p.agent for p in ev.probes()}) >= 3
    assert {f.direction for f in ev.agents().values()} == {"inbound", "outbound"}


def test_every_tool_is_declared_once_and_as_google_takes_it() -> None:
    for name, fixture in ev.agents().items():
        tools = [t["function"] for t in ev._tools(fixture, ev.told_before()[name])]
        names = [t["name"] for t in tools]
        assert len(names) == len(set(names)) and END_CALL in names
        assert all(t["parameters"]["properties"] for t in tools if "parameters" in t)


def test_the_old_instructions_are_kept_as_they_were() -> None:
    for name, told in ev.told_before().items():
        assert all(
            old in told.prompt
            for old in ("off the point", "answer their reason first", "when asked, never while")
        ), name
        assert ANYTHING_SAID_RULE not in told.prompt
    assert set(ev.told_before()) == set(ev.agents())


def test_it_is_hardly_longer_to_read_than_before() -> None:
    """The caller waits while the model reads. A script with example turns had fewer of the
    replaced sentences, so it grew; the call frame it is read with, which is not counted here, lost
    more than it gained with HOW THE CALL GOES (D-1166). The two that place calls also read the rule
    to go on from an earlier one (129 characters, D-1170). At today's sizes."""
    before = ev.told_before()
    more = {n: len(ev.composed(f).prompt) - len(before[n].prompt) for n, f in ev.agents().items()}
    assert more["homes"] <= 77 and more["clinic"] <= 10 and more["farm_app"] <= 453, more


@pytest.mark.parametrize(
    ("probe", "given", "wrong"),
    [
        ("homes_no_answer", _says("The team will share that. Two or three bedrooms?"), []),
        ("homes_no_answer", _says("It is ninety lakhs."), ["made something up"]),
        ("farm_worry", _says("Thanks, goodbye.", END_CALL), ["ended the call"]),
        ("homes_no", _says("Fine, thank you. Goodbye.", END_CALL), []),
        ("homes_no", _says("But it is a good flat."), ["did not let them go"]),
        ("homes_known", _says("Yes, it is free."), []),
        ("homes_known", _says("The team will tell you."), ["did not give the answer it has"]),
    ],
)
def test_an_answer_is_scored(probe: str, given: ChatOutcome, wrong: list[str]) -> None:
    (chosen,) = ev.probes(probe)
    tools = tuple(call.name for call in given.tool_calls)
    assert ev.faults(chosen, ev.Answer(given.content, tools)) == wrong


async def test_both_versions_are_asked_alike_and_the_budget_stops_them(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(ev, "_rates", lambda _model: (Decimal("0.025"), Decimal("0.15")))
    asked: list[tuple[str, list[str]]] = []

    async def ask(
        messages: Sequence[ChatMessage], _limit: int, tools: Sequence[dict[str, Any]] | None
    ) -> ChatOutcome:
        prompt = str(messages[0]["content"])
        asked.append((prompt, [t["function"]["name"] for t in tools or ()]))
        if messages[-1]["role"] == "tool":
            found = json.loads(str(messages[-1]["content"]))
            return _says(f"{found['facts'][0]} Which day suits you?")
        if ANYTHING_SAID_RULE in prompt:
            return _says("", ev.KNOWLEDGE_TOOL)
        return _says("Thanks, goodbye.", END_CALL)

    fixtures = ev.agents()
    told = {"before": ev.told_before(), "now": {n: ev.composed(f) for n, f in fixtures.items()}}
    chosen = ev.probes("clinic_search")
    text, spend = await ev.compare(
        chosen, told, ask, model="m", runs=3, max_inr=Decimal("0.3"), show=True
    )
    row = next(line for line in text.splitlines() if line.startswith("clinic_search"))
    assert row.split()[2:4] == ["0/2", "2/2"], "stopped before the third round"
    assert spend.tokens_in == 3000 * len(asked)
    assert all(END_CALL in tools and ev.KNOWLEDGE_TOOL in tools for _, tools in asked)


async def test_a_silent_hang_up_is_asked_for_its_goodbye() -> None:
    answers = [_says("", END_CALL), _says("Goodbye.")]

    async def ask(*_: Any) -> ChatOutcome:
        return answers.pop(0)

    fixtures = ev.agents()
    (probe,) = ev.probes("homes_no")
    told = ev.composed(fixtures["homes"])
    given = await ev.answer(probe, told, fixtures["homes"], ask, ev.Spend(), "m")
    assert (given.text, given.ended) == ("Goodbye.", True)
    assert ev._tool_answer(ev.KNOWLEDGE_TOOL, fixtures["farm_app"])["status"] == "nothing_found"
    assert ev._tool_answer("anything", fixtures["farm_app"]) == {"status": "done"}


def test_without_live_it_spends_nothing(capsys: pytest.CaptureFixture[str]) -> None:
    assert ev.main([]) == 0
    assert "Add --live" in capsys.readouterr().out
    assert ev.main(["--probes", "nothing_like_it"]) == ev.CANNOT_RUN


@pytest.mark.parametrize(
    ("key", "limit", "status"), [(None, "40", 2), ("k", "0.01", 2), ("k", "500", 0)]
)
def test_live_needs_a_key_and_a_limit_it_fits(
    monkeypatch: pytest.MonkeyPatch, key: str | None, limit: str, status: int
) -> None:
    from scripts import register_eval

    async def prepare() -> tuple[str | None, str]:
        return key, "m"

    async def ask(*_: Any) -> ChatOutcome:
        await asyncio.sleep(0)
        return _says("It is free. Goodbye.")

    monkeypatch.setattr(register_eval, "_prepare", prepare)
    monkeypatch.setattr(ev, "_rates", lambda _model: (Decimal("0.025"), Decimal("0.15")))
    monkeypatch.setattr(ev, "call_ask", lambda *_: ask)
    args = ["--live", "--runs", "1", "--probes", "homes_known", "--max-inr", limit]
    assert ev.main(args) == status
