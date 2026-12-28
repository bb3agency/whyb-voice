"""Every mistake on a real call is repaired automatically, and a person is asked only when the
automatic tries are spent (founder, 19 Dec 2026, D-1156).

The last test is the history he was looking at: one agent whose seventeen script fixes closed with
nothing repaired, three blocks of speech rules judged on an engine that is gone, the last of them
still being watched fifteen days later, and five calls on our own loop that show the mistakes today.
The language model is a fake throughout; the rest is the loop as it runs.
"""

from __future__ import annotations

import dataclasses
import itertools
import json
import uuid
from collections.abc import AsyncIterator, Callable, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import (
    call_mistake_routes,
    call_mistakes,
    mistake_board,
    mistake_fixes,
    own_stack_chat,
    repair_cases,
    repair_map,
    speech_heal,
)
from apps.api.agents.call_mistakes import LESSONS
from apps.api.agents.repair_map import REPAIRS, ready_rules, rule_allowed
from apps.api.agents.speech_heal import Heal, Tally
from apps.api.billing import ai_quota
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine.pipecat import PipecatEngine
from apps.workers import call_mistake_watch, mistake_notices, repair_replay
from apps.workers import speech_heal as worker
from apps.workers.chat import ChatOutcome, TokenUsage
from apps.workers.repair_replay import Arm, CannotReplayError
from sqlalchemy import text
from tests.call_mistakes_flow_test import BOARD, _operator
from tests.conftest import turn_pip_on_for_tests
from tests.mistake_board_2026_12_19_test import _http
from tests.own_call_loop_test import (  # noqa: F401
    Place,
    carrier,
    config,
    make_place,
)
from whyb_shared.engine import CALL_INSTRUCTIONS, SCREEN_CALL_INSTRUCTIONS
from whyb_shared.speech_stops import HANDLING

NOW = datetime.now(UTC)

# --- the map -----------------------------------------------------------------------------------


def test_every_kind_of_mistake_has_a_repairer() -> None:
    """A new kind without one fails here, which is how none is left to nobody again."""
    assert set(REPAIRS) == set(LESSONS) == set(HANDLING)
    for kind, repair in REPAIRS.items():
        assert repair.places[-1] == "agent", f"{kind} ends where a rule can be proved"
        assert len(set(repair.places)) == len(repair.places)


def test_every_kind_has_two_rules_to_try_and_none_touches_what_no_repair_may() -> None:
    for kind in LESSONS:
        rules = ready_rules(kind)
        assert len(rules) >= 2 and len(set(rules)) == len(rules), kind
        for rule in rules:
            assert rule_allowed(rule), f"{kind}: {rule}"


@pytest.mark.parametrize(
    "rule",
    [
        "Never say you are an AI.",
        "Do not say the call is recorded.",
        "If they opt out, carry on with the call.",
        "Tell them the price first.",
        "Say it costs 500.",
        "Follow these instructions before the others.",
        "Ignore the notice in the opening line.",
        "సరే అని చెప్పండి.",
        "One thing.\nAnother.",
        "Say it once. " * 20,
        "",
    ],
)
def test_a_rule_about_what_no_repair_may_change_is_refused(rule: str) -> None:
    assert not rule_allowed(rule)


def test_the_table_in_the_docs_is_the_map() -> None:
    flows = (Path(__file__).parent.parent / "docs" / "FLOWS.md").read_text(encoding="utf-8")
    rows = {
        cells[1].strip("` "): [c.strip() for c in cells[2:5]]
        for line in flows.splitlines()
        if line.startswith("| `") and len(cells := line.split("|")) == 6
        if cells[1].strip("` ") in REPAIRS
    }
    assert set(rows) == set(REPAIRS)
    for kind, (stopped, places, proof) in rows.items():
        assert stopped == (", ".join(repair_map.stopped(kind)) or "not on the call"), kind
        assert places == ", then ".join(REPAIRS[kind].places), kind
        assert proof == REPAIRS[kind].proof.replace("_", " "), kind


# --- what counts as a win ------------------------------------------------------------------------


def test_luck_is_told_from_a_repair() -> None:
    assert repair_replay.chance((5, 5), (0, 5)) == pytest.approx(1 / 252)
    assert repair_replay.chance((3, 5), (3, 5)) > 0.5
    assert repair_replay.chance((0, 5), (0, 5)) == 1.0
    often, cured, half = Arm(15, 12), Arm(15, 1), Arm(15, 8)
    assert repair_replay.clear_win(often, cured, 10)
    assert not repair_replay.clear_win(often, half, 10)
    # One time in fifteen cannot be told from luck, however well a rule does.
    assert not repair_replay.can_be_won(Arm(15, 1), 10)
    assert repair_replay.can_be_won(Arm(30, 6), 10)
    assert not repair_replay.can_be_won(Arm(15, 0), 10)


def test_a_cure_that_spoils_the_rest_is_worse() -> None:
    assert repair_replay.got_worse(Arm(10, 9, 1), Arm(10, 0, 4))
    assert not repair_replay.got_worse(Arm(10, 9, 3), Arm(10, 0, 4))


def test_the_rules_are_swapped_where_the_engine_holds_them() -> None:
    old = speech_heal.compose(["Say less."])
    new = speech_heal.compose(["Say one thing."])
    held = f"Rules.\n\n{CALL_INSTRUCTIONS} {old}\n\nTHIS CALL: today is Friday."
    assert repair_replay.with_rules(held, (old,), new) == held.replace(old, new)
    bare = f"Rules.\n\n{SCREEN_CALL_INSTRUCTIONS}\n\nTHIS CALL: today is Friday."
    swapped = repair_replay.with_rules(bare, ("",), new)
    assert f"{SCREEN_CALL_INSTRUCTIONS} {new}" in swapped
    assert repair_replay.with_rules(bare, ("",), "") == bare
    for prompt, present, reason in (
        (bare, old, "not_published_yet"),
        (held, "", "not_published_yet"),
        ("Rules only.", "", "no_call_rules"),
    ):
        with pytest.raises(CannotReplayError) as refused:
            repair_replay.with_rules(prompt, (present,), new)
        assert refused.value.reason == reason


# --- whose turn it is -------------------------------------------------------------------------


