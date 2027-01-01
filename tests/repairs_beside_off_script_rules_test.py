"""Repair rules (D-1156) beside the rule for anything a caller says (D-1153) and the owner's
questions (D-1154): one prompt on a replay and on a call, one size budget, one question."""

from __future__ import annotations

import json
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import repair_cases, speech_heal
from apps.api.agents.repair_map import REPAIRS, ready_rules
from apps.api.crm.step_progress import StepProgress, StepReading, Unanswered, store_progress
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine.pipecat import PipecatEngine
from apps.api.insights import service as gap_service
from apps.workers.repair_replay import with_rules
from sqlalchemy import text
from tests.agent_prompt_budget_test import PER_CALL_MAX, _platform_only
from tests.own_call_loop_test import Place, carrier, config, make_place  # noqa: F401
from whyb_shared.config import Settings
from whyb_shared.engine import (
    ANYTHING_SAID_RULE,
    CALL_INSTRUCTIONS,
    COMPUTER_SCREEN_CALL_INSTRUCTIONS,
    SCREEN_CALL_INSTRUCTIONS,
    WALK_THROUGH_REMINDER,
    WAYS_OUT_RULE,
    call_instructions,
    compose_engine_prompt,
)

OLD = speech_heal.compose([ready_rules("too_long")[0]])
NEW = speech_heal.compose([ready_rules("too_long")[0], ready_rules("goodbye_while_asking")[0]])


@pytest.mark.rls
@pytest.mark.parametrize(
    ("frame", "more"),
    [
        (CALL_INSTRUCTIONS, {}),
        (
            f"{CALL_INSTRUCTIONS}{WALK_THROUGH_REMINDER}",
            {"system_prompt": "[TASK FLOW]\nHelp them install the app and log in."},
        ),
        (SCREEN_CALL_INSTRUCTIONS, {"caller_has_screen": True}),
        (
            COMPUTER_SCREEN_CALL_INSTRUCTIONS,
            {
                "system_prompt": "[TASK FLOW]\nOpen the website on your laptop.",
                "caller_has_screen": True,
            },
        ),
    ],
)
async def test_a_replay_reads_the_prompt_a_call_would_read(
    carrier: Any,  # noqa: F811
    frame: str,
    more: dict[str, Any],
) -> None:
    place = await make_place(**more)
    engine = PipecatEngine()

    async def on_a_call(rules: str) -> str:
        cfg = config(place.tenant, place.agent, speech_habits=rules, **more)
        await engine.update_agent(place.ref, cfg)
        return (await engine.get_agent(place.ref)).system_prompt or ""

    held = {rules: await on_a_call(rules) for rules in ("", OLD, NEW)}
    for prompt in held.values():
        assert ANYTHING_SAID_RULE in prompt and WAYS_OUT_RULE in prompt
        assert prompt.count(frame) == 1
    for present, prompt in held.items():
        for rules, wanted in held.items():
            assert with_rules(prompt, (present,), rules) == wanted


def test_the_two_budgets_hold_together() -> None:
    """Repairs have a budget of their own on top of the platform's: the most a call may read of
    ours is the two added, and a full set of repairs is neither cut nor makes room in the rest."""
    most = int(Settings.model_fields["speech_heal_block_max_chars"].default)
    rules: list[str] = []
    for kind in REPAIRS:
        for rule in ready_rules(kind):
            if len(speech_heal.compose([*rules, rule])) <= most:
                rules.append(rule)
    block = speech_heal.compose(rules)
    assert most - 60 < len(block) <= most
    bare = _platform_only(["hi-IN", "en-IN"])
    cfg = bare.model_copy(update={"speech_habits": block})
    assert compose_engine_prompt(cfg) == compose_engine_prompt(bare)
    assert call_instructions(cfg).endswith(f" {block}")
    assert len(compose_engine_prompt(cfg)) + len(call_instructions(cfg)) <= PER_CALL_MAX + 1 + most


# --- the owner is asked once --------------------------------------------------------------------


async def _call(place: Place, lines: Sequence[tuple[str, str]]) -> UUID:
    call_id = uuid7()
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, created_at, updated_at) VALUES (:id, :t, :a, :e, 'inbound', "
                "'completed', :s, now(), now())"
            ),
            {
                "id": call_id,
                "t": place.tenant,
                "a": place.agent,
                "e": f"pipecat:{call_id.hex}",
                "s": datetime.now(UTC),
            },
        )
        for idx, (speaker, words) in enumerate(lines):
            await session.execute(
                text(
                    "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                    "text_redacted) VALUES (:id, :t, :c, :i, :s, :x, :x)"
                ),
                {
                    "id": uuid7(),
                    "t": place.tenant,
                    "c": call_id,
                    "i": idx,
                    "s": speaker,
                    "x": words,
                },
            )
    return call_id


