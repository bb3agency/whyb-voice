"""A script written from a plain goal holds what the goal says, with nothing for its owner to fix.

A draft of 2 Jan 2027, from one paragraph, asked three things in a step, made "if they ask"
a step of every call, suggested slots nobody offered, aimed at "It is booked" on an agent that
books nothing, asked the time of a person who had just said it, and closed three times over. Here
five trades' goals, each in Telugu, Hindi and English, with a plan as bad as that one. No model is
called: the plan, the writer and the reader by ear are fakes, and the lines said are the founder's
spoken-style file's.

FAILS IF: one of those faults reaches a draft in any of them; or a rule takes out a step, a line or
an ending that was right.
"""

from __future__ import annotations

import json
import time
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from apps.api.agents.asked_details import AskedRead, steps_digest
from apps.api.agents.asked_things import asked_in
from apps.api.agents.capability_manifest import CapabilityManifest
from apps.api.agents.linked_details import GIVEN_RULE, given_rule
from apps.api.agents.owner_plan import LAST_RESORT_TAIL, owner_plan
from apps.api.agents.script_builder import JobDetails
from apps.api.agents.script_lint import LintContext, unasked_problems
from apps.api.agents.talk_checks import ending_claims_booked, noted_line_problems, true_outcome
from apps.api.agents.turn_checks import sentences
from apps.api.core.errors import ProblemError
from apps.api.tenancy.business_copy import Capabilities
from apps.workers import (
    asked_details,
    business_outcomes_draft,
    draft_judge,
    draft_review,
    goal_reading,
    honest_answers,
    owner_facts,
    script_writer,
    step_outcomes,
    step_writer,
)
from apps.workers.campaign_script_ask import task_steps_text
from apps.workers.goal_reading import reading_problems, settled_reading
from apps.workers.opening_line import (
    AI_IN_INTRODUCTION,
    WrittenOpening,
    greeting_first,
    opening_request,
)
from apps.workers.script_assist import JsonAnswer, UnusableAnswerError
from apps.workers.script_context import ScriptContext
from apps.workers.script_writer import WriteRequest, WriteResult, write_script
from tests.script_writer_rebuild_2026_11_26_test import CAP, _context
from whyb_shared import engine
from whyb_shared.call_script import (
    CallScript,
    CollectField,
    ConversationStage,
    StepExamples,
)
from whyb_shared.opening_notices import SaidNotices, WovenNotices
from whyb_shared.spoken_style import style_for

CASES: dict[str, Any] = json.loads(
    (Path(__file__).parent / "fixtures/script_writer_talk/standard.json").read_text("utf-8")
)
GOALS = {c["id"]: c for c in CASES["goals"]}
LANGUAGES = ("te-IN", "hi-IN", "en-IN")
NO_CALENDAR = CapabilityManifest(direction="outbound")
CALENDAR = CapabilityManifest(booking_tool=True, direction="outbound")


def _goal(case: dict[str, Any], language: str) -> str:
    return ". ".join(part[language] for part in case["parts"]) + "."


def _bad_plan(case: dict[str, Any], language: str) -> dict[str, Any]:
    """The plan as the model gave it on 2 Jan 2027, fault for fault."""

    def step(name: str, does: str, outcome: str, **more: Any) -> dict[str, Any]:
        base = {"ways_out": [], "tasks": [], "notes": [], "finds": []}
        return {"name": name, "does": does, "outcome": outcome, **base, **more}

    does = {1: "assess_needs", 2: "book_visit", 4: "answer_question"}
    busy = [{"when": "They cannot talk about it", "to": "call_back"}]
    return {
        "parts": [
            {
                "words": p[language],
                "kind": p["kind"],
                "plain": p["plain"],
                "step": does.get(n, ""),
                "asked": case["question"] if n == 4 else "",
                "say": case["answer"][language] if n == 4 else "",
                "gives": True,
            }
            for n, p in enumerate(case["parts"])
        ],
        "steps": [
            step("assess_needs", case["asks"], "Needs are known.", notes=case["details"][:2]),
            step("answer_question", "Say it and push for a day.", "They agree."),
            step("suggest_slots", "Suggest two slots.", "They pick one."),
            step(
                "book_visit",
                case["visit"],
                "It is booked.",
                ways_out=busy,
                finds=["the day", "the time"],
            ),
        ],
    }


