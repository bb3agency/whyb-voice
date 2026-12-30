"""One rule for who is rung and when, whichever door the call comes through.

FAILS IF: any door still rings a phone that will be ringing at nine in the evening, or says it may
ring again tonight; a Follow-up's call the evening ran out on is given up instead of made in the
morning; a new person who has talked with the business since their enquiry is rung for it; a call
the client cancelled sends its person on as "not reached"; or a promised call is lost because the
agent it was booked with was deleted while it waited.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import lifecycle as agents
from apps.api.callbacks import service as callbacks
from apps.api.campaigns import results
from apps.api.compliance import service as compliance
from apps.api.copilot.console_reads import _campaign_detail
from apps.api.copilot.tools import ToolContext
from apps.api.crm import service as crm
from apps.api.crm import swipe
from apps.api.crm.attention import block_remedy, blocked_leads
from apps.api.db.session import tenant_session
from apps.api.engine.dial_lines import LINES_BUSY_RULE
from apps.api.follow_ups import runner
from apps.api.follow_ups.runner import settle_orphans
from apps.api.ingest.service import next_allowed_dial
from apps.api.integrations.models import INBOUND_SOURCES, enquiry_from
from apps.workers.callbacks import ON_A_CALL_REASON, dispatch_due_callbacks
from sqlalchemy import text
from tests.callback_dispatch_test import _book, _dialable_tenant, _fake_engine, _row
from tests.campaign_engine_agents_test import _campaign
from tests.follow_ups_runs_test import (
    _call,
    _call_follow_up,
    _callbacks_of,
    _daytime,
    _events,
    _lead,
    _run,
    _start,
    _tick,
)
from tests.follow_ups_support import set_new_lead_call
from tests.people_at_nine_test import Clock
from whyb_shared.calling_window import IST

__all__ = ["_daytime", "_fake_engine"]


@pytest.mark.parametrize(
    ("at", "calls", "messages"),
    [
        ((8, 59, 59), False, False),
        ((9, 0, 0), True, True),
        ((20, 59, 15), True, True),
        ((20, 59, 45), False, True),
        ((21, 0, 0), False, False),
    ],
)
async def test_the_gate_itself_leaves_a_phone_time_to_ring_out(
    monkeypatch: pytest.MonkeyPatch, at: tuple[int, int, int], calls: bool, messages: bool
) -> None:
    tenant, agent = await _dialable_tenant()
    _, phone = await _lead(tenant, agent)
    Clock(monkeypatch, *at)
    for places_call, allowed in ((True, calls), (False, messages)):
        async with tenant_session(tenant) as session:
            decision = await compliance.check_dispatch(
                session,
                tenant_id=tenant,
                agent_id=agent,
                phone_e164=phone,
                places_call=places_call,
            )
        assert (decision.allowed, decision.rule) == (
            allowed,
            None if allowed else compliance.CALLING_HOURS_RULE,
        )


async def test_after_the_last_call_of_the_evening_the_next_is_in_the_morning() -> None:
    late = datetime(2026, 8, 11, 20, 59, 45, tzinfo=IST)
    morning = datetime(2026, 8, 12, 9, 0, tzinfo=IST)
    assert compliance.next_ring_opening(late) == morning
    assert compliance.next_ring_opening(datetime(2026, 8, 12, 8, 59, 50, tzinfo=IST)) == morning
    assert await next_allowed_dial(compliance.CALLING_HOURS_RULE, now=late) == morning


async def test_a_follow_ups_call_the_evening_ran_out_on_is_made_in_the_morning(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, agent = await _dialable_tenant()
    follow_up = await _call_follow_up(tenant, agent)
    lead, _ = await _lead(tenant, agent)
    run = await _start(tenant, follow_up, lead)
    await runner.drive(tenant, run)
    # An evening of the real calendar: what a call-back waits for is compared with now().
    today = datetime.now(IST)
    clock = Clock(monkeypatch, 20, 59, 45)
    clock.now = today.replace(hour=20, minute=59, second=45)
    assert (await _tick(tenant))["dialled"] == 0
    async with tenant_session(tenant) as session:
        waits, grace = (
            await session.execute(
                text("SELECT next_attempt_at, grace_from FROM scheduled_callbacks")
            )
        ).one()
    assert waits == grace
    assert waits.astimezone(IST) == (today + timedelta(days=1)).replace(
        hour=9, minute=0, second=0, microsecond=0
    )
    async with tenant_session(tenant) as session:
        assert await callbacks.expire_stale(session, now=waits + timedelta(minutes=1)) == 0
        assert len(await callbacks.claim_due(session, limit=5, now=waits)) == 1


async def _new_person() -> tuple[UUID, UUID, UUID, UUID, str]:
    """Somebody new whose first call waits for the owner's delay."""
    tenant, agent = await _dialable_tenant()
    follow_up = await set_new_lead_call(tenant, agent_id=agent, wait_minutes=10)
    lead, phone = await _lead(tenant, agent)
    run = await _start(tenant, follow_up, lead)
    await runner.drive(tenant, run)
    return tenant, agent, follow_up, lead, phone


