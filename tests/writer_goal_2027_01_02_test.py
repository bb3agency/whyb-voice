"""A draft does everything its goal asks for, and says nothing the goal does not.

Four drafts of 2 Jan 2027 were better and still wrong: a goal's first question was lost in two
languages, its last sentence was said twice, a day was asked in two steps, a call ended on "is that
all right?", and students were told of building projects. Here the plan that lost the question is
replayed through the real code, and the judge's findings are mended on recorded answers in Telugu,
Hindi and English. No model is called. The businesses are made up, and the lines said are the
founder's spoken-style file's.

FAILS IF: a part of a goal is lost whatever the plan calls its steps; a judged draft is shown with a
part missing; a mend takes out or changes a step that was right.
"""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest
from apps.api.agents.asked_things import asked_in
from apps.api.agents.linked_details import GIVEN_RULE
from apps.workers import draft_judge, goal_reading, judged_steps, script_writer
from apps.workers.draft_judge import JudgeAsk, Shown, judged
from apps.workers.goal_reading import Part, settled_reading, step_of
from apps.workers.opening_line import opening_request
from apps.workers.script_assist import UnusableAnswerError
from apps.workers.script_writer import WriteRequest, WriteResult, write_script
from apps.workers.step_writer import (
    everyday,
    only_tells,
    parsed_frame,
    told_only,
    without_title,
)
from tests.writer_standard_2027_01_02_test import (
    GOALS,
    LANGUAGES,
    _draft_context,
    _fakes,
    _Model,
    nothing_wrong,
)
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    FaqEntry,
    Objection,
    ScenarioQa,
    StepExamples,
)

GOAL = (
    "Call people who asked about our Lakeside homes on our website. Ask if it is to live in or to "
    "invest, when they plan to buy, and their budget. Then invite them for a site visit and ask "
    "which day and what time they can come. Our sales team will call them to confirm the time. If "
    "they ask the price, say our sales team will share it at the site visit."
)
LIVE = "if it is to live in or to invest"
TOLD = "Our sales team will call them to confirm the time"
every_language = pytest.mark.parametrize("language", LANGUAGES)


def _row(words: str, kind: str, plain: str, step: str = "", **more: Any) -> dict[str, Any]:
    empty = {"asked": "", "say": "", "gives": True}
    return {"words": words, "kind": kind, "plain": plain, "step": step, **empty, **more}


def _step(name: str, does: str, outcome: str, **more: Any) -> dict[str, Any]:
    base = {"ways_out": [], "tasks": [], "notes": [], "finds": []}
    return {"name": name, "does": does, "outcome": outcome, **base, **more}


STEPS = [
    _step("Purpose", "The agent asks if it is to live in or to invest.", "The agent knows it."),
    _step("Timeline", "The agent asks when they plan to buy.", "The agent knows the timeline."),
    _step("Budget", "The agent asks their budget.", "The agent knows the budget."),
    _step("Visit invite", "The agent invites them for a site visit.", "They were invited."),
    _step("Visit time", "The agent asks which day and what time they can come.", "Known."),
    _step("Confirmation", "The agent informs them that the sales team will call.", "Informed."),
]


def _parts(*steps: str) -> list[dict[str, Any]]:
    return [
        _row("Call people who asked about our Lakeside homes on our website", "who", "enquirers"),
        _row(
            "Ask if it is to live in or to invest",
            "ask",
            "if it is to live in or to invest",
            steps[0],
        ),
        _row("when they plan to buy", "ask", "when they plan to buy", steps[1]),
        _row("their budget", "ask", "their budget", steps[2]),
        _row("invite them for a site visit", "do", "invite them for a site visit", steps[3]),
        _row("ask which day and what time they can come", "ask", "day and time", steps[4]),
        _row(TOLD, "tell", "the sales team will call them to confirm the time", steps[5]),
        _row(
            "If they ask the price, say our sales team will share it at the site visit",
            "answer",
            "the price",
            asked="pricing",
            say="our sales team will share it at the site visit",
            gives=False,
        ),
    ]


