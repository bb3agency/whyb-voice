"""The repair after a save changes Pip's lines and never one a person typed (founder, 2 Jan 2027:
an approved line was replaced by three of Pip's a minute after it was saved)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import script_heal
from apps.api.campaigns import script_history, workspace
from apps.api.db.session import tenant_session
from apps.api.inbound import lines
from apps.workers import script_heal as heal_job
from tests.script_heal_2026_11_24_test import (
    BRACKETED,
    PLAIN,
    _account,
    _campaign,
    _line,
    _payload,
    _queue,
    _row,
    _script,
    _stage,
    _writer,
)
from whyb_shared.call_script import CallScript, StepExamples

TYPED = "Open the settings page (the settings page) and wait."
#: The same fault in each call language: whose line it is, and not its language, decides.
TYPED_IN = {
    "te-IN": "\u0c2e\u0c40 budget \u0c0e\u0c02\u0c24 (\u0c0e\u0c02\u0c24) \u0c05\u0c02\u0c21\u0c3f?",  # noqa: E501
    "hi-IN": "\u0906\u092a\u0915\u093e budget \u0915\u093f\u0924\u0928\u093e (\u0915\u093f\u0924\u0928\u093e) \u0939\u0948?",  # noqa: E501
    "en-IN": TYPED,
}


async def _save(
    tenant: UUID, kind: script_heal.HolderKind, holder: UUID, script: CallScript, author: Any
) -> None:
    part: Any = lines if kind == "line" else workspace
    async with tenant_session(tenant) as session:
        await part.save_script(session, holder, script, author=author)


async def _pass(tenant: UUID, kind: script_heal.HolderKind, holder: UUID) -> tuple[str, CallScript]:
    await _queue(tenant, kind, holder)
    done = await heal_job.repair_holder_script({}, _payload(tenant, kind, holder))
    row = await _row(tenant, script_heal.table_of(kind), holder)
    return done, CallScript.model_validate(row.script)


@pytest.mark.parametrize("kind", ["campaign", "line"])
@pytest.mark.parametrize("line", TYPED_IN.values(), ids=TYPED_IN)
async def test_a_line_a_person_typed_is_still_there_after_the_pass(
    monkeypatch: pytest.MonkeyPatch, kind: script_heal.HolderKind, line: str
) -> None:
    tenant, agent = await _account(f"typed-{kind}")
    holder = await (_line if kind == "line" else _campaign)(tenant, agent, _script(PLAIN))
    await _save(tenant, kind, holder, _script(PLAIN), "pip_draft")
    await _save(tenant, kind, holder, _script(line), "owner")
    # No model may be asked: there is nothing of Pip's to mend.
    _writer(monkeypatch, None)
    done, script = await _pass(tenant, kind, holder)
    assert done == "clean" and script == _script(line)


async def test_pips_own_faulted_line_is_still_mended_beside_a_typed_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, agent = await _account("beside")
    draft = _script(BRACKETED)
    holder = await _campaign(tenant, agent, draft)
    await _save(tenant, "campaign", holder, draft, "pip_draft")
    typed = draft.model_copy(update={"stages": [draft.stages[0], _stage("close", TYPED)]})
    await _save(tenant, "campaign", holder, typed, "owner")
    # What the writer hands back changes both; only Pip's line is taken.
    both = _script(PLAIN).model_copy(
        update={"stages": [_stage("install", PLAIN), _stage("close", "Goodbye.")]}
    )
    seen = _writer(monkeypatch, both)
    done, script = await _pass(tenant, "campaign", holder)
    assert done == "repaired"
    assert [stage.sounds_like for stage in script.stages] == [PLAIN, TYPED]
    assert "stages.1" not in seen["changes"][0]


async def test_whose_line_it_is_follows_who_first_saved_it() -> None:
    tenant, agent = await _account("whose")
    holder = await _campaign(tenant, agent, _script(PLAIN))
    await _save(tenant, "campaign", holder, _script(BRACKETED), "pip_draft")
    await _save(tenant, "campaign", holder, _script(TYPED), "owner")
    await _save(tenant, "campaign", holder, _script(BRACKETED), "owner")
    async with tenant_session(tenant) as session:
        typed = await script_history.typed_by_people(session, "campaign", holder)
    # Pip wrote it first, so bringing it back does not make it the owner's.
    assert TYPED in typed and BRACKETED not in typed


def test_example_lines_are_mended_in_their_places() -> None:
    def script(*turns: str) -> CallScript:
        said = {"en-IN": StepExamples(turns=list(turns))}
        step = _stage("ask", "").model_copy(update={"examples": said})
        return _script().model_copy(update={"stages": [step]})

    before = script("What is your budget?", "Your budget (your budget)?")
    three = script("And your budget?", "How much have you kept for it?", "Your budget, please?")
    # Two lines stay two, and a typed one stays where it stood.
    mended = script("And your budget?", "How much have you kept for it?")
    assert script_heal.hands_off(before, three, frozenset()) == mended
    theirs = {"What is your budget?"}
    half = script("What is your budget?", "How much have you kept for it?")
    assert script_heal.hands_off(before, three, theirs) == half
    # A typed word anywhere else in a step keeps the whole step.
    renamed = three.model_copy(
        update={"stages": [three.stages[0].model_copy(update={"instruction": "Ask for money."})]}
    )
    asked = {before.stages[0].instruction}
    assert script_heal.hands_off(before, renamed, asked) == before


def test_a_fault_of_the_whole_script_is_asked_only_of_pips_own() -> None:
    found = ['script: no step asks for "Timeline"', "stages.0.sounds_like: has brackets"]
    script = _script(TYPED)
    assert script_heal.of_pips_lines(script, found, frozenset()) == found
    assert script_heal.of_pips_lines(script, found, {TYPED}) == []
    assert script_heal.of_pips_lines(script, found, {"Something else."}) == found[1:]
