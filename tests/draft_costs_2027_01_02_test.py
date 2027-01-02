"""A script draft pays once for what it sends many times, and throws nothing it paid for away.

Production, 45 days to 2 Jan 2027: 83 answers paid for and not used, and runs with a rehearsal in
them at four times the price of the others. Google is a stand-in here, answering by the shapes of
its own pages; no request leaves the machine.

FAILS IF: a rehearsed turn sends the instructions again once Google holds them, or is lost when it
will not; what is held is not taken away, or is counted at the wrong price; or the good part of a
cut or refused answer is thrown away.
"""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from apps.api.agents.script_plan import PlanStep, ScriptPlan
from apps.workers import script_assist, script_sim_gate
from apps.workers.call_sim.loop import CallLoop, Spend
from apps.workers.call_sim.personas import Persona
from apps.workers.chat import TokenUsage
from apps.workers.draft_judge import JudgeAsk, Shown, judged
from apps.workers.extraction import GOOGLE_PROVIDER, AssistCapability, TenantModelLeg
from apps.workers.goal_reading import Part
from apps.workers.script_assist import (
    ScriptBrief,
    UnusableAnswerError,
    _RawJson,
    ask_json,
    before_the_cut,
)
from apps.workers.step_writer import StepAsk, parsed_frame, parsed_step, write_step
from apps.workers.stored_prompts import KEEPING_IN_READINGS, KEPT_FOR_S, StoredPrompts

pytestmark = pytest.mark.anyio

TOOLS = [{"type": "function", "function": {"name": "end_call", "description": "Hang up."}}]
SAYS = [{"role": "system", "content": "You are Asha."}, {"role": "user", "content": "Hello?"}]
HELD = 6_000


class _Google:
    """Google's native address: keeps what it is given, and answers a request that names it or is
    sent whole. `refuses` is the status it gives in place of keeping, `lost` of a named request."""

    def __init__(self, *, refuses: int = 0, lost: int = 0, calls: bool = False) -> None:
        self.refuses, self.lost, self.calls = refuses, lost, calls
        self.made: list[dict[str, Any]] = []
        self.asked: list[dict[str, Any]] = []
        self.gone: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.headers["x-goog-api-key"] == "k"
        if request.method == "DELETE":
            self.gone.append(request.url.path.partition("v1beta/")[2])
            return httpx.Response(200, json={})
        body = json.loads(request.content)
        if request.url.path.endswith("/cachedContents"):
            self.made.append(body)
            if self.refuses:
                return httpx.Response(self.refuses, json={})
            name = f"cachedContents/{len(self.made)}"
            return httpx.Response(
                200, json={"name": name, "usageMetadata": {"totalTokenCount": HELD}}
            )
        self.asked.append(body)
        if "cachedContent" in body and self.lost:
            return httpx.Response(self.lost, json={})
        named = HELD if "cachedContent" in body else 0
        part: dict[str, Any] = {"text": "Which day?"}
        if self.calls and len(self.asked) == 1:
            part = {"functionCall": {"name": "end_call", "args": {}}, "thoughtSignature": "sig"}
        frame = {
            "candidates": [{"content": {"parts": [part]}, "finishReason": "STOP"}],
            "usageMetadata": {
                "promptTokenCount": HELD + 40,
                "cachedContentTokenCount": named,
                "candidatesTokenCount": 9,
            },
        }
        return httpx.Response(200, text=f"data: {json.dumps(frame)}\n\n")


def _stored(google: _Google) -> tuple[StoredPrompts, Spend]:
    spend = Spend()
    client = httpx.AsyncClient(transport=httpx.MockTransport(google))
    return StoredPrompts("k", "gemini-3.1-flash-lite", spend, temperature=0.3, client=client), spend


# --- the instructions, once -------------------------------------------------------------------


