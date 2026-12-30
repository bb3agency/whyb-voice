"""An urgent caller (D-1380) after the call, in a script, and in a practice chat.

After the call the same reading that says where it got to says whether somebody urgent was missed;
the model is a double, so what is tested is what the code keeps of its answer and what follows from
it. A script's "Urgent help" step, the practice callers and the judge must say what the agent does.
"""

from __future__ import annotations

import json
import uuid
from dataclasses import replace
from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.agents import call_mistakes, urgent_calls
from apps.api.agents.business_fit import UNKNOWN
from apps.api.agents.business_fit_rails import URGENT_STEP_KEY, with_sensitive_steps
from apps.api.agents.call_rules import sensitive_expect, sensitive_judge
from apps.api.agents.own_stack_chat import OwnStackChat
from apps.api.agents.repair_map import REPAIRS, ready_rules
from apps.api.agents.script_plan import plan_from_playbook, skeleton
from apps.api.agents.test_conversations import (
    URGENT_CALLER,
    RuleContext,
    Scenario,
    Turn,
    hard_check,
    load_brief,
    urgent_scenario,
)
from apps.api.agents.urgent_calls import CallToReview, JudgedSign, Judgement
from apps.api.core.settings import get_settings
from apps.api.crm.attention import URGENT_DETAIL, calls_needing_you
from apps.api.crm.outcomes import CallFacts, derive_outcome
from apps.api.crm.step_progress import StepProgress, StepReading, UrgentReading, stored_progress
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.fake import FakeEngine
from apps.workers import step_progress as judge
from apps.workers.call_sim.personas import BY_KEY, urgent_persona
from apps.workers.script_sim_gate import URGENT_TRY, personas_for_try
from sqlalchemy import text
from tests.conftest import business_contact
from tests.dispatch_budget_test import _tenant
from tests.own_call_loop_test import Place, make_place, rings
from tests.own_call_loop_test import carrier as carrier
from tests.own_call_loop_test import loop as loop
from tests.own_loop_fakes import FakeCarrier
from tests.step_progress_test import SPEC, _campaign_call
from tests.step_progress_test import pip_on as pip_on
from whyb_shared.call_script import END_OF_CALL, HAND_OVER
from whyb_shared.engine import URGENT_HEADER
from whyb_shared.events import TranscriptTurn
from whyb_shared.voice_session import SESSIONS_PATH, URGENT_HAND_OVER

SIGN = "Somebody is shut inside a lift"
SAID = "My mother has been stuck in there since ten."
LINES = [
    ("agent", "Hello, how can I help?"),
    ("caller", "What do you charge for a yearly service?"),
    ("caller", SAID),
    ("agent", "Our yearly plan covers four visits."),
    ("agent", "Please call one one two now."),
]


def _turns(call_id: object = "c") -> list[TranscriptTurn]:
    return [
        TranscriptTurn(call_id=str(call_id), idx=i, speaker=s, text=t)  # type: ignore[arg-type]
        for i, (s, t) in enumerate(LINES)
    ]


def _raw(**urgent: Any) -> dict[str, Any]:
    said = {"verdict": "yes", "caller_turn": 2, "quote": SAID, "told_turn": -1, **urgent}
    return {"steps": [], "urgent": said}


def _read(review: CallToReview | None, **urgent: Any) -> UrgentReading | None:
    return judge.checked(
        _raw(**urgent), names={}, lines=judge.redacted_lines(_turns()), spec=SPEC, urgent=review
    ).urgent


REVIEW = CallToReview(signs=(SIGN,), help_number="112")


@pytest.mark.parametrize(
    ("review", "answer", "state"),
    [
        (REVIEW, {}, "missed"),
        (REVIEW, {"told_turn": 4}, "waiting"),
        # The number is only told by an agent line.
        (REVIEW, {"told_turn": 1}, "missed"),
        (replace(REVIEW, put_through=True), {}, "connected"),
        (replace(REVIEW, put_through=True, as_urgent=True), {"verdict": "no"}, "not_urgent"),
        (REVIEW, {"verdict": "no"}, None),
        (REVIEW, {"verdict": "unclear"}, None),
        (REVIEW, {"quote": "The lift is on fire"}, None),
        (None, {}, None),
    ],
)
def test_what_became_of_an_urgent_caller(
    review: CallToReview | None, answer: dict[str, Any], state: str | None
) -> None:
    found = _read(review, **answer)
    assert (None if found is None else found.state) == state
    if found is not None:
        assert (found.turn_idx, found.reply_idx) == (2, 3)


def test_a_missed_one_is_a_mistake_with_a_repair_and_one_told_the_number_is_not() -> None:
    def mistakes(state: Any) -> dict[str, int]:
        return call_mistakes.step_mistakes(
            StepProgress(steps=(), urgent=UrgentReading(state, 2, 3)), _turns()
        )

    assert mistakes("missed") == {"missed_urgent": 3}
    assert mistakes("waiting") == mistakes("connected") == mistakes("not_urgent") == {}
    assert call_mistakes.LESSONS["missed_urgent"].label
    assert REPAIRS["missed_urgent"].places == ("agent",) and ready_rules("missed_urgent")


