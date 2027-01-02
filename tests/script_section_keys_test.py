"""Every section the script screen offers Pip is asked for by its key, and the server rewrites that
section alone.

The screen's own list (`scriptDiff.ts`, `PARTS`) is read here, so a section added or renamed there
without the server knowing it fails: a name the server did not know used to come back as the whole
script written again."""

from __future__ import annotations

import re
import time
from dataclasses import replace
from pathlib import Path
from typing import Final
from uuid import uuid4

import pytest
from apps.api.core.errors import ProblemError
from apps.workers.campaign_script import write_request
from apps.workers.script_assist import ScriptBrief
from apps.workers.script_context import ScriptContext
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    ExampleLine,
    FaqEntry,
    Objection,
    SpeakingStyle,
    StepOutcome,
)

_SCRIPT_DIFF: Final = (
    Path(__file__).resolve().parents[1]
    / "apps/web/src/app/c/[slug]/agents/[agentId]/script/scriptDiff.ts"
)


def _parts() -> list[tuple[str, str, bool]]:
    """(key, label, whether Pip is offered it) of each of the screen's sections."""
    listed = re.search(
        r"export const PARTS[^=]*= \[(.*?)\n\];", _SCRIPT_DIFF.read_text("utf-8"), re.S
    )
    assert listed is not None
    rows = re.findall(r'\{ key: "(\w+)", label: "([^"]+)"(, noWords: true)? \}', listed.group(1))
    assert len(rows) == listed.group(1).count("key:")
    return [(key, label, not no_words) for key, label, no_words in rows]


PARTS: Final = _parts()
OFFERED: Final = [key for key, _label, offered in PARTS if offered]

#: Every section holds words, and the steps are named after sections, so a key read as a step's
#: name would be caught.
SCRIPT: Final = CallScript(
    schema_version=2,
    opening_line="Hello, this is the shop.",
    outbound_opening_line="Hello, I am calling from the shop.",
    business_line="A shop that mends bicycles.",
    identity="Asha answers for the shop.",
    goal="The person books a repair.",
    outbound_purpose="They asked about a repair.",
    ending="Thank them and say goodbye.",
    style=SpeakingStyle(tone="Warm", address_form="sir or madam"),
    faqs=[FaqEntry(question="Are you open today?", answer="Yes, until six.")],
    objections=[Objection(objection="Not now", response="I will keep it short.")],
    step_outcomes=[StepOutcome(step=1, outcome="They said what is wrong.")],
    example_exchange=[ExampleLine(speaker="agent", text="What is wrong with it?")],
    stages=[
        ConversationStage(id="one", name="Goal", step=1, instruction="Ask what is wrong."),
        ConversationStage(id="two", name="Ending", step=2, instruction="Agree a day."),
        ConversationStage(id="three", name="Style", step=3, instruction="Ask which model."),
    ],
)


def _context(part: str) -> ScriptContext:
    context = ScriptContext(
        tenant_id=uuid4(),
        kind="campaign",
        holder_id=uuid4(),
        agent_id=uuid4(),
        brief=ScriptBrief(
            business_name="Acme Cycles", agent_name="Asha", direction="outbound", language="en-IN"
        ),
        main_task="Book a repair.",
        saved=SCRIPT,
        asked_from=SCRIPT,
    )
    return replace(context, part=part, part_language="en-IN")


def test_every_section_of_the_screen_is_a_part_of_the_script() -> None:
    assert {key for key, _label, _offered in PARTS} <= set(CallScript.model_fields)


@pytest.mark.parametrize("key", OFFERED)
def test_a_section_asked_for_by_its_key_is_rewritten_alone(key: str) -> None:
    """FAILS IF: a section's key is unknown to the server, or taken for a step."""
    request = write_request(_context(key), time.monotonic())
    if key in ("opening_line", "outbound_opening_line"):
        assert request.mode == "opening"
        return
    assert request.step_ids == ()
    if request.mode == "part":
        assert request.parts == (key,)
        return
    assert request.mode == "lines"
    assert request.problems
    assert {problem.partition(": ")[0].partition(".")[0] for problem in request.problems} == {key}


@pytest.mark.parametrize("step", SCRIPT.stages, ids=lambda s: s.name)
def test_a_step_is_asked_for_by_its_id_whatever_it_is_called(step: ConversationStage) -> None:
    """`scriptDiff.ts` `stepKey`; a page opened before it still sends the step's name."""
    for asked in (f"stages.{step.id}", step.name):
        request = write_request(_context(asked), time.monotonic())
        assert (request.mode, request.step_ids) == ("steps", (step.id,))


def test_a_choice_with_no_words_is_never_the_whole_script() -> None:
    """The page offers Pip nothing for it; a request that comes all the same is refused."""
    for key in [key for key, _label, offered in PARTS if not offered]:
        with pytest.raises(ProblemError):
            write_request(_context(key), time.monotonic())