async def test_five_callers_send_the_instructions_once() -> None:
    google = _Google()
    stored, spend = _stored(google)
    said = await asyncio.gather(*(stored.ask(SAYS, 80, TOOLS) for _ in range(5)))
    assert [o.content for o in said] == ["Which day?"] * 5
    [kept] = google.made
    assert kept["model"] == "models/gemini-3.1-flash-lite" and kept["ttl"] == f"{KEPT_FOR_S}s"
    assert "You are Asha." in json.dumps(kept["systemInstruction"]) and kept["tools"]
    for body in google.asked:
        assert body["cachedContent"] == "cachedContents/1"
        assert not {"systemInstruction", "tools", "toolConfig"} & body.keys()
        assert body["contents"] == [{"role": "user", "parts": [{"text": "Hello?"}]}]
    # Read once in full, kept for two minutes, and counted as the tokens that would buy.
    keeping = round(HELD * KEPT_FOR_S / 3600 * KEEPING_IN_READINGS)
    assert spend.by_model["gemini-3.1-flash-lite"] == [HELD + keeping, 0]
    await stored.close()
    assert google.gone == ["cachedContents/1"]
    await stored.close()
    assert len(google.gone) == 1


@pytest.mark.parametrize(
    "fails", [{"refuses": 400}, {"refuses": 503}, {"lost": 404}, {"lost": 400}]
)
async def test_a_rehearsal_goes_on_whole_when_google_keeps_nothing(fails: dict[str, int]) -> None:
    google = _Google(**fails)
    stored, spend = _stored(google)
    for _ in range(3):
        assert (await stored.ask(SAYS, 80, TOOLS)).content == "Which day?"
    assert len(google.made) == 1, "asked once, and not on every turn"
    whole = [b for b in google.asked if "cachedContent" not in b]
    assert len(whole) == 3 and all(b["systemInstruction"] and b["tools"] for b in whole)
    assert bool(spend.by_model) is ("lost" in fails)


async def test_another_draft_is_kept_apart() -> None:
    google = _Google()
    stored, _spend = _stored(google)
    other = [{"role": "system", "content": "You are Ravi."}, SAYS[1]]
    await stored.ask(SAYS, 80, TOOLS)
    await stored.ask(other, 80, TOOLS)
    assert [b["cachedContent"] for b in google.asked] == ["cachedContents/1", "cachedContents/2"]
    await stored.close()
    assert len(google.gone) == 2


async def test_asked_again_for_words_alone_it_names_what_is_kept() -> None:
    google = _Google()
    stored, _spend = _stored(google)
    await stored.ask(SAYS, 80, None)
    assert google.made == [] and google.asked[0]["systemInstruction"]
    await stored.ask(SAYS, 80, TOOLS)
    assert (await stored.ask(SAYS, 80, None)).content == "Which day?"
    assert google.asked[-1]["cachedContent"] == "cachedContents/1" and len(google.made) == 1


async def test_a_tool_used_where_words_were_asked_for_is_asked_again_whole() -> None:
    google = _Google(calls=True)
    stored, spend = _stored(google)
    stored._kept[("You are Asha.", "x")] = ("cachedContents/9", float("inf"))
    assert (await stored.ask(SAYS, 80, None)).content == "Which day?"
    assert [("cachedContent" in b) for b in google.asked] == [True, False]
    assert spend.by_model["gemini-3.1-flash-lite"][0] == HELD + 40, "both are paid for"


