"""What the 20 Dec 2026 audit of the repair loop found (D-1156): a rule proved on a script the call
never ran, replays paid for again with nothing to gain, our spend the day's ceilings did not see,
questions that never reached the owner, and a bad rule nobody could take out of one agent.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents import repair_cases, speech_heal
from apps.api.agents.call_mistakes import StoredTurn
from apps.api.agents.repair_map import ready_rules
from apps.api.agents.speech_habits import CallTurns, habits_in
from apps.api.agents.speech_heal import Habits, Rule, Tally
from apps.api.billing import ai_quota
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine.pipecat import PipecatEngine
from apps.api.insights import detection
from apps.api.insights import service as gap_service
from apps.api.retrieval.embedding import QuestionVector
from apps.api.worker import in_call_knowledge
from apps.workers import repair_replay
from apps.workers import speech_heal as worker
from apps.workers.chat import ChatOutcome, ToolCall
from sqlalchemy import text
from tests.call_mistakes_flow_test import BOARD, _operator
from tests.conftest import turn_pip_on_for_tests
from tests.mistake_board_2026_12_19_test import _http
from tests.own_call_loop_test import Place, carrier, config, make_place  # noqa: F401
from tests.self_repair_2026_12_19_test import (  # noqa: F401
    WRONG,
    Brain,
    _agent,
    _call,
    _cases,
    _decisions,
    _heal,
    _published,
    _rows,
    _states,
    has,
    loop,
)
from whyb_shared.call_script import CallScript, ConversationStage

KIND = "several_actions"


async def _run(place: Place, statement: str, **values: Any) -> Any:
    async with tenant_session(place.tenant) as session:
        return await session.execute(text(statement), values)


async def _campaign(place: Place, *, status: str, ref: str | None) -> UUID:
    campaign = uuid7()
    await _run(
        place,
        "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status, "
        "engine_agent_ref) VALUES (:id, :t, :a, 'New app', 'service', :s, :r)",
        id=campaign,
        t=place.tenant,
        a=place.agent,
        s=status,
        r=ref,
    )
    return campaign


async def _on(place: Place, call_id: UUID, campaign: UUID, ref: str) -> None:
    await _run(
        place,
        "UPDATE calls SET campaign_id = :g, engine_agent_ref = :r WHERE id = :c",
        g=campaign,
        r=ref,
        c=call_id,
    )


async def _block(place: Place) -> str:
    async with tenant_session(place.tenant) as session:
        return await speech_heal.live_block(session, agent_id=place.agent)


async def _rule_in(place: Place, kind: str, rule: str) -> None:
    async with tenant_session(place.tenant) as session:
        assert await speech_heal.put_in(
            session,
            tenant_id=place.tenant,
            agent_id=place.agent,
            kind=kind,
            rule=Rule(rule, "ready", "ready:1"),
            engine="pipecat",
            baseline=Tally(),
            proof=None,
        )


async def _spent(place: Place) -> Decimal:
    async with untenanted_session() as session:
        return (await repair_replay.spent_today(session, place.tenant))[1]


# --- what a rule is proved on -------------------------------------------------------------------


@pytest.mark.rls
async def test_a_call_of_an_ended_campaign_is_never_replayed_on_the_agents_own_script(
    loop: Brain,  # noqa: F811
) -> None:
    place = await _agent()
    loop.cures[KIND] = has(KIND, 1)
    campaign = await _campaign(place, status="completed", ref=None)
    await _on(place, await _call(place, KIND), campaign, "pipecat:gone")
    assert await _heal(place) == "calls_gone=1"
    assert loop.asked == 0 and await _block(place) == ""
    # Nobody is asked: it waits for the next call, and both boards say so.
    assert (await _states(place))[KIND] == "agent_waiting"
    assert (await _cases(place))[KIND] == "waiting"
    async with admin_session() as session:
        assert (await repair_cases.read_asks(session))[1] == []
    assert await _heal(place) == "nothing_due"
    # It was no try, and a call on what the agent still runs begins the repair.
    await _call(place, KIND, at=datetime.now(UTC) + timedelta(seconds=1))
    assert (await _cases(place))[KIND] == "testing"
    assert await _heal(place) == "applied=1"


@pytest.mark.rls
async def test_a_campaign_that_dials_through_its_agent_is_replayed_there(
    loop: Brain,  # noqa: F811
) -> None:
    place = await _agent()
    loop.cures[KIND] = has(KIND, 1)
    campaign = await _campaign(place, status="running", ref=None)
    await _on(place, await _call(place, KIND), campaign, place.ref)
    assert await _heal(place) == "applied=1"


@pytest.mark.rls
async def test_a_test_copy_nobody_published_again_holds_up_no_repair(
    loop: Brain,  # noqa: F811
) -> None:
    place = await _agent()
    loop.cures[KIND] = has(KIND, 1)
    stale = await PipecatEngine().create_agent(
        config(place.tenant, place.agent, holder="campaign:draft")
    )
    assert stale != place.ref
    await _rule_in(place, "restated", ready_rules("restated")[0])
    await _published(place)
    draft = await _campaign(place, status="draft", ref=stale)
    await _call(place, KIND)
    newest = await _call(place, KIND, at=datetime.now(UTC) + timedelta(seconds=1))
    await _on(place, newest, draft, stale)
    assert await _heal(place) == "applied=1"


# --- what is paid for ---------------------------------------------------------------------------


@pytest.mark.rls
async def test_nothing_is_paid_for_while_the_rules_are_full_and_watched(
    loop: Brain,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _agent()
    loop.cures[KIND] = has(KIND, 1)
    await _rule_in(place, "restated", "Say a point once. " * 9)
    await _published(place)
    monkeypatch.setattr(get_settings(), "speech_heal_block_max_chars", 200)
    await _call(place, KIND)
    assert [await _heal(place), await _heal(place)] == ["no_room=1", "no_room=1"]
    assert loop.asked == 0


@pytest.mark.rls
async def test_an_answer_is_on_our_books_when_the_one_beside_it_failed(
    loop: Brain,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _agent()
    await _call(place, KIND)
    answer = loop.complete

    async def flaky(leg: Any, messages: Any, **kw: Any) -> ChatOutcome:
        if loop.asked == 3:
            raise httpx.ConnectError("gone")
        return await answer(leg, messages, **kw)

    monkeypatch.setattr("apps.api.agents.own_stack_chat.complete", flaky)
    assert await _heal(place) == "model_unavailable=1"
    # 8,000 tokens in and 40 out, at the fixture's prices, three times.
    assert await _spent(place) == 3 * (8 * Decimal("0.01") + Decimal("0.04") * Decimal("0.04"))


@pytest.mark.rls
async def test_a_model_nobody_has_priced_is_not_asked(
    loop: Brain,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _agent()
    await _call(place, KIND)

    def unpriced(_model: str) -> dict[str, Decimal]:
        raise ValueError("no price")

    monkeypatch.setattr(ai_quota, "llm_inr_per_ktok", unpriced)
    assert await _heal(place) == "model_not_priced=1"
    assert loop.asked == 0


@pytest.mark.rls
async def test_a_replays_knowledge_search_is_our_cost(
    loop: Brain,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _agent()
    await _call(place, KIND)

    async def leg(*_a: Any, **_k: Any) -> object:
        return object()

    async def bought(*_a: Any, **_k: Any) -> QuestionVector:
        return QuestionVector(vector=None, tokens=2_000, failed=True)

    monkeypatch.setattr(in_call_knowledge, "question_leg", leg)
    monkeypatch.setattr(in_call_knowledge, "buy_question_vector", bought)
    purse = repair_replay.Purse(place.tenant)
    agent = await worker.read_agent(place.tenant, place.agent, datetime.now(UTC))
    assert agent is not None
    bench = await worker._open_bench(agent, KIND, purse)
    call = ToolCall(id="1", name="search_knowledge", arguments=json.dumps({"question": "Fees?"}))
    await bench.chat._look_up(place.ref, call)
    while in_call_knowledge._finishing:
        await next(iter(in_call_knowledge._finishing))
    assert await _spent(place) == purse.spent > 0
    charged = await _run(
        place, "SELECT count(*) FROM usage_events WHERE unit_type LIKE 'ai_assist%'"
    )
    assert charged.scalar_one() == 0


@pytest.mark.rls
async def test_a_step_ends_before_a_try_it_has_no_time_for(
    loop: Brain,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Killed at the job's timeout, half a try is paid for and paid for again the next hour."""
    now = [0.0]
    monkeypatch.setattr(worker, "time", SimpleNamespace(monotonic=lambda: now[0]))
    tried = repair_replay.Bench.try_rules

    async def slow(self: Any, rules: str) -> Any:
        now[0] += 150
        return await tried(self, rules)

    monkeypatch.setattr(repair_replay.Bench, "try_rules", slow)
    place = await _agent()
    await _call(place, KIND)
    assert await _heal(place) == "next_hour=1"
    assert await _rows(place) == [(KIND, "unproven", "no_win", "ready:1")]
    now[0] = 0.0
    await _heal(place)
    assert [r[3] for r in await _rows(place)] == ["ready:1", "ready:2"]


