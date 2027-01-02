"""A plain goal, as an owner types one, is what the draft is written to.

Two goals were drafted three times on production on 2 Jan 2027. What came back for the plan had lost
the goal's parts, or had called the owner's order to the agent its words, and nothing noticed: the
trade's ready-made call stood in their place, a step was made of a judge's remark about the script
("Script does not provide a section to address"), four questions were asked in one breath, an order
was kept as the answer to read out, and a question about the courses was met with the step's
question again.

The model's answers here have the shapes that failed. No model is called; the business is made up.

FAILS IF: a part of a goal is not a step of its own, whatever came back for the plan; anything a
checker writes about a script is in one; the owner's order to the agent is a step, or is kept as
words to say; a question is answered with a question, with "I don't know" alone or with a promise
nobody keeps; a draft takes the examples of the business as it was; or an owner is asked about a
line that is not in the script they see.
"""

from __future__ import annotations

import json
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import pytest
from apps.api.agents.asked_things import asked_in
from apps.api.agents.business_fit import UNKNOWN, BusinessFit
from apps.api.agents.script_plan import plan_from_playbook
from apps.api.agents.script_questions import named_language, owner_question, still_stands
from apps.api.agents.starter_plans import PlanStep as OwnStep
from apps.api.agents.starters import trade_for, vertical_of
from apps.api.agents.trade_playbooks import playbook_for
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.tenancy import business_copy
from apps.workers import draft_judge, goal_reading, honest_answers, script_writer, step_writer
from apps.workers.answers_first import (
    answer_in,
    answered_or_out,
    in_their_language,
    only_does_not_know,
    without_promises,
)
from apps.workers.draft_judge import JudgeAsk, Shown, judged
from apps.workers.goal_reading import (
    code_parts,
    part_from,
    read_parts,
    reading_problems,
    settled_reading,
    unread,
)
from apps.workers.goal_tries import NOT_ASKED, Goal, callers, goal_of, kept_parts
from apps.workers.script_assist import JsonAnswer
from apps.workers.script_sim_gate import Finding, _put_right
from apps.workers.script_writer import WriteRequest, WriteResult, write_script
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from tests.writer_goal_2027_01_02_test import _row, _step
from tests.writer_standard_2027_01_02_test import (
    GOALS,
    LANGUAGES,
    NO_CALENDAR,
    _draft_context,
    _fakes,
    _Model,
    nothing_wrong,
)
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    Objection,
    ScenarioQa,
    StepExamples,
)

every_language = pytest.mark.parametrize("language", LANGUAGES)

PLAIN = (
    "Call students who enquired about studying abroad. Find out which country and course they "
    "want, when they want to go, their marks, and if they have written IELTS. Invite them to a "
    "free counselling session at our office."
)
FULLER = (
    "Call students who filled the form on our website about studying abroad. Ask which country "
    "they want, bachelor's or master's, when they want to go, their marks, and if they have "
    "written IELTS or PTE. Answer their doubts about fees and visa honestly. Invite them to a free "
    "counselling session at our Lakeside office or on a video call, and ask which day and time "
    "suits them."
)
ORDER = "Answer their doubts about fees and visa honestly"
SESSION = "a free counselling session at our Lakeside office or on a video call"
#: What each step of the two must be about, in the owner's order.
WANTED = {
    PLAIN: ("country", "when they want", "marks", "ielts", "counselling"),
    FULLER: ("country", "master", "when they want", "marks", "ielts", "counselling"),
}
#: The judge's remarks, as they came.
REMARKS = (
    "The owner's request lists specific information to gather (country and course and when and "
    "marks and IELTS) and no part was provided for these in the 'Its parts' section",
    "The script does not provide a section to address doubts about fees or visa processes",
)