async def test_what_google_says_it_read_before_is_metered_as_that(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    google = _Google()
    stored, spend = _stored(google)
    spend.add("m", (await stored.ask(SAYS, 80, TOOLS)).usage)
    spend.add("m", (await stored.ask(SAYS, 80, TOOLS)).usage)
    spend.add("silent", TokenUsage(100, 5))
    rows: list[tuple[str, TokenUsage]] = []

    async def metered(_session: Any, *, result: Any, model: str, **_kw: Any) -> None:
        rows.append((model, result.usage))

    async def none(*_a: Any) -> None:
        return None

    monkeypatch.setattr(script_sim_gate.crm_assist, "meter_assist", metered)
    monkeypatch.setattr("apps.workers.script_writer.meter", none)
    able = AssistCapability(available=True, provider=GOOGLE_PROVIDER)
    await script_sim_gate._meter(SimpleNamespace(), SimpleNamespace(), spend, [], able)  # type: ignore[arg-type]
    usage = dict(rows)
    assert usage["m"].prompt_tokens == 2 * (HELD + 40) and usage["m"].cached_tokens_in == 2 * HELD
    assert usage["silent"].cached_tokens_in is None, "not said is not none"


async def test_a_tool_the_agent_called_goes_back_as_google_signed_it() -> None:
    google = _Google(calls=True)
    stored, spend = _stored(google)
    agent = SimpleNamespace(
        system="You are Asha.",
        language="en-IN",
        direction="outbound",
        first_words="Hello, can we talk?",
        max_tokens=80,
        tools=tuple(TOOLS),
        facts=(),
    )
    loop = CallLoop(agent, stored.ask, spend, "m", picked_up="Hello.")  # type: ignore[arg-type]
    await loop.answer("Yes, tell me.")
    signed = [
        part
        for body in google.asked[1:]
        for turn in body["contents"]
        for part in turn["parts"]
        if "functionCall" in part
    ]
    assert signed and all(part["thoughtSignature"] == "sig" for part in signed)


async def test_a_caller_says_no_more_than_they_are_there_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    given: list[int] = []

    async def counted(_persona: Persona, _agent: Any, **kw: Any) -> str:
        given.append(kw["max_turns"])
        return "x"

    monkeypatch.setattr("apps.workers.call_sim.simulate.simulate", counted)
    people = [Persona("a", "A", "a"), Persona("b", "B", "b", lines_most=3)]
    nothing: Any = None
    await script_sim_gate._tried(nothing, people, nothing, nothing, Spend(), "m", 8)
    assert given == [8, 3]


# --- nothing paid for is thrown away ----------------------------------------------------------


@pytest.mark.parametrize(
    ("cut", "kept"),
    [
        ('{"a": [{"b": 1}, {"b": 2}, {"b": "un', {"a": [{"b": 1}, {"b": 2}]}),
        ('{"a": "x", "c": {"d": "y", "e": "z', {"a": "x", "c": {"d": "y"}}),
        ('{"a": "with \\" and } and , in it", "b": "c', {"a": 'with " and } and , in it'}),
        ('Here: {"a": [1, 2], "b": ', {"a": [1, 2]}),
        ('{"a": "never end', None),
        ("no object at all", None),
    ],
)
def test_what_was_said_before_the_cut_is_read(cut: str, kept: Any) -> None:
    assert before_the_cut(cut) == kept


def _leg(monkeypatch: pytest.MonkeyPatch, *answers: _RawJson) -> list[Any]:
    asked: list[Any] = []
    waiting = list(answers)

    async def answer(*_a: Any, **kw: Any) -> _RawJson:
        asked.append(kw.get("repair"))
        return waiting.pop(0)

    async def standby(*_a: Any, **_kw: Any) -> None:
        raise AssertionError("the standby is not paid to write it all again")

    monkeypatch.setattr(script_assist, "_json_via_google", answer)
    monkeypatch.setattr(script_assist, "_json_via_sarvam", standby)
    able = AssistCapability(available=True, provider=GOOGLE_PROVIDER)
    monkeypatch.setattr(script_assist, "assist_capability", lambda **_k: able)
    return asked


LEG = TenantModelLeg(
    model="m", provider=GOOGLE_PROVIDER, serves_dashboard=True, blocked_reason=None
)
USED = TokenUsage(900, 2_000)


async def test_a_cut_answer_is_kept_as_far_as_it_goes(monkeypatch: pytest.MonkeyPatch) -> None:
    cut = _RawJson(data=None, usage=USED, truncated=True, text='{"a": [1, 2, 3, 4')
    _leg(monkeypatch, cut)
    kw: dict[str, Any] = {"task": "honest_answers", "tenant_leg": LEG, "keeps_cut": True}
    answer = await ask_json("x", "y", parse=lambda _r: None, salvage=lambda r: r["a"], **kw)
    assert answer.value == [1, 2, 3] and answer.usage == USED and answer.earlier == ()


TELUGU = "మీ budget ఎంత అండి?"


def _step_ask(language: str = "te-IN") -> StepAsk:
    steps = (
        PlanStep(key="b", name="Budget", intent="Ask their budget.", number=1),
        PlanStep(key="c", name="Close", intent="Thank them.", number=2),
    )
    return StepAsk(
        brief=ScriptBrief(business_name="Lakeside Homes", language=language),
        plan=ScriptPlan(steps, "task"),
        step=steps[0],
        languages=(language,),
        opening="",
    )


async def test_a_step_refused_twice_keeps_its_good_lines(monkeypatch: pytest.MonkeyPatch) -> None:
    """One English line among three, and an instruction in Telugu: both answers were thrown away
    and the step was written a third time by the standby."""
    said = {"turns": [TELUGU, "What is your budget?", TELUGU], "confused": "Budget?", "busy": ""}
    raw = {"instruction": "బడ్జెట్ అడగండి", "procedure": [], "examples": {"te-IN": said}, "qa": []}
    asked = _leg(monkeypatch, _RawJson(data=raw, usage=USED), _RawJson(data=raw, usage=USED))
    answer = await write_step(_step_ask(), tenant_leg=LEG, quota_exhausted=False, timeout_s=30)
    assert len(asked) == 2 and answer.earlier == ()
    assert answer.value.instruction == "Ask their budget."
    assert answer.value.examples["te-IN"].turns == [TELUGU, TELUGU]
    assert answer.value.examples["te-IN"].confused == ""


def _said(**kw: Any) -> dict[str, Any]:
    line = {"turns": [TELUGU], "confused": "", "busy": ""}
    return {"instruction": "Ask it.", "procedure": [], "examples": {"te-IN": line}, **kw}


@pytest.mark.parametrize(
    "raw",
    [
        _said(procedure=[{"action": "యాప్ తెరవండి", "wait_for": ""}]),
        _said(examples={"te-IN": {"turns": ["What is your budget?"]}}),
        _said(examples={}),
    ],
)
def test_half_a_walk_through_or_a_step_with_no_line_is_not_kept(raw: dict[str, Any]) -> None:
    kw: dict[str, Any] = {"languages": ["te-IN"], "close": False, "first": False}
    with pytest.raises(UnusableAnswerError):
        parsed_step(raw, does="Ask it.", **kw)


async def test_a_cut_plan_is_not_read_as_a_short_one(monkeypatch: pytest.MonkeyPatch) -> None:
    _leg(monkeypatch, _RawJson(data=None, usage=USED, truncated=True, text='{"a": [1, 2, 3'))

    async def standby(*_a: Any, **_kw: Any) -> _RawJson:
        return _RawJson(data={"a": [1, 2, 3, 4]}, usage=USED)

    monkeypatch.setattr(script_assist, "_json_via_sarvam", standby)
    kw: dict[str, Any] = {"task": "script_plan", "tenant_leg": LEG}
    answer = await ask_json("x", "y", parse=lambda r: r["a"], salvage=lambda r: r["a"], **kw)
    assert answer.value == [1, 2, 3, 4] and [t.usage for t in answer.earlier] == [USED]


def test_only_who_met_what_was_mended_rings_again() -> None:
    people = [Persona(k, k, k) for k in ("first", "met", "untraced", "fine")]
    kind = next(iter(script_sim_gate.STEP_KINDS))
    met = script_sim_gate.Finding("met", 2, kind, "s1")
    untraced = script_sim_gate.Finding("untraced", 2, kind, None)
    assert script_sim_gate._again(people, None) == people
    again = script_sim_gate._again(people, [met, untraced])
    assert [p.key for p in again] == ["first", "met"]


def test_a_frame_keeps_what_is_right_of_it() -> None:
    raw = {"identity": "రైతులకు సహాయం", "goal": "They have a day to visit.", "objections": []}
    with pytest.raises(Exception, match="identity"):
        parsed_frame(raw, placed=True)
    frame = parsed_frame(raw, placed=True, lenient=True)
    assert frame.identity == "" and frame.goal == "They have a day to visit."


def test_a_judge_that_skips_a_part_again_is_still_heard() -> None:
    parts = [Part("Ask their budget", "ask", "budget"), Part("Ask the day", "ask", "the day")]
    ask = JudgeAsk(goal="x", parts=parts, steps=[Shown("A", "a")], lines=[])
    found = judged({"did": [{"part": 1, "step": 0}]}, ask, lenient=True)
    assert found.undone == (0,), "what it answered stands, and what it skipped accuses nobody"
