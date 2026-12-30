"""What is urgent for one agent's callers (D-1380): what the AI is asked and from what, what of its
answer is kept, who has the last word on the list, and what the agent is then told on a call.

The model is a double. The businesses are very different from each other on purpose: nothing in the
code may know any of them.
"""

from __future__ import annotations

import copy as copylib
import dataclasses
import json
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import urgent_calls
from apps.api.agents.prompt_size import publish_config
from apps.api.agents.urgent_calls import JudgedSign, Judgement
from apps.api.billing import rates
from apps.api.billing.models import ABSORBED_ASSIST_FEATURES, ASSIST_FEATURE_URGENT_JUDGEMENT
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine
from apps.api.tenancy import business_copy
from apps.workers import chat, script_assist, urgent_judgement
from apps.workers.extraction import GOOGLE_PROVIDER, AssistCapability
from apps.workers.settings import WorkerSettings
from sqlalchemy import text
from tests.caller_help_test import MODEL, RECEPTIONIST, _agent, _features, _save, _scalar
from tests.conftest import business_contact
from whyb_shared.engine import (
    CLIENT_SCRIPT_CLOSE,
    TRUTHFUL_ANSWER_MARKER,
    URGENT_HEADER,
    AgentConfig,
    UrgentCalls,
    compose_engine_prompt,
    engine_prompt_layers,
)
from whyb_shared.voice_session import HAND_OVER, URGENT_HAND_OVER


@dataclasses.dataclass(frozen=True)
class Business:
    owner_says: str
    sign: str
    evidence: str
    said: str = "నమస్తే, ఒక విషయం చెప్పాలి"


#: Test data only.
BUSINESSES = {
    "repairs": Business(
        "We mend leaking pipes, bathroom fittings and overhead tanks in people's houses.",
        "Water is coming into the house and will not stop",
        "We mend leaking pipes, bathroom fittings and overhead tanks",
    ),
    "care": Business(
        "We send trained attendants to look after elderly people in their own homes.",
        "The person we look after has fallen or will not wake up",
        "look after elderly people in their own homes",
    ),
    "lifts": Business(
        "We install and service lifts in apartment buildings.",
        "Somebody is shut inside a lift",
        "service lifts in apartment buildings",
    ),
}


@pytest.fixture(autouse=True)
def _priced() -> Iterator[None]:
    rates.install_llm_price_attestations(
        lambda: {
            MODEL: rates.LlmPriceAttestation(
                model=MODEL,
                input_usd_per_mtok=Decimal("0.25"),
                output_usd_per_mtok=Decimal("1.50"),
                read_on=date(2026, 10, 18),
                attested_by="founder",
                source="test fixture",
            )
        }
    )
    yield
    rates.install_llm_price_attestations(None)


@pytest.fixture(autouse=True)
def _open(monkeypatch: pytest.MonkeyPatch) -> None:
    async def pip_on(_session: Any, *, tenant_id: UUID) -> bool:
        return True

    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "all")
    monkeypatch.setattr(urgent_judgement, "account_content_may_reach_models", pip_on)


def _answer(*signs: tuple[str, str], applies: bool | None = True) -> dict[str, Any]:
    return {
        "callers": "People who use the business.",
        "signs": [
            {"evidence": words, "text": sign, "said": "ఒక విషయం చెప్పాలి"} for sign, words in signs
        ],
        "reason": "" if applies is None else "Waiting makes it worse for them.",
        "applies": applies,
    }


class _Model:
    def __init__(self, raw: dict[str, Any]) -> None:
        self.raw = raw
        self.calls: list[dict[str, Any]] = []

    async def __call__(self, description: str, instruction: str, **kw: Any) -> Any:
        self.calls.append({"description": description, "instruction": instruction, **kw})
        return script_assist.JsonAnswer(
            value=kw["parse"](copylib.deepcopy(self.raw)),
            capability=AssistCapability(available=True, provider=GOOGLE_PROVIDER),
            usage=chat.TokenUsage(prompt_tokens=2000, output_tokens=200),
            model=MODEL,
        )


@dataclasses.dataclass
class _Leg:
    serves_dashboard: bool = True


def _answers(monkeypatch: pytest.MonkeyPatch, raw: dict[str, Any]) -> _Model:
    model = _Model(raw)
    monkeypatch.setattr(urgent_judgement, "ask_json", model)
    monkeypatch.setattr(urgent_judgement, "google_assist_leg", _Leg)
    return model


async def _account(owner_says: str) -> tuple[UUID, UUID]:
    tenant_id, _slug, _token, agent_id = await _agent()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO company_trainings (id, tenant_id, training, overview) "
                "VALUES (:id, :t, '{}'::jsonb, :o) "
                "ON CONFLICT (tenant_id) DO UPDATE SET overview = :o"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "o": owner_says},
        )
    await _save(tenant_id, agent_id, RECEPTIONIST)
    return tenant_id, agent_id


