"""Branches the full ratchet of 1 Jan 2027 left unexecuted on the hard-rule surfaces: a played
message that is off, a Follow-up's call to somebody a member has, a campaign's hold-off while the
engine is down, and a model price read from the vendor."""

from __future__ import annotations

import uuid
from dataclasses import replace
from types import MappingProxyType

import pytest
from apps.api.agents import service as agents_service
from apps.api.agents import trial_calls
from apps.api.billing import rates
from apps.api.campaigns import people_moves, played_message
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import outage
from apps.api.follow_ups import runner
from sqlalchemy import text
from tests import callout_audit_2026_12_14_test as callout
from tests import engine_dial_hold_test as hold
from tests import follow_ups_runs_test as runs
from tests.callback_dispatch_test import _daytime, _dialable_tenant
from tests.campaign_engine_agents_test import _campaign, _live_agent
from tests.follow_ups_support import publish
from tests.paid_test_call_fixtures import SCRIPT, own_number, paid_account
from tests.trial_call_placement_test import Line, line
from tests.trial_test_calls_test import open_hours

__all__ = ["_daytime", "line", "open_hours"]

pytestmark = [pytest.mark.rls]


async def test_a_test_call_of_a_message_rings_nobody_while_messages_are_off(
    line: Line,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id, principal = await paid_account(line, monkeypatch)
    await own_number(tenant_id)
    campaign_id = await _campaign(tenant_id, agent_id, script=SCRIPT)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET plays_message = true, message_id = NULL WHERE id = :c"),
            {"c": campaign_id},
        )
    monkeypatch.setattr(get_settings(), "client_played_message_on", False)
    async with tenant_session(tenant_id) as session:
        placed = await trial_calls.place_trial_call(
            session,
            principal=principal,
            agent_id=agent_id,
            number="98765 43210",
            idempotency_key=str(uuid.uuid4()),
            campaign_id=campaign_id,
        )
    assert (placed.status, placed.blocked_rule) == ("blocked", played_message.MESSAGE_CANNOT_PLAY)
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM calls")) == 0


async def test_a_follow_ups_call_to_somebody_a_member_has_is_not_made_and_it_ends() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await publish(
        tenant_id,
        steps=[
            {
                "id": "s1",
                "kind": "call",
                "agent_id": str(agent_id),
                "retries": 2,
                "retry_minutes": 30,
                "next": {"answered": "s2", "not_reached": None},
            },
            {"id": "s2", "kind": "end"},
        ],
    )
    lead_id, _ = await runs._lead(tenant_id, agent_id)
    run_id = await runs._start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)
    member = uuid7()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email, name) VALUES (:i, :e, 'Priya')"),
            {"i": member, "e": f"{member}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (:i, :t, :u, 'staff')"
            ),
            {"i": uuid7(), "t": tenant_id, "u": member},
        )
        await session.execute(
            text("UPDATE leads SET assigned_to = :u, handed_at = now() WHERE id = :l"),
            {"u": member, "l": lead_id},
        )

    assert (await runs._tick(tenant_id))["dialled"] == 0

    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT status, last_refusal_reason FROM scheduled_callbacks")
            )
        ).one()
    assert tuple(row) == ("cancelled", people_moves.WITH_A_COLLEAGUE)
    run = await runs._run(tenant_id, follow_up_id)
    assert (run["status"], run["end_reason"]) == ("stopped", "with_colleague")


async def test_a_campaign_waits_for_the_next_look_while_the_engine_is_held(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _live_agent()
    callout._on_an_engine_with_a_ceiling(monkeypatch)
    hold._quiet_alarms(monkeypatch)

    async def wait() -> float:
        async with tenant_session(tenant_id) as session:
            return await agents_service.campaign_dial_backoff_s(
                session, agent_id=agent_id, number_id=None, via=None
            )

    try:
        assert await wait() == 0
        await outage.note_dial_failure()
        await outage.note_dial_failure()
        assert await wait() == outage.PROBE_INTERVAL_S
    finally:
        await get_redis().delete(*outage.state_keys())


def test_a_price_read_from_the_vendor_is_charged_in_rupees(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    name, spec = next(iter(rates.LLM_MODELS.items()))
    read = replace(
        spec, price=replace(spec.price, evidence=replace(spec.price.evidence, verified=True))
    )
    monkeypatch.setattr(rates, "attested_llm_prices", lambda: {})
    monkeypatch.setattr(rates, "LLM_MODELS", MappingProxyType({name: spec}))
    with pytest.raises(ValueError, match="price"):
        rates.llm_inr_per_ktok(name)
    monkeypatch.setattr(rates, "LLM_MODELS", MappingProxyType({name: read}))
    assert rates.llm_inr_per_ktok(name) == rates._usd_mtok_to_inr_ktok(
        input_usd=spec.price.input_usd_per_mtok, output_usd=spec.price.output_usd_per_mtok
    )