PARTS = [
    _row("Call students who enquired about studying abroad", "who", "students who enquired"),
    _row("which country and course they want", "ask", "which country and course", "Country"),
    _row("when they want to go", "ask", "when they want to go", "When"),
    _row("their marks", "ask", "their marks", "Marks"),
    _row("if they have written IELTS", "ask", "if they have written IELTS", "IELTS"),
    _row("Invite them to a free counselling session at our office", "do", "invite them", "Invite"),
]
STEPS = [
    _step("Country", "Ask which country and course they want.", "Known."),
    _step("When", "Ask when they want to go.", "Known."),
    _step("Marks", "Ask their marks.", "Known."),
    _step("IELTS", "Ask if they have written IELTS.", "Known."),
    _step("Invite", "Invite them to a free counselling session at our office.", "Invited."),
    _step("Close", "Thank them and end the call.", "Thanked."),
]
#: The reading of `FULLER` that was believed: one step for four questions, the owner's order and the
#: invitation as answers in their own words, and the day left to the close.
MISREAD = {
    "parts": [
        _row("which country they want", "ask", "the country", "Country"),
        _row("bachelor's or master's", "ask", "the level", "Their plans"),
        _row("when they want to go", "ask", "the intake", "Their plans"),
        _row("their marks", "ask", "the marks", "Their plans"),
        _row("if they have written IELTS or PTE", "ask", "the test", "Their plans"),
        _row(ORDER, "answer", "fees and visa", asked="What about fees and visa?", say=ORDER),
        _row(SESSION, "answer", "the session", asked="What about the session?", say=SESSION),
        _row("which day and time suits them", "ask", "the day", "Close"),
    ],
    "steps": [
        _step("Country", "Ask which country they want.", "Known."),
        _step("Their plans", "Understand their plans - level, intake, marks and test.", "Known."),
        _step("Doubts", "Answer their doubts about fees and visa.", "Answered."),
        _step("Close", "Thank them, take the day and time, and end the call.", "Thanked."),
    ],
}
TRADES = {
    "parts": [],
    "steps": [
        _step("Welcome", "Ask what they are looking for.", "Known."),
        _step("Offer two weekday times", "Offer two weekday times to pick from.", "Picked."),
        _step("Close", "Thank them.", "Thanked."),
    ],
}
#: (goal, what came back for the plan), None where nothing did.
LOST: dict[str, tuple[str, dict[str, Any] | None]] = {
    "as_it_should": (PLAIN, {"parts": PARTS, "steps": STEPS}),
    "no_parts": (PLAIN, {"parts": [], "steps": STEPS}),
    "no_parts_key": (PLAIN, {"steps": STEPS}),
    "one_step_without_an_outcome": (
        PLAIN,
        {"parts": PARTS, "steps": [*STEPS[:-1], {**STEPS[-1], "outcome": ""}]},
    ),
    "parts_reworded": (
        PLAIN,
        {"parts": [{**p, "words": f"the {p['plain']}"} for p in PARTS], "steps": STEPS},
    ),
    "the_trades_call": (PLAIN, TRADES),
    "no_steps": (PLAIN, {"parts": PARTS, "steps": []}),
    "nothing_came": (PLAIN, None),
    "misread": (FULLER, MISREAD),
    "fuller_no_parts": (FULLER, TRADES),
    "fuller_nothing_came": (FULLER, None),
}


class _Plain(_Model):
    """The recorded model with a plan that failed, and steps that ask a question back."""

    def __init__(self, language: str, plan: dict[str, Any] | None) -> None:
        super().__init__(GOALS["property"], language)
        self.plan = plan
        self.pushes = False
        self.remark = ""

    def _step(self) -> dict[str, Any]:
        out = super()._step()
        if self.pushes:
            out["qa"] = [
                {"question": "Which courses are there?", "answer": "Which course do you want?"}
            ]
        return out

    async def __call__(self, description: str, instruction: str, **kw: Any) -> Any:
        if instruction == script_writer.OUTLINE_INSTRUCTION and self.plan is None:
            self.asked.append((instruction, description))
            raise ProblemError.business_rule("assist_answer_unusable", "No.")
        if instruction == draft_judge.JUDGE_INSTRUCTION and self.remark:
            self.verdicts = [_remarked(description, self.remark)]
        return await super().__call__(description, instruction, **kw)