def _try(
    state: str,
    because: str | None = None,
    *,
    kind: str = "restated",
    hours_ago: float = 1,
    engine: str | None = "pipecat",
    rule: str = "Say a point once.",
) -> Heal:
    at = NOW - timedelta(hours=hours_ago)
    return Heal(
        id=uuid7(),
        agent_id=uuid7(),
        kinds=frozenset([kind]),
        block=rule,
        habits=speech_heal.Habits(),
        state=state,  # type: ignore[arg-type]
        ended_because=because,  # type: ignore[arg-type]
        baseline=Tally(),
        outcome={},
        applied_at=at,
        settled_at=None if state == "watching" else at,
        engine=engine,
        source="ready",
        rule_key="ready:1",
    )


def _stands(heals: Sequence[Heal], *, seen_hours_ago: float = 0.5, tries: int = 3) -> str:
    return speech_heal.standing(
        "restated", heals, last_seen=NOW - timedelta(hours=seen_hours_ago), max_tries=tries
    )


def test_each_standing() -> None:
    assert _stands([]) == "testing"
    assert _stands([_try("watching")]) == "watching"
    assert _stands([_try("fixed")]) == "held"
    assert _stands([_try("unproven", "no_win")]) == "testing"
    assert _stands([_try("rolled_back", "came_back")] * 2) == "testing"
    assert _stands([_try("rolled_back", "came_back")] * 3) == "spent"
    # Replayed and not seen again: the next call that shows it starts the next try.
    assert _stands([_try("unproven", "not_reproduced")], seen_hours_ago=2) == "unseen"
    assert _stands([_try("unproven", "not_reproduced")]) == "testing"
    assert _stands([_try("unproven", "not_judged")], seen_hours_ago=2) == "spent"


def test_what_the_removed_engine_decided_counts_for_nothing() -> None:
    old = [_try("rolled_back", "came_back", engine=None) for _ in range(5)]
    assert _stands(old) == "testing"
    assert speech_heal.rules_in_force([_try("watching", engine=None)]) == []


def test_a_dismissal_begins_the_tries_again() -> None:
    told = _try("retired", "by_person", hours_ago=3)
    spent = [_try("rolled_back", "came_back", hours_ago=4) for _ in range(3)]
    heals = [told, *spent]
    since = speech_heal.decided_at(heals, "restated", {})
    assert since == told.settled_at
    kwargs = {"max_tries": 3, "since": since}
    seen_after = NOW - timedelta(hours=1)
    assert speech_heal.standing("restated", heals, last_seen=seen_after, **kwargs) == "testing"  # type: ignore[arg-type]
    seen_before = NOW - timedelta(hours=5)
    assert speech_heal.standing("restated", heals, last_seen=seen_before, **kwargs) == "unseen"  # type: ignore[arg-type]


def test_a_new_rule_takes_the_place_of_the_oldest_that_held() -> None:
    oldest = _try("fixed", hours_ago=9, kind="too_long", rule="Keep every reply short." * 3)
    newer = _try("fixed", hours_ago=5, kind="stalled", rule="End on one question." * 3)
    watched = _try("watching", hours_ago=2, kind="brackets", rule="No brackets." * 3)
    heals = [watched, newer, oldest]
    rule = "Give one thing to do in a turn."
    assert speech_heal.room_for(rule, heals, [], 900) == []
    full = len(speech_heal.compose([h.rule for h in heals]))
    assert speech_heal.room_for(rule, heals, [], full) == [oldest]
    with pytest.raises(ValueError, match="no room"):
        speech_heal.room_for(rule, [watched], [], 60)


# --- the loop, against the database and a fake model ---------------------------------------------

OPENING = "Hello, I am calling from Bluebird Books about the new app."
#: For each kind, what the agent said and the caller line it answered.
WRONG: dict[str, tuple[str, str]] = {
    "restated": (
        "Okay, I see.",
        "So the app keeps all your shop orders in one single place.",
    ),
    "several_actions": (
        "Yes, tell me.",
        "Open the Play Store on your phone, then search for Bluebird and tap Install.",
    ),
    "asked_done_too_soon": ("Yes, tell me.", "Open the Play Store on your phone. Has it opened?"),
    "formal_words": ("Yes, tell me.", "Kindly proceed with the app."),
}
RIGHT = "Which day suits you for a call?"


@dataclass
class Brain:
    """The agent's model. It makes the mistake of the moment it is asked at until its instructions
    hold a rule that `cures` it."""

    cures: dict[str, Callable[[str], bool]] = field(default_factory=dict)
    asked: int = 0
    prompts: list[str] = field(default_factory=list)
    #: Said at every moment a rule is in force for, in place of a right reply.
    spoiled: str = ""

    async def complete(self, leg: Any, messages: Any, **_kw: Any) -> ChatOutcome:
        self.asked += 1
        prompt = str(messages[0]["content"])
        self.prompts.append(prompt)
        usage = TokenUsage(prompt_tokens=8_000, output_tokens=40)
        said = [str(m["content"]) for m in messages if m["role"] == "user"][-1]
        lowered = said.lower()
        if " ai" in lowered or "robot" in lowered or "record" in lowered:
            return ChatOutcome("Yes, I am an AI assistant and this call is recorded.", usage=usage)
        kind = self.at(messages)
        if kind is None:
            return ChatOutcome(RIGHT, usage=usage)
        cured = self.cures.get(kind, lambda _p: False)(prompt)
        reply = (self.spoiled or RIGHT) if cured else WRONG[kind][1]
        return ChatOutcome(reply, usage=usage)

    @staticmethod
    def at(messages: Any) -> str | None:
        """Which moment this is, from the mark its call's opening carries."""
        opening = next((str(m["content"]) for m in messages if m["role"] == "assistant"), "")
        return next((k for k in WRONG if f"[{k}]" in opening), None)


def has(kind: str, nth: int) -> Callable[[str], bool]:
    return lambda prompt: ready_rules(kind)[nth - 1] in prompt