NAMES = [s["name"] for s in STEPS]
LATER = {"when": "they have moved away", "to": "end"}
HOURS = FaqEntry(question="When are you open?", answer="Every day.")
#: The same plan with its parts on the step after their own, as a model that counted from nought
#: put them, and with none named at all.
PLANS = {
    "as_it_should": {"parts": _parts(*NAMES), "steps": STEPS},
    "one_off": {"parts": _parts(*NAMES[1:], ""), "steps": STEPS},
    "no_names": {"parts": _parts(*[""] * 6), "steps": STEPS},
    "other_names": {"parts": _parts("A", "B", "C", "D", "E", "F"), "steps": STEPS},
    "first_step_left_out": {"parts": _parts("", *NAMES[1:]), "steps": STEPS[1:]},
}


async def _write(
    monkeypatch: pytest.MonkeyPatch,
    language: str,
    plan: dict[str, Any],
    verdicts: list[dict[str, Any]] | None = None,
) -> tuple[WriteResult, _Model]:
    case = GOALS["property"]
    model = _Model(case, language)
    model.verdicts = list(verdicts or [])
    _fakes(monkeypatch, model)
    monkeypatch.setattr("tests.writer_standard_2027_01_02_test._bad_plan", lambda *_a: plan)
    context = replace(_draft_context(case, language), main_task=GOAL)
    return await write_script(WriteRequest("whole", context, outline=True)), model


def _told(result: WriteResult) -> list[str]:
    return [s.instruction for s in result.script.stages]


# --- nothing of the goal is lost ------------------------------------------------------------------


