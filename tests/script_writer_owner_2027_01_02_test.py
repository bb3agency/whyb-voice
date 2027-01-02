"""What an owner types for a script, and what they are asked about one (2 Jan 2027).

1. A one-part request writes that part alone: every name a page has sent, and every key, is known,
   and one nobody knows is refused in plain words, never read as the whole script.
2. Facts in the goal or in a note to Pip become quick facts in the owner's own words and figures.
3. Figures of the script the owner kept are known; one nobody gave is still found.
4. A name in capitals is never spelled out in the call language's letters.
5. An owner's English-letter Telugu, Hindi or other language never comes out so.
6. What Pip cannot settle is one plain question.
7. With an action that books, the agent looks before it offers or refuses a time.

Each rule on lines runs in Telugu, Hindi and English where the language has the fault, and in
Kannada, which has no word list. No model is called.
"""

from __future__ import annotations

import json
import re
import time
from dataclasses import replace
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.actions.service import LoadedTool
from apps.api.agents import script_proposals
from apps.api.agents.capability_manifest import CapabilityManifest, books_a_time
from apps.api.agents.script_lint import unknown_figure
from apps.api.agents.script_proposals import PART_NAMES, asked_part, owner_rule, require_part
from apps.api.agents.script_questions import owner_question
from apps.api.agents.typed_names import typed_names, with_names_as_typed
from apps.api.campaigns import script_history, workspace
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.workers import campaign_script, owner_facts, script_writer, step_writer
from apps.workers.opening_line import opening_request
from apps.workers.owner_facts import taken_facts
from apps.workers.script_assist import JsonAnswer
from apps.workers.script_context import ScriptContext
from apps.workers.script_writer import WriteRequest, checked, write_script
from apps.workers.step_writer import (
    BOOKING_NOTE,
    CHECK_FIRST,
    OWN_LETTERS_NOTE,
    TAKE_ANY_TIME,
    letters_notes,
    parts_request,
)
from sqlalchemy import text
from tests.dispatch_budget_test import _tenant
from tests.script_writer_rebuild_2026_11_26_test import CAP, FakeModel, _context, _script, fake
from tests.step_outcomes_test import _campaign
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    ExampleLine,
    FaqEntry,
    Objection,
    ScenarioQa,
    StepExamples,
    StepOutcome,
)
from whyb_shared.languages import find_language

__all__ = ["fake"]

ROOT = Path(__file__).resolve().parents[1]
OWNER: dict[str, Any] = json.loads(
    (ROOT / "tests/fixtures/script_writer_talk/owner.json").read_text(encoding="utf-8")
)
FULL = _script().model_copy(
    update={
        "business_line": "Acme Farms makes a farm app.",
        "identity": "Helps farmers.",
        "goal": "They use the app.",
        "outbound_purpose": "They registered.",
        "outbound_opening_line": "Hello, this is Asha. Can we talk?",
        "ending": "Say goodbye.",
        "faqs": [FaqEntry(question="Is it free?", answer="Yes, free for farmers.")],
        "objections": [Objection(objection="No time", response="It takes two minutes.")],
        "step_outcomes": [StepOutcome(step=1, outcome="It is installed.")],
        "example_exchange": [ExampleLine(speaker="agent", text="Hello.")],
        "style": _script().style.model_copy(update={"tone": "Warm."}),
    }
)


def _screen_names() -> list[tuple[str, str]]:
    """(key, name) of every part the website's list shows or sends (`scriptDiff.ts` `PARTS`)."""
    source = (ROOT / "apps/web/src/app/c/[slug]/agents/[agentId]/script/scriptDiff.ts").read_text(
        encoding="utf-8"
    )
    block = source.partition("export const PARTS")[2].partition("];")[0]
    rows = re.findall(r'key: "(\w+)", label: "([^"]+)"(?:, asks: "([^"]+)")?', block)
    return [(key, name) for key, *names in rows for name in (key, *names) if name]


# --- 1. one part, by its key or a name --------------------------------------------------------