def _remarked(description: str, remark: str) -> dict[str, Any]:
    """A judge that says of everything what it thinks of the script: the goal's words with its
    remark for them, and the remark as the better line of every line it was shown."""
    lines = description.partition("The lines:\n")[2].splitlines()
    missing = [{"words": w, "kind": "ask", "plain": remark} for w in (ORDER, SESSION, remark)]
    return {
        **nothing_wrong(description),
        "missing": missing,
        "lines": [
            {
                "line": n,
                "fault": "off_the_goal",
                "words": line.partition("] ")[2][:12].strip(),
                "better": remark,
            }
            for n, line in enumerate(lines, 1)
        ],
    }


async def _write(
    monkeypatch: pytest.MonkeyPatch,
    language: str,
    shape: str = "as_it_should",
    *,
    model: _Plain | None = None,
    goal: str = "",
) -> tuple[WriteResult, _Plain]:
    asked, plan = LOST[shape]
    model = model or _Plain(language, plan)
    _fakes(monkeypatch, model)
    monkeypatch.setattr(
        "tests.writer_standard_2027_01_02_test._bad_plan", lambda *_a: model.plan or {}
    )
    context = replace(
        _draft_context(GOALS["property"], language), main_task=goal or asked, details=None
    )
    return await write_script(WriteRequest("whole", context)), model


def _all_words(script: CallScript) -> str:
    return json.dumps(script.model_dump(mode="json"), ensure_ascii=False)


# --- the goal is the plan, one question a step ---------------------------------------------------


@every_language
@pytest.mark.parametrize("shape", LOST)
async def test_each_part_of_the_goal_is_a_step_whatever_came_back(
    monkeypatch: pytest.MonkeyPatch, shape: str, language: str
) -> None:
    result, _model = await _write(monkeypatch, language, shape)
    wanted = WANTED[LOST[shape][0]]
    assert all(len(asked_in(s.instruction).things) <= 1 for s in result.script.stages)
    told = [s.instruction.casefold() for s in result.script.stages]
    places = [next((i for i, t in enumerate(told) if w in t), None) for w in wanted]
    assert None not in places, told
    assert places == sorted(places) and len(set(places)) == len(wanted), told
    # A step for each and the close: none nobody asked for, and none that asks two things.
    assert len(told) == len(wanted) + 1, told
    if LOST[shape][0] == FULLER:
        [invite] = [t for t in told if "counselling" in t]
        assert "day and time" in invite and "day" not in told[-1]
    # What its rehearsal needs to play this goal's own callers.
    assert result.plan is not None and result.plan.traced and result.plan.why
    goal = goal_of({"parts": kept_parts(result.plan.parts)}, LOST[shape][0])
    assert goal is not None and len(goal.steps) >= len(wanted) and len(callers(goal)) == 5


async def test_the_judge_is_shown_the_parts(monkeypatch: pytest.MonkeyPatch) -> None:
    _result, model = await _write(monkeypatch, "te-IN", "no_parts")
    shown = [d for i, d in model.asked if i == draft_judge.JUDGE_INSTRUCTION]
    assert shown and "none listed" not in shown[0] and "their marks" in shown[0]


