"""A step that only talks is written as one short question, and nothing a screen guide needs.

From a real estate call of 2 Jan 2027 whose goal named a website: every step was written as taps,
the agent announced each step, said answers were "noted", called a visit "fixed" with no
calendar, and refused every time but the two typed as examples. Here a property enquiry, a
clinic, a coaching centre and a shop, in Telugu, Hindi and English, and in Kannada, which has no
word list of its own. No model is called: the writer is a fake that answers as badly as the real
one did, and the lines it says are the founder's spoken-style file's.

FAILS IF: one of those calls has an action, a screen rule or a walk-through lead in its script; a
real walk-through loses its steps; a check misses a fault in a language that has words for it, or
faults a line that is right.
"""

from __future__ import annotations

import json
from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest
from apps.api.agents import talk_checks
from apps.api.agents.capability_manifest import CapabilityManifest
from apps.api.agents.screen_steps import has_them_act, on_screen
from apps.api.agents.script_lint import LintContext
from apps.api.agents.script_plan import PlanStep, ScriptPlan
from apps.workers import script_writer, step_writer
from apps.workers.opening_line import WrittenOpening
from apps.workers.script_assist import JsonAnswer
from apps.workers.script_context import ScriptContext
from apps.workers.script_writer import WriteRequest, checked, write_script
from apps.workers.step_writer import (
    ANY_TIME_NOTE,
    NO_BOOKING_NOTE,
    SCREEN_NOTE,
    TAKE_ANY_TIME,
    TALK_NOTE,
    StepAsk,
    acting_step,
    frame_request,
    parsed_step,
    screen_step,
    step_request,
)
from scripts import eval_script_writer as ev
from tests.script_writer_rebuild_2026_11_26_test import CAP, _context
from whyb_shared.call_script import (
    ACTIONS_LEAD,
    PROCEDURE_LEAD,
    TALK_POINTS_LEAD,
    CallScript,
    ConversationStage,
    ProcedureStep,
    StepExamples,
    compile_call_script,
    in_order,
    talk_points,
)
from whyb_shared.opening_notices import SaidNotices
from whyb_shared.spoken_style import style_for

CASES: dict[str, Any] = json.loads(
    (Path(__file__).parent / "fixtures/script_writer_talk/cases.json").read_text(encoding="utf-8")
)
TALKS = {c["id"]: c for c in CASES["talks"]}
WALKS = {c["id"]: c for c in CASES["walks"]}
LINES: dict[str, Any] = CASES["lines"]
#: The three sold, and one with no word list in `call_words.json`.
LISTED = ("te-IN", "hi-IN", "en-IN")
UNLISTED = "kn-IN"
LANGUAGES = (*LISTED, UNLISTED)
NO_CALENDAR = CapabilityManifest(direction="outbound")
CALENDAR = CapabilityManifest(booking_tool=True, direction="outbound")


def _agent_line(language: str, trade: str, at: int) -> str:
    style = style_for(language)
    assert style is not None
    said = [t.text for t in style.examples.get(trade, ()) if t.speaker == "agent"]
    if said:
        return said[at]
    # No lines of this trade in the language: letters of its own, a question by its mark.
    return (
        "".join(chr(0x0C95 + n) for n in (at, at + 3, at + 5))
        + f" {trade[:3]} "
        + ("".join(chr(0x0C95 + n) for n in (at + 7, at + 9)) + "?")
    )


def _plan(case: dict[str, Any]) -> ScriptPlan:
    return ScriptPlan(
        steps=tuple(
            PlanStep(
                key=s["key"],
                name=s["name"],
                intent=s["intent"],
                number=n,
                collect=tuple(s.get("collect", ())),
            )
            for n, s in enumerate(case["steps"], 1)
        ),
        source="task",
    )


def _talk_context(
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
        main_task=case["main_task"],
        words=(),
    )


