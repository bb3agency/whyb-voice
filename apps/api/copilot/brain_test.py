"""When a question goes to the stronger model, what travels with it, and what stops it (D-1316)."""

from __future__ import annotations

import json
from collections.abc import AsyncIterator, Sequence
from typing import Any
from uuid import UUID

import httpx
import pytest
from whyb_shared.engine import COPILOT_FAST_MODEL_DEFAULT, COPILOT_HARD_MODEL_DEFAULT

from apps.api.agents import assist_leg
from apps.api.copilot import brain, grounding, quality, service
from apps.api.copilot.loop_test import (  # noqa: F401  (`google_only` is a fixture)
    TOOL_CONTEXT,
    _fake_tools,
    _tool_turn,
    google_only,
)
from apps.api.copilot.schemas import CopilotAskIn
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.workers import chat
from apps.workers.extraction import GOOGLE_PROVIDER, TenantModelLeg, assist_capability

USUAL = COPILOT_FAST_MODEL_DEFAULT
HARD = COPILOT_HARD_MODEL_DEFAULT
LEG = TenantModelLeg(
    model=USUAL, provider=GOOGLE_PROVIDER, serves_dashboard=True, account_chose_model=False
)


@pytest.fixture
def priced(google_only: None, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    """Both models may answer, and the day's share is this test's own."""
    monkeypatch.setattr(
        assist_leg,
        "_google_leg",
        lambda model: TenantModelLeg(
            model=model,
            provider=GOOGLE_PROVIDER,
            serves_dashboard=True,
            account_chose_model=False,
        ),
    )

    async def _claim(tenant_id: UUID | None) -> bool:
        return True

    monkeypatch.setattr(brain, "claim", _claim)


def _prose(text: str, *, tokens: int = 10) -> list[chat.StreamEvent]:
    return [
        chat.StreamEvent(text=text),
        chat.StreamEvent(
            outcome=chat.ChatOutcome(
                content=text,
                finish_reason="stop",
                usage=chat.TokenUsage(prompt_tokens=100, output_tokens=tokens),
            )
        ),
    ]


def _models(
    monkeypatch: pytest.MonkeyPatch, turns: Sequence[Any]
) -> list[tuple[str, list[dict[str, Any]], dict[str, Any]]]:
    """Script the turns, noting which model each was asked of and what it was sent."""
    asked: list[tuple[str, list[dict[str, Any]], dict[str, Any]]] = []
    remaining = list(turns)

    def _stream(leg: chat.ChatLeg, messages: Any, **kwargs: Any) -> AsyncIterator[chat.StreamEvent]:
        asked.append((leg.wire_model, [dict(m) for m in messages], kwargs))
        turn = remaining.pop(0)

        async def _iterate() -> AsyncIterator[chat.StreamEvent]:
            if isinstance(turn, Exception):
                raise turn
            for event in turn:
                yield event

        return _iterate()

    monkeypatch.setattr(chat, "stream", _stream)
    return asked


async def _answer(question: str) -> list[service.CopilotEvent]:
    payload = CopilotAskIn.model_validate(
        {
            "screen": {"route": "/c/x/leads", "title": "Leads", "realm": "client"},
            "question": question,
        }
    )
    return [
        event
        async for event in service.run_copilot(payload, tenant_leg=LEG, tool_context=TOOL_CONTEXT)
    ]


def _said(events: Sequence[service.CopilotEvent]) -> str:
    return "".join(event.text for event in events if event.text)


def _spends(events: Sequence[service.CopilotEvent]) -> list[service.CopilotSpend]:
    return [event.spend for event in events if event.spend is not None]


# --- the rule ------------------------------------------------------------------------------


def test_the_reasons_are_counts_a_reader_can_check() -> None:
    settings = get_settings()
    calm = brain.Struggle(reasoning_asked=False, lookups=50)
    assert calm.reason(turns_spent=False) is None
    assert calm.reason(turns_spent=True) == "turns"
    slipping = brain.Struggle(reasoning_asked=False, slips=settings.copilot_hard_after_slips)
    assert slipping.reason(turns_spent=False) == "slips"
    why = brain.Struggle(reasoning_asked=True, lookups=settings.copilot_hard_after_lookups - 1)
    assert why.reason(turns_spent=False) is None
    why.lookups += 1
    assert why.reason(turns_spent=False) == "reasoning"


@pytest.mark.parametrize(
    ("question", "reasoning"),
    [
        ("why did my hot leads drop this week?", True),
        ("compare my two campaigns", True),
        ("ఈ వారం లీడ్స్ ఎందుకు తగ్గాయి?", True),
        ("इस हफ्ते लीड क्यों कम हुए?", True),
        ("leads enduku taggayi?", True),
        ("how many leads today?", False),
        ("ఈ రోజు ఎన్ని కాల్స్ వచ్చాయి?", False),
        ("आज कितने कॉल आए?", False),
    ],
)
def test_a_question_of_reasons_is_known_in_each_language(question: str, reasoning: bool) -> None:
    assert brain.asks_for_reasoning(question) is reasoning


# --- through the loop ----------------------------------------------------------------------


async def test_an_easy_question_never_reaches_the_stronger_model(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked = _models(monkeypatch, [_prose("On the Leads screen.")])
    events = await _answer("where are my leads?")
    assert [model for model, _, _ in asked] == [USUAL]
    assert len(_spends(events)) == 1


async def test_a_figure_wrong_twice_goes_up_once_with_everything_looked_up(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the stronger model has to look the same thing up again, answers under the small
    model's name on the ledger, or is asked a second time."""
    seen = _fake_tools(monkeypatch, {"leads_search": "12 leads"})
    asked = _models(
        monkeypatch,
        [
            _tool_turn(("leads_search", '{"status": "hot"}')),
            _prose("You have 99 leads."),
            _prose("You have 98 leads."),
            _prose("You have 12 leads.", tokens=30),
        ],
    )
    events = await _answer("how many hot leads?")
    assert [model for model, _, _ in asked] == [USUAL, USUAL, USUAL, HARD]
    assert _said(events) == "You have 12 leads."
    assert len(seen) == 1

    up = asked[-1][1]
    assert not any(message.get("tool_calls") or message["role"] == "tool" for message in up)
    assert "12 leads" in up[-1]["content"] and '{"status": "hot"}' in up[-1]["content"]
    assert "98" in up[-1]["content"], "it is told which figure failed"
    assert asked[-1][2]["reasoning_effort"] == "low"

    first, last = _spends(events)
    assert (first.model, first.unused, first.handed_up) == (USUAL, True, True)
    assert (last.model, last.unused, last.handed_up) == (HARD, False, False)
    assert last.usage is not None and last.usage.output_tokens == 30


async def test_a_figure_the_stronger_model_cannot_trace_either_is_marked(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked = _models(monkeypatch, [_prose(f"You have {n} leads.") for n in (99, 98, 97)])
    events = await _answer("how many hot leads?")
    assert [model for model, _, _ in asked] == [USUAL, USUAL, HARD]
    assert _said(events) == "You have 97 leads." + grounding.UNCHECKED_NUMBERS_LINE


async def test_a_why_question_goes_up_once_it_has_really_taken_several_lookups(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _fake_tools(monkeypatch, dict.fromkeys(("calls_recent", "leads_search", "x"), "4 calls"))
    looks = [
        _tool_turn(("calls_recent", "{}"), ("leads_search", "{}")),
        _tool_turn(("x", "{}")),
    ]
    for question, expected in (
        ("why did my leads drop?", [USUAL, USUAL, HARD]),
        ("how many leads and calls?", [USUAL, USUAL, USUAL]),
    ):
        asked = _models(monkeypatch, [*looks, _prose("Fewer calls came.")])
        await _answer(question)
        assert [model for model, _, _ in asked] == expected


async def test_a_question_that_ran_out_of_turns_is_finished_by_the_stronger_model(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(service, "MAX_TURNS", 2)
    _fake_tools(monkeypatch, {"calls_recent": "4 calls", "leads_search": "5 leads"})
    asked = _models(
        monkeypatch,
        [
            _tool_turn(("calls_recent", "{}")),
            _tool_turn(("leads_search", "{}")),
            _prose("Four calls and five leads."),
        ],
    )
    events = await _answer("calls and leads?")
    assert [model for model, _, _ in asked] == [USUAL, USUAL, HARD]
    assert _said(events) == "Four calls and five leads."
    assert not _spends(events)[-1].unused


async def test_calls_the_server_had_to_refuse_twice_send_it_up(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    wrong = _tool_turn(("agents_do", json.dumps({"action": "no_such_thing", "args": {}})))
    asked = _models(monkeypatch, [wrong, wrong, _prose("Which agent do you mean?")])
    events = await _answer("sort my agent out")
    assert [model for model, _, _ in asked] == [USUAL, USUAL, HARD]
    assert "Which agent do you mean?" in _said(events)


async def test_the_usual_model_goes_on_when_the_stronger_one_is_away(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: an outage of the extra model costs the person their answer."""
    monkeypatch.setattr(service, "MAX_TURNS", 1)
    _fake_tools(monkeypatch, {"calls_recent": "4 calls"})
    asked = _models(
        monkeypatch,
        [
            _tool_turn(("calls_recent", "{}")),
            httpx.ConnectError("away"),
            _prose("Four calls."),
        ],
    )
    events = await _answer("calls today?")
    assert [model for model, _, _ in asked] == [USUAL, HARD, USUAL]
    assert "4 calls" in asked[-1][1][-1]["content"]
    assert _said(events) == "Four calls."
    assert _spends(events)[-1].model == USUAL


async def test_past_the_cap_or_without_a_price_the_usual_model_answers(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _none_left(tenant_id: UUID | None) -> bool:
        return False

    wrong = [_prose(f"You have {n} leads.") for n in (99, 98)]
    with monkeypatch.context() as capped:
        capped.setattr(brain, "claim", _none_left)
        asked = _models(capped, list(wrong))
        events = await _answer("how many hot leads?")
    assert [model for model, _, _ in asked] == [USUAL, USUAL]
    assert _said(events).endswith(grounding.UNCHECKED_NUMBERS_LINE)

    async def _never(tenant_id: UUID | None) -> bool:
        raise AssertionError("a model with no attested price took one of the day's share")

    monkeypatch.setattr(assist_leg, "off_call_offerable_models", lambda: frozenset({USUAL}))
    monkeypatch.setattr(service, "exact_google_leg", lambda model: None)
    monkeypatch.setattr(brain, "claim", _never)
    asked = _models(monkeypatch, list(wrong))
    await _answer("how many hot leads?")
    assert [model for model, _, _ in asked] == [USUAL, USUAL]


def test_a_handover_is_not_counted_as_a_fallback() -> None:
    """FAILS IF: the quality page reads every hard question as Pip's model having failed."""
    capability = assist_capability(tenant_leg=LEG)
    capture = quality.AnswerCapture()
    for spend in (
        service.CopilotSpend(usage=None, capability=capability, unused=True, handed_up=True),
        service.CopilotSpend(usage=None, capability=capability),
    ):
        capture.observe(service.CopilotEvent(spend=spend))
    assert not capture.fell_back


async def test_a_background_task_thinks_harder_than_an_answer(
    priced: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked = _models(monkeypatch, [_prose("Nothing to do.")])
    payload = CopilotAskIn.model_validate(
        {
            "screen": {"route": "/c/x/leads", "title": "Background job", "realm": "client"},
            "question": "tidy my leads",
        }
    )
    limits = service.job_limits(uuid7())
    async for _ in service.run_copilot(payload, tenant_leg=LEG, limits=limits):
        pass
    assert asked[0][2]["reasoning_effort"] == "medium"
    assert asked[0][2]["max_tokens"] == service.answer_ceiling("medium")


def test_what_was_done_and_read_travels_with_the_question() -> None:
    """FAILS IF: the stronger model is not told that a change was made, or what the person has
    already read, and so makes it or says it again."""
    call = {"id": "c1", "type": "function", "function": {"name": "leads_do", "arguments": "{}"}}
    work = brain.work_done(
        [
            {"role": "assistant", "content": None, "tool_calls": [call]},
            {"role": "tool", "tool_call_id": "c1", "content": "DONE. The lead is hot now."},
            {"role": "user", "content": "a note of ours"},
        ]
    )
    assert work == ["leads_do {}\nDONE. The lead is hot now."]
    told = brain.handover(work, shown="You have 12 leads. ", note="98 was wrong.")["content"]
    assert "never make it again" in told
    assert "«You have 12 leads.»" in told and told.endswith("98 was wrong.")
    assert told.index(brain.WORK_OPEN) < told.index("DONE. The lead") < told.index(brain.WORK_CLOSE)


# --- the daily share -----------------------------------------------------------------------


async def test_the_share_is_per_account_and_for_everybody(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAILS IF: one account can use the platform's share, a refused claim is counted, or the
    share is granted when it cannot be counted."""
    redis = get_redis()
    marker = uuid7().hex
    monkeypatch.setattr(brain, "_PLATFORM_KEY", "whyb:copilot:hard:{day}:all:" + marker)
    settings = get_settings()
    monkeypatch.setattr(settings, "copilot_hard_daily_account_cap", 2)
    monkeypatch.setattr(settings, "copilot_hard_daily_platform_cap", 3)
    one, other, third = uuid7(), uuid7(), uuid7()
    assert [await brain.claim(one) for _ in range(3)] == [True, True, False]
    assert await brain.claim(other)
    assert not await brain.claim(third), "the platform's share is used"
    assert not await brain.claim(third)
    monkeypatch.setattr(settings, "copilot_hard_daily_platform_cap", 5)
    assert await brain.claim(third), "a refused claim was given back"
    monkeypatch.setattr(settings, "copilot_hard_daily_account_cap", 0)
    assert not await brain.claim(uuid7())
    monkeypatch.setattr(settings, "copilot_hard_daily_account_cap", 2)

    class _Away:
        async def incr(self, key: str) -> int:
            raise ConnectionError("away")

    monkeypatch.setattr(brain, "get_redis", lambda: _Away())
    assert not await brain.claim(uuid7())
    async for key in redis.scan_iter(match=f"whyb:copilot:hard:*{marker}"):
        await redis.delete(key)