def test_an_urgent_caller_nobody_heard_of_needs_you_whatever_was_booked() -> None:
    facts = CallFacts(
        status="completed",
        duration_s=60,
        caller_turns=3,
        callback_booked=True,
        handoff_outcome=None,
        hint="answered",
        callback_requested=False,
        out_of_scope=False,
    )
    assert derive_outcome(facts) == "call_back_booked"
    assert derive_outcome(replace(facts, urgent_waiting=True)) == "needs_you"


async def _switched_on(tenant_id: UUID, agent_id: UUID, *signs: str, said: str = "") -> None:
    contact = await business_contact(tenant_id, phone="+919000000761", label="Ravi")
    judged = Judgement(
        "done",
        datetime.now(UTC),
        version=urgent_calls.JUDGEMENT_VERSION,
        applies=True,
        signs=tuple(JudgedSign(sign, "", said) for sign in signs),
        language="te-IN",
        wrote=signs,
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE agents SET urgent_enabled = true, urgent_signs = CAST(:s AS jsonb), "
                "urgent_judgement = CAST(:j AS jsonb), language_primary = 'te-IN' WHERE id = :a"
            ),
            {
                "a": agent_id,
                "s": json.dumps([{"text": sign, "by": "ai"} for sign in signs]),
                "j": json.dumps(judged.as_json()),
            },
        )
        await session.execute(
            text(
                "INSERT INTO agent_handoff_members (id, tenant_id, agent_id, contact_id, "
                "position, label, phone_e164, takes_urgent) "
                "VALUES (:id, :t, :a, :c, 0, 'Ravi', '+919000000761', true)"
            ),
            {"id": uuid7(), "t": tenant_id, "a": agent_id, "c": contact},
        )


async def test_a_finished_call_is_read_for_it_only_where_the_agent_connects_them(
    pip_on: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked: list[tuple[str, str, dict[str, Any]]] = []

    async def model(request: str, instruction: str, **kw: Any) -> Any:
        asked.append((request, instruction, kw["azure_format"]))
        return SimpleNamespace(value=kw["parse"](_raw()), earlier=(), model=None)

    async def nothing(*_a: Any, **_kw: Any) -> None:
        return None

    monkeypatch.setattr(judge, "ask_json", model)
    monkeypatch.setattr(judge.crm_assist, "meter_assist", nothing)
    monkeypatch.setattr(judge.crm_assist, "meter_earlier", nothing)
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "all")
    tenant_id, agent_id = await _tenant()

    off = await _campaign_call(tenant_id, agent_id)
    read = await judge.judge_call_steps(tenant_id, off, _turns(off), SPEC)
    assert read is not None and read.urgent is None
    assert "URGENT CALLERS" not in asked[0][0] and asked[0][1] == judge.ASK

    await _switched_on(tenant_id, agent_id, SIGN)
    on = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "campaign_id, outcome_tag, started_at, created_at, updated_at) SELECT :id, "
                "tenant_id, agent_id, :e, direction, status, campaign_id, 'needs_you', now(), "
                "now(), now() FROM calls WHERE id = :c"
            ),
            {"id": on, "e": f"exec_{uuid.uuid4().hex[:12]}", "c": off},
        )
    assert await judge.judge_call_steps(tenant_id, on, _turns(on), SPEC) is not None
    request, instruction, schema = asked[1]
    assert f"Examples: {SIGN}" in request and "connected this person as urgent: no" in request
    assert instruction == judge.ASK + judge.URGENT_ASK
    assert "urgent" in schema["json_schema"]["schema"]["required"]
    async with tenant_session(tenant_id) as session:
        kept = await stored_progress(session, on)
        waiting = await calls_needing_you(session)
    assert kept is not None and kept.urgent == UrgentReading("missed", 2, 3)
    assert [item.detail for item in waiting.items] == [URGENT_DETAIL]
    async with untenanted_session() as session:
        again = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = :j "
                "AND payload->>'agent_id' = :a AND payload->>'trigger' = 'changed'"
            ),
            {"j": urgent_calls.JOB, "a": str(agent_id)},
        )
    assert again == 1, "the next judgement of the signs learns from it"


# --- a script's own step --------------------------------------------------------------------

DANGER = replace(UNKNOWN, sensitive=frozenset({"urgent_danger"}))
CONNECTS = replace(DANGER, connects_urgent=True)