# --- what a rule may say ------------------------------------------------------------------------


def _said(*replies: str) -> CallTurns:
    turns = [StoredTurn(0, "agent", "Hello."), StoredTurn(1, "caller", "Yes?")]
    for reply in replies:
        turns += [
            StoredTurn(len(turns), "agent", reply),
            StoredTurn(len(turns) + 1, "caller", "Okay, tell me more."),
        ]
    return CallTurns(turns=turns)


@pytest.mark.parametrize(
    "line",
    [
        "The yearly plan for the shop is 500 in all.",
        "We keep the shop open every Sunday until evening.",
        "Shall I put you on the 500 plan for the shop today?",
        "Do you want the delivery to your own village this week?",
    ],
)
def test_a_line_that_can_go_out_of_date_is_never_put_in_a_rule(line: str) -> None:
    """The owner changes the price or the day; the rule is read last on every reply and stays."""
    habits = habits_in([_said(line, line), _said(line)], language="en-IN", kinds={"said_again"})
    assert habits == Habits()


def test_a_question_said_twice_is_still_named() -> None:
    line = "Which of the two would suit you better then?"
    habits = habits_in([_said(line, line), _said(line)], language="en-IN", kinds={"said_again"})
    assert [p.text for p in habits.lines] == [line.rstrip("?")]