def test_every_part_the_website_lists_is_known_by_its_key_and_its_names() -> None:
    sent = _screen_names()
    assert {key for key, _name in sent} == set(PART_NAMES)
    for key, name in sent:
        assert asked_part(FULL, name) == key, name


@pytest.mark.parametrize("key", [k for k in PART_NAMES if k != "adherence"])
def test_one_part_is_never_the_whole_script(key: str) -> None:
    for name in (key, *PART_NAMES[key]):
        context = _context(asked_from=FULL, part=name, part_language="Telugu")
        request = campaign_script.write_request(context, time.monotonic())
        assert request.mode in {"lines", "opening", "part"}, name
        touched = {p.partition(".")[0].partition(":")[0] for p in request.problems}
        assert touched | set(request.parts) == {key}, name


def test_a_step_is_asked_for_by_its_id_its_name_or_its_place() -> None:
    for asked in ("stages.login", "Login", "login", "Step “Login”", "Step 2"):
        assert asked_part(FULL, asked) == "stages.login", asked
    assert asked_part(FULL, "flow") == "flow"
    for gone in ("stages.gone", "Step 9", "Logi", "Login and more", "Install or Login", ""):
        assert asked_part(FULL, gone) is None, gone


@pytest.mark.parametrize(
    ("asked", "code"),
    [
        ("Some other part", "script_part_unknown"),
        ("adherence", "script_part_is_a_choice"),
        ("style", "script_part_empty"),
        ("example_exchange", "script_part_empty"),
    ],
)
def test_a_part_pip_cannot_write_is_refused_in_plain_words(asked: str, code: str) -> None:
    with pytest.raises(ProblemError) as refused:
        require_part(_script(), asked)
    assert refused.value.code == code and refused.value.remediation
    with pytest.raises(ProblemError):
        campaign_script.write_request(
            _context(asked_from=_script(), part=asked, part_language="Telugu"), time.monotonic()
        )


async def test_an_unknown_part_is_refused_before_a_draft_is_asked_for() -> None:
    tenant_id, agent_id = await _tenant()
    campaign_id = await _campaign(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET script = CAST(:s AS jsonb), main_task = 'x' WHERE id = :c"),
            {"s": FULL.model_dump_json(), "c": campaign_id},
        )
        ask = {"tenant_id": tenant_id, "campaign_id": campaign_id, "requested_by": None}
        with pytest.raises(ProblemError) as refused:
            await workspace.request_proposal(
                session, **ask, focus={"part": "Nothing here", "language": "te-IN"}
            )
        assert refused.value.code == "script_part_unknown"
        draft = "SELECT script_proposal FROM campaigns WHERE id = :c"
        assert await session.scalar(text(draft), {"c": campaign_id}) is None
        await workspace.request_proposal(
            session, **ask, focus={"part": "When callers push back", "language": "te-IN"}
        )
        kept = await session.scalar(text(draft), {"c": campaign_id})
    assert kept["focus"]["part"] == "objections"