async def _run(tenant_id: UUID, agent_id: UUID, trigger: str = "opened") -> str:
    return await urgent_judgement.judge_urgent_calls(
        {}, {"tenant_id": str(tenant_id), "agent_id": str(agent_id), "trigger": trigger}
    )


async def _open_setting(tenant_id: UUID, agent_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await urgent_calls.queue_judgement(session, tenant_id=tenant_id, agent_id=agent_id)


async def _signs(tenant_id: UUID, agent_id: UUID) -> Any:
    return await _scalar(tenant_id, "SELECT urgent_signs FROM agents WHERE id = :a", a=agent_id)


async def _store_signs(tenant_id: UUID, agent_id: UUID, *signs: tuple[str, str]) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET urgent_signs = CAST(:s AS jsonb) WHERE id = :a"),
            {"s": json.dumps([{"text": t, "by": by} for t, by in signs]), "a": agent_id},
        )


async def _judgement(tenant_id: UUID, agent_id: UUID) -> Judgement:
    raw = await _scalar(tenant_id, "SELECT urgent_judgement FROM agents WHERE id = :a", a=agent_id)
    held = urgent_calls.read_judgement(raw)
    assert held is not None
    return held


async def _queued(agent_id: UUID) -> int:
    async with untenanted_session() as session:
        return int(
            await session.scalar(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = :j "
                    "AND payload->>'agent_id' = :a"
                ),
                {"j": urgent_calls.JOB, "a": str(agent_id)},
            )
            or 0
        )


# --- the judgement, for one business after another -------------------------------------------