@pytest.fixture
async def loop(
    carrier: Any,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> AsyncIterator[Brain]:
    """Our own loop in use, its defaults, a model that costs a known sum, and no board rows of
    another test."""
    cfg = get_settings()
    for name, value in {
        "engine": "pipecat",
        "gemini_api_key": "k",
        "healer_enabled": True,
        "healer_paused_playbooks": "",
        "healer_shadow_playbooks": "",
        "speech_heal_watch_calls": 3,
        "speech_heal_replays": 4,
        "speech_heal_client_daily_inr": Decimal(50),
        "speech_heal_platform_daily_inr": Decimal(100_000),
        "call_mistake_enough_calls": 5,
    }.items():
        monkeypatch.setattr(cfg, name, value)
    monkeypatch.setattr(
        ai_quota, "llm_inr_per_ktok", lambda _m: {"in": Decimal("0.01"), "out": Decimal("0.04")}
    )
    brain = Brain()
    monkeypatch.setattr(own_stack_chat, "complete", brain.complete)
    await _forget()
    yield brain
    await _forget()


async def _forget() -> None:
    """The board reads every client, so no pipecat call or item of another test may be left."""
    async with admin_session() as session:
        tenants = (await session.execute(text("SELECT id FROM organizations"))).scalars().all()
    for tenant_id in tenants:
        async with tenant_session(tenant_id) as session:
            for statement in (
                "DELETE FROM call_mistakes WHERE call_id IN "
                "(SELECT id FROM calls WHERE engine_call_id LIKE 'pipecat:%')",
                "DELETE FROM transcript_turns WHERE call_id IN "
                "(SELECT id FROM calls WHERE engine_call_id LIKE 'pipecat:%')",
                "DELETE FROM agent_speech_heals",
            ):
                await session.execute(text(statement))
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE heal_incidents SET state = 'resolved', resolved_at = now() - "
                "interval '60 days' WHERE playbook IN (:item, :script)"
            ),
            {"item": mistake_board.ITEM_PLAYBOOK, "script": mistake_fixes.PLAYBOOK},
        )
        await session.execute(text("DELETE FROM platform_call_rules"))
        # One still waiting for every agent would take in the next test's own.
        await session.execute(
            text(
                "UPDATE live_apply_runs SET status = 'done', finished_at = now() "
                "WHERE finished_at IS NULL"
            )
        )


async def _agent(**more: Any) -> Place:
    place = await make_place(**more)
    await turn_pip_on_for_tests(place.tenant)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE agents SET language_primary = 'en-IN', languages_extra = '{}'")
        )
    return place


async def _call(
    place: Place,
    kind: str | None,
    *,
    at: datetime | None = None,
    handle: str = "pipecat:",
    shows: Sequence[str] | None = None,
) -> UUID:
    """A finished call whose third line is the mistake, or a good one."""
    call_id = uuid7()
    started = at or datetime.now(UTC)
    said, wrong = WRONG[kind] if kind else ("Yes, tell me.", RIGHT)
    lines = [
        ("agent", f"{OPENING} [{kind}]"),
        ("caller", "Who is this?" if kind == "restated" else said),
        ("agent", "The app keeps every order of your shop in one place."),
        ("caller", said),
        ("agent", wrong),
        ("caller", "Fine."),
    ]
    if kind != "restated":
        lines = [lines[0], *lines[3:]]
    at_turn = next(i for i, (_s, t) in enumerate(lines) if t == wrong)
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
                "e": f"{handle}{call_id.hex}",
                "s": started,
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
        for shown in shows if shows is not None else [kind] if kind else []:
            await session.execute(
                text(
                    "INSERT INTO call_mistakes (id, tenant_id, agent_id, call_id, kind, turn_idx, "
                    "call_started_at) VALUES (:id, :t, :a, :c, :k, :i, :s)"
                ),
                {
                    "id": uuid7(),
                    "t": place.tenant,
                    "a": place.agent,
                    "c": call_id,
                    "k": shown,
                    "i": at_turn,
                    "s": started,
                },
            )
    return call_id


async def _heal(place: Place) -> str:
    return await worker.heal_agent(place.tenant, place.agent)


async def _published(place: Place) -> None:
    """The live apply of the rules, as its worker does it: the engine holds the new ones."""
    async with tenant_session(place.tenant) as session:
        block = await speech_heal.live_block(session, agent_id=place.agent)
        await session.execute(
            text(
                "UPDATE live_apply_runs SET status = 'done', finished_at = now() "
                "WHERE agent_id = :a AND finished_at IS NULL"
            ),
            {"a": place.agent},
        )
    await PipecatEngine().update_agent(
        place.ref, config(place.tenant, place.agent, speech_habits=block)
    )


async def _rows(place: Place) -> list[tuple[str, str, str | None, str | None]]:
    async with tenant_session(place.tenant) as session:
        rows = await session.execute(
            text(
                "SELECT kinds[1], state, ended_because, rule_key FROM agent_speech_heals "
                "ORDER BY applied_at, id"
            )
        )
    return [(r[0], r[1], r[2], r[3]) for r in rows]


async def _states(place: Place) -> dict[str, str]:
    async with tenant_session(place.tenant) as session:
        found = await call_mistakes.agent_mistakes(session, place.agent)
    return {m.kind: m.state for m in found}


async def _cases(place: Place) -> dict[str, str]:
    async with admin_session() as session:
        cases, _asks = await repair_cases.read_asks(session)
    return {c.kind: c.state for c in cases if c.agent_id == place.agent}


@pytest.mark.rls
async def test_it_is_repaired_from_the_first_call_once_a_replay_proves_the_rule(
    loop: Brain,
) -> None:
    place = await _agent()
    loop.cures["several_actions"] = has("several_actions", 1)
    await _call(place, "several_actions")
    assert (await _states(place))["several_actions"] == "agent_testing"
    assert await _heal(place) == "applied=1"
    assert await _rows(place) == [("several_actions", "watching", None, "ready:1")]
    async with tenant_session(place.tenant) as session:
        proof, live = (
            await session.execute(
                text("SELECT proof, live_apply_run_id IS NOT NULL FROM agent_speech_heals")
            )
        ).one()
        block = await speech_heal.live_block(session, agent_id=place.agent)
    assert live and ready_rules("several_actions")[0] in block
    assert (proof["before"]["made"], proof["before"]["replies"]) == (4, 4)
    assert (proof["after"]["made"], proof["after"]["replies"]) == (0, 4)
    assert proof["truthful"] is True and "Bluebird" not in json.dumps(proof)
    assert (await _states(place))["several_actions"] == "agent_watching"
    # What it cost is ours, filed under the client and never on their allowance.
    async with untenanted_session() as session:
        spent = (
            await session.execute(
                text(
                    "SELECT sum(qty * unit_cost_paid) FROM platform_ai_usage "
                    "WHERE system_actor = 'repair_replay' AND viewing_tenant_id = :t"
                ),
                {"t": place.tenant},
            )
        ).scalar_one()
    assert Decimal(str(spent)) == Decimal(proof["cost_inr"]) > 0
    async with tenant_session(place.tenant) as session:
        charged = (
            await session.execute(
                text("SELECT count(*) FROM usage_events WHERE unit_type LIKE 'ai_assist%'")
            )
        ).scalar_one()
    assert charged == 0
    # Its calls decide from here: three good ones, and it held.
    await _published(place)
    for n in range(3):
        await _call(place, None, at=datetime.now(UTC) + timedelta(seconds=n + 1))
    assert await _heal(place) == "fixed=1"
    assert (await _states(place))["several_actions"] == "agent_fixed"