async def _doubted(place: Place, call_id: UUID, turn_idx: int) -> None:
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
                "moments, created_at, updated_at) VALUES (:id, :t, :c, 1, '{}'::jsonb, "
                "CAST(:m AS jsonb), now(), now())"
            ),
            {
                "id": uuid7(),
                "t": place.tenant,
                "c": call_id,
                "m": json.dumps([{"kind": "complaint", "source": "model", "turn_idx": turn_idx}]),
            },
        )


async def _guessed(place: Place, call_id: UUID, at: int) -> bool:
    return await gap_service.ask_what_was_guessed(
        tenant_id=place.tenant, agent_id=place.agent, call_id=call_id, at=at
    )


async def _asked(place: Place, call_id: UUID) -> list[str]:
    gaps = await gap_service.call_gaps(tenant_id=place.tenant, call_id=call_id)
    return [gap.question_redacted for gap in gaps]


SPLIT = [
    ("agent", "Hello, how can I help?"),
    ("caller", "Do you deliver on Sundays?"),
    ("caller", "To my village also."),
    ("agent", "Yes."),
    ("agent", "Sunday delivery is free everywhere."),
]


@pytest.mark.rls
async def test_the_question_is_found_in_a_turn_the_transcript_split(
    carrier: Any,  # noqa: F811
) -> None:
    place = await make_place()
    call_id = await _call(place, SPLIT)
    assert await _guessed(place, call_id, 4)
    assert await _asked(place, call_id) == ["Do you deliver on Sundays?"]
    assert not await _guessed(place, call_id, 4)
    async with tenant_session(place.tenant) as session:
        asked = await repair_cases.asked_questions(session, {"unbacked_claim": [(call_id, 4)]})
        other = await repair_cases.asked_questions(session, {"unbacked_claim": [(uuid7(), 4)]})
    assert set(asked) == {"unbacked_claim"} and other == {}


@pytest.mark.rls
async def test_what_the_step_reading_left_open_is_not_asked_twice(
    carrier: Any,  # noqa: F811
) -> None:
    """The reading named the other piece of the same turn, so the words alone do not match."""
    place = await make_place()
    call_id = await _call(place, SPLIT)
    async with tenant_session(place.tenant) as session:
        await store_progress(
            session,
            call_id,
            StepProgress(
                steps=(StepReading(1, "Take the order", "reached", turn_idx=2),),
                unanswered=(Unanswered(turn_idx=2, reply_idx=4),),
            ),
        )
    assert not await _guessed(place, call_id, 4)
    assert await _asked(place, call_id) == []


@pytest.mark.rls
async def test_a_doubt_said_as_a_statement_is_asked_of_the_owner_too(
    carrier: Any,  # noqa: F811
) -> None:
    place = await make_place()
    lines = [
        ("agent", "Do you use the app?"),
        ("caller", "You have put some fee on it."),
        ("agent", "It is free for the first year."),
    ]
    plain = await _call(place, lines)
    assert not await _guessed(place, plain, 2), "nothing says the caller raised anything"
    doubted = await _call(place, lines)
    await _doubted(place, doubted, 1)
    assert await _guessed(place, doubted, 2)
    assert await _asked(place, doubted) == ["You have put some fee on it."]
    assert not await _guessed(place, uuid7(), 2)


@pytest.mark.rls
async def test_a_second_guess_on_the_call_asks_the_owner_nothing_more(
    carrier: Any,  # noqa: F811
) -> None:
    """One question a call: the same subject is the one already asked, and another waits for the
    next call that raises it. The transcript opens on the caller, with a piece it heard no word
    of."""
    place = await make_place()
    lines = [
        ("caller", "Do you deliver on Sundays?"),
        ("caller", ""),
        ("agent", "Yes, Sunday delivery is free."),
        ("caller", "How long does the delivery take?"),
        ("agent", "Delivery takes one day."),
        ("caller", "Is there a warranty on it?"),
        ("agent", "Two years of warranty."),
    ]
    call_id = await _call(place, lines)
    assert await _guessed(place, call_id, 2)
    assert not await _guessed(place, call_id, 4), "the same subject"
    assert not await _guessed(place, call_id, 6), "one question a call"
    assert await _asked(place, call_id) == ["Do you deliver on Sundays?"]