def _asks(case: dict[str, Any], language: str = "en-IN") -> list[StepAsk]:
    context = _context()
    plan = _plan(case)
    brief = replace(context.brief, language=language, capabilities=NO_CALENDAR)
    return [
        StepAsk(
            brief=brief,
            plan=plan,
            step=step,
            languages=(language,),
            opening="Hello, can we talk now?",
            main_task=case["main_task"],
        )
        for step in plan.steps
    ]


# --- a screen is read from what the person is asked to do -------------------------------------


@pytest.mark.parametrize("said", CASES["sentences"]["acts"])
def test_a_sentence_that_has_them_act_on_a_screen(said: str) -> None:
    assert has_them_act(said)


@pytest.mark.parametrize("said", CASES["sentences"]["asks_nothing"])
def test_a_screen_only_named_asks_for_nothing(said: str) -> None:
    assert not has_them_act(said)


@pytest.mark.parametrize("language", LANGUAGES)
@pytest.mark.parametrize("name", TALKS)
def test_a_call_that_only_talks_has_no_screen_step(name: str, language: str) -> None:
    for ask in _asks(TALKS[name], language):
        assert not screen_step(ask) and not acting_step(ask), ask.step.name
        said = step_request(ask)
        assert SCREEN_NOTE not in said
        assert (TALK_NOTE in said) is (ask.step.key != "close")


@pytest.mark.parametrize("name", WALKS)
def test_a_real_walk_through_keeps_its_screen_steps(name: str) -> None:
    for ask in _asks(WALKS[name]):
        assert screen_step(ask), ask.step.name
        said = step_request(ask)
        assert SCREEN_NOTE in said and TALK_NOTE not in said


#: The recorded cases that walk a person through an app, whose every step kept its screen rules
#: before steps were read by what they ask; no step of any other names one.
WALKED = {"bank_app_kyc", "rytu_khata_install", "rytu_khata_owner_steps"}


def test_every_recorded_case_keeps_its_screens_or_has_none() -> None:
    read = {}
    for case in ev.load_cases():
        request = f"{case.main_task}\n{case.instruction}"
        stages = ev.load_recorded(case).script.stages
        read[case.id] = {on_screen(f"{s.name}. {s.instruction}", request) for s in stages}
    assert {name for name, screens in read.items() if screens == {True}} == WALKED
    assert all(screens == {False} for name, screens in read.items() if name not in WALKED)


def test_a_walk_through_off_a_screen_keeps_its_actions() -> None:
    case = {
        "main_task": "Guide them to reset the water meter, step by step.",
        "steps": [{"key": "off", "name": "Close the valve", "intent": "Close the valve."}],
    }
    ask = _asks(case)[0]
    assert acting_step(ask) and not screen_step(ask)


def test_guiding_them_to_a_choice_is_talk() -> None:
    case = {
        "main_task": "Call students, guide them to the course that suits them and book a demo.",
        "steps": [{"key": "class", "name": "Class", "intent": "Ask which class they are in."}],
    }
    assert not acting_step(_asks(case)[0])


def test_a_step_of_a_mixed_call_is_read_by_the_sentence_it_is_about() -> None:
    case = {
        "main_task": "Help them sign in to the portal. Then book a visit to the centre.",
        "steps": [
            {"key": "in", "name": "Sign in", "intent": "Help them sign in."},
            {"key": "visit", "name": "Visit", "intent": "Ask which day they can visit."},
        ],
    }
    sign_in, visit = _asks(case)
    assert screen_step(sign_in) and not screen_step(visit)


# --- a whole script, from a writer that answers as badly as the real one did -------------------