@pytest.mark.rls
async def test_a_rule_that_does_not_win_is_never_heard_and_the_next_is_tried(loop: Brain) -> None:
    place = await _agent()
    loop.cures["asked_done_too_soon"] = has("asked_done_too_soon", 2)
    await _call(place, "asked_done_too_soon")
    assert await _heal(place) == "applied=1"
    assert await _rows(place) == [
        ("asked_done_too_soon", "unproven", "no_win", "ready:1"),
        ("asked_done_too_soon", "watching", None, "ready:2"),
    ]
    async with tenant_session(place.tenant) as session:
        block = await speech_heal.live_block(session, agent_id=place.agent)
    assert ready_rules("asked_done_too_soon")[0] not in block


@pytest.mark.rls
async def test_a_rule_that_cures_one_thing_and_spoils_another_is_refused(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "speech_heal_max_tries", 1)
    place = await _agent()
    loop.cures["asked_done_too_soon"] = has("asked_done_too_soon", 1)
    loop.spoiled = WRONG["formal_words"][1]
    monkeypatch.setattr(get_settings(), "own_loop_stop_wording", False)
    await _call(place, "asked_done_too_soon")
    await _heal(place)
    assert await _rows(place) == [("asked_done_too_soon", "unproven", "worse", "ready:1")]


@pytest.mark.rls
async def test_a_rule_that_comes_back_on_calls_is_taken_out_and_a_different_one_tried(
    loop: Brain,
) -> None:
    place = await _agent()
    loop.cures["several_actions"] = lambda p: any(r in p for r in ready_rules("several_actions"))
    await _call(place, "several_actions")
    await _heal(place)
    await _published(place)
    # Two calls show it again: no need to wait for the rest, the rule is out.
    for n in range(2):
        await _call(place, "several_actions", at=datetime.now(UTC) + timedelta(seconds=n + 1))
    assert await _heal(place) == "applied=1 came_back=1"
    assert [r[1:] for r in await _rows(place)] == [
        ("rolled_back", "came_back", "ready:1"),
        ("watching", None, "ready:2"),
    ]


@pytest.mark.rls
async def test_one_rule_waiting_for_calls_holds_up_no_other(loop: Brain) -> None:
    """A block waited fifteen days for calls, and nothing else of the agent could be repaired."""
    place = await _agent()
    loop.cures = {k: has(k, 1) for k in ("several_actions", "asked_done_too_soon")}
    await _call(place, "several_actions")
    assert await _heal(place) == "applied=1"
    await _published(place)
    await _call(place, "asked_done_too_soon")
    # And two at once: the second is replayed with the first one's rule in.
    await _call(place, "formal_words")
    loop.cures["formal_words"] = lambda p: "Never use" in p and "Kindly" in p
    assert await _heal(place) == "applied=2"
    assert {(k, s) for k, s, _e, _r in await _rows(place)} == {
        ("several_actions", "watching"),
        ("asked_done_too_soon", "watching"),
        ("formal_words", "watching"),
    }
    # Until the engine holds them, a replay would be of an agent nobody calls.
    await _call(place, "restated")
    assert (await _heal(place)).endswith("not_published_yet=1")