def _lines(trade: str, language: str) -> list[str]:
    style = style_for(language)
    assert style is not None
    return [t.text for t in style.examples[trade] if t.speaker == "agent"]


def nothing_wrong(request: str) -> dict[str, Any]:
    """A judge's answer that finds every part done, by the first step."""
    listed = request.partition("a step must do:\n")[2].partition("\n\n")[0].splitlines()
    return {
        "did": [{"part": n, "step": 1} for n, row in enumerate(listed, 1) if row != "none listed"],
        "missing": [],
        "same": [],
        "why_said": True,
        "lines": [],
    }


class _Model:
    """The plan, the writer and the reader by ear, each as bad as it was. A refused plan comes
    back the same, so what the repair leaves is what code puts right (`salvage`)."""

    def __init__(self, case: dict[str, Any], language: str) -> None:
        self.case, self.language = case, language
        self.lines = _lines(case["says"], language)
        self.faults: list[dict[str, Any]] = []
        self.honest: dict[str, Any] = {"gaps": [], "other": {"has": "", "line": "", "again": ""}}
        #: What its judge answers, a round at a time; then that nothing is wrong.
        self.verdicts: list[dict[str, Any]] = []
        self.plan_problems = ""
        self.asked: list[tuple[str, str]] = []

    def _step(self) -> dict[str, Any]:
        said = self.lines[-1]
        return {
            "instruction": "Ask it, and offer two slots to pick from.",
            "procedure": [],
            "examples": {
                self.language: {"turns": [said] * 3, "confused": said, "stuck": "", "busy": ""}
            },
            "qa": [],
        }

    async def __call__(self, description: str, instruction: str, **kw: Any) -> JsonAnswer[Any]:
        self.asked.append((instruction, description))
        raw: dict[str, Any] = {"steps": [], "facts": [], "parts": []}
        if instruction == script_writer.OUTLINE_INSTRUCTION:
            raw = _bad_plan(self.case, self.language)
        elif instruction == step_writer.STEP_INSTRUCTION:
            raw = self._step()
        elif instruction == honest_answers.INSTRUCTION:
            raw = self.honest
        elif instruction == draft_judge.JUDGE_INSTRUCTION:
            raw = self.verdicts.pop(0) if self.verdicts else nothing_wrong(description)
        elif instruction == draft_review.REVIEW_INSTRUCTION:
            raw = {"faults": self.faults}
        elif instruction == step_writer.FRAME_INSTRUCTION:
            raw = {
                "identity": "Calls people who enquired.",
                "goal": "They have what they asked for.",
                "business_line": "A local business.",
                "outbound_purpose": "They asked about it.",
                "ending": "Thank them and say goodbye.",
                "objections": [],
            }
        try:
            value = kw["parse"](raw)
        except UnusableAnswerError as refused:
            if instruction == script_writer.OUTLINE_INSTRUCTION:
                self.plan_problems = str(refused)
            value = kw["salvage"](raw) if kw.get("salvage") else None
        if value is None:
            raise ProblemError.business_rule("assist_answer_unusable", "No.")
        return JsonAnswer(value=value, capability=CAP, model="fake")


def _draft_context(
    case: dict[str, Any], language: str, manifest: CapabilityManifest = NO_CALENDAR
) -> ScriptContext:
    base = _context()
    return _context(
        brief=replace(
            base.brief,
            business_name=case["business_name"],
            business_type=case["business_type"],
            language=language,
            capabilities=manifest,
        ),
        main_task=_goal(case, language),
        details=JobDetails(asked=tuple(CollectField(label=d) for d in case["details"])),
        words=(),
    )


_ASKERS = (
    script_writer,
    step_writer,
    owner_facts,
    draft_review,
    draft_judge,
    honest_answers,
)