class _BadWriter:
    """Answers every step with taps and, in the turns, the style file's own question."""

    def __init__(self, case: dict[str, Any], language: str) -> None:
        self.case, self.language = case, language
        self.requests: list[str] = []

    async def __call__(self, description: str, instruction: str, **kw: Any) -> JsonAnswer[Any]:
        self.requests.append(description)
        raw: dict[str, Any] = {"steps": []}
        if instruction == step_writer.STEP_INSTRUCTION:
            step = next(s for s in self.case["steps"] if f'THIS STEP: "{s["name"]}"' in description)
            line = _agent_line(self.language, *self.case["says"][step["key"]])
            raw = {
                "instruction": step["intent"],
                "procedure": [{"action": "Tap the intent field", "wait_for": "The keypad shows"}],
                "examples": {
                    self.language: {
                        "turns": [line] * 3,
                        "confused": line,
                        "stuck": line,
                        "busy": "",
                    }
                },
                "qa": [],
            }
        elif instruction == step_writer.FRAME_INSTRUCTION:
            raw = {
                "identity": "Calls people who enquired.",
                "goal": "They have what they asked for.",
                "business_line": "A local business.",
                "outbound_purpose": "They asked about it.",
                "ending": "Thank them and say goodbye.",
                "objections": [],
            }
        return JsonAnswer(value=kw["parse"](raw), capability=CAP, model="fake")