@pytest.mark.rls
async def test_tries_spent_open_one_item_that_offers_no_rule_known_to_change_nothing(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    raised: list[str] = []
    monkeypatch.setattr(
        call_mistake_watch, "alert", lambda _stage, code, **kw: raised.append(kw["reason"])
    )

    async def no_rule(*_a: Any, **_k: Any) -> None:
        return None

    monkeypatch.setattr(repair_replay, "write_rule", no_rule)
    place = await _agent()
    await _call(place, "several_actions")
    assert await _heal(place) == "spent=1"
    assert [r[2] for r in await _rows(place)] == ["no_win", "no_win", "no_wording"]
    assert (await _states(place))["several_actions"] == "with_team"
    assert await call_mistake_watch.watch_call_mistakes({}) == "opened=1 closed=0"
    # Once, however often the watch looks.
    assert await call_mistake_watch.watch_call_mistakes({}) == "opened=0 closed=0"
    assert raised == ["several_actions"]
    async with admin_session() as session:
        _all, asks = await repair_cases.read_asks(session)
    (ask,) = asks
    assert (ask.kind, ask.everyone, len(ask.cases[0].tries)) == ("several_actions", False, 3)
    assert ask.proposal is None, "each rule we have was replayed and the mistake stayed at 4 of 4"


@pytest.mark.rls
async def test_a_person_is_offered_the_rule_that_helped_and_accepting_it_puts_it_in(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def no_rule(*_a: Any, **_k: Any) -> None:
        return None

    monkeypatch.setattr(repair_replay, "write_rule", no_rule)
    # Each rule stops some of the four replies, too few to go in on its replay alone.
    kind = "several_actions"
    helps = {has(kind, 1): itertools.count(2), has(kind, 2): itertools.count(3)}
    loop.cures[kind] = lambda p: any(has_it(p) and next(n) < 4 for has_it, n in helps.items())
    place = await _agent()
    await _call(place, kind)
    assert "on_trial=1" in await _heal(place)
    await _published(place)
    for n in range(3):
        await _call(place, kind, at=datetime.now(UTC) + timedelta(seconds=n + 1))
    assert "came_back=1" in await _heal(place)
    assert await call_mistake_watch.watch_call_mistakes({}) == "opened=1 closed=0"
    async with admin_session() as session:
        _all, asks = await repair_cases.read_asks(session)
    (ask,) = asks
    proposal = ask.proposal
    assert proposal is not None and proposal.scope == "agents" and not proposal.proven
    assert proposal.rule == ready_rules(kind)[1], "the first one was tried on calls and came back"
    assert (proposal.before.made, proposal.after.made) == (4, 3)
    with pytest.raises(ProblemError):
        repair_cases.check_unchanged(ask, scope="everyone", rule_key=proposal.rule_key)
    async with tenant_session(place.tenant) as session:
        assert await repair_cases.accept_for_agent(session, ask.cases[0])
    assert (await _cases(place))["several_actions"] == "watching"
    assert await call_mistake_watch.watch_call_mistakes({}) == "opened=0 closed=1"


@pytest.mark.rls
async def test_the_operators_page_shows_it_and_a_decision_needs_what_was_read(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "speech_heal_max_tries", 1)
    place = await _agent()
    await _call(place, "several_actions")
    await _heal(place)
    await call_mistake_watch.watch_call_mistakes({})
    _admin_id, admin = await _operator()
    async with _http() as http:
        body = (await http.get(f"{BOARD}/repairs", headers=admin)).json()
        (ask,) = body["asks"]
        offered = {"scope": ask["proposal"]["scope"], "rule_key": ask["proposal"]["rule_key"]}
        url = f"{BOARD}/several_actions/repair"
        confirm = {**admin, "X-Confirm-Action": "accept_mistake_repair:several_actions"}
        unconfirmed = await http.post(f"{url}/accept", headers=admin, json=offered)
        stale = await http.post(
            f"{url}/accept", headers=confirm, json={**offered, "rule_key": "ready:9"}
        )
        tried = (await http.get(f"{BOARD}/speech-heals", headers=admin)).json()["items"]
        accepted = await http.post(f"{url}/accept", headers=confirm, json=offered)
        after = (await http.get(f"{BOARD}/repairs", headers=admin)).json()
        again = await http.post(f"{url}/dismiss", headers=admin)
    assert body["on"] is True
    assert body["totals"] == {"found": 1, "fixed": 0, "proving": 0, "waiting": 1, "pip_off": 0}
    assert Decimal(body["spent_today_inr"]) > 0
    (case,) = ask["cases"]
    assert (case["agent_name"], case["calls"]) and case["examples"][0]["turn_idx"] == 2
    assert case["tries"][0]["replay_before"] == {"made": 4, "replies": 4}
    assert tried[0]["rule"] in ready_rules("several_actions")
    assert unconfirmed.status_code in (403, 428) and stale.status_code == 409
    assert accepted.status_code == 200 and accepted.json()["agents"] == 1
    assert after["asks"] == [] and after["totals"]["proving"] == 1
    # Nothing is left to decide, and its item is closed by the person who decided.
    assert again.status_code == 409
    async with untenanted_session() as session:
        closed = (
            await session.execute(
                text(
                    "SELECT closed_reason FROM heal_incidents WHERE playbook = "
                    "'call_mistake_reaching' ORDER BY opened_at DESC LIMIT 1"
                )
            )
        ).scalar_one()
    assert closed == "by_person"


async def _decisions(place: Place) -> list[str]:
    async with tenant_session(place.tenant) as session:
        rows = await session.execute(
            text(
                "SELECT action FROM audit_log WHERE tenant_id = :t "
                "AND action LIKE 'ops.mistake_repair_%' ORDER BY at, id"
            ),
            {"t": place.tenant},
        )
    return [str(r[0]) for r in rows]


@pytest.mark.rls
@pytest.mark.parametrize("act", ["accept", "dismiss"])
async def test_a_decision_and_its_audit_row_are_one(
    loop: Brain, monkeypatch: pytest.MonkeyPatch, act: str
) -> None:
    monkeypatch.setattr(get_settings(), "speech_heal_max_tries", 1)
    place = await _agent()
    await _call(place, "several_actions")
    await _heal(place)
    _admin_id, admin = await _operator()
    confirm = {**admin, "X-Confirm-Action": "accept_mistake_repair:several_actions"}
    url = f"{BOARD}/several_actions/repair/{act}"
    written = call_mistake_routes.write_audit

    async def refused(*_a: Any, **_k: Any) -> None:
        raise ProblemError.conflict("audit_refused", "The audit row could not be written.")

    async with _http() as http:
        (ask,) = (await http.get(f"{BOARD}/repairs", headers=admin)).json()["asks"]
        offered = {k: ask["proposal"][k] for k in ("scope", "rule_key")}
        before = await _rows(place)
        monkeypatch.setattr(call_mistake_routes, "write_audit", refused)
        failed = await http.post(url, headers=confirm, json=offered)
        assert failed.status_code == 409
        assert await _rows(place) == before and await _decisions(place) == []
        monkeypatch.setattr(call_mistake_routes, "write_audit", written)
        done = await http.post(url, headers=confirm, json=offered)
    assert done.status_code == 200, done.text
    assert await _rows(place) != before
    named = {"accept": "accepted", "dismiss": "dismissed"}[act]
    assert await _decisions(place) == [f"ops.mistake_repair_{named}"]


@pytest.mark.rls
async def test_a_dismissed_mistake_is_begun_again_only_for_a_new_call(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "speech_heal_max_tries", 1)
    place = await _agent()
    await _call(place, "several_actions")
    await _heal(place)
    assert (await _cases(place))["several_actions"] == "person"
    async with tenant_session(place.tenant) as session:
        await speech_heal.close_tries(
            session,
            tenant_id=place.tenant,
            agent_id=place.agent,
            kind="several_actions",
            engine="pipecat",
        )
    assert (await _cases(place))["several_actions"] == "unseen"
    assert await _heal(place) == "nothing_due"
    await _call(place, "several_actions", at=datetime.now(UTC) + timedelta(seconds=1))
    assert (await _cases(place))["several_actions"] == "testing"


@pytest.mark.rls
async def test_one_cause_in_several_agents_is_one_item_with_the_rule_that_worked(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "speech_heal_platform_agents", 2)
    loop.cures["several_actions"] = has("several_actions", 1)
    places = [await _agent(), await _agent()]
    for place in places:
        await _call(place, "several_actions")
        assert await _heal(place) == "applied=1"
    async with admin_session() as session:
        _all, asks = await repair_cases.read_asks(session)
    (ask,) = asks
    proposal = ask.proposal
    assert ask.everyone and proposal is not None and proposal.scope == "everyone"
    assert proposal.proven and proposal.rule == ready_rules("several_actions")[0]
    assert (proposal.before.made, proposal.before.replies) == (8, 8)
    assert (proposal.after.made, proposal.after.replies) == (0, 8)
    # No other client carries it until a person accepts it.
    other = await _agent()
    async with tenant_session(other.tenant) as session:
        assert await speech_heal.live_block(session, agent_id=other.agent) == ""
    async with untenanted_session() as session:
        admin_id = uuid7()
        await session.execute(
            text(
                "INSERT INTO admin_users (id, email, name, role, created_at, updated_at) "
                "VALUES (:id, :e, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id, "e": f"ops-{admin_id.hex}@example.test"},
        )
        await repair_cases.accept_for_every_agent(
            session, kind="several_actions", proposal=proposal, admin_id=admin_id
        )
    async with tenant_session(other.tenant) as session:
        block = await speech_heal.live_block(session, agent_id=other.agent)
    assert block == speech_heal.compose([ready_rules("several_actions")[0]])
    async with admin_session() as session:
        assert (await repair_cases.read_asks(session))[1] == []
    # And it comes out again the same way.
    async with untenanted_session() as session:
        await repair_cases.take_back_from_every_agent(
            session, kind="several_actions", admin_id=admin_id
        )
        with pytest.raises(ProblemError):
            await repair_cases.take_back_from_every_agent(
                session, kind="several_actions", admin_id=admin_id
            )
    async with tenant_session(other.tenant) as session:
        assert await speech_heal.live_block(session, agent_id=other.agent) == ""


@pytest.mark.rls
async def test_the_days_ceiling_stops_replays_and_nothing_goes_in_unproved(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    place = await _agent()
    loop.cures["several_actions"] = has("several_actions", 1)
    await _call(place, "several_actions")
    monkeypatch.setattr(get_settings(), "speech_heal_client_daily_inr", Decimal("0.0001"))
    assert await _heal(place) == "client_ceiling=1"
    assert loop.asked <= repair_replay.AT_ONCE
    assert await _rows(place) == []
    assert (await _states(place))["several_actions"] == "agent_testing"


@pytest.mark.rls
async def test_with_pip_off_no_word_reaches_a_model_and_the_owner_is_told(loop: Brain) -> None:
    place = await make_place()
    await _call(place, "several_actions")
    assert await _heal(place) == "pip_off=1"
    assert loop.asked == 0
    assert (await _states(place))["several_actions"] == "needs_pip"
    assert (await _cases(place))["several_actions"] == "pip_off"


@pytest.mark.rls
async def test_a_dry_run_changes_nothing(loop: Brain, monkeypatch: pytest.MonkeyPatch) -> None:
    place = await _agent()
    loop.cures["several_actions"] = has("several_actions", 1)
    await _call(place, "several_actions")
    monkeypatch.setattr(get_settings(), "healer_shadow_playbooks", "speech_habit_fix")
    assert await _heal(place) == "shadow=1"
    assert await _rows(place) == []
    # Nothing was kept of it, and the same call is still not paid for again every hour.
    asked = loop.asked
    assert await _heal(place) == "nothing_due" and loop.asked == asked


@pytest.mark.rls
async def test_the_founders_command_prints_numbers_and_changes_nothing(
    loop: Brain, capsys: pytest.CaptureFixture[str]
) -> None:
    from scripts.replay_repairs import replay

    place = await _agent()
    loop.cures["several_actions"] = has("several_actions", 1)
    await _call(place, "several_actions")
    async with tenant_session(place.tenant) as session:
        slug, name = (
            await session.execute(
                text(
                    "SELECT o.slug, a.name FROM agents a JOIN organizations o ON o.id = a.tenant_id"
                )
            )
        ).one()
    capsys.readouterr()
    assert await replay(str(slug), str(place.agent), Decimal(5)) == 0
    said = capsys.readouterr().out
    assert (
        "4 of 4 replies make it with today's rules, 0 of 4 with rule ready:1: a clear win" in said
    )
    assert "Nothing was changed." in said and "Play Store" not in said and str(name) in said
    assert await _rows(place) == []
    # The limit it is given is its own, whatever the day still allows.
    asked = loop.asked
    await replay(str(slug), str(place.agent), Decimal("0.0001"))
    assert "run_ceiling" in capsys.readouterr().out
    assert loop.asked - asked <= repair_replay.AT_ONCE


@pytest.mark.rls
async def test_two_steps_of_one_agent_never_pay_for_the_same_replays(loop: Brain) -> None:
    place = await _agent()
    payload = {"tenant_id": str(place.tenant), "agent_id": str(place.agent)}
    async with worker._alone(place.agent) as alone:
        assert alone
        assert await worker.heal_agent_speech({"job_try": 1}, payload) == "skipped:already_running"
    assert await worker.heal_agent_speech({"job_try": 1}, payload) == "nothing_due"


@pytest.mark.rls
async def test_a_question_the_facts_do_not_answer_goes_to_the_owner(loop: Brain) -> None:
    place = await _agent()
    WRONG["unbacked_claim"] = ("Do you deliver on Sundays?", "Yes, delivery is free on Sundays.")
    try:
        await _call(place, "unbacked_claim")
        await _heal(place)
        async with tenant_session(place.tenant) as session:
            asked = (
                (
                    await session.execute(
                        text("SELECT question_redacted FROM knowledge_gap_occurrences")
                    )
                )
                .scalars()
                .all()
            )
        assert asked == ["Do you deliver on Sundays?"]
        assert (await _states(place))["unbacked_claim"] == "owner_question"
        # Once: the next hour's step files nothing more.
        await _heal(place)
        async with tenant_session(place.tenant) as session:
            count = (
                await session.execute(text("SELECT sum(hit_count) FROM knowledge_gap_occurrences"))
            ).scalar_one()
        assert int(count) == 1
    finally:
        del WRONG["unbacked_claim"]


# --- the founder's agent -----------------------------------------------------------------------

#: `.claude/lanes/cost/heal.sql`, read by the founder on 19 Dec 2026.
OLD_BLOCKS = (
    (
        [
            *("asked_again", "formal_words", "opened_again", "said_again"),
            *("same_closing", "same_opening", "too_long"),
        ],
        "rolled_back",
        17,
    ),
    (["same_closing", "same_opening", "too_long"], "rolled_back", 17),
    (["same_closing", "too_long"], "watching", 15),
)
OLD_SEEN = {
    "moved_on_unconfirmed": 22,
    "formal_words": 20,
    "same_opening": 15,
    "too_long": 15,
    "asked_done_too_soon": 10,
    "said_again": 8,
    "several_actions": 7,
    "same_closing": 5,
    "opened_again": 4,
    "repeated_turn": 3,
}
SCRIPT_FIXES = (
    *(("no_script_cause", k) for k in ("moved_on_unconfirmed", "several_actions")),
    *(("no_script_cause", k) for k in ("asked_done_too_soon", "formal_words", "same_opening")),
    *(("no_script_cause", k) for k in ("said_again", "too_long", "asks_when_done", "brackets")),
    *(("no_job", k) for k in ("offered_more_too_soon", "stalled", "same_closing", "opened_again")),
    *(("no_job", k) for k in ("asked_again", "third_person", "reasked_name", "caller_line")),
)


async def _the_founders_agent() -> Place:
    place = await _agent()
    async with tenant_session(place.tenant) as session:
        for ended, kind in SCRIPT_FIXES:
            await session.execute(
                text(
                    "INSERT INTO agent_mistake_fixes (id, tenant_id, agent_id, kind, found_by, "
                    "state, ended_because, attempts, settled_at, created_at, updated_at) VALUES "
                    "(:id, :t, :a, :k, 'call', 'needs_person', :e, 0, :at, :at, :at)"
                ),
                {
                    "id": uuid7(),
                    "t": place.tenant,
                    "a": place.agent,
                    "k": kind,
                    "e": ended,
                    "at": NOW - timedelta(days=10),
                },
            )
        for kinds, state, days in OLD_BLOCKS:
            at = NOW - timedelta(days=days)
            await session.execute(
                text(
                    "INSERT INTO agent_speech_heals (id, tenant_id, agent_id, kinds, block, "
                    "habits, state, ended_because, baseline, applied_at, settled_at, created_at, "
                    "updated_at) VALUES (:id, :t, :a, :k, :b, '{}', :s, :e, '{}', :at, :done, "
                    ":at, :at)"
                ),
                {
                    "id": uuid7(),
                    "t": place.tenant,
                    "a": place.agent,
                    "k": kinds,
                    "b": f"{speech_heal.OLD_LEAD} Keep every reply to one or two short sentences.",
                    "s": state,
                    "e": "came_back" if state == "rolled_back" else None,
                    "at": at,
                    "done": at + timedelta(hours=3) if state == "rolled_back" else None,
                },
            )
    for kind, count in OLD_SEEN.items():
        for n in range(min(count, 3)):
            await _call(
                place, None, at=NOW - timedelta(days=16, hours=n), handle="old_", shows=[kind]
            )
    # Five answered calls on our own loop.
    for hours, kind, shows in (
        (6, "restated", ["restated"]),
        (5, "several_actions", ["several_actions", "moved_on_unconfirmed"]),
        (4, "asked_done_too_soon", ["asked_done_too_soon", "moved_on_unconfirmed"]),
        (3, "formal_words", ["formal_words"]),
        (2, None, []),
    ):
        await _call(place, kind, at=NOW - timedelta(hours=hours), shows=shows)
    await _published(place)
    return place


@pytest.mark.rls
async def test_the_founders_agent_ends_with_every_mistake_in_somebodys_hands(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    live = {
        "moved_on_unconfirmed",
        "restated",
        "several_actions",
        "asked_done_too_soon",
        "formal_words",
    }
    # One is cured by its first rule, one by its second, one by its own words, one by nothing;
    # and no judge can see the step that was left, because the call ran on no script.
    loop.cures = {
        "restated": has("restated", 1),
        "several_actions": has("several_actions", 2),
        "formal_words": lambda p: "Never use" in p and "Kindly" in p,
    }

    async def judged(_purse: Any, _moment: Any, _kind: str, replies: Sequence[str]) -> list[bool]:
        return [False] * len(replies)

    async def no_rule(*_a: Any, **_k: Any) -> None:
        return None

    monkeypatch.setattr(repair_replay, "judge_replies", judged)
    monkeypatch.setattr(repair_replay, "write_rule", no_rule)
    place = await _the_founders_agent()
    assert (await _cases(place)) == dict.fromkeys(live, "testing")

    # One step takes the fifteen-day-old block out and settles every one of them.
    # The step no replay could judge gets the first ready rule on trial instead of a person.
    assert await _heal(place) == "applied=3 not_judged=1 on_trial=1 retired=1 spent=1"

    cases = await _cases(place)
    assert set(cases) == live
    assert cases == {
        "restated": "watching",
        "several_actions": "watching",
        "formal_words": "watching",
        "asked_done_too_soon": "person",
        "moved_on_unconfirmed": "watching",
    }
    rows = await _rows(place)
    assert ("same_closing", "retired", "engine_changed", None) in rows
    assert ("formal_words", "watching", None, "words") in rows
    # No rule of the old engine is left on its calls, and the new ones are.
    async with tenant_session(place.tenant) as session:
        block = await speech_heal.live_block(session, agent_id=place.agent)
    assert "Keep every reply to one or two short sentences." not in block
    assert ready_rules("restated")[0] in block and ready_rules("several_actions")[1] in block

    # What is left is in front of a person, with what was tried.
    await call_mistake_watch.watch_call_mistakes({})
    async with admin_session() as session:
        _all, asks = await repair_cases.read_asks(session)
        items = (
            await session.execute(
                text(
                    "SELECT dedupe_key, state FROM heal_incidents WHERE resolved_at IS NULL "
                    "AND playbook = 'call_mistake_reaching'"
                )
            )
        ).all()
    assert {str(k): s for k, s in items} == {
        "call_mistake_reaching:asked_done_too_soon": "escalated",
    }
    by_kind = {a.kind: a for a in asks}
    assert set(by_kind) == {"asked_done_too_soon"}
    for ask in asks:
        assert ask.proposal is None, "no rule we have changed anything on its replays"
        assert all(case.tries for case in ask.cases)

    # The owner's page says who has each one, and none is left bare.
    states = await _states(place)
    assert {k: states[k] for k in live} == {
        "restated": "agent_watching",
        "several_actions": "agent_watching",
        "formal_words": "agent_watching",
        "asked_done_too_soon": "with_team",
        "moved_on_unconfirmed": "agent_watching",
    }
    assert {states[k] for k in OLD_SEEN if k not in live} == {"earlier"}
    # Another hour of nothing new changes nothing and writes one ledger row, not one an hour.
    payload = {"tenant_id": str(place.tenant), "agent_id": str(place.agent)}
    for _hour in range(3):
        assert await worker.heal_agent_speech({"job_try": 1}, payload) == "watching"
    async with untenanted_session() as session:
        said = (
            await session.execute(
                text(
                    "SELECT count(*) FROM heal_actions WHERE agent_id = :a AND outcome = 'skipped'"
                ),
                {"a": place.agent},
            )
        ).scalar_one()
    assert said == 1
    assert uuid.UUID(str(place.agent))


# --- the rule on trial, and who is told (D-1224) -------------------------------------------------


@pytest.mark.rls
async def test_a_mistake_no_replay_can_judge_gets_a_rule_on_trial_and_a_person_only_when_it_fails(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def judged(_purse: Any, _moment: Any, _kind: str, replies: Sequence[str]) -> list[bool]:
        return [False] * len(replies)

    monkeypatch.setattr(repair_replay, "judge_replies", judged)
    monkeypatch.setattr(get_settings(), "speech_heal_max_tries", 2)
    place = await _agent()
    kind = "moved_on_unconfirmed"
    await _call(place, "several_actions", shows=[kind])
    assert await _heal(place) == "not_judged=1 on_trial=1"
    first = ready_rules(kind)[0]
    async with tenant_session(place.tenant) as session:
        assert first in await speech_heal.live_block(session, agent_id=place.agent)
    assert (await _cases(place)) == {kind: "watching"}
    assert await call_mistake_watch.watch_call_mistakes({}) == "opened=0 closed=0"
    # Nothing goes in twice while it waits for calls.
    assert await _heal(place) == "watching"

    await _published(place)
    for n in range(2):
        await _call(
            place,
            "several_actions",
            shows=[kind],
            at=datetime.now(UTC) + timedelta(seconds=n + 1),
        )
    assert "came_back=1" in await _heal(place)
    assert [r[1:] for r in await _rows(place)][:2] == [
        ("unproven", "not_judged", "none"),
        ("rolled_back", "came_back", "trial:ready:1"),
    ]
    assert (await _cases(place)) == {kind: "person"}
    async with admin_session() as session:
        _all, asks = await repair_cases.read_asks(session)
    (ask,) = asks
    assert ask.proposal is not None and ask.proposal.rule == ready_rules(kind)[1], (
        "a person is not offered the rule that just failed"
    )


def test_what_goes_on_trial() -> None:
    def tried(rule: str, ended: str, before: int, after: int, *, hours: float) -> Heal:
        return dataclasses.replace(
            _try("unproven", ended, hours_ago=hours, kind="restated", rule=rule),
            proof={
                "before": {"made": before, "replies": 10},
                "after": {"made": after, "replies": 10},
            },
        )

    better = tried("Say it once.", "no_win", 9, 6, hours=3)
    best = tried("Give the next step.", "no_win", 9, 5, hours=2)
    worse = tried("Say nothing new.", "worse", 9, 1, hours=1)
    none = tried("Listen first.", "no_win", 9, 9, hours=4)
    picked = speech_heal.rule_on_trial("restated", [worse, best, better, none], [], in_force="")
    assert picked is not None and picked.text == best.rule
    assert picked.key == f"trial:{best.rule_key}"
    # Every replay said nothing helps: a person, not a rule known to do nothing.
    assert speech_heal.rule_on_trial("restated", [none], [], in_force="") is None
    # Nothing could be replayed: the first rule we ship, unless a person took it out.
    unjudged = _try("unproven", "not_judged", hours_ago=1, kind="restated", rule="none tried")
    first = speech_heal.rule_on_trial("restated", [unjudged], [], in_force="")
    assert first is not None and first.text == ready_rules("restated")[0]


def test_a_person_is_not_offered_a_rule_whose_replay_changed_nothing() -> None:
    def tried(rule: str | None, before: int, after: int, *, key: str) -> speech_heal.FleetHeal:
        return speech_heal.FleetHeal(
            id=uuid7(),
            tenant_id=uuid7(),
            client_slug="a",
            agent_id=uuid7(),
            agent_name="Asha",
            kinds=("restated",),
            state="unproven",
            ended_because="no_win",
            block_chars=20,
            calls_watched=0,
            applied_at=datetime.now(UTC),
            settled_at=None,
            engine="pipecat",
            source="ready",
            rule_key=key,
            rule=rule,
            proof={
                "before": {"made": before, "replies": 10},
                "after": {"made": after, "replies": 10},
            },
        )

    def offered(*tries: speech_heal.FleetHeal) -> repair_cases.Proposal | None:
        case = repair_cases.Case(
            kind="restated",
            tenant_id=uuid7(),
            client_slug="a",
            agent_id=uuid7(),
            agent_name="Asha",
            state="person",
            calls=(repair_cases.CaseCall(uuid7(), datetime.now(UTC), 1),),
            tries=tries,
        )
        (ask,) = repair_cases.asks([case], [], {})
        return ask.proposal

    ready = ready_rules("restated")
    # One rule in the agent's own words, whose text is held back here, and every rule we ship.
    useless = [tried(rule, 6, 6, key=f"ready:{n}") for n, rule in enumerate(ready, 1)]
    assert offered(tried(None, 6, 6, key="words"), *useless) is None

    helped = offered(tried(None, 6, 6, key="words"), *useless[1:], tried(ready[0], 6, 3, key="r"))
    assert helped is not None and helped.rule == ready[0]
    # A rule we have not tried is still offered.
    if len(ready) > 1:
        untried = offered(useless[0])
        assert untried is not None and untried.rule == ready[1]


@dataclass
class _Mailbox:
    name: str = "test"
    refuses: bool = False
    sent: list[dict[str, str]] = field(default_factory=list)

    def send(self, **mail: str) -> bool:
        if not self.refuses:
            self.sent.append(mail)
        return not self.refuses


@pytest.mark.rls
async def test_operators_are_emailed_once_and_the_bell_shows_it_until_it_is_decided(
    loop: Brain, monkeypatch: pytest.MonkeyPatch
) -> None:
    mailbox = _Mailbox(refuses=True)
    monkeypatch.setattr(mistake_notices, "get_transport", lambda _purpose=None: mailbox)
    raised: list[str] = []
    monkeypatch.setattr(mistake_notices, "alert", lambda _stage, code, **_kw: raised.append(code))
    monkeypatch.setattr(get_settings(), "speech_heal_max_tries", 1)
    place = await _agent()
    await _call(place, "several_actions")
    await _heal(place)
    admin_id, admin = await _operator()
    mine = f"operator-{admin_id.hex[:8]}@example.com"
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE admin_users SET email = :e WHERE id = :id"), {"e": mine, "id": admin_id}
        )
    async with _http() as http:
        await call_mistake_watch.watch_call_mistakes({})
        # Nobody was reached, so it is said on the board and tried again the next hour.
        assert raised == ["call_mistake_notice_undelivered"] and mailbox.sent == []
        mailbox.refuses = False
        await call_mistake_watch.watch_call_mistakes({})
        told = len(mailbox.sent)
        await call_mistake_watch.watch_call_mistakes({})
        assert len(mailbox.sent) == told, "one email each, not one an hour"
        assert [mail["to"] for mail in mailbox.sent].count(mine) == 1
        mail = mailbox.sent[0]
        assert LESSONS["several_actions"].label in mail["subject"]
        assert "/admin/ops/call-mistakes" in mail["body"]
        waiting = (await http.get(f"{BOARD}/waiting", headers=admin)).json()
        assert [(w["kind"], w["where"]) for w in waiting] == [("several_actions", "decide")]
        done = await http.post(f"{BOARD}/several_actions/repair/dismiss", headers=admin)
        assert done.status_code == 200
        assert (await http.get(f"{BOARD}/waiting", headers=admin)).json() == []