def _fakes(monkeypatch: pytest.MonkeyPatch, model: _Model) -> None:
    for module in _ASKERS:
        monkeypatch.setattr(module, "ask_json", model)

    async def opening(*_a: Any, **_kw: Any) -> JsonAnswer[WrittenOpening]:
        line = WrittenOpening(line=model.lines[0], said=SaidNotices())
        return JsonAnswer(value=line, capability=CAP, model="fake")

    monkeypatch.setattr(script_writer, "write_opening", opening)


#: Each goal's draft in each language, written once: the tests below read it and change nothing.
_WRITTEN: dict[tuple[str, str, bool], tuple[WriteResult, _Model]] = {}


async def _draft(
    monkeypatch: pytest.MonkeyPatch,
    name: str,
    language: str,
    manifest: CapabilityManifest = NO_CALENDAR,
) -> tuple[WriteResult, _Model]:
    key = (name, language, manifest.booking_tool)
    if key not in _WRITTEN:
        _WRITTEN[key] = await _written(monkeypatch, name, language, manifest)
    return _WRITTEN[key]


async def _written(
    monkeypatch: pytest.MonkeyPatch, name: str, language: str, manifest: CapabilityManifest
) -> tuple[WriteResult, _Model]:
    case = GOALS[name]
    model = _Model(case, language)
    _fakes(monkeypatch, model)
    result = await write_script(
        WriteRequest("whole", _draft_context(case, language, manifest), outline=True)
    )
    return result, model


every_goal = pytest.mark.parametrize("name", GOALS)
every_language = pytest.mark.parametrize("language", LANGUAGES)


# --- the whole draft ----------------------------------------------------------------------------