async def test_a_plan_that_was_lost_is_said_so(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    await _write(monkeypatch, "en-IN", "nothing_came")
    said = {r.message for r in caplog.records if r.levelname == "WARNING"}
    assert {"script_plan_refused", "script_plan_from_goal_parts"} <= said


def test_an_answer_with_no_parts_is_sent_back() -> None:
    assert (
        reading_problems({"parts": [], "steps": STEPS}, PLAIN, plain=True)[0]
        == goal_reading.NO_PARTS
    )
    assert reading_problems({"steps": STEPS}, "", plain=True) == []
    # An owner's own list is its steps, whether or not its parts were sorted.
    assert reading_problems({"steps": STEPS}, PLAIN) == []


async def test_a_goal_code_cannot_read_is_read_by_one_small_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    goal = "విద్యార్థులకు call చేయండి. వాళ్ళ marks అడగండి. వాళ్ళని office కి రమ్మనండి."
    rows = [
        _row("విద్యార్థులకు call చేయండి", "who", "students"),
        _row("వాళ్ళ marks అడగండి", "ask", "their marks"),
        _row("వాళ్ళని office కి రమ్మనండి", "do", "invite them to the office"),
    ]

    class _Reads(_Plain):
        async def __call__(self, description: str, instruction: str, **kw: Any) -> Any:
            if instruction != script_writer.PARTS_INSTRUCTION_ALONE:
                return await super().__call__(description, instruction, **kw)
            self.asked.append((instruction, description))
            value = kw["parse"]({"parts": rows})
            return JsonAnswer(value=value, capability=None, model="m")  # type: ignore[arg-type]

    model = _Reads("te-IN", None)
    result, _ = await _write(monkeypatch, "te-IN", model=model, goal=goal)
    told = " ".join(s.instruction for s in result.script.stages)
    assert "their marks" in told and "office" in told
    assert sum(i == script_writer.PARTS_INSTRUCTION_ALONE for i, _d in model.asked) == 1


# --- what code reads of a goal -------------------------------------------------------------------


@pytest.mark.parametrize(
    ("goal", "kinds"),
    [
        (PLAIN, ["who", *["ask"] * 4, "do"]),
        (FULLER, ["who", *["ask"] * 5, "answer", "do", "ask"]),
    ],
)
def test_code_reads_these_goals_whole(goal: str, kinds: list[str]) -> None:
    parts = code_parts(goal)
    assert [p.kind for p in parts] == kinds and unread(parts, goal) == []
    assert all(p.words in goal for p in parts)


@pytest.mark.parametrize(
    ("said", "kinds"),
    [
        ("If they ask the price, say our team will share it.", ["answer"]),
        ("Tell them that the camp is on Sunday.", ["tell"]),
        ("After the call our team sends the form.", ["after"]),
        ("Invite them on Sunday and ask how many will come.", ["do", "ask"]),
        # Not placed, so not guessed at: none of these is a step.
        ("Be polite.", []),
        ("They are mostly parents.", []),
        ("వాళ్ళ marks అడగండి.", []),
    ],
)
def test_a_sentence_is_read_for_what_it_is_or_not_at_all(said: str, kinds: list[str]) -> None:
    assert [p.kind for p in code_parts(said)] == kinds


def test_an_answer_read_by_code_says_who_will_tell_them() -> None:
    [part] = code_parts("If they ask the price, say our team will share it.")
    assert (part.say, part.gives) == ("our team will share it", False)
    assert part.asked == "What about the price?"


def test_the_model_is_believed_only_where_code_cannot_read() -> None:
    goal = "Ask their marks. They are mostly parents."
    rows = [
        _row("Ask their marks", "answer", "marks", say="Ask their marks"),
        _row("They are mostly parents", "rule", "they are mostly parents"),
    ]
    found = read_parts(goal_reading.parts_of({"parts": rows}, goal), goal)
    assert [p.kind for p in found] == ["ask", "rule"]


# --- an order to the agent is no line of its own --------------------------------------------------


def test_an_order_is_a_question_to_answer_and_never_its_answer() -> None:
    read = settled_reading(MISREAD, FULLER, room=12, books=False, fills=True)
    assert read.answers == ()
    assert read.doubts == ("What about fees?", "What about visa?")
    assert not any("doubt" in f"{s['name']} {s['does']}".casefold() for s in read.steps)


@every_language
async def test_what_it_must_answer_is_asked_of_the_facts_and_then_honestly(
    monkeypatch: pytest.MonkeyPatch, language: str
) -> None:
    result, model = await _write(monkeypatch, language, "misread")
    said = _all_words(result.script)
    assert ORDER not in said and "honestly" not in said
    assert all(f.answer != SESSION for f in result.script.faqs)
    [frame] = [d for i, d in model.asked if i == step_writer.FRAME_INSTRUCTION]
    assert "What about fees? What about visa?" in frame and "what the facts say" in frame
    [honest] = [d for i, d in model.asked if i == honest_answers.INSTRUCTION]
    assert "- What about fees?" in honest, "the frame here answered neither"


# --- nothing a checker writes is in a script ------------------------------------------------------


@every_language
@pytest.mark.parametrize("remark", REMARKS)
@pytest.mark.parametrize("shape", ["no_parts", "misread", "nothing_came"])
async def test_a_judges_remark_is_nowhere_in_the_script(
    monkeypatch: pytest.MonkeyPatch, shape: str, remark: str, language: str
) -> None:
    clean, _ = await _write(monkeypatch, language, shape)
    model = _Plain(language, LOST[shape][1])
    model.remark = remark
    result, _ = await _write(monkeypatch, language, shape, model=model)
    said = _all_words(result.script)
    for words in ("section", "provide", "Its parts", "owner's request", "The script"):
        assert words not in said
    assert [s.name for s in result.script.stages] == [s.name for s in clean.script.stages]


def test_a_judge_points_at_the_goal_and_the_goal_is_read() -> None:
    ask = JudgeAsk(goal=PLAIN, parts=[], steps=[Shown("A", "a")], lines=[])
    words = "Find out which country and course they want, when they want to go, their marks"
    row = {"words": words, "kind": "do", "plain": REMARKS[0], "step": "Section"}
    lost = judged({"did": [], "missing": [row]}, ask).missing
    assert [p.plain for p in lost] == [
        "which country and course they want",
        "when they want to go",
        "their marks",
    ]
    for made_up in (REMARKS[0], "Ask their blood group"):
        found = judged({"did": [], "missing": [{"words": made_up}]}, ask)
        assert found.missing == () and found.unread == ()
    assert set(draft_judge._PROPERTIES["missing"]["items"]["properties"]) == {"words"}  # type: ignore[index]


def test_words_code_cannot_read_are_read_and_not_dropped() -> None:
    goal = "వాళ్ళ marks అడగండి."
    ask = JudgeAsk(goal=goal, parts=[], steps=[Shown("A", "a")], lines=[])
    found = judged({"did": [], "missing": [{"words": "వాళ్ళ marks అడగండి"}]}, ask)
    assert found.unread == ("వాళ్ళ marks అడగండి",) and not found.clean


async def test_a_part_only_the_judge_saw_in_another_language_gets_its_step(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The plan left a Telugu question out. The judge copies its words and nothing else, and a
    reading of those words alone says what the step is."""
    lost = "వాళ్ళ marks అడగండి"
    goal = f"విద్యార్థులకు call చేయండి. ఏ దేశం కావాలో అడగండి. {lost}. వాళ్ళని office కి రమ్మనండి."
    parts = [
        _row("విద్యార్థులకు call చేయండి", "who", "students"),
        _row("ఏ దేశం కావాలో అడగండి", "ask", "which country they want", "Country"),
        _row("వాళ్ళని office కి రమ్మనండి", "do", "invite them to the office", "Invite"),
    ]
    steps = [
        _step("Country", "Ask which country they want.", "Known."),
        _step("Invite", "Invite them to the office.", "Invited."),
        _step("Close", "Thank them and end the call.", "Thanked."),
    ]

    class _Points(_Plain):
        async def __call__(self, description: str, instruction: str, **kw: Any) -> Any:
            if instruction == script_writer.PARTS_INSTRUCTION_ALONE:
                self.asked.append((instruction, description))
                value = kw["parse"]({"parts": [_row(lost, "ask", "their marks")]})
                return JsonAnswer(value=value, capability=None, model="m")  # type: ignore[arg-type]
            if instruction == draft_judge.JUDGE_INSTRUCTION and "marks?" not in description:
                done = nothing_wrong(description)
                known = "their marks" in description.partition("The steps:")[2]
                self.verdicts = [{**done, "missing": [] if known else [{"words": lost}]}]
            return await super().__call__(description, instruction, **kw)

    model = _Points("te-IN", {"parts": parts, "steps": steps})
    result, _ = await _write(monkeypatch, "te-IN", model=model, goal=goal)
    told = [s.instruction for s in result.script.stages]
    places = [next(i for i, t in enumerate(told) if w in t) for w in ("country", "marks", "office")]
    assert places == sorted(places), told
    [asked] = [d for i, d in model.asked if i == script_writer.PARTS_INSTRUCTION_ALONE]
    assert lost in asked and "దేశం" not in asked


@pytest.mark.parametrize(
    ("words", "plain", "kept"),
    [
        ("their marks", "their marks", "their marks"),
        ("their marks", REMARKS[0], "their marks"),
        ("their marks", "not covered by any of the steps", "their marks"),
        ("Find out which country they want", "", "which country they want"),
    ],
)
def test_a_parts_plain_words_are_the_owners_or_are_not_used(
    words: str, plain: str, kept: str
) -> None:
    goal = "Find out which country they want. Ask their marks."
    part = part_from({"words": words, "kind": "ask", "plain": plain}, goal)
    assert part is not None and part.plain == kept


def test_words_in_another_language_take_no_remark() -> None:
    goal = "వాళ్ళ marks అడగండి"
    row = {"words": goal, "kind": "ask"}
    good = part_from({**row, "plain": "their marks"}, goal)
    bad = part_from({**row, "plain": REMARKS[1]}, goal)
    assert good is not None and good.plain == "their marks"
    assert bad is not None and bad.plain == "" and goal_reading.step_of(bad) is None


@pytest.mark.parametrize(
    ("line", "better", "kept"),
    [
        ("Hello, it is free, goodbye.", "Hello, it is free.", True),
        ("Which day suits you?", "This line should be removed.", False),
        ("Which day suits you?", REMARKS[1], False),
        ("Which day suits you?", "", False),
    ],
)
def test_a_judges_better_line_only_cuts(line: str, better: str, kept: bool) -> None:
    assert script_writer._from_these(better, f"{line} {PLAIN}") is kept


# --- an answer first ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("line", "answer"),
    [
        ("Which course do you want?", ""),
        ("I don't know.", ""),
        ("Sorry, I don't know that.", ""),
        ("నాకు తెలియదు అండి.", ""),
        ("It is free. Which day suits you?", "It is free."),
        ("I don't know the fee for that course.", "I don't know the fee for that course."),
    ],
)
def test_a_question_is_answered_or_has_no_answer(line: str, answer: str) -> None:
    assert answer_in(line) == answer


def _held() -> CallScript:
    return CallScript(
        schema_version=2,
        objections=[
            Objection(objection="Which courses are there?", response="Which one do you want?"),
            Objection(objection="They are busy", response="When shall I call you back?"),
        ],
        stages=[
            ConversationStage(
                id="a",
                name="Course",
                instruction="Ask which course they want.",
                examples={
                    "en-IN": StepExamples(
                        turns=["Which course do you want?", "I will call you back tomorrow."],
                        busy="No problem. I will call you back later.",
                    )
                },
                qa=[
                    ScenarioQa(question="Is it free?", answer="Yes, it is free. Shall we book?"),
                    ScenarioQa(question="Where can I read more?", answer="Which course is it?"),
                ],
            )
        ],
    )


def test_a_question_asked_back_goes_and_is_handed_over() -> None:
    script, lost = answered_or_out(_held(), "")
    assert lost == ["Which courses are there?", "Where can I read more?"]
    assert [o.objection for o in script.objections] == ["They are busy"]
    assert [q.answer for q in script.stages[0].qa] == ["Yes, it is free."]
    # What an owner typed is theirs, whatever it does.
    assert answered_or_out(_held(), "Which one do you want?")[0].objections == _held().objections


def test_a_promise_nobody_can_keep_goes_and_the_rest_stays() -> None:
    script = without_promises(_held(), NO_CALENDAR, "")
    said = script.stages[0].examples["en-IN"]
    assert said.turns == ["Which course do you want?"] and said.busy == "No problem."
    able = replace(NO_CALENDAR, call_backs=True, booking_tool=True)
    assert without_promises(_held(), able, "") == _held()
    assert without_promises(_held(), None, "") == _held()


@every_language
async def test_what_a_step_only_asks_back_is_answered_honestly(
    monkeypatch: pytest.MonkeyPatch, language: str
) -> None:
    model = _Plain(language, LOST["as_it_should"][1])
    model.pushes = True
    result, _ = await _write(monkeypatch, language, model=model)
    assert all(not s.qa for s in result.script.stages)
    [asked] = [d for i, d in model.asked if i == honest_answers.INSTRUCTION]
    assert "- Which courses are there?" in asked


def test_a_line_filed_under_another_language_goes() -> None:
    """A Hindi question among a Telugu step's, and an English push-back on a Telugu call."""
    telugu, hindi = "ఏ దేశం వెళ్ళాలి అనుకుంటున్నారు?", "क्या आप admission भी करवाते हैं?"
    stage = ConversationStage(
        id="a",
        name="Country",
        instruction="Ask which country.",
        examples={
            "te-IN": StepExamples(turns=[telugu, hindi], confused=hindi),
            "hi-IN": StepExamples(turns=[hindi, telugu]),
        },
        qa=[
            ScenarioQa(question=hindi, answer="Yes, we do."),
            ScenarioQa(question="Do you do the admission?", answer="Yes, we do."),
        ],
    )
    script = CallScript(
        schema_version=2,
        stages=[stage],
        objections=[Objection(objection="Do you coach?", response="No, we do not.")],
    )
    out = in_their_language(script, "te-IN", "")
    assert out.objections == []
    assert [q.question for q in out.stages[0].qa] == ["Do you do the admission?"]
    said = out.stages[0].examples
    assert said["te-IN"].turns == [telugu] and said["te-IN"].confused == ""
    assert said["hi-IN"].turns == [hindi], "the other language the agent speaks keeps its own"
    assert in_their_language(script, "te-IN", f"{hindi} No, we do not.").objections


def test_i_dont_know_alone_is_no_honest_answer() -> None:
    assert only_does_not_know("I don't know.") and only_does_not_know("నాకు తెలియదు అండి")
    assert not only_does_not_know("I don't have the course list with me.")


# --- the business as it is ------------------------------------------------------------------------


def test_a_fit_read_before_the_business_changed_lends_only_its_rails() -> None:
    fit = BusinessFit(
        takes_bookings=True,
        objections=(("Are there flats available now?", "Say what there is."),),
        example_questions=("Are there flats?",),
        caller_noun="buyers",
        sensitive=frozenset({"legal_advice"}),
        connects_urgent=True,
    )
    old = fit.rails_alone()
    assert old.objections is None and old.example_questions == () and old.caller_noun is None
    assert old.sensitive == {"legal_advice"} and old.connects_urgent


async def test_the_copy_is_old_from_the_change_until_its_run_has_read_it() -> None:
    created = await create_org_with_receptionist(
        name="Lakeside",
        slug=f"copy-{uuid7().hex[-10:]}",
        vertical_template="real_estate",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id, now = created["id"], datetime.now(UTC)
    index, _due = business_copy.change_bucket(now)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO business_copies (id, tenant_id, last_attempt_at) "
                "VALUES (:id, :t, now() - interval '1 day') ON CONFLICT (tenant_id) DO UPDATE "
                "SET last_attempt_at = EXCLUDED.last_attempt_at"
            ),
            {"id": uuid7(), "t": tenant_id},
        )
        assert not await business_copy.change_pending(session, tenant_id, now=now)
        await enqueue_outbox_once(
            session,
            job=business_copy.JOB,
            payload={"tenant_id": str(tenant_id)},
            dedupe_key=f"business-copy-changed:{tenant_id}:{index}",
        )
        assert await business_copy.change_pending(session, tenant_id, now=now)
        await session.execute(
            text("UPDATE business_copies SET last_attempt_at = now() + interval '1 second'")
        )
        assert not await business_copy.change_pending(session, tenant_id, now=now)


def test_an_accounts_own_step_is_about_what_its_name_says() -> None:
    book = playbook_for("call_leads", trade_for(vertical_of("education"), UNKNOWN), UNKNOWN).steps
    mine = tuple(OwnStep(f"Own step {n}", f"what {n} is about") for n in range(len(book)))
    plan = plan_from_playbook("education", placed=True, plans={"call_leads": mine})
    assert plan.steps
    for step in plan.steps:
        number = step.name.rsplit(" ", 1)[1]
        assert step.intent == f"{step.name}. what {number} is about"


# --- what the owner is asked ---------------------------------------------------------------------

SUNDAY = "Come on Sunday."


@pytest.mark.parametrize(
    ("question", "found", "stands"),
    [
        (owner_question("unbacked_offer", "x", line=SUNDAY), {"unbacked_offer"}, True),
        (owner_question("unbacked_offer", "x", line="Come on Monday."), {"unbacked_offer"}, False),
        # The line stays and the fault is gone.
        (owner_question("unbacked_offer", "x", line=SUNDAY), set(), False),
        (owner_question("repeated_question", "x"), {"repeated_question"}, True),
        (owner_question("repeated_question", "x"), set(), False),
        (owner_question("unbacked_offer", "x", line=SUNDAY * 9), {"unbacked_offer"}, True),
        ("Pip could not write the opening line this time.", set(), True),
    ],
)
def test_an_owner_is_asked_only_of_what_they_can_see(
    question: str, found: set[str], stands: bool
) -> None:
    assert still_stands(question, {SUNDAY, SUNDAY * 9, "Budget"}, found) is stands
    assert still_stands(question, {SUNDAY, SUNDAY * 9, "Budget"}) is (stands or not found)


def test_a_question_says_which_language_its_line_is_in() -> None:
    asked = owner_question("unbacked_offer", "x", line=SUNDAY)
    assert named_language(asked, "te-IN", "te-IN") == asked
    hindi = named_language(asked, "hi-IN", "te-IN")
    assert hindi == f"{asked} This is the Hindi line."
    assert still_stands(hindi, {SUNDAY}) and not still_stands(hindi, {"Budget"})


# --- the last round -------------------------------------------------------------------------------


def _goal() -> Goal:
    found = goal_of({"parts": kept_parts(code_parts(PLAIN))}, PLAIN)
    assert found is not None
    return found


def test_what_the_last_try_never_got_to_is_put_right_by_code() -> None:
    """Three rounds of tries each saw a part that was never asked, and the draft was shown as it
    was."""
    goal = _goal()
    stages = [
        ConversationStage(
            id=f"s{n}",
            name=f"Step {n}",
            instruction=f"Ask {part.plain}.",
            examples={"en-IN": StepExamples(turns=["Shall we begin?"])},
        )
        for n, part in enumerate(goal.steps)
        if "marks" not in part.plain
    ]
    close = ConversationStage(id="close", name="Close", instruction="Thank them.")
    script = CallScript(schema_version=2, stages=[*stages, close])
    lost = next(n for n, p in enumerate(goal.steps) if "marks" in p.plain)
    findings = [
        Finding("goal_agrees", 0, NOT_ASKED, None, lost),
        Finding("goal_agrees", 0, NOT_ASKED, "s1", 1),
    ]
    out = _put_right(script, goal, findings)
    told = [s.instruction for s in out.stages]
    assert "Ask their marks." in told and told.index("Ask their marks.") < len(told) - 1
    [missed] = [s for s in out.stages if s.id == "s1"]
    assert missed.examples == {} and missed.instruction == f"Ask {goal.steps[1].plain}."
    [kept] = [s for s in out.stages if s.id == "s0"]
    assert (kept.instruction, kept.examples) == (stages[0].instruction, stages[0].examples)
    assert _put_right(script, goal, []) == script