async def test_writing_the_push_back_answers_changes_nothing_else(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: list[Any] = []

    async def write_parts(lines: Any, **_kw: Any) -> JsonAnswer[dict[str, str]]:
        seen.extend(lines)
        value = {"objections.0.response": "Only two minutes."}
        return JsonAnswer(value=value, capability=CAP, model="fake")

    monkeypatch.setattr(script_writer, "write_parts", write_parts)
    context = _context(
        asked_from=FULL,
        part="If they say no or not now",
        part_language="English",
        instruction="make it warmer",
    )
    result = await write_script(campaign_script.write_request(context, time.monotonic()))
    assert result.script == FULL.model_copy(
        update={"objections": [Objection(objection="No time", response="Only two minutes.")]}
    )
    assert "make it warmer" in seen[0][2][-1]


# --- 2. facts the owner typed -----------------------------------------------------------------


@pytest.mark.parametrize("language", OWNER["facts"])
def test_a_fact_is_the_owners_own_words_and_figures(language: str) -> None:
    case = OWNER["facts"][language]
    rows = [{"question": "What is it?", "answer": a} for a in (*case["right"], *case["wrong"])]
    found = taken_facts({"facts": rows}, case["typed"])
    assert [f.answer for f in found] == case["right"]


def test_a_sign_joined_to_a_figure_stays_and_nothing_is_said_twice() -> None:
    typed = OWNER["facts"]["en-IN"]["typed"]
    rows = [
        {"question": "Price?", "answer": "92 lakhs"},
        {"question": "Is it 95 lakhs?", "answer": "Each home is 1,850 square feet"},
        {"question": "Size?", "answer": "Each home is 1,850 square feet"},
        {"question": "How big?", "answer": "1,850 square feet"},
        "not a fact",
    ]
    found = taken_facts({"facts": rows}, typed, known=["Where? In the city"])
    assert [(f.question, f.answer) for f in found] == [
        ("Price?", "₹92 lakhs"),
        ("Size?", "Each home is 1,850 square feet"),
    ]
    assert taken_facts({"facts": rows[2:3]}, typed, known=["Each home is 1,850 square feet."]) == ()
    assert taken_facts({"steps": []}, typed) == ()


class _Facts(FakeModel):
    """`FakeModel`, answering the facts request and the edit map besides."""

    facts: tuple[dict[str, str], ...] = ()
    changes: tuple[dict[str, str], ...] = ()

    async def __call__(self, description: str, instruction: str, **kw: Any) -> JsonAnswer[Any]:
        raw: dict[str, Any] | None = None
        if instruction == owner_facts.FACTS_INSTRUCTION:
            raw = {"facts": list(self.facts)}
        elif instruction == script_writer.EDIT_MAP_INSTRUCTION:
            raw = {
                "whole": False,
                "changes": list(self.changes),
                "every_step": {"change": "", "lines_only": False},
            }
        if raw is None:
            return await super().__call__(description, instruction, **kw)
        self.requests.append(description)
        return JsonAnswer(value=kw["parse"](raw), capability=CAP, model="fake")


@pytest.fixture
def facts(fake: FakeModel, monkeypatch: pytest.MonkeyPatch) -> _Facts:
    model = _Facts()
    for module in (step_writer, script_writer, owner_facts):
        monkeypatch.setattr(module, "ask_json", model)
    return model


SIZE = {"question": "How big is a home?", "answer": "Each home is 1,850 square feet"}


async def test_a_first_script_holds_the_facts_of_the_goal(facts: _Facts) -> None:
    facts.facts = (SIZE, {"question": "Price?", "answer": "It is 40 lakhs"})
    task = "Help farmers install the Acme app and log in. Each home is 1,850 square feet."
    result = await write_script(WriteRequest("whole", _context(main_task=task)))
    assert [(f.question, f.answer) for f in result.script.faqs] == [
        (SIZE["question"], SIZE["answer"])
    ]


async def test_facts_in_a_note_are_added_and_nothing_else_changes(facts: _Facts) -> None:
    facts.facts = (SIZE,)
    context = _context(asked_from=FULL, instruction="Add this: Each home is 1,850 square feet.")
    result = await write_script(campaign_script.write_request(context, time.monotonic()))
    assert result.script == FULL.model_copy(update={"faqs": [*FULL.faqs, FaqEntry(**SIZE)]})
    assert result.changed == {"faqs": script_writer.FACTS_ADDED}
    assert any(SIZE["answer"] in r and "already added" in r for r in facts.requests)


async def test_pips_own_wording_of_a_note_is_no_source_of_facts(facts: _Facts) -> None:
    facts.facts = (SIZE,)
    context = _context(
        asked_from=FULL,
        owner_said="Make it warmer.",
        instruction="Make it warmer. Each home is 1,850 square feet.",
    )
    facts.changes = ({"where": "goal", "change": "Make it warmer."},)
    result = await write_script(WriteRequest("edit", context, base=FULL))
    assert result.script.faqs == FULL.faqs


async def test_a_refused_reading_leaves_the_script_as_it_would_have_been(
    facts: _Facts, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def refused(*_a: Any, **_kw: Any) -> Any:
        raise ProblemError.business_rule("assist_unavailable", "Not now.")

    monkeypatch.setattr(script_writer, "find_facts", refused)
    result = await write_script(WriteRequest("whole", _context()))
    assert result.script.stages and result.script.faqs == []
    refusals = [s for s in result.spends if isinstance(s, ProblemError)]
    assert [s.code for s in refusals].count("assist_unavailable") == 1


async def test_the_quick_facts_part_reads_the_goal_when_it_is_empty(facts: _Facts) -> None:
    facts.facts = (SIZE,)
    base = _script()
    context = _context(
        asked_from=base,
        part="Quick facts",
        part_language="Telugu",
        main_task="Each home is 1,850 square feet.",
    )
    result = await write_script(campaign_script.write_request(context, time.monotonic()))
    assert result.script == base.model_copy(update={"faqs": [FaqEntry(**SIZE)]})
    facts.facts = ()
    with pytest.raises(script_writer.WriteRefusedError) as none:
        await write_script(campaign_script.write_request(context, time.monotonic()))
    assert none.value.refused.code == "script_no_facts"


async def test_an_empty_part_is_written_alone(facts: _Facts) -> None:
    base = _script()
    context = _context(asked_from=base, part="The goal", part_language="Telugu")
    result = await write_script(campaign_script.write_request(context, time.monotonic()))
    assert result.script == base.model_copy(update={"goal": "The farmer uses the app."})


# --- 3. figures the owner kept ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("language", "said"),
    [
        ("en-IN", "Shall we say {n} o'clock?"),
        ("te-IN", "{n} గంటలకు వీలవుతుందా?"),
        ("hi-IN", "{n} बजे ठीक रहेगा?"),
        ("kn-IN", "{n} ಗಂಟೆಗೆ ಆಗುತ್ತಾ?"),
    ],
)
def test_a_kept_scripts_figure_is_known_and_an_invented_one_is_not(
    language: str, said: str
) -> None:
    kept = FULL.model_copy(update={"faqs": [FaqEntry(question="Visits?", answer="At 11 or 4.")]})

    def figures(n: str, **changes: Any) -> list[str]:
        stage = ConversationStage(
            id="v",
            name="Visit",
            instruction="Ask the time.",
            examples={language: StepExamples(turns=[said.format(n=n)])},
        )
        script = CallScript(schema_version=2, stages=[stage])
        base = _context()
        context = _context(saved=kept, brief=replace(base.brief, language=language), **changes)
        return [p for p in checked(script, context) if "a figure no fact" in p]

    assert figures("11") == []
    assert figures("7")
    # A script Pip saved with nobody reading it is no source of figures.
    assert figures("11", owner_kept=False)


async def test_a_script_nobody_has_read_is_not_the_owners() -> None:
    tenant_id, agent_id = await _tenant()
    campaign_id = UUID(str(await _campaign(tenant_id, agent_id)))

    async def saved(author: script_history.Author, reason: str | None = None) -> bool:
        async with tenant_session(tenant_id) as session:
            await script_history.record(
                session,
                tenant_id=tenant_id,
                kind="campaign",
                holder_id=campaign_id,
                script=FULL,
                author=author,
                reason=reason,
            )
            return await script_history.owner_kept(session, "campaign", campaign_id)

    async with tenant_session(tenant_id) as session:
        assert await script_history.owner_kept(session, "campaign", campaign_id)
    assert not await saved("pip_draft", script_history.FIRST_RUN_REASON)
    assert not await saved("pip_repair")
    assert await saved("owner")
    assert await saved("pip_draft")
    assert not await saved("pip_draft", script_history.REWRITE_REASON)


# --- 4. names ---------------------------------------------------------------------------------


@pytest.mark.parametrize("language", OWNER["names"])
def test_a_name_spelled_out_is_put_back_as_typed(language: str) -> None:
    names = typed_names("Visits to SOLVANE", business_name="SOLVANE", language=language)
    for spelled, right in OWNER["names"][language]:
        mended = with_names_as_typed(spelled, names).replace("\u200c", "")
        assert mended == right
        assert with_names_as_typed(right, names) == right


def test_a_line_that_spells_nothing_is_left_as_it_is() -> None:
    names = typed_names("SOLVANE and GVR", language="te-IN")
    for case in OWNER["letters"].values():
        assert with_names_as_typed(case["right"], names) == case["right"]
    assert with_names_as_typed("We are from S O L V A N E", names) == "We are from S O L V A N E"


def test_hindi_keeps_only_the_businesss_and_the_agents_names() -> None:
    given = {"business_name": "SOLVANE", "agent_name": "Asha"}
    assert typed_names("the GVR road", language="hi-IN", **given) == ("SOLVANE", "Asha")
    assert typed_names("the GVR road", language="te-IN", **given) == ("SOLVANE", "Asha", "GVR")


# --- 5. an owner's language in English letters ------------------------------------------------


@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "kn-IN", "ta-IN"])
def test_every_writer_is_told_to_keep_to_the_call_languages_letters(language: str) -> None:
    row = find_language(language)
    assert row is not None
    note = OWN_LETTERS_NOTE.format(language=row.english_name)
    brief = replace(_context().brief, language=language, description="villa ela undi ani adagandi")
    assert note in letters_notes(language, "")
    assert note in parts_request([("opening_line", "x", ["y"])], language)
    assert note in opening_request(brief)
    assert letters_notes("en-IN", "GVR") == []