@every_language
@every_goal
async def test_each_thing_to_find_out_is_a_step_of_its_own(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, model = await _draft(monkeypatch, name, language)
    stages = result.script.stages
    for stage in stages:
        assert len(asked_in(stage.instruction).things) <= 1, stage.instruction
        assert "_" not in stage.name, stage.name
    told = [s.instruction for s in stages]
    at = [next(i for i, t in enumerate(told) if want in t) for want in GOALS[name]["asked"]]
    assert at == sorted(set(at)), "one step each, in the goal's order"
    assert "asks several things" in model.plan_problems


@every_language
@every_goal
async def test_what_is_said_only_if_they_ask_is_an_answer(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _draft(monkeypatch, name, language)
    case = GOALS[name]
    assert [(f.question, f.answer) for f in result.script.faqs] == [
        (case["question"], case["answer"][language])
    ]
    assert not any("push" in s.instruction for s in result.script.stages)


@every_language
@every_goal
async def test_nothing_the_goal_did_not_ask_for_is_in_it(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _draft(monkeypatch, name, language)
    for stage in result.script.stages:
        assert "slot" not in f"{stage.name} {stage.instruction}".casefold()


@every_language
@every_goal
async def test_no_step_reaches_a_booking_nothing_can_make(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _draft(monkeypatch, name, language)
    outcomes = [o.outcome for o in result.script.step_outcomes]
    assert not any("booked" in o for o in outcomes), outcomes
    assert "They have said which day and time suit them." in outcomes


@every_language
@every_goal
async def test_the_day_and_time_are_asked_as_far_as_they_were_not_given(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, model = await _draft(monkeypatch, name, language)
    [timed] = [s for s in result.script.stages if GIVEN_RULE in s.instruction]
    assert "nly after" not in timed.instruction
    assert "the day" in timed.instruction and "the time" in timed.instruction
    request = next(d for _i, d in model.asked if f'THIS STEP: "{timed.name}"' in d)
    assert "never ask one they have given" in request


@every_language
@every_goal
async def test_a_note_the_goal_never_needs_is_no_question_to_the_owner(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _draft(monkeypatch, name, language)
    label = GOALS[name]["unneeded"]
    assert result.plan is not None and label in result.plan.unneeded
    assert not any(label in s.collect for s in result.script.stages)
    assert not any(label in left.rule for left in result.left_out)


@every_language
@every_goal
async def test_it_closes_once_and_offers_no_help_on_a_screen(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _draft(monkeypatch, name, language)
    assert len(result.script.stages[-1].examples[language].turns) == 1
    ways = [b.when for s in result.script.stages for b in s.branches]
    assert not any(LAST_RESORT_TAIL.strip() in when for when in ways), ways


@every_language
async def test_an_agent_that_books_still_aims_at_a_booking(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _draft(monkeypatch, "clinic", language, CALENDAR)
    assert any("booked" in o.outcome for o in result.script.step_outcomes)


# --- the plan's reading ---------------------------------------------------------------------------


def _part(words: str, kind: str, plain: str, step: str = "", **more: Any) -> dict[str, Any]:
    return {"words": words, "kind": kind, "plain": plain, "step": step, **more}


def test_a_plan_that_keeps_to_the_goal_is_left_as_it_is() -> None:
    goal = "Ask their budget. Invite them to the showroom."
    steps = [
        {"name": "Budget", "does": "Ask their budget."},
        {"name": "Showroom", "does": "Invite them to the showroom."},
        {"name": "Close", "does": "Thank them and say goodbye."},
    ]
    raw = {
        "parts": [
            _part("Ask their budget", "ask", "their budget", "Budget"),
            _part("Invite them to the showroom", "do", "invite them", "Showroom"),
        ],
        "steps": [{**s, "outcome": "Done.", "ways_out": []} for s in steps],
    }
    assert reading_problems(raw, goal) == []
    read = settled_reading(raw, goal, room=12, books=None)
    assert [s["name"] for s in read.steps] == ["Budget", "Showroom", "Close"]
    assert read.answers == ()


def test_a_step_of_pips_stays_where_the_goal_lays_out_no_call() -> None:
    raw = {
        "parts": [_part("Get them to visit", "do", "get them to visit", "Visit")],
        "steps": [
            {"name": "Need", "does": "Ask what they need.", "outcome": "x"},
            {"name": "Visit", "does": "Invite them to visit.", "outcome": "x"},
        ],
    }
    read = settled_reading(raw, "Get them to visit.", room=12, books=False)
    assert [s["name"] for s in read.steps] == ["Need", "Visit", "Close"]


def test_an_answer_with_no_words_of_the_owners_is_asked_again_then_taken_from_theirs() -> None:
    goal = "Ask their budget. If they ask the price, say it is on the website."
    raw = {
        "parts": [
            _part("Ask their budget", "ask", "their budget", "Budget"),
            _part(
                "If they ask the price, say it is on the website",
                "answer",
                "the price",
                asked="What is the price?",
                say="It is 40 lakhs",
            ),
        ],
        "steps": [{"name": "Budget", "does": "Ask their budget.", "outcome": "x"}],
    }
    assert [p for p in reading_problems(raw, goal) if "needs its question under asked" in p]
    read = settled_reading(raw, goal, room=12, books=None)
    # The model's words are nowhere in the goal, and "if they ask" is no answer to read out.
    assert read.answers == (("What is the price?", "it is on the website"),)
    assert [s["name"] for s in read.steps] == ["Budget", "Close"]


NUMBERED = {
    "en-IN": ("Ask their budget and when they plan to buy", "If they ask the price, say at visit"),
    "te-IN": ("budget ఎంత, ఎప్పుడు కొంటారు అని అడగాలి", "price అడిగితే visit లో చెప్పాలి"),
    "hi-IN": ("बजट और कब खरीदेंगे, पूछो", "कीमत पूछें तो विज़िट पर बताना"),
}


@every_language
def test_an_owners_numbered_list_is_read_by_the_same_rules(language: str) -> None:
    asks, answers = NUMBERED[language]
    items = [asks, answers, "Thank them"]
    steps = [
        {"name": "Needs", "does": "Ask their budget and when they plan to buy.", "outcome": "x"},
        {"name": "Price", "does": "Say it at the visit.", "outcome": "x"},
        {"name": "Close", "does": "Thank them.", "outcome": "x"},
    ]
    context = _draft_context(GOALS["property"], language)
    read = script_writer._items_read(context, {"steps": steps}, items)
    assert read is not None
    assert [s["does"] for s in read.steps] == [
        "Ask their budget.",
        "Ask when they plan to buy.",
        "Thank them.",
    ]
    assert read.answers == (("Price?", answers),)
    # One step an item, or the list was not read; and an owner's short list keeps its steps.
    assert script_writer._items_read(context, {"steps": steps[:2]}, items) is None
    short = script_writer._items_read(context, {"steps": steps[:2]}, items[:2])
    assert short is not None and len(short.steps) == 2


@every_language
async def test_where_no_step_shows_a_detail_the_owner_is_asked_by_meaning(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    script = CallScript(
        schema_version=2,
        stages=[ConversationStage(id="a", name="When", instruction="Ask when they plan to buy.")],
    )
    context = replace(
        _draft_context(GOALS["property"], language),
        details=JobDetails(asked=(CollectField(label="Timeline"),)),
    )

    async def found(step: int) -> list[str]:
        async def ask(_request: str, _instruction: str, **kw: Any) -> JsonAnswer[Any]:
            raw = {"found": [{"detail": 1, "step": step}]}
            return JsonAnswer(value=kw["parse"](raw), capability=CAP, model="fake")

        monkeypatch.setattr(asked_details, "ask_json", ask)
        read, spends = await script_writer._details_read(context, script, time.monotonic())
        assert len(spends) == 1
        return [p for p in script_writer.checked(script, read) if "no step asks" in p]

    assert await found(1) == []
    assert len(await found(0)) == 1


def test_a_steps_name_may_hold_an_apostrophe() -> None:
    step = {"name": "The technician's visit", "does": "Ask the day.", "outcome": "Day given."}
    plan = owner_plan(task_steps_text({"steps": [step, {**step, "name": 'The "close"'}]}))
    assert plan is not None
    assert [s.name for s in plan.steps] == ["The technician visit", "The close"]


def test_words_the_owner_never_wrote_are_no_part_of_the_goal() -> None:
    raw = {"parts": [{"words": "Offer a discount", "kind": "tell", "plain": "a discount"}]}
    assert goal_reading.parts_of(raw, "Ask their budget.") == []
    assert any("is not in what the call is for" in p for p in reading_problems(raw, "Ask it."))


@pytest.mark.parametrize(
    "said",
    ["Ask them to open the app and tap Pay.", "Thank them.", "Ask which day and what time suit."],
)
def test_one_question_or_none_is_never_cut(said: str) -> None:
    assert len(asked_in(said).things) <= 1


# --- details people give together ----------------------------------------------------------------


@pytest.mark.parametrize("case", CASES["given_together"], ids=lambda c: c["id"])
def test_a_step_takes_what_was_given_and_asks_the_rest(case: dict[str, Any]) -> None:
    told = given_rule(case["instruction"], case["finds"], case.get("earlier", []))
    assert told.endswith(GIVEN_RULE)
    assert not case["gone"] or case["gone"] not in told
    assert given_rule(told, case["finds"], case.get("earlier", [])) == told


@pytest.mark.parametrize("case", CASES["asked_alone"], ids=lambda c: c["instruction"])
def test_a_question_of_its_own_is_left_alone(case: dict[str, Any]) -> None:
    assert given_rule(case["instruction"], case["finds"], case["earlier"]) == case["instruction"]


# --- what an ending may say ---------------------------------------------------------------------


@pytest.mark.parametrize("case", CASES["endings"]["claimed"], ids=lambda c: c["label"])
def test_an_ending_names_what_was_agreed_where_nothing_books(case: dict[str, str]) -> None:
    item = {
        "label": case["label"],
        "meaning": case["meaning"],
        "counts_when": "The caller says yes.",
        "not_when": "",
        "lead_status": "hot",
    }
    raw = {"outcomes": [item]}
    with pytest.raises(UnusableAnswerError, match="nothing on these calls books"):
        business_outcomes_draft._drafted(raw, False)
    [kept] = business_outcomes_draft.outcomes_from_model(raw, False)
    assert (kept.label, kept.meaning) == (case["name"], "")
    for books in (True, None):
        [same] = business_outcomes_draft.outcomes_from_model(raw, books)
        assert (same.label, same.meaning) == (case["label"], case["meaning"])


@pytest.mark.parametrize("case", CASES["endings"]["true"], ids=lambda c: c["label"])
def test_an_ending_that_claims_nothing_is_left_alone(case: dict[str, str]) -> None:
    assert not ending_claims_booked(case["label"]) and not ending_claims_booked(case["meaning"])


@pytest.mark.parametrize(
    "said", ["Site visit ఫిక్స్ అయింది", "विज़िट फिक्स हो गया", "The visit is confirmed"]
)
def test_a_booking_is_claimed_in_any_of_the_languages(said: str) -> None:
    assert ending_claims_booked(said)
    assert true_outcome(said, False) == "They have said which day and time suit them."
    assert true_outcome(said, True) == true_outcome(said, None) == said


def test_the_endings_writer_is_told_what_can_book() -> None:
    caps = Capabilities.unknown()
    told = business_outcomes_draft.system_prompt(caps, False)
    assert "Nothing on these calls can book" in told
    for books in (True, None):
        assert business_outcomes_draft.system_prompt(caps, books) == (
            business_outcomes_draft.SYSTEM_PROMPT
        )
    assert "WHAT THE AGENT CAN DO" in step_outcomes.ASK


# --- by ear ---------------------------------------------------------------------------------------


@every_language
async def test_a_line_nobody_would_say_is_said_as_they_would(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = GOALS["clinic"]
    model = _Model(case, language)
    _fakes(monkeypatch, model)
    worse = model.lines[-1]
    # The question alone, as a line is kept once a reaction is taken off it.
    better = sentences(_lines("real_estate", language)[-1])[-1]
    seen: list[str] = []

    async def heard(description: str, instruction: str, **kw: Any) -> JsonAnswer[Any]:
        if instruction != draft_review.REVIEW_INSTRUCTION:
            return await model(description, instruction, **kw)
        seen.append(description)
        rows = [r.partition(". ") for r in description.splitlines()]
        numbered = [(int(n), said) for n, _dot, said in rows if n.isdigit()]
        # What the writer's line keeps once a reaction the call has of its own is taken off it.
        at, kept_of = next((n, said) for n, said in numbered if said in worse and "?" in said)
        other, kept = next((n, s) for n, s in numbered if n != at and not s.startswith("(step)"))
        raw = {
            "faults": [
                {"line": at, "fault": "bookish", "words": kept_of.split()[0], "better": better},
                {"line": other, "fault": "bookish", "words": "never in it", "better": better},
                {"line": other, "fault": "stiff", "words": kept.split()[0], "better": "99 123"},
                {
                    "line": next(n for n, s in numbered if s.startswith("(step)") and "day" in s),
                    "fault": "not_asked",
                    "words": "day",
                    "better": "Ask which day and time suit them.",
                },
            ]
        }
        return JsonAnswer(value=kw["parse"](raw), capability=CAP, model="fake")

    for module in _ASKERS:
        monkeypatch.setattr(module, "ask_json", heard)
    result = await write_script(WriteRequest("whole", _draft_context(case, language), outline=True))
    said = [t for s in result.script.stages for e in s.examples.values() for t in e.turns]
    assert better in said
    assert "99 123" not in json.dumps(result.script.model_dump(), ensure_ascii=False)
    assert len(seen) == 1, "one reading of the whole draft"
    assert GIVEN_RULE not in seen[0], "a rule of ours is not the owner's to have asked for"
    timed = next(s for s in result.script.stages if GIVEN_RULE in s.instruction)
    assert timed.instruction.startswith("Ask which day and time suit them.")
    assert GIVEN_RULE in timed.instruction


def test_a_fault_counts_only_where_its_words_stand() -> None:
    lines = [("opening_line", "Kindly revert."), ("stages.0.instruction", "Suggest two slots.")]
    rows = [
        {"line": 1, "fault": "bookish", "words": "Kindly revert", "better": "Please call back."},
        {"line": 2, "fault": "stiff", "words": "Suggest", "better": "x"},
        {"line": 2, "fault": "not_asked", "words": "two slots", "better": "Ask the day."},
        {"line": 9, "fault": "bookish", "words": "x", "better": "x"},
        {"line": True, "fault": "bookish", "words": "x", "better": "x"},
        {"line": 1, "fault": ["bookish"], "words": "x", "better": "x"},
        "not a fault",
    ]
    heard = draft_review.heard_wrong({"faults": rows}, lines)
    assert [(h.path, h.better) for h in heard] == [
        ("opening_line", "Please call back."),
        ("stages.0.instruction", "Ask the day."),
    ]


# --- one source for what a call says back ------------------------------------------------------


@pytest.mark.parametrize("on", [True, False])
def test_a_line_written_afresh_says_ai_inside_the_introduction(on: bool) -> None:
    brief = replace(_context().brief, woven=WovenNotices(ai=on, recording=False))
    assert (AI_IN_INTRODUCTION in opening_request(brief)) is on
    # The pass that puts a notice into a line already there is told nothing new.
    assert AI_IN_INTRODUCTION not in opening_request(brief, line="Hello?", problems=["x"])


def test_the_writer_is_told_the_rule_the_call_is() -> None:
    assert f"- {step_writer.READ_BACK_RULE}\n" in engine._NUMBER_BULLETS


@pytest.mark.parametrize(
    "line", ["సంతోషం. ఏ రోజు వస్తారు?", "बहुत बढ़िया। कौन सा दिन?", "Great. Which day?"]
)
def test_praise_is_found_and_a_plain_question_is_not(line: str) -> None:
    def script(said: str) -> CallScript:
        stage = ConversationStage(
            id="a", name="A", instruction="Ask.", examples={"en-IN": StepExamples(turns=[said])}
        )
        return CallScript(schema_version=2, stages=[stage])

    assert noted_line_problems(script(line))
    assert not noted_line_problems(script(line.partition(" ")[2].split("।")[-1].split(". ")[-1]))


@pytest.mark.parametrize(
    ("language", "line", "want"),
    [
        ("te-IN", "{{lead_name}} గారు, నమస్కారం, నేను Asha.", "నమస్కారం {{lead_name}} గారు, నేను Asha."),
        ("hi-IN", "{{lead_name}} जी, नमस्ते, मैं Asha.", "नमस्ते {{lead_name}} जी, मैं Asha."),
        ("en-IN", "{{lead_name}}, hello, this is Asha.", "Hello {{lead_name}}, this is Asha."),
        ("kn-IN", "{{lead_name}}, ನಮಸ್ಕಾರ, ನಾನು Asha.", "ನಮಸ್ಕಾರ {{lead_name}}, ನಾನು Asha."),
    ],
)
def test_the_opening_greets_first(language: str, line: str, want: str) -> None:
    assert greeting_first(line, language) == want
    assert greeting_first(want, language) == want


# --- which step asks a detail --------------------------------------------------------------------


def test_a_detail_is_called_unasked_only_on_a_reading_of_these_steps() -> None:
    stage = ConversationStage(id="a", name="When", instruction="Ask when they plan to buy.")
    script = CallScript(schema_version=2, stages=[stage])
    found = ("Timeline",)
    assert unasked_problems(script, found) == []
    asked = AskedRead(steps_digest(script), (("Timeline", True),))
    assert unasked_problems(script, found, read=asked) == []
    missing = AskedRead(steps_digest(script), (("Timeline", False),))
    assert len(unasked_problems(script, found, read=missing)) == 1
    changed = script.model_copy(
        update={"stages": [stage.model_copy(update={"instruction": "Ask about the timing."})]}
    )
    assert unasked_problems(changed, found, read=missing) == [], "read of other steps"
    assert LintContext().asked_read.unread(script, found) == ["Timeline"]
