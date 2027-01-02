"""What a new owner meets between signing up and the end of their first week, where two parts of
the product meet: the first script, the trial, the first payment and the first calls."""

from __future__ import annotations

import time
from typing import Any
from uuid import uuid4

import pytest
from apps.api.agents import script_checks
from apps.api.agents.script_lint import LintContext
from apps.workers import script_writer
from apps.workers.extraction import AssistCapability
from apps.workers.script_assist import JsonAnswer, ScriptBrief
from apps.workers.script_context import ScriptContext
from whyb_shared.call_script import CallScript, ConversationStage, ScenarioQa, StepExamples

HI = "hi-IN"
CAP = AssistCapability(available=True)
OPENING = "नमस्ते, सनराइज़ क्लिनिक से मीरा बोल रही हूँ। मैं आपकी क्या मदद करूँ?"
GREETS_AGAIN = "नमस्ते, मैं मीरा हूँ सनराइज़ क्लिनिक से।"


def _stage(n: int, turns: list[str], *answers: str) -> ConversationStage:
    return ConversationStage(
        id=f"s{n}",
        name=f"Step {n}",
        instruction=f"Do step {n}.",
        examples={HI: StepExamples(turns=turns)},
        qa=[ScenarioQa(question=f"Question {i}?", answer=a) for i, a in enumerate(answers)],
    )


def _script(opening: str, *stages: ConversationStage) -> CallScript:
    return CallScript(schema_version=2, goal="Help them.", opening_line=opening, stages=[*stages])


def _context() -> ScriptContext:
    return ScriptContext(
        tenant_id=uuid4(),
        kind="line",
        holder_id=uuid4(),
        agent_id=uuid4(),
        brief=ScriptBrief(
            business_name="Sunrise Clinic", agent_name="Meera", direction="inbound", language=HI
        ),
        main_task="Answer the clinic's callers.",
        saved=None,
        asked_from=None,
    )


# --- a first script that opens with our standard line ------------------------------------------


@pytest.mark.parametrize("opening", ["", OPENING])
def test_a_later_step_that_greets_again_is_found_with_or_without_an_opening(opening: str) -> None:
    """The opening is a request of its own and can fail; the call then opens with the standard
    line, and a step that greets and introduces the agent is a second hello all the same."""
    script = _script(
        opening,
        _stage(1, ["आपको किस दिन आना है?"]),
        _stage(2, ["कौन सा समय ठीक है?"]),
        _stage(3, [GREETS_AGAIN]),
    )
    found = script_checks.run(script, LintContext(language=HI), ids=("opening_redone_line",))
    assert [f.path for f in found] == [f"stages.2.examples.{HI}.turns.0"]


def test_the_first_step_may_greet_where_the_script_has_no_opening() -> None:
    script = _script("", _stage(1, [GREETS_AGAIN]), _stage(2, ["कौन सा समय ठीक है?"]))
    assert not script_checks.run(script, LintContext(language=HI), ids=("opening_redone_line",))


async def test_answers_left_in_english_are_written_in_the_calls_language(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A Hindi draft reached its owner with three answers in English and a note asking them to
    translate. The last pass has them written again, keeps what is right, and says nothing of it."""
    asked: list[Any] = []
    hindi = "हाँ, हम रविवार को भी खुले हैं।"

    async def write_parts(lines: Any, **kw: Any) -> JsonAnswer[dict[str, str]]:
        asked.extend(path for path, _said, _problems in lines)
        assert kw["language"] == HI
        return JsonAnswer(
            value={"stages.1.qa.0.answer": hindi, "stages.1.qa.1.answer": "Yes, we are open."},
            capability=CAP,
            model="fake",
        )

    monkeypatch.setattr(script_writer, "write_parts", write_parts)
    before = _script(
        OPENING,
        _stage(1, ["आपको किस दिन आना है?"]),
        _stage(2, ["कौन सा समय ठीक है?"], "Yes, we open on Sunday too.", "Yes, you can park here."),
    )
    context = _context()
    after, spent = await script_writer._mended(
        context,
        before,
        time.monotonic(),
        plan=script_writer.plan_from_script(before),
        check=lambda s: script_writer.checked(s, context),
    )
    assert {"stages.1.qa.0.answer", "stages.1.qa.1.answer"} <= set(asked)
    assert [qa.answer for qa in after.stages[1].qa] == [hindi, "Yes, you can park here."]
    assert len(spent) == 1
    assert script_writer._changed_parts(before, after) == {"stages.1.qa.0.answer"}