@pytest.mark.parametrize(
    ("outcome", "campaigns", "rung"),
    [("answered", False, 0), ("hung_up_early", False, 1), ("answered", True, 1)],
)
async def test_a_new_person_who_has_talked_with_us_since_is_not_rung_for_their_enquiry(
    outcome: str, campaigns: bool, rung: int
) -> None:
    tenant, agent, follow_up, lead, phone = await _new_person()
    call = await _call(tenant, agent, lead_id=lead, phone=phone, outcome=outcome)
    if campaigns:
        campaign = await _campaign(tenant, agent, status="running")
        async with tenant_session(tenant) as session:
            await session.execute(
                text("UPDATE calls SET campaign_id = :c, direction = 'outbound' WHERE id = :i"),
                {"c": campaign, "i": call},
            )
    assert (await _tick(tenant))["dialled"] == rung
    run = await _run(tenant, follow_up)
    assert run["status"] == ("waiting" if rung else "done")


async def test_one_the_client_released_is_called_though_they_had_rung_in() -> None:
    tenant, agent, _, lead, phone = await _new_person()
    await _call(tenant, agent, lead_id=lead, phone=phone, outcome="answered")
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO lead_call_holds (id, tenant_id, lead_id, agent_id, source, status, "
                "settled_at) VALUES (gen_random_uuid(), :t, :l, :a, 'webhook', 'released', "
                "now() + interval '1 second')"
            ),
            {"t": tenant, "l": lead, "a": agent},
        )
    assert (await _tick(tenant))["dialled"] == 1


async def _cancel_waiting(tenant: UUID) -> None:
    async with tenant_session(tenant) as session:
        waiting = await session.scalar(
            text("SELECT id FROM scheduled_callbacks WHERE status = 'scheduled'")
        )
        out = await swipe.change_callback(
            session, tenant_id=tenant, callback_id=waiting, change="cancel"
        )
    assert out.status == "cancelled"


async def _an_hour_later(tenant: UUID) -> int:
    async with tenant_session(tenant) as session:
        await callbacks.settle_dialled(session)
        await session.execute(
            text("UPDATE follow_up_runs SET updated_at = now() - interval '3 hours'")
        )
        return len(await settle_orphans(session, limit=10))


async def test_a_call_the_client_cancelled_ends_that_persons_follow_up() -> None:
    tenant, _, follow_up, *_ = await _new_person()
    await _cancel_waiting(tenant)
    run = await _run(tenant, follow_up)
    assert (run["status"], run["end_reason"]) == ("stopped", "stopped_by_client")
    assert await _an_hour_later(tenant) == 0