async def _written(monkeypatch: pytest.MonkeyPatch, place: Place, rule: str) -> str | None:
    async def answered(_purse: Any, *_a: Any, parse: Callable[[Any], Any], **_k: Any) -> Any:
        return parse({"rule": rule})

    monkeypatch.setattr(repair_replay, "_ask", answered)
    wrong, _right = await repair_replay.load_moments(place.tenant, place.agent, KIND, limit=1)
    purse = repair_replay.Purse(place.tenant)
    return await repair_replay.write_rule(purse, wrong[0], KIND, [])


@pytest.mark.rls
async def test_a_rule_the_model_writes_names_nobody_and_states_no_fact(
    loop: Brain,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _agent()
    call_id = await _call(place, KIND)
    lead = uuid7()
    await _run(
        place,
        "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, created_at, "
        "updated_at) VALUES (:id, :t, :a, :p, 'Ravi Kumar', 'webhook', 'new', now(), now())",
        id=lead,
        t=place.tenant,
        a=place.agent,
        p=f"+9198{lead.int % 10**8:08d}",
    )
    await _run(place, "UPDATE calls SET lead_id = :l WHERE id = :c", l=lead, c=call_id)

    async def facts(*_a: Any, **_k: Any) -> tuple[str, ...]:
        return ("Delivery is free on Sundays.",)

    monkeypatch.setattr("apps.api.agents.hot_facts.carried_texts", facts)
    for refused in (
        "Give ravi one step at a time.",
        "Give one step at a time, as Lakshmi asked.",
        "Tell them delivery is free on Sundays.",
    ):
        assert await _written(monkeypatch, place, refused) is None, refused
    kept = "Give one step, then wait for them to speak."
    assert await _written(monkeypatch, place, kept) == kept


# --- the calls a rule is judged on ----------------------------------------------------------------


@pytest.mark.rls
async def test_a_rule_is_judged_only_on_calls_that_carried_it(
    loop: Brain,  # noqa: F811
) -> None:
    place = await _agent()
    loop.cures[KIND] = has(KIND, 1)
    await _call(place, KIND)
    assert await _heal(place) == "applied=1"
    # Its publish has not finished: these callers heard the old rules.
    for n in range(3):
        await _call(place, KIND, at=datetime.now(UTC) + timedelta(seconds=n + 1))
    assert await _heal(place) == "watching"
    # Nor once a newer publish took its place, until that one is done.
    newer = uuid7()
    await _run(
        place,
        "INSERT INTO live_apply_runs (id, scope, tenant_id, agent_id, reasons) "
        "VALUES (:id, 'agent', :t, :a, '[]')",
        id=newer,
        t=place.tenant,
        a=place.agent,
    )
    await _run(
        place,
        "UPDATE live_apply_runs SET status = 'superseded', superseded_by = :n WHERE agent_id = :a "
        "AND id <> :n",
        n=newer,
        a=place.agent,
    )
    assert await _heal(place) == "watching"
    await _run(
        place,
        "UPDATE live_apply_runs SET status = 'done', finished_at = now() + interval '1 minute' "
        "WHERE id = :n",
        n=newer,
    )
    assert await _heal(place) == "watching"
    for n in range(3):
        await _call(place, None, at=datetime.now(UTC) + timedelta(minutes=2, seconds=n))
    assert await _heal(place) == "fixed=1"


@pytest.mark.rls
async def test_a_rule_whose_publish_gave_up_is_published_again(
    loop: Brain,  # noqa: F811
) -> None:
    place = await _agent()
    loop.cures[KIND] = has(KIND, 1)
    await _call(place, KIND)
    await _heal(place)
    await _run(
        place,
        "UPDATE live_apply_runs SET status = 'done', finished_at = now(), failed = 1, "
        "failures = CAST(:f AS jsonb) WHERE agent_id = :a",
        f=json.dumps([{"agent_id": str(place.agent), "code": "refused"}]),
        a=place.agent,
    )
    for n in range(3):
        await _call(place, None, at=datetime.now(UTC) + timedelta(seconds=n + 1))
    assert await _heal(place) == "watching"
    waiting = await _run(
        place,
        "SELECT count(*) FROM agent_speech_heals h JOIN live_apply_runs r "
        "ON r.id = h.live_apply_run_id WHERE r.status = 'pending'",
    )
    assert waiting.scalar_one() == 1


# --- the owner's questions ------------------------------------------------------------------------


@pytest.fixture
def guessed(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setitem(
        WRONG, "unbacked_claim", ("Do you deliver on Sundays?", "Yes, we deliver on Sundays.")
    )


async def _questions(place: Place) -> list[tuple[UUID, str]]:
    rows = await _run(
        place, "SELECT call_id, question_redacted FROM knowledge_gap_occurrences ORDER BY call_id"
    )
    return [(r[0], r[1]) for r in rows]


@pytest.mark.rls
async def test_a_guessed_question_survives_the_call_being_processed_again(
    loop: Brain,  # noqa: F811
    guessed: None,
) -> None:
    place = await _agent()
    call_id = await _call(place, "unbacked_claim")
    await _heal(place)
    filed = await _questions(place)
    assert filed == [(call_id, "Do you deliver on Sundays?")]
    turns = [
        detection.RedactedTurn(speaker="caller", text="Do you deliver on Sundays?"),
        detection.RedactedTurn(speaker="agent", text="Yes, we deliver on Sundays."),
    ]
    await gap_service.record_call_gaps(
        tenant_id=place.tenant, agent_id=place.agent, call_id=call_id, turns=turns
    )
    await _heal(place)
    assert await _questions(place) == filed
    await _heal(place)
    assert await _questions(place) == filed


@pytest.mark.rls
async def test_every_callers_guessed_question_reaches_the_owner(
    loop: Brain,  # noqa: F811
    guessed: None,
) -> None:
    place = await _agent()
    calls = [
        await _call(place, "unbacked_claim", at=datetime.now(UTC) - timedelta(minutes=n))
        for n in range(get_settings().speech_heal_replay_moments + 2)
    ]
    await _heal(place)
    assert {call_id for call_id, _q in await _questions(place)} == set(calls)


@pytest.mark.rls
async def test_a_dry_run_asks_the_owner_nothing(
    loop: Brain,  # noqa: F811
    guessed: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _agent()
    await _call(place, "unbacked_claim")
    monkeypatch.setattr(get_settings(), "healer_shadow_playbooks", "speech_habit_fix")
    await _heal(place)
    assert await _questions(place) == []


@pytest.mark.rls
async def test_turning_pip_on_asks_what_callers_of_saved_scripts_will_want(
    carrier: Any,  # noqa: F811
) -> None:
    place = await make_place()
    script = CallScript(
        schema_version=2,
        stages=[ConversationStage(id="ask", name="Ask", instruction="Ask what they need.")],
    ).model_dump_json()
    saved = [
        await _campaign(place, status="draft", ref=None),
        await _campaign(place, status="completed", ref=None),
        await _campaign(place, status="draft", ref=None),
    ]
    for campaign in saved[:2]:
        await _run(
            place,
            "UPDATE campaigns SET script = CAST(:s AS jsonb) WHERE id = :g",
            s=script,
            g=campaign,
        )
    line = uuid7()
    await _run(
        place,
        "INSERT INTO inbound_lines (id, tenant_id, name, agent_id, script) "
        "VALUES (:id, :t, 'Front desk', :a, CAST(:s AS jsonb))",
        id=line,
        t=place.tenant,
        a=place.agent,
        s=script,
    )
    await turn_pip_on_for_tests(place.tenant)
    rows = await _run(
        place,
        "SELECT payload->>'kind', payload->>'holder_id' FROM outbox_messages "
        "WHERE job = 'find_likely_questions' AND payload->>'tenant_id' = :t",
        t=str(place.tenant),
    )
    assert {(r[0], r[1]) for r in rows} == {("campaign", str(saved[0])), ("line", str(line))}


# --- what a person decides ---------------------------------------------------------------------


@pytest.mark.rls
async def test_one_rule_is_taken_out_of_one_agent_and_not_put_back(
    loop: Brain,  # noqa: F811
) -> None:
    place = await _agent()
    loop.cures[KIND] = lambda p: any(r in p for r in ready_rules(KIND))
    await _call(place, KIND)
    assert await _heal(place) == "applied=1"
    await _published(place)
    _admin_id, admin = await _operator()
    async with _http() as http:
        listed = (await http.get(f"{BOARD}/speech-heals", headers=admin)).json()["items"]
        heal_id = next(h["id"] for h in listed if h["agent_id"] == str(place.agent))
        url = f"{BOARD}/speech-heals/{heal_id}/take-back"
        unconfirmed = await http.post(url, headers=admin)
        confirm = {**admin, "X-Confirm-Action": f"take_back_agent_rule:{heal_id}"}
        done = await http.post(url, headers=confirm)
        again = await http.post(url, headers=confirm)
    assert unconfirmed.status_code in (403, 428)
    assert done.status_code == 200 and done.json() == {"kind": KIND, "agents": 1}
    assert again.status_code == 409
    assert await _block(place) == ""
    assert await _decisions(place) == ["ops.mistake_repair_taken_back"]
    queued = await _run(
        place,
        "SELECT count(*) FROM live_apply_runs WHERE agent_id = :a AND status = 'pending'",
        a=place.agent,
    )
    assert queued.scalar_one() == 1
    await _published(place)
    # Callers hear the mistake again: the healer tries another rule, never that one.
    await _call(place, KIND, at=datetime.now(UTC) + timedelta(seconds=1))
    assert await _heal(place) == "applied=1"
    block = await _block(place)
    assert ready_rules(KIND)[0] not in block and ready_rules(KIND)[1] in block


@pytest.mark.rls
async def test_a_rule_for_several_agents_goes_into_every_one_or_none(
    loop: Brain,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "speech_heal_max_tries", 1)
    places = [await _agent(), await _agent()]
    for place in places:
        await _call(place, KIND)
        assert await _heal(place) == "spent=1"
    async with admin_session() as session:
        _all, asks = await repair_cases.read_asks(session)
    (ask,) = asks
    assert len(ask.cases) == 2
    full = next(p for p in places if p.agent == ask.cases[1].agent_id)
    async with tenant_session(full.tenant) as session:
        await session.execute(text("UPDATE agents SET name = 'Asha'"))
    await _rule_in(full, "restated", "Say a point once. " * 9)
    monkeypatch.setattr(get_settings(), "speech_heal_block_max_chars", 200)
    _admin_id, admin = await _operator()
    confirm = {**admin, "X-Confirm-Action": f"accept_mistake_repair:{KIND}"}
    assert ask.proposal is not None
    offered = {"scope": ask.proposal.scope, "rule_key": ask.proposal.rule_key}
    async with _http() as http:
        refused = await http.post(f"{BOARD}/{KIND}/repair/accept", headers=confirm, json=offered)
        assert refused.status_code == 409 and "Asha" in refused.text
        for place in places:
            assert await _decisions(place) == []
            assert (await _cases(place))[KIND] == "person"
        monkeypatch.setattr(get_settings(), "speech_heal_block_max_chars", 900)
        done = await http.post(f"{BOARD}/{KIND}/repair/accept", headers=confirm, json=offered)
    assert done.status_code == 200 and done.json()["agents"] == 2, done.text
    for place in places:
        assert await _decisions(place) == ["ops.mistake_repair_accepted"]
        assert (await _cases(place))[KIND] == "watching"


@pytest.mark.rls
async def test_a_rule_that_is_gone_or_of_an_old_block_is_not_taken_out(
    loop: Brain,  # noqa: F811
) -> None:
    async with admin_session() as session:
        with pytest.raises(ProblemError):
            await repair_cases.find_rule(session, uuid7())
