"""What the phone company's word on a dial nobody answered does to the next one: a number no phone
has is not rung again, and a dial it would not place for our account holds the ones behind it
(https://www.plivo.com/docs/voice/troubleshooting/hangup-causes.md, read 27 Dec 2026)."""

from __future__ import annotations

import json
from datetime import datetime
from uuid import UUID

import pytest
from apps.api.campaigns import results
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import acting_on, dial_lines, outage
from apps.api.engine.carriers import read_event
from apps.api.engine.voice_records import CallFacts, insert_call
from apps.api.follow_ups import runner
from apps.api.ingest.models import WEEKDAYS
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
from whyb_shared.calling_window import IST
from whyb_shared.events import CallStatus


@pytest.fixture(autouse=True)
async def _no_hold_left() -> None:
    await get_redis().delete(
        f"{dial_lines.ENGINE_BACKOFF_KEY_PREFIX}:pipecat", *outage.state_keys()
    )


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
    async with tenant_session(tenant) as session:
        campaign = (await session.execute(text("SELECT id FROM campaigns"))).scalar_one()
        page = await results.contacts_page(
            session, campaign_id=campaign, outcome=None, search=None, limit=10, offset=0
        )
    assert [person["number_gone"] for person in page.items] == [left == "failed"]


async def test_an_empty_balance_stops_the_dials_behind_it(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
) -> None:
    tenant = await _business(monkeypatch, people=30, at_once=3)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    assert world.plivo.asked_to_dial == 3
    for call in list(world.plivo.live):
        await world.hang_up(call, cause="Canceled (Out Of Credits)", code="1010")
    await world.run_jobs()
    await world.tick()
    assert world.plivo.asked_to_dial == 3, "nobody else is tried while every dial is refused"
    with acting_on("pipecat"):
        assert 0 < await dial_lines.dial_backoff_remaining_s() <= 300


async def test_a_calling_number_refused_holds_its_own_campaign_only(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
) -> None:
    refused = await _business(monkeypatch, people=30, at_once=3)
    other = await _business(monkeypatch, people=4, at_once=2)
    only_these_clients(monkeypatch, {refused: 0, other: 0})
    await world.tick()
    assert world.plivo.asked_to_dial == 5
    async with tenant_session(other) as session:
        theirs = set((await session.execute(text("SELECT to_e164 FROM calls"))).scalars())
    for call, body in list(world.plivo.live.items()):
        if f"+{body['to']}" in theirs:
            await world.hang_up(call)
        else:
            await world.hang_up(call, cause="DNO Caller ID", code="3140")
    await world.run_jobs()
    assert world.plivo.asked_to_dial == 7, "the other client's next two, and nobody of this one's"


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


async def _picked_up(world: World, *, seconds: int) -> None:  # noqa: F811
    """Whoever is on now picked up, was on for that long and hung up."""
    for call, body in list(world.plivo.live.items()):
        del world.plivo.live[call]
        await world.tell(
            body["hangup_url"],
            {
                "CallUUID": call,
                "RequestUUID": call,
                "From": body["from"],
                "To": body["to"],
                "Direction": "outbound",
                "Event": "Hangup",
                "CallStatus": "completed",
                "Duration": str(seconds),
                "HangupCauseName": "Normal Hangup",
                "HangupCauseCode": "4000",
            },
        )
    await world.run_jobs()


async def test_people_who_pick_up_to_silence_stop_the_campaign(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
) -> None:
    """The loop says it is well and takes no call. Two in a row hold the dials; after the hold one
    goes out at a time, and a call that is taken puts the pace back."""
    tenant = await _business(monkeypatch, people=20, at_once=3)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    await _picked_up(world, seconds=12)
    await world.tick()
    assert world.plivo.asked_to_dial == 3, "nobody else is rung into silence"

    await get_redis().delete(f"{dial_lines.ENGINE_BACKOFF_KEY_PREFIX}:pipecat")
    await world.tick()
    assert world.plivo.asked_to_dial == 4, "one, to find out"
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE voice_calls SET opened_at = now() WHERE settled_at IS NULL")
        )
    await _picked_up(world, seconds=40)
    assert world.plivo.asked_to_dial > 5, "taken, so the lines are filled again"


async def test_people_who_put_the_phone_down_at_once_stop_nothing(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
) -> None:
    tenant = await _business(monkeypatch, people=20, at_once=3)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    await _picked_up(world, seconds=2)
    assert world.plivo.asked_to_dial == 6


@pytest.mark.parametrize(
    ("at", "dialled"),
    [((8, 59, 30), 0), ((9, 0, 0), 1), ((20, 58, 50), 1), ((20, 59, 20), 0), ((21, 0, 0), 0)],
)
async def test_no_phone_is_left_ringing_past_the_calling_hours(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
    at: tuple[int, int, int],
    dialled: int,
) -> None:
    tenant = await _business(monkeypatch, people=1)
    only_these_clients(monkeypatch, {tenant: 0})
    clock = datetime(2026, 8, 11, *at, tzinfo=IST)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: clock)
    await world.tick()
    assert world.plivo.asked_to_dial == dialled


async def test_a_closed_business_keeps_no_line_from_the_others(
    monkeypatch: pytest.MonkeyPatch,
    world: World,  # noqa: F811
) -> None:
    """It saved no calling hours and opens in the evening, so its campaign waits; the lines are the
    other client's to use."""
    monkeypatch.setattr(get_settings(), "plivo_max_concurrent_calls", 5)
    closed = await _business(monkeypatch, people=20)
    other = await _business(monkeypatch, people=20)
    evening = {day: {"opens": "18:00", "closes": "20:00"} for day in WEEKDAYS}
    async with tenant_session(closed) as session:
        await session.execute(text("DELETE FROM lead_call_policies"))
        await session.execute(text("DELETE FROM business_profiles"))
        await session.execute(
            text(
                "INSERT INTO business_profiles (id, tenant_id, hours) "
                "VALUES (:id, :tid, CAST(:hours AS jsonb))"
            ),
            {"id": uuid7(), "tid": closed, "hours": json.dumps(evening)},
        )
    only_these_clients(monkeypatch, {closed: 0, other: 0})
    await world.tick()
    await world.run_jobs()
    assert await _people_of(closed) == [("pending", 0)] * 20
    assert world.plivo.on == 4, "every line for calls out is on the client that is open"