async def test_a_cancelled_second_try_leaves_somebody_rung_once_as_not_reached() -> None:
    tenant, agent = await _dialable_tenant()
    follow_up = await _call_follow_up(tenant, agent, retries=1, retry_minutes=30)
    lead, _ = await _lead(tenant, agent)
    run = await _start(tenant, follow_up, lead)
    await runner.drive(tenant, run)
    assert (await _tick(tenant))["dialled"] == 1
    call = (await _run(tenant, follow_up))["waiting_call_id"]
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE calls SET status = 'no_answer' WHERE id = :c"), {"c": call}
        )
        await runner.on_call_ended(session, call_id=call)
    assert (await _callbacks_of(tenant, run))[-1][1] == "scheduled"
    await _cancel_waiting(tenant)
    assert (await _run(tenant, follow_up))["status"] == "waiting"
    assert await _an_hour_later(tenant) == 1
    assert ("s1", "call", "no_answer") in await _events(tenant, run)


async def _second_agent(tenant: UUID) -> UUID:
    async with tenant_session(tenant) as session:
        agent = await agents.create_agent(
            session, tenant_id=tenant, name="Ravi", direction="outbound", language_primary="te-IN"
        )
        await session.execute(
            text(
                "UPDATE agents SET status = 'live', engine_agent_ref = 'fake-second' WHERE id = :a"
            ),
            {"a": agent},
        )
    return agent


async def _delete(tenant: UUID, agent: UUID) -> None:
    async with tenant_session(tenant) as session:
        await agents.deactivate_agent(session, tenant_id=tenant, agent_id=agent)
        await agents.archive_agent(session, tenant_id=tenant, agent_id=agent)


async def _who_rings(tenant: UUID) -> list[UUID]:
    asked: list[UUID] = []

    async def dial(_session: object, **sent: Any) -> str:
        asked.append(sent["agent_id"])
        raise RuntimeError("the test ends at the dial")

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr("apps.workers.callbacks.dispatch_call", dial)
        await dispatch_due_callbacks(tenant, slots=5)
    return asked


@pytest.mark.parametrize("other", [True, False])
async def test_a_call_back_whose_agent_was_deleted_is_made_by_another(other: bool) -> None:
    tenant, agent = await _dialable_tenant()
    promised = await _book(tenant, agent)
    second = await _second_agent(tenant) if other else None
    await _delete(tenant, agent)
    assert await _who_rings(tenant) == ([second] if other else [])
    if not other:
        assert "deleted" in str((await _row(tenant, promised))["last_refusal_reason"])


async def test_a_campaigns_call_back_is_made_by_the_agent_the_campaign_has_now() -> None:
    tenant, agent = await _dialable_tenant()
    promised = await _book(tenant, agent)
    second = await _second_agent(tenant)
    campaign = await _campaign(tenant, second, status="running")
    call = await _call(tenant, agent, lead_id=None, phone="+919876500001", outcome="answered")
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE calls SET campaign_id = :c"), {"c": campaign})
        await session.execute(
            text("UPDATE scheduled_callbacks SET source_call_id = :k WHERE id = :i"),
            {"k": call, "i": promised},
        )
    assert await _who_rings(tenant) == [second]


async def test_a_follow_ups_call_whose_agent_was_deleted_is_decided_by_its_step_again() -> None:
    tenant, agent, follow_up, lead, _ = await _new_person()
    second = await _second_agent(tenant)
    await _delete(tenant, agent)
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE leads SET agent_id = :a WHERE id = :l"), {"a": second, "l": lead}
        )
    assert (await _tick(tenant))["dialled"] == 0
    run = UUID(str((await _run(tenant, follow_up))["id"]))
    await runner.drive(tenant, run)
    async with tenant_session(tenant) as session:
        booked = await session.scalar(
            text("SELECT agent_id FROM scheduled_callbacks WHERE status = 'scheduled'")
        )
    assert booked == second