@pytest.mark.parametrize("language", OWNER["letters"])
async def test_a_line_that_comes_back_in_english_letters_is_asked_for_again(
    language: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    case = OWNER["letters"][language]
    answers = [case["wrong"], case["right"]]
    paths = ("opening_line", "objections.0.response")

    async def write_parts(lines: Any, **_kw: Any) -> JsonAnswer[dict[str, str]]:
        said = answers.pop(0)
        return JsonAnswer(value={p: said for p, *_ in lines}, capability=CAP, model="fake")

    monkeypatch.setattr(script_writer, "write_parts", write_parts)
    context = _context(brief=replace(_context().brief, language=language))
    lines = [(p, "x", ["the owner asks: warmer"]) for p in paths]
    fixed, spends = await script_writer._lines_fixed(context, lines, time.monotonic())
    assert fixed == dict.fromkeys(paths, case["right"]) and len(spends) == 2
    # Wrong both times: the line stays as the owner had it.
    answers[:] = [case["wrong"], case["wrong"]]
    fixed, _spent = await script_writer._lines_fixed(context, lines, time.monotonic())
    assert fixed == {}


async def test_a_facts_figure_is_never_changed_by_a_rewording(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    answers = ["About 1,800 square feet.", "It is 1,850 square feet."]

    async def write_parts(lines: Any, **_kw: Any) -> JsonAnswer[dict[str, str]]:
        return JsonAnswer(value={lines[0][0]: answers.pop(0)}, capability=CAP, model="fake")

    monkeypatch.setattr(script_writer, "write_parts", write_parts)
    lines = [("faqs.0.answer", "Each home is 1,850 square feet", ["say it shorter"])]
    fixed, _spent = await script_writer._lines_fixed(_context(), lines, time.monotonic())
    assert fixed == {"faqs.0.answer": "It is 1,850 square feet."}


# --- 6. what is left for the owner ------------------------------------------------------------


def test_what_is_left_is_a_question_the_owner_can_answer() -> None:
    fault = 'names "intent field" on their screen, which no fact, source or current script gives'
    asked = owner_question("unbacked_screen", fault, line="Tap the intent field")
    assert asked == "Is there something called “intent field” on their screen? If not, take it out."
    assert owner_rule(asked) == asked
    assert "“Do it now.”" in owner_question("some_new_check", "is wrong", line="Do it now.")
    assert "“Visit”" in owner_question("some_new_check", "is wrong", step="Visit")
    assert owner_question(None, "is wrong").endswith("?")


def test_no_question_speaks_of_our_own_parts() -> None:
    raw = (ROOT / "packages/shared/src/whyb_shared/script_questions.json").read_text("utf-8")
    for key, said in json.loads(raw)["questions"].items():
        assert "?" in said, key
        for ours in ("source", "instruction", "stage", "procedure", "turn", "finding", "check"):
            assert not re.search(rf"\b{ours}\b", said), key


async def test_an_answer_nobody_gave_is_taken_out_and_the_owners_own_stays() -> None:
    stage = ConversationStage(
        id="a",
        name="Questions",
        instruction="Ask their need.",
        qa=[
            ScenarioQa(question="Is there a swimming pool?", answer="Yes, heated all winter."),
            ScenarioQa(question="Is it free?", answer="Yes, it is free for farmers."),
        ],
    )
    context = _context(
        main_task="The app is free for farmers. It keeps accounts, crops, sales, rain, diesel, "
        "seed and labour records for every season of the year in one place."
    )
    script = CallScript(schema_version=2, stages=[stage, _script().stages[2]])
    shorter = script_writer._without_faulty_extras(context, script, lambda s: checked(s, context))
    assert [qa.question for qa in shorter.stages[0].qa] == ["Is it free?"]


# --- 7. an action that books ------------------------------------------------------------------


def _tool(kind: str, name: str = "x", **config: Any) -> LoadedTool:
    return LoadedTool(
        id=uuid4(),
        tenant_id=uuid4(),
        agent_id=uuid4(),
        kind=kind,
        provider=None,
        name=name,
        description="",
        pre_call_message=None,
        trigger="in_call",
        enabled=True,
        credential_id=None,
        config=config,
        params=[],
    )


def test_only_an_action_that_books_lets_a_line_say_booked() -> None:
    assert books_a_time(_tool("calendar", operation="book"))
    assert books_a_time(_tool("custom_api", "book_appointment", method="POST"))
    assert not books_a_time(_tool("calendar", operation="check"))
    assert not books_a_time(_tool("custom_api", "book_list", method="GET"))
    assert not books_a_time(_tool("custom_api", "save_lead", method="POST"))
    assert not books_a_time(_tool("sheets", "booking_sheet", operation="record"))


@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "en-IN", "kn-IN"])
def test_the_step_that_settles_a_time_says_how(language: str) -> None:
    from apps.api.agents.script_plan import PlanStep
    from apps.workers.step_writer import StepWords, booking_notes

    step = PlanStep(key="v", name="Visit", intent="Ask which day suits them for a visit.", number=1)
    words = StepWords(instruction="Ask the day.")

    def laid(manifest: CapabilityManifest | None, about: PlanStep = step) -> str:
        brief = replace(_context().brief, language=language, capabilities=manifest)
        context: ScriptContext = _context(brief=brief)
        return script_writer.time_rule_laid(context, about, words).instruction

    books = CapabilityManifest(booking_tool=True)
    assert laid(books) == f"Ask the day. {CHECK_FIRST}"
    assert laid(CapabilityManifest()) == f"Ask the day. {TAKE_ANY_TIME}"
    assert laid(None) == "Ask the day."
    budget = PlanStep(key="b", name="Budget", intent="Ask their budget.", number=1)
    assert laid(CapabilityManifest(), budget) == "Ask the day."
    able = replace(books, call_backs=True)
    brief = replace(_context().brief, language=language, capabilities=able)
    assert booking_notes(brief) == [BOOKING_NOTE]


def test_a_figure_is_read_the_same_in_every_script() -> None:
    assert unknown_figure("౧౧", "At 11") is None and unknown_figure("११", "At 11") is None


def test_the_parts_named_for_an_owner_are_the_ones_they_can_ask_for() -> None:
    assert script_proposals.FLOW_PART not in PART_NAMES