@pytest.mark.parametrize("language", LANGUAGES)
@pytest.mark.parametrize("name", TALKS)
async def test_the_script_of_a_call_that_only_talks_holds_no_walk_through_rule(
    name: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = TALKS[name]
    writer = _BadWriter(case, language)
    monkeypatch.setattr(step_writer, "ask_json", writer)
    monkeypatch.setattr(script_writer, "ask_json", writer)

    async def planned(*_a: Any, **_kw: Any) -> tuple[ScriptPlan, list[Any], None]:
        return _plan(case), [], None

    async def opening(*_a: Any, **_kw: Any) -> JsonAnswer[WrittenOpening]:
        line = WrittenOpening(line=_agent_line(language, "clinic", 1), said=SaidNotices())
        return JsonAnswer(value=line, capability=CAP, model="fake")

    monkeypatch.setattr(script_writer, "plan_for", planned)
    monkeypatch.setattr(script_writer, "write_opening", opening)
    result = await write_script(WriteRequest("whole", _talk_context(case, language)))
    assert all(not stage.procedure for stage in result.script.stages)
    body = compile_call_script(result.script, languages=(language,))
    for lead in (PROCEDURE_LEAD, ACTIONS_LEAD, TALK_POINTS_LEAD, "Tap", "if stuck"):
        assert lead not in body, lead
    settles = {s["key"] for s in case["steps"] if talk_checks.settles_a_time(s["intent"])}
    timed = {s.id for s in result.script.stages if TAKE_ANY_TIME in s.instruction}
    assert timed == settles
    assert all(SCREEN_NOTE not in r for r in writer.requests)


# --- the actions a talking step may already hold ------------------------------------------------


def _stage(*actions: str, collect: tuple[str, ...] = (), say: str = "Talk.") -> ConversationStage:
    return ConversationStage(
        id="s",
        name="Plans",
        instruction=say,
        collect=list(collect),
        procedure=[ProcedureStep(action=a) for a in actions],
        examples={"en-IN": StepExamples(turns=["When do you plan to buy?"])},
    )


def test_a_list_of_questions_is_not_compiled_as_actions() -> None:
    talk = _stage("Ask when they plan to buy", "Budget in rupees", collect=("Budget range",))
    assert talk_points(talk) and not in_order(talk)
    body = compile_call_script(CallScript(schema_version=2, stages=[talk]), languages=("en-IN",))
    assert TALK_POINTS_LEAD in body and "1. Ask when they plan to buy." in body
    assert PROCEDURE_LEAD not in body and ACTIONS_LEAD not in body


@pytest.mark.parametrize(
    "actions",
    [
        ("Tap Profile",),
        ("Ask them to open the app",),
        ("Ask when they plan to buy", "Tap Save"),
        ("Turn the tap off",),
    ],
)
def test_a_list_the_person_acts_on_keeps_its_rules(actions: tuple[str, ...]) -> None:
    walk = _stage(*actions)
    assert not talk_points(walk) and in_order(walk)
    body = compile_call_script(CallScript(schema_version=2, stages=[walk]), languages=("en-IN",))
    assert PROCEDURE_LEAD in body and ACTIONS_LEAD in body


@pytest.mark.parametrize("language", LANGUAGES)
def test_the_parse_drops_actions_only_from_a_step_that_talks(language: str) -> None:
    line = _agent_line(language, "clinic", 0)
    raw = {
        "instruction": "Ask their need.",
        "procedure": [{"action": "Tap the field", "wait_for": ""}],
        "examples": {language: {"turns": [line] * 3, "confused": line, "stuck": line, "busy": ""}},
        "qa": [],
    }
    talk = parsed_step(raw, languages=(language,), first=False, close=False, talks=True)
    assert talk.procedure == () and talk.examples[language].stuck == ""
    walk = parsed_step(raw, languages=(language,), first=False, close=False)
    assert walk.procedure and walk.examples[language].stuck


# --- what the lines may not say -----------------------------------------------------------------


def _script(language: str, line: str, *, instruction: str = "", **stage: Any) -> CallScript:
    said = instruction or "Ask which day and time suit them for a visit."
    step = ConversationStage(
        id="visit",
        name=stage.pop("name", "Visit"),
        instruction=said,
        examples={language: StepExamples(turns=[line])},
        **stage,
    )
    close = ConversationStage(id="close", name="Close", instruction="Say goodbye.")
    return CallScript(schema_version=2, stages=[step, close])


def _lint(manifest: CapabilityManifest | None = NO_CALENDAR, facts: str = "") -> LintContext:
    return LintContext(manifest=manifest, facts=facts)


@pytest.mark.parametrize("language", LISTED)
def test_a_line_that_only_notes_an_answer_is_found(language: str) -> None:
    lines = LINES[language]
    for line in lines["noted"]:
        assert talk_checks.noted_line_problems(_script(language, line)), line
    # Noted beside a promise is no better: the promise says it (`turn_checks.without_nothing`).
    assert talk_checks.noted_line_problems(_script(language, lines["message_taken"]))
    assert talk_checks.noted_line_problems(_script(language, lines["team_confirms"])) == []


@pytest.mark.parametrize("language", LANGUAGES)
def test_a_turn_that_asks_nothing_is_found_in_any_language(language: str) -> None:
    question = _agent_line(language, "clinic", 1)
    noted = LINES[language]["noted"][0] if language in LINES else question.replace("?", "")
    assert talk_checks.questionless_turn_problems(_script(language, noted))
    assert talk_checks.questionless_turn_problems(_script(language, question)) == []
    # A step that is there to tell, and one that walks them through an act, may ask nothing.
    for instruction in ("Explain the subsidy from the facts.", "Help them install the app."):
        script = _script(language, noted, instruction=instruction)
        assert talk_checks.questionless_turn_problems(script) == [], instruction


@pytest.mark.parametrize("language", LISTED)
def test_no_line_books_a_time_without_a_calendar(language: str) -> None:
    lines = LINES[language]
    for line in lines["booked"]:
        script = _script(language, line)
        assert talk_checks.booked_claim_problems(script, _lint()), line
        assert talk_checks.booked_claim_problems(script, _lint(CALENDAR)) == []
        assert talk_checks.booked_claim_problems(script, _lint(None)) == []
    for right in (lines["team_confirms"], lines["order_confirmed"]):
        assert talk_checks.booked_claim_problems(_script(language, right), _lint()) == [], right


@pytest.mark.parametrize("language", LANGUAGES)
def test_the_instructions_and_ending_book_nothing_in_any_language(language: str) -> None:
    line = _agent_line(language, "clinic", 1)
    script = _script(language, line).model_copy(update={"ending": "Say the visit is confirmed."})
    found = talk_checks.booked_claim_problems(script, _lint())
    assert [p.partition(":")[0] for p in found] == ["ending"]
    for right in ("Say the team will confirm the visit.", "Ask if the visit is still on."):
        fine = script.model_copy(update={"ending": right})
        assert talk_checks.booked_claim_problems(fine, _lint()) == [], right


@pytest.mark.parametrize("language", LISTED)
def test_example_times_are_not_limits(language: str) -> None:
    examples = "Offer a visit at 11 AM or 4 PM, for example."
    for line in LINES[language]["refused"]:
        script = _script(language, line)
        assert talk_checks.refused_time_problems(script, _lint(facts=examples)), line
        # Real hours or a calendar still limit it.
        for limited in (_lint(facts="Hours: Monday 10 to 6"), _lint(CALENDAR, examples)):
            assert talk_checks.refused_time_problems(script, limited) == []
        for hours in ("Visits are from 10 AM to 5 PM.", "Visits only on Sunday."):
            assert talk_checks.refused_time_problems(script, _lint(facts=hours)) == []
    question = _agent_line(language, "clinic", 1)
    assert talk_checks.refused_time_problems(_script(language, question), _lint()) == []


@pytest.mark.parametrize("language", LANGUAGES)
def test_the_writer_is_told_of_times_and_bookings_in_any_language(language: str) -> None:
    case = TALKS["property_enquiry"]
    ask = _asks(case, language)[2]
    frame = frame_request(ask.brief, ask.plan, case["main_task"], "")
    for said in (step_request(ask), frame):
        assert NO_BOOKING_NOTE in said and ANY_TIME_NOTE in said
    booking = replace(ask, brief=replace(ask.brief, capabilities=CALENDAR))
    assert NO_BOOKING_NOTE not in step_request(booking)
    assert ANY_TIME_NOTE not in step_request(booking)


# --- one question, one step -----------------------------------------------------------------------


def _two(language: str, first: str, second: str, **plain: str) -> CallScript:
    a, b = CASES["twice"]["first"], CASES["twice"]["second"]
    return CallScript(
        schema_version=2,
        stages=[
            ConversationStage(
                id="a",
                name=a["name"],
                instruction=plain.get("a", a["instruction"]),
                examples={language: StepExamples(turns=[first])},
            ),
            ConversationStage(
                id="b",
                name=b["name"],
                instruction=plain.get("b", b["instruction"]),
                collect=b["collect"],
                examples={language: StepExamples(turns=[second])},
            ),
            ConversationStage(id="c", name="Close", instruction="Say goodbye."),
        ],
    )


@pytest.mark.parametrize("language", LANGUAGES)
def test_a_question_asked_in_two_steps_is_found_on_the_step_it_is_not_for(language: str) -> None:
    budget, day = _agent_line(language, "real_estate", 1), _agent_line(language, "clinic", 1)
    found = talk_checks.repeated_question_problems(_two(language, budget, day))
    assert len(found) == 1 and found[0].startswith("stages.0.instruction: ")
    # The same spoken question in both steps, whatever the instructions say.
    apart = {"a": "Ask their need.", "b": "Ask the buying time."}
    same = talk_checks.repeated_question_problems(_two(language, day, day, **apart))
    assert len(same) == 1 and f"examples.{language}.turns.0" in same[0]
    assert talk_checks.repeated_question_problems(_two(language, budget, day, **apart)) == []


def test_two_callers_paths_may_ask_the_same_thing() -> None:
    line = _agent_line("en-IN", "clinic", 1)
    script = _two("en-IN", line, line)
    stages = [
        s.model_copy(update={"step": n}) for s, n in zip(script.stages, (1, 1, 2), strict=True)
    ]
    assert (
        talk_checks.repeated_question_problems(script.model_copy(update={"stages": stages})) == []
    )


def test_two_questions_that_share_their_small_words_stay_two() -> None:
    script = _two(
        "en-IN",
        "When would you like to visit?",
        "When would you like to buy?",
        a="Ask when they want to visit.",
        b="Ask when they want to buy.",
    )
    assert talk_checks.repeated_question_problems(script) == []


def test_the_writer_repairs_what_these_checks_find() -> None:
    context = _talk_context(TALKS["property_enquiry"], "en-IN")
    script = _script("en-IN", LINES["en-IN"]["booked"][0])
    found = " ".join(checked(script, context))
    assert "no calendar" in found and "asks nothing" in found