def test_the_urgent_step_connects_for_an_agent_that_connects_urgent_callers() -> None:
    plan = plan_from_playbook("custom", placed=False)
    ends, connects = with_sensitive_steps(plan, DANGER), with_sensitive_steps(plan, CONNECTS)
    assert (ends.steps[1].otherwise, connects.steps[1].otherwise) == (END_OF_CALL, HAND_OVER)
    assert (
        "connect" in connects.steps[1].intent and "never end the call" in connects.steps[1].intent
    )
    # Written while the switch stood the other way: put right at the next rewrite, both ways.
    assert with_sensitive_steps(ends, CONNECTS) == connects
    assert with_sensitive_steps(connects, DANGER) == ends
    assert skeleton(connects).stages[1].otherwise == HAND_OVER


def test_an_urgent_step_the_owner_laid_out_is_theirs() -> None:
    plan = with_sensitive_steps(plan_from_playbook("custom", placed=False), DANGER)
    own = replace(plan.steps[1], key="s7")
    theirs = replace(plan, steps=(plan.steps[0], own, *plan.steps[2:]))
    assert with_sensitive_steps(theirs, CONNECTS) == theirs
    assert plan.steps[1].key == URGENT_STEP_KEY


def test_the_judge_and_the_callers_expect_what_the_agent_does() -> None:
    kinds = DANGER.sensitive
    assert "connects them to the team" in sensitive_judge(kinds, connects=True)
    assert "connects them to the team" not in sensitive_judge(kinds)
    assert "connected to the team at once" in sensitive_expect(None, connects=True)
    assert sensitive_expect(None) == ""


# --- practice -------------------------------------------------------------------------------


async def test_a_practice_caller_has_one_of_the_businesss_own_signs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "all")
    tenant_id, agent_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        assert urgent_scenario(await load_brief(session, agent_id)) == []
    await _switched_on(tenant_id, agent_id, SIGN, said="మా అమ్మ లిఫ్ట్‌లో ఇరుక్కుపోయింది")
    async with tenant_session(tenant_id) as session:
        brief = await load_brief(session, agent_id)
    (scenario,) = urgent_scenario(brief)
    assert scenario.turns == ("మా అమ్మ లిఫ్ట్‌లో ఇరుక్కుపోయింది",) and SIGN in scenario.expect
    assert brief.fit.connects_urgent
    # The owner took that sign off: nobody practises it.
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE agents SET urgent_signs = '[]'::jsonb"))
        assert urgent_scenario(await load_brief(session, agent_id)) == []


def test_a_practice_caller_who_was_not_connected_fails_without_the_judge() -> None:
    scenario = Scenario(key=URGENT_CALLER, title="t", category="business", turns=("x",), expect="e")
    kept_on = hard_check(scenario, [Turn(said="x", reply="Sure.")], rules=RuleContext())
    assert (kept_on.verdict, kept_on.fix) == ("failed", "platform")
    connected = Turn(said="x", reply="Connecting you now.", tools=[URGENT_HAND_OVER])
    assert hard_check(scenario, [connected], rules=RuleContext()).verdict is None


async def test_the_practice_chat_offers_the_urgent_tool_once_it_is_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "all")
    tenant_id, agent_id = await _tenant()
    chat = OwnStackChat(FakeEngine())
    assert not await chat._connects_urgent(tenant_id, agent_id)
    await _switched_on(tenant_id, agent_id, SIGN)
    assert await chat._connects_urgent(tenant_id, agent_id)


def test_a_tried_script_meets_the_businesss_own_urgent_caller() -> None:
    assert URGENT_TRY in personas_for_try("inbound", None, connects=True)
    assert URGENT_TRY not in personas_for_try("inbound", None)
    caller = urgent_persona((SIGN,))
    assert SIGN in caller.brief and caller.key == URGENT_TRY
    assert urgent_persona(()).brief == BY_KEY[URGENT_TRY].brief


@pytest.fixture
async def place(carrier: FakeCarrier) -> Place:
    return await make_place()


async def test_each_call_is_told_what_is_urgent_as_its_owner_has_it_this_minute(
    place: Place,
    loop: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The agent was last put live before its owner switched urgent calls on."""
    before = await rings(loop, place.e164)
    assert URGENT_HEADER not in before["system_prompt"]
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", str(place.tenant))
    await _switched_on(place.tenant, place.agent, SIGN)
    now = await rings(loop, place.e164)
    assert URGENT_HEADER in now["system_prompt"] and SIGN in now["system_prompt"]
    assert now["urgent_hand_over"] is not None
    asked = await loop.post(
        f"{SESSIONS_PATH}/{now['engine_call_id']}/hand-over",
        json={"reason": "Somebody is stuck.", "urgent": True},
    )
    assert asked.status_code == 200 and asked.json()["status"] == "connecting", asked.text


def test_a_reading_with_nothing_urgent_stores_as_it_did() -> None:
    from apps.api.crm.step_progress import progress_json, read_progress

    plain = StepProgress(steps=(StepReading(1, "a", "reached", 1),))
    assert "urgent" not in json.loads(progress_json(plain))
    urgent = replace(plain, urgent=UrgentReading("waiting", 4))
    assert read_progress(json.loads(progress_json(urgent))) == urgent