@pytest.mark.parametrize("name", BUSINESSES)
async def test_the_signs_come_from_what_this_business_says_of_itself(
    name: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    business = BUSINESSES[name]
    model = _answers(monkeypatch, _answer((business.sign, business.evidence)))
    tenant_id, agent_id = await _account(business.owner_says)
    await _open_setting(tenant_id, agent_id)
    assert await _queued(agent_id) == 1
    assert await _run(tenant_id, agent_id) == "stored"

    asked = model.calls[0]
    assert business.owner_says in asked["description"]
    assert RECEPTIONIST.goal in asked["description"], "what this agent is for is read too"
    assert asked["gemini_only"] is True and asked["health_leg"] == "urgent_judgement"
    assert await _signs(tenant_id, agent_id) == [{"text": business.sign, "by": "ai"}]
    held = await _judgement(tenant_id, agent_id)
    assert held.state == "done" and held.applies is True and held.wrote == (business.sign,)
    assert held.signs == (JudgedSign(business.sign, business.evidence, "ఒక విషయం చెప్పాలి"),)
    assert ASSIST_FEATURE_URGENT_JUDGEMENT in await _features(tenant_id)
    assert ASSIST_FEATURE_URGENT_JUDGEMENT in ABSORBED_ASSIST_FEATURES


async def test_a_business_with_nothing_urgent_is_stored_with_an_empty_list_and_why(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _answers(monkeypatch, _answer(applies=False))
    tenant_id, agent_id = await _account("We print wedding cards and post them.")
    await _open_setting(tenant_id, agent_id)
    assert await _run(tenant_id, agent_id) == "stored"
    assert await _signs(tenant_id, agent_id) == []
    held = await _judgement(tenant_id, agent_id)
    assert held.applies is False and held.reason


def _inputs(evidence: str, removed: tuple[str, ...] = ()) -> urgent_judgement.Inputs:
    return urgent_judgement.Inputs(description=evidence, evidence=evidence, removed=removed)


def test_a_sign_the_owners_words_do_not_show_is_sent_back_and_then_left_out() -> None:
    care = BUSINESSES["care"]
    raw = _answer(
        (care.sign, care.evidence), ("A gas cylinder is leaking", "we also handle gas cylinders")
    )
    with pytest.raises(script_assist.UnusableAnswerError) as sent_back:
        urgent_judgement.read_answer(raw, _inputs(care.owner_says))
    assert "signs.1.evidence" in sent_back.value.problems
    assert "cylinder" not in sent_back.value.problems, "our rules only, never the answer's words"
    kept = urgent_judgement.read_answer(raw, _inputs(care.owner_says), lenient=True)
    assert kept is not None and [s.text for s in kept.signs] == [care.sign]


def test_a_yes_with_no_sign_the_owners_words_show_is_not_known() -> None:
    raw = _answer(("The shop is on fire", "we sell fireworks"))
    judged = urgent_judgement.read_answer(raw, _inputs("We mend shoes."), lenient=True)
    assert judged == urgent_judgement.Judged(None)


@pytest.mark.parametrize(
    ("sign", "rule"),
    [
        ("x" * 200, "under"),
        ("Call 112 for a fall", "no numbers"),
        ("ఎవరో పడిపోయారు", "plain English"),
        ("The person we look after has fallen", "took this one off"),
    ],
)
def test_a_sign_that_breaks_a_rule_says_which(sign: str, rule: str) -> None:
    care = BUSINESSES["care"]
    inputs = _inputs(care.owner_says, removed=("the person we look after has fallen.",))
    with pytest.raises(script_assist.UnusableAnswerError) as sent_back:
        urgent_judgement.read_answer(_answer((sign, care.evidence)), inputs)
    assert rule in sent_back.value.problems


# --- the owner's last word -------------------------------------------------------------------


async def test_what_the_owner_wrote_stays_and_what_they_took_off_never_comes_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    lifts = BUSINESSES["lifts"]
    doors = ("The lift doors will not close", lifts.evidence)
    model = _answers(monkeypatch, _answer((lifts.sign, lifts.evidence), doors))
    tenant_id, agent_id = await _account(lifts.owner_says)
    await _open_setting(tenant_id, agent_id)
    await _run(tenant_id, agent_id)
    # The owner takes one of ours off and writes one.
    await _store_signs(
        tenant_id, agent_id, (lifts.sign, "ai"), ("Smoke from the lift room", "owner")
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE company_trainings SET overview = overview || ' Also escalators.'")
        )
    model.raw = _answer((lifts.sign, lifts.evidence), ("An escalator stopped with people on it",
                        "Also escalators"))  # fmt: skip
    assert await _run(tenant_id, agent_id, "changed") == "stored"
    said = model.calls[-1]["description"]
    assert "The owner wrote: Smoke from the lift room" in said
    assert f"The owner took off: {doors[0]}" in said
    assert await _signs(tenant_id, agent_id) == [
        {"text": "Smoke from the lift room", "by": "owner"},
        {"text": lifts.sign, "by": "ai"},
        {"text": "An escalator stopped with people on it", "by": "ai"},
    ]
    assert (await _judgement(tenant_id, agent_id)).removed == (doors[0],)


_NOW = datetime(2026, 12, 30, tzinfo=UTC)


def _wrote(*signs: str, removed: tuple[str, ...] = ()) -> Judgement:
    return Judgement("done", _NOW, version=1, wrote=signs, removed=removed)


def _row(sign: str, by: str = "ai") -> dict[str, str]:
    return {"text": sign, "by": by}


@pytest.mark.parametrize(
    ("stored", "before", "judged", "after"),
    [
        (None, None, ("a",), [_row("a")]),
        ([], None, ("a",), [_row("a")]),  # saved before the AI had answered
        ([], _wrote(), ("a",), [_row("a")]),  # the AI had found nothing
        ([], _wrote("a"), ("b",), []),  # the owner wanted none of it
        ([_row("a, edited", "owner")], _wrote("a"), ("a", "b"),
         [_row("a, edited", "owner"), _row("b")]),
        ([_row("A.", "owner")], None, ("a", "b"), [_row("A.", "owner"), _row("b")]),
        ([_row("a")], _wrote("a"), ("c",), [_row("c")]),
        ([_row("a")], _wrote("a", removed=("b",)), ("B", "c"), [_row("c")]),
        ([_row(str(n), "owner") for n in range(11)], None, ("a", "b"),
         [*(_row(str(n), "owner") for n in range(11)), _row("a")]),
    ],
)  # fmt: skip
def test_the_list_after_a_judgement(
    stored: Any, before: Judgement | None, judged: tuple[str, ...], after: list[dict[str, str]]
) -> None:
    assert urgent_calls.with_judged_signs(stored, before, judged).stored == after


# --- when it is asked ------------------------------------------------------------------------


async def test_opening_the_setting_again_asks_once(monkeypatch: pytest.MonkeyPatch) -> None:
    care = BUSINESSES["care"]
    _answers(monkeypatch, _answer((care.sign, care.evidence)))
    tenant_id, agent_id = await _account(care.owner_says)
    for _look in range(3):
        await _open_setting(tenant_id, agent_id)
    assert await _queued(agent_id) == 1
    await _run(tenant_id, agent_id)
    await _open_setting(tenant_id, agent_id)
    assert await _queued(agent_id) == 1


async def test_an_account_it_is_not_open_to_is_never_asked_about(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _account("We mend shoes.")
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", str(uuid.uuid4()))
    await _open_setting(tenant_id, agent_id)
    assert await _queued(agent_id) == 0
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", f"{uuid.uuid4()}, {tenant_id}")
    await _open_setting(tenant_id, agent_id)
    assert await _queued(agent_id) == 1


def test_a_failed_judgement_waits_before_the_next(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "urgent_judgement_retry_minutes", 30)
    failed = Judgement("failed", _NOW, version=1)
    assert not urgent_calls.due(failed, now=_NOW + timedelta(minutes=29))
    assert urgent_calls.due(failed, now=_NOW + timedelta(minutes=31))
    # A worker that stopped half way leaves nothing behind it.
    assert urgent_calls.due(Judgement("running", _NOW), now=_NOW + timedelta(hours=1))
    # An answer to an older question is asked again.
    assert urgent_calls.due(Judgement("done", _NOW, version=0), now=_NOW)


async def test_a_change_of_the_business_asks_again_and_no_change_costs_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    care = BUSINESSES["care"]
    model = _answers(monkeypatch, _answer((care.sign, care.evidence)))
    tenant_id, agent_id = await _account(care.owner_says)
    await _open_setting(tenant_id, agent_id)
    await _run(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await business_copy.queue_on_change(session, tenant_id=tenant_id)
    assert await _queued(agent_id) == 2
    assert await _run(tenant_id, agent_id, "changed") == "unchanged"
    assert len(model.calls) == 1
    assert (await _judgement(tenant_id, agent_id)).state == "done"


async def test_a_model_that_does_not_answer_leaves_the_signs_and_says_so(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    raised: list[str] = []
    monkeypatch.setattr(urgent_judgement, "alert", lambda _kind, code, **_kw: raised.append(code))
    monkeypatch.setattr(urgent_judgement, "google_assist_leg", lambda: _Leg(serves_dashboard=False))
    tenant_id, agent_id = await _account("We mend shoes.")
    await _store_signs(tenant_id, agent_id, ("A knife slipped", "owner"))
    await _open_setting(tenant_id, agent_id)
    assert await _run(tenant_id, agent_id) == "failed"
    assert raised == ["urgent_judgement_unavailable"]
    assert await _signs(tenant_id, agent_id) == [{"text": "A knife slipped", "by": "owner"}]
    held = await _judgement(tenant_id, agent_id)
    assert (held.state, held.stop) == ("failed", "provider_unavailable")


def test_the_job_is_registered() -> None:
    names = {getattr(f, "name", getattr(f, "__name__", "")) for f in WorkerSettings.functions}
    assert urgent_calls.JOB in names and urgent_judgement.JOB_NAME == urgent_calls.JOB


# --- what the agent is told -----------------------------------------------------------------


def _config(**fields: Any) -> AgentConfig:
    return AgentConfig(
        tenant_id="t",
        agent_id="a",
        name="A",
        direction="inbound",
        language_primary="te-IN",
        opening_line="",
        system_prompt="Urgent help: say the number, then end the call.",
        **fields,
    )


def test_the_agents_own_urgent_rules_are_read_after_its_script_and_before_the_answers() -> None:
    urgent = UrgentCalls(signs=("Water is coming in", "--- X --- [Y]"), help_number="112")
    prompt = compose_engine_prompt(_config(urgent=urgent))
    at = [
        prompt.index(mark)
        for mark in (CLIENT_SCRIPT_CLOSE, URGENT_HEADER, "CONFIDENTIALITY", TRUTHFUL_ANSWER_MARKER)
    ]
    assert at == sorted(at)
    layer = dict(engine_prompt_layers(_config(urgent=urgent)))["urgent_callers"]
    assert "Water is coming in; X Y." in layer, "a sign cannot pass for a section of ours"
    assert "1 1 2" in layer and URGENT_HAND_OVER in layer and HAND_OVER in layer
    assert "comes before every step of the script" in layer
    assert "urgent_callers" not in dict(engine_prompt_layers(_config()))


async def test_an_agent_is_told_once_switched_on_with_somebody_to_ring() -> None:
    tenant_id, agent_id = await _account("We mend shoes.")
    await _store_signs(tenant_id, agent_id, ("A knife slipped", "owner"))

    async def told() -> UrgentCalls | None:
        async with tenant_session(tenant_id) as session:
            cfg = await publish_config(
                session, tenant_id=tenant_id, agent_id=agent_id, engine=get_engine()
            )
        return cfg.urgent

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET urgent_enabled = true WHERE id = :a"), {"a": agent_id}
        )
    assert await told() is None, "nobody would be rung"
    contact = await business_contact(tenant_id, phone="+919000000751", label="Ravi")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO agent_handoff_members (id, tenant_id, agent_id, contact_id, "
                "position, label, phone_e164, takes_urgent) "
                "VALUES (:id, :t, :a, :c, 0, 'Ravi', '+919000000751', true)"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "a": agent_id, "c": contact},
        )
    assert await told() == UrgentCalls(
        signs=("A knife slipped",), help_number=get_settings().emergency_number
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET urgent_help_number = '108' WHERE id = :a"), {"a": agent_id}
        )
    now = await told()
    assert now is not None and now.help_number == "108"
