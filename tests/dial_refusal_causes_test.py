"""What the phone company's word on a dial nobody answered does to the next one: a number no phone
has is not rung again (https://www.plivo.com/docs/voice/troubleshooting/hangup-causes.md, read 27 Dec 2026)."""

from __future__ import annotations

from uuid import UUID

import pytest
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.carriers import read_event
from apps.api.engine.voice_records import CallFacts, insert_call
from apps.api.follow_ups import runner
from apps.workers.campaign_dispatch import resolve_campaign_contact
from sqlalchemy import text
from tests.campaign_escalation_test import ESCALATION_JOB_NAME
from tests.engine_dial_hold_test import _daytime  # noqa: F401 - autouse
from tests.follow_ups_runs_test import (
    _call_follow_up,
    _callbacks_of,
    _dialable_tenant,
    _lead,
    _run,
    _start,
    _tick,
)
from tests.own_call_loop_test import carrier  # noqa: F401 - fixture
from tests.shared_lines_plivo_test import World, _business, _people_of, world  # noqa: F401
from tests.shared_lines_support import only_these_clients
from whyb_shared.events import CallStatus


async def _settled(tenant: UUID, status: CallStatus) -> str | None:
    async with tenant_session(tenant) as session:
        call = (await session.execute(text("SELECT id FROM calls"))).scalar_one()
        return await resolve_campaign_contact(
            session, tenant_id=tenant, call_id=UUID(str(call)), call_status=status
        )


async def _messages_owed(tenant: UUID) -> int:
    async with untenanted_session() as session:
        return int(
            await session.scalar(
                text(
                    "SELECT count(*) FROM outbox_messages "
                    "WHERE job = :job AND payload->>'tenant_id' = :t"
                ),
                {"job": ESCALATION_JOB_NAME, "t": str(tenant)},
            )
            or 0
        )


@pytest.mark.parametrize(
    ("cause", "code", "status", "left"),
    [
        ("Unallocated number", "3050", "failed", "failed"),
        ("Invalid Destination Address", "2000", "failed", "failed"),
        ("User does not exist anywhere", "3120", "failed", "failed"),
        ("Network Error", "5000", "failed", "pending"),
        ("No Answer", "3000", "no_answer", "pending"),
    ],
)
async def test_a_number_no_phone_has_is_rung_once(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
    cause: str,
    code: str,
    status: CallStatus,
    left: str,
) -> None:
    tenant = await _business(monkeypatch, people=1)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    await world.hang_up(next(iter(world.plivo.live)), cause=cause, code=code)
    await world.run_jobs()
    assert await _settled(tenant, status) == left
    assert await _people_of(tenant) == [(left, 1)]
    assert await _messages_owed(tenant) == 0


@pytest.mark.parametrize("code", ["3040", "3070", "3080", "3090", "3130"])
def test_a_call_a_network_stopped_is_not_a_person_who_did_not_answer(code: str) -> None:
    event = read_event(
        "plivo", {"CallUUID": "c-1", "CallStatus": "completed", "HangupCauseCode": code}
    )
    assert event is not None and event.status == "failed"


async def test_a_follow_up_books_no_more_tries_of_a_number_no_phone_has() -> None:
    tenant, agent = await _dialable_tenant()
    follow_up = await _call_follow_up(tenant, agent, retries=2, retry_minutes=30)
    lead, phone = await _lead(tenant, agent)
    run = await _start(tenant, follow_up, lead)
    await runner.drive(tenant, run)
    assert (await _tick(tenant))["dialled"] == 1
    call = (await _run(tenant, follow_up))["waiting_call_id"]
    async with tenant_session(tenant) as session:
        await insert_call(
            session,
            call_id=call,
            tenant_id=tenant,
            engine_agent_ref="pipecat:x",
            direction="outbound",
            carrier="plivo",
            carrier_call_id=None,
            status="queued",
            time_limit_s=60,
            facts=CallFacts(person=phone, ours="+918000000001"),
        )
        await session.execute(
            text(
                "UPDATE voice_calls SET status = 'failed', cause = 'Unallocated number', "
                "settled_at = now(), carrier_over_at = now() WHERE id = :c"
            ),
            {"c": call},
        )
        await session.execute(text("UPDATE calls SET status = 'failed' WHERE id = :c"), {"c": call})
        assert await runner.on_call_ended(session, call_id=call) == [run]
    assert "scheduled" not in {status for _, status in await _callbacks_of(tenant, run)}