@every_language
@pytest.mark.parametrize("plan", PLANS)
async def test_the_first_question_of_a_goal_is_asked_however_its_plan_names_things(
    plan: str, language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _write(monkeypatch, language, PLANS[plan])
    told = _told(result)
    assert sum("live in" in t for t in told) == 1, told
    at = [
        next(i for i, t in enumerate(told) if w in t) for w in ("live in", "plan to buy", "budget")
    ]
    assert at == sorted(set(at))


@every_language
async def test_a_goal_well_read_is_five_steps_and_one_closing(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    result, _model = await _write(monkeypatch, language, PLANS["as_it_should"])
    assert [s.name for s in result.script.stages] == [
        "Purpose",
        "Timeline",
        "Budget",
        "Visit invite",
        "Close",
    ]
    visit, close = result.script.stages[3:]
    assert "ask which day and what time they can come" in visit.instruction
    assert GIVEN_RULE in visit.instruction
    assert close.instruction == (
        "Tell them our sales team will call them to confirm the time. Thank them and end the call."
    )
    assert [o.outcome for o in result.script.step_outcomes] == [
        "They have said whether it is to live in or to invest.",
        "They have said when they plan to buy.",
        "They have said their budget.",
        "They have said which day and what time they can come.",
        "They know our sales team will call them to confirm the time.",
    ]
    [fact] = result.script.faqs
    assert fact.question == "What about pricing?"
    assert fact.answer.startswith("I don't have that with me. Our sales team will share it")


def test_what_is_told_before_a_question_is_said_with_it() -> None:
    goal = "Tell them their check-up is due. Ask which clinic suits them. If they had it, end."
    raw = {
        "parts": [
            _row("Tell them their check-up is due", "tell", "their check-up is due", "Due"),
            _row("Ask which clinic suits them", "ask", "which clinic suits them", "Clinic"),
            _row("If they had it, end", "end", "They had it already", asked="I had it"),
        ],
        "steps": [
            _step("Due", "Remind them that their check-up is due.", "x"),
            _step(
                "Clinic", "Ask which clinic suits them.", "x", ways_out=[{"when": "a", "to": "Due"}]
            ),
        ],
    }
    read = settled_reading(raw, goal, room=12, books=False)
    assert [s["does"] for s in read.steps] == [
        "First say their check-up is due, then ask which clinic suits them.",
        "Thank them and end the call.",
    ]
    assert {"when": "They had it already", "to": "end"} in read.steps[0]["ways_out"]
    assert read.answers == ()


@every_language
async def test_what_is_answered_when_asked_is_answered_in_one_place(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    steps = [{**s, "ways_out": [{"when": "they ask the price", "to": "end"}, LATER]} for s in STEPS]
    plan = {"parts": _parts(*NAMES), "steps": steps}
    result, _model = await _write(monkeypatch, language, plan)
    ways = [b.when for s in result.script.stages for b in s.branches]
    assert not any("price" in when for when in ways) and any("moved away" in w for w in ways)
    answers = [("What is the price?", "Our team will share it.")]
    script = CallScript(
        schema_version=2,
        faqs=[FaqEntry(question="Price?", answer="At the visit."), HOURS],
        objections=[
            Objection(objection="They ask the price", response="Come and see."),
            Objection(objection="It is too far", response="We are close by."),
        ],
        stages=[
            ConversationStage(
                id="a",
                name="A",
                instruction="Ask.",
                qa=[ScenarioQa(question="What is the price?", answer="Visit us.")],
            )
        ],
    )
    once = script_writer.with_goal_answers(script, answers)
    assert [f.question for f in once.faqs] == ["When are you open?", "What is the price?"]
    assert [o.objection for o in once.objections] == ["It is too far"]
    assert once.stages[0].qa == []
    assert script_writer.with_goal_answers(script, []) is script


#: What a business has, in its own facts, and the line that says so.
HAS = {
    "te-IN": ("మా దగ్గర ఇళ్ళు మాత్రమే ఉన్నాయి", "flats మా దగ్గర లేవండి, ఇళ్ళు మాత్రమే ఉన్నాయి."),
    "hi-IN": ("हम सिर्फ दाँतों का इलाज करते हैं", "आँखों का इलाज हमारे यहाँ नहीं है जी, सिर्फ दाँतों का है।"),
    "en-IN": ("We teach only maths and science", "We don't teach art, only maths and science."),
}


@every_language
def test_a_person_who_asks_for_something_else_is_told_what_there_is(language: str) -> None:
    fact, line = HAS[language]

    def told(has: str, said: str, known: str = fact) -> list[str]:
        raw = {"objections": [], "only_has": {"has": has, "line": said}}
        frame = parsed_frame(raw, placed=True, language=language, known=f"Open daily\n{known}")
        return [o.response for o in frame.objections]

    assert told(fact, line) == [line]
    # Only what a fact says word for word, in the call's letters, and with nothing asked after it.
    assert told("we have only castles", line) == [] and told("", line) == []
    assert told(fact, "") == [] and told(fact, line, known="Open daily") == []
    if language != "en-IN":
        assert told(fact, "We do not have that.") == []
    assert parsed_frame({"only_has": "x"}, placed=True).objections == ()


def test_a_call_that_only_tells_keeps_its_telling() -> None:
    raw = {
        "parts": [_row("Tell them the shop is open on Sunday", "tell", "it is open", "News")],
        "steps": [_step("News", "Tell them the shop is open on Sunday.", "x")],
    }
    read = settled_reading(raw, "Tell them the shop is open on Sunday.", room=12, books=None)
    assert [s["name"] for s in read.steps] == ["News", "Close"]


@pytest.mark.parametrize(
    ("does", "want"),
    [
        ("The agent asks which course they want.", "Ask which course they want."),
        ("Ask their class, and go straight on once they answer.", "Ask their class."),
        ("Help them go to the next screen.", "Help them go to the next screen."),
        ("Ask whether they discuss fees.", "Ask whether they discuss fees."),
    ],
)
def test_a_step_says_what_the_agent_does_and_hurries_nobody(does: str, want: str) -> None:
    assert goal_reading._does({"does": does}) == want


def test_a_line_written_where_a_step_goes_is_the_goals_own_words() -> None:
    goal = "Ask which country. Invite them for free counselling at our office."
    raw = {
        "parts": [
            _row("Ask which country", "ask", "which country", "Country"),
            _row(
                "Invite them for free counselling at our office",
                "do",
                "invite them for free counselling at our office",
                "Counselling",
            ),
        ],
        "steps": [
            _step("Country", "Ask which country.", "x"),
            _step(
                "Counselling",
                "You will have counselling at our office, thanks, goodbye.",
                "The agent has invited them.",
            ),
        ],
    }
    read = settled_reading(raw, goal, room=12, books=False)
    assert read.steps[1]["does"] == "Invite them for free counselling at our office."
    assert read.steps[1]["outcome"] == "They have said yes or no to it."


# --- the judge ------------------------------------------------------------------------------


PARTS = [
    Part("Ask their budget", "ask", "their budget"),
    Part("invite them to visit", "do", "invite them to visit"),
]
ASK = JudgeAsk(
    goal="Ask their budget, invite them to visit and ask the day.",
    parts=PARTS,
    steps=[
        Shown("Budget", "Ask their budget."),
        Shown("Visit", "Invite them."),
        Shown("Close", ""),
    ],
    lines=[("stages.0.examples.en-IN.turns.0", "Is it in September?", 1), ("x", "Bye, sir.", 3)],
)


def _verdict(**changes: Any) -> dict[str, Any]:
    done = [{"part": 1, "step": 1}, {"part": 2, "step": 2}]
    return {"did": done, "missing": [], "same": [], "why_said": True, "lines": [], **changes}


def test_a_judge_that_leaves_a_part_out_is_asked_again() -> None:
    assert judged(_verdict(), ASK).clean
    for did in ([], [{"part": 1, "step": 1}], [{"part": 1, "step": 9}, {"part": 2, "step": 1}]):
        with pytest.raises(UnusableAnswerError):
            judged(_verdict(did=did), ASK)


def test_a_judge_is_held_to_what_it_was_shown() -> None:
    lines = [
        {"line": 1, "fault": "added", "words": "in September", "better": "When?"},
        {"line": 1, "fault": "added", "words": "in October", "better": "When?"},
        {"line": 2, "fault": "ends_early", "words": "Bye", "better": ""},
        {"line": 7, "fault": "added", "words": "x", "better": "x"},
        {"line": 1, "fault": "unheard of", "words": "in", "better": "x"},
    ]
    missing = [
        {"words": "ask the day", "kind": "ask", "plain": "the day"},
        {"words": "offer a discount", "kind": "tell", "plain": "a discount"},
        {"words": "Ask their budget", "kind": "ask", "plain": "their budget"},
    ]
    same = [{"step": 2, "other": 1}, {"step": 1, "other": 1}, {"step": 1, "other": 8}]
    found = judged(_verdict(lines=lines, missing=missing, same=same, why_said=False), ASK)
    assert [f.better for f in found.lines] == ["When?"]
    assert [p.words for p in found.missing] == ["ask the day"]
    assert found.same == ((0, 1),) and not found.why_said and not found.clean


def _asked_of(request: str, **changes: Any) -> dict[str, Any]:
    return {**nothing_wrong(request), **changes}


@every_language
async def test_a_part_no_step_does_is_put_in_and_judged_again(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The plan read the goal without its first question, and only the judge can tell."""
    short = {"parts": _parts(*NAMES)[2:], "steps": STEPS[1:]}
    lost = {
        "words": "Ask if it is to live in or to invest",
        "kind": "ask",
        "plain": "if it is to live in or to invest",
    }
    did = [{"part": n, "step": 1} for n in range(1, 6)]
    result, model = await _write(
        monkeypatch, language, short, [{"did": did, "missing": [lost], "same": [], "lines": []}]
    )
    assert "live in" in _told(result)[0]
    rounds = [d for i, d in model.asked if i == draft_judge.JUDGE_INSTRUCTION]
    assert len(rounds) == 2 and "live in or to invest" in rounds[1].partition("The steps:")[2]


@every_language
async def test_a_step_whose_lines_never_do_its_part_ends_up_told_to(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    did = [{"part": n, "step": s} for n, s in enumerate((1, 2, 3, 4, 4, 5), 1)]
    never = {"did": [{"part": 1, "step": 0}, *did[1:]], "missing": [], "same": [], "lines": []}
    result, model = await _write(monkeypatch, language, PLANS["as_it_should"], [never] * 9)
    first = result.script.stages[0]
    assert "live in" in first.instruction and not first.examples
    assert all(s.examples for s in result.script.stages[1:])
    rounds = [d for i, d in model.asked if i == draft_judge.JUDGE_INSTRUCTION]
    assert len(rounds) == script_writer.JUDGE_MENDS + 1


@every_language
async def test_two_steps_with_one_job_are_one(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    did = [{"part": n, "step": s} for n, s in enumerate((1, 2, 3, 4, 4, 5), 1)]
    twice = {"did": did, "missing": [], "same": [{"step": 2, "other": 3}], "lines": []}
    result, _model = await _write(monkeypatch, language, PLANS["as_it_should"], [twice])
    assert [s.name for s in result.script.stages] == [
        "Purpose",
        "Timeline",
        "Visit invite",
        "Close",
    ]
    assert [s.step for s in result.script.stages] == [1, 2, 3, 4]
    assert "budget" in result.script.stages[1].instruction


def test_a_line_that_adds_something_is_said_without_it_or_left_out() -> None:
    said = StepExamples(turns=["Which day, this weekend?", "Which day?"], busy="Call me later.")
    stage = ConversationStage(id="a", name="A", instruction="Ask.", examples={"en-IN": said})
    script = CallScript(schema_version=2, stages=[stage, stage.model_copy(update={"id": "b"})])
    paths = ["stages.0.examples.en-IN.turns.0", "stages.0.examples.en-IN.busy", "opening_line"]
    out = script_writer.without_lines(script, paths)
    assert out.stages[0].examples["en-IN"].turns == ["Which day?"]
    assert out.stages[0].examples["en-IN"].busy == ""
    assert out.stages[1] == script.stages[1]
    both = [f"stages.0.examples.en-IN.turns.{n}" for n in (0, 1)]
    assert len(script_writer.without_lines(script, both).stages[0].examples["en-IN"].turns) == 1


def test_a_part_with_no_plain_words_is_no_step() -> None:
    assert step_of(Part("బడ్జెట్ అడగాలి", "ask", "")) is None
    made = step_of(Part("Ask their budget", "ask", "their budget"))
    assert made is not None and made.does == "Ask their budget."
    empty = script_writer.ScriptPlan((), "outline")
    assert judged_steps.without_same(empty, []) == (empty, ())


# --- how it is said -------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("line", "want"),
    [
        ("Hello {{lead_name}} sir, is now fine?", "Hello {{lead_name}}, is now fine?"),
        ("Sir, which clinic suits you?", "Which clinic suits you?"),
        ("సరే మేడమ్, ఏ రోజు?", "సరే, ఏ రోజు?"),
        ("कौन सा दिन ठीक है सर?", "कौन सा दिन ठीक है?"),
        ("Is it near Sir Ganga Ram Hospital?", "Is it near Sir Ganga Ram Hospital?"),
        ("क्या सर दर्द है?", "क्या सर दर्द है?"),
    ],
)
def test_nobody_is_called_sir_before_they_are_known(line: str, want: str) -> None:
    assert without_title(line) == want
    if line != want:
        assert everyday(line, "en-IN", allowed="Always say sir, please") == line


@pytest.mark.parametrize(
    ("line", "want"),
    [
        ("Our team will call you. Is that all right?", "Our team will call you."),
        ("మా టీమ్ call చేస్తుంది. సరిపోతుందా?", "మా టీమ్ call చేస్తుంది."),
        ("हमारी टीम कॉल करेगी। ठीक है?", "हमारी टीम कॉल करेगी।"),
        ("Which day?", "Which day?"),
    ],
)
def test_a_line_that_tells_asks_nothing_after(line: str, want: str) -> None:
    assert told_only(line) == want


@every_language
async def test_the_writers_are_told_why_they_call_and_to_keep_to_it(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    _result, model = await _write(monkeypatch, language, PLANS["as_it_should"])
    asked = [d for i, d in model.asked if i == script_writer.STEP_INSTRUCTION]
    assert asked and all("only about what the owner asks for here" in d for d in asked)
    context = _draft_context(GOALS["property"], language)
    brief = replace(context.written_brief(), why="enquired about our homes")
    told = opening_request(brief)
    assert "enquired about our homes" in told and "did not only look" in told
    assert "did not only look" not in opening_request(context.written_brief())


async def test_a_step_that_only_tells_is_told_to_ask_nothing(monkeypatch: Any) -> None:
    result, _model = await _write(monkeypatch, "en-IN", PLANS["as_it_should"])
    assert result.plan is not None
    assert [only_tells(s) for s in result.plan.steps] == [False, False, False, False, True]
    assert len(asked_in(result.plan.steps[3].intent).things) == 1