@pytest.mark.parametrize(
    ("rule", "waited_with", "told"),
    [
        (compliance.BIG_RED_SWITCH_RULE, compliance.BIG_RED_SWITCH_REASON, None),
        (LINES_BUSY_RULE, callbacks.LINES_BUSY_REASON, None),
        (compliance.PERSON_ON_A_CALL_RULE, ON_A_CALL_REASON, None),
        ("no_credits", compliance.NO_CREDITS_REASON, compliance.NO_CREDITS_REASON),
    ],
)
async def test_a_call_back_that_ran_out_of_time_does_not_say_it_will_be_tried_again(
    rule: str, waited_with: str, told: str | None
) -> None:
    """A halt of ours, or busy lines, for longer than a call back may be late."""
    tenant, agent = await _dialable_tenant()
    promised = await _book(tenant, agent)
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET requested_at = now() - interval '3 hours', "
                "last_refusal_rule = :rule, last_refusal_reason = :reason"
            ),
            {"rule": rule, "reason": waited_with},
        )
        assert await callbacks.expire_stale(session) == 1
    row = await _row(tenant, promised)
    assert row["last_refusal_reason"] == (told or callbacks.UNATTEMPTED_REASON)


async def test_somebody_who_enquired_twice_is_not_said_not_to_be_called() -> None:
    tenant, _, follow_up, lead, _ = await _new_person()
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor) VALUES "
                '(gen_random_uuid(), :t, :l, \'note\', \'{"kind": "blocked", '
                '"rule": "follow_up_already_in"}\', \'system\')'
            ),
            {"t": tenant, "l": lead},
        )
        assert (await blocked_leads(session)).total == 0, "the Follow-up is calling them"
        run = UUID(str((await _run(tenant, follow_up))["id"]))
        await runner.end_run(session, run, reason="max_days")
        (item,) = (await blocked_leads(session)).items
        assert item.detail.endswith("It ended without another call.")
        told = [
            e
            for e in (await crm.lead_timeline(session, lead)).items
            if e.title.startswith("Got in")
        ]
        assert [e.detail for e in told] == [block_remedy("follow_up_already_in")]


async def test_what_is_said_of_a_campaign_and_its_people_is_what_happened() -> None:
    """The next try is booked before the last one's end is known; somebody called back since they
    asked is not still asking; and Pip reads the goal the campaign's page shows."""
    tenant, agent = await _dialable_tenant()
    campaign = await _campaign(tenant, agent, status="running")
    lead, phone = await _lead(tenant, agent)
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE campaigns SET main_task = :g WHERE id = :c"),
            {"g": "Ask who still wants a flat.", "c": campaign},
        )

    async def asked(back: bool, ago: str) -> bool:
        call = await _call(tenant, agent, lead_id=lead, phone=phone, direction="outbound")
        async with tenant_session(tenant) as session:
            await session.execute(
                text(
                    "UPDATE calls SET campaign_id = :c, callback_requested = :b, "
                    "created_at = now() - CAST(:ago AS interval) WHERE id = :i"
                ),
                {"c": campaign, "b": back, "ago": ago, "i": call},
            )
            found = await results.follow_up_leads(session, campaign_id=campaign)
        return any(person["asked_back"] for person in found)

    assert await asked(True, "3 hours") and not await asked(False, "1 hour")
    async with tenant_session(tenant) as session:
        said = await _campaign_detail(
            session, ToolContext(tenant, "owner"), {"campaign_id": str(campaign)}
        )
    assert "Goal the agent was given: Ask who still wants a flat." in said
    follow_up = await _call_follow_up(tenant, agent, retries=1, retry_minutes=30)
    other, _ = await _lead(tenant, agent)
    run = await _start(tenant, follow_up, other)
    await runner.drive(tenant, run)
    assert (await _tick(tenant))["dialled"] == 1
    async with tenant_session(tenant) as session:
        note = await session.scalar(
            text("SELECT note FROM scheduled_callbacks WHERE status = 'scheduled'")
        )
    assert note == "The next try, if they do not answer"


def test_where_an_enquiry_came_from_is_named_and_never_by_our_own_key() -> None:
    assert enquiry_from("indiamart") == "Enquiry from IndiaMART"
    for source in (*INBOUND_SOURCES, "webhook"):
        assert "_" not in enquiry_from(source)
