"""When a Follow-up lets somebody be (D-1418): their own time first, quiet time, over everywhere the
moment something ends it, and never two of ours at once."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import service as bookings
from apps.api.callbacks import service as callbacks
from apps.api.compliance.consent import record_call_consent
from apps.api.compliance.models import INQUIRY_CONSENT_WINDOW_DAYS
from apps.api.compliance.service import add_to_dnc, latest_call_consent
from apps.api.core.settings import get_settings
from apps.api.crm import handing
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine import carriers
from apps.api.follow_ups import people, runner
from apps.api.whatsapp.webhooks import WabaEvent, message_ref
from apps.workers.whatsapp_meta import _apply
from sqlalchemy import text
from tests import people_first_support as s
from tests.appointments_support import clinic
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_runs_test import _events, _owner, _run, _start
from tests.follow_ups_support import publish


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    s.by_day(monkeypatch)


@pytest.fixture
def wire(monkeypatch: pytest.MonkeyPatch) -> s.Sent:
    return s.sends(monkeypatch)


def _message(template: UUID, step: str = "s1", **more: Any) -> dict[str, Any]:
    return {
        "id": step,
        "kind": "whatsapp",
        "template_id": str(template),
        "values": [{"source": "lead_name"}],
        **more,
    }


async def _sends_at_once(tenant_id: UUID, template: UUID, name: str) -> UUID:
    return await publish(tenant_id, steps=[_message(template)], name=name)


async def test_a_time_they_named_holds_a_message_and_a_call_until_it_is_done(wire: s.Sent) -> None:
    """FAILS IF: anything of ours goes to somebody before the call they asked for."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    writes = await _sends_at_once(tenant_id, held["offer"], "Writes")
    rings = await publish(
        tenant_id, steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id)}], name="Rings"
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    await s.passes(tenant_id, hours=6)
    theirs = datetime.now(UTC) + timedelta(hours=20)
    await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, theirs)

    for follow_up_id in (writes, rings):
        await runner.drive(tenant_id, await _start(tenant_id, follow_up_id, lead_id))
    assert wire.requests == []
    for follow_up_id in (writes, rings):
        run = await _run(tenant_id, follow_up_id)
        assert run["status"] == "waiting" and run["wake_at"] > theirs
    row = await s.seen(tenant_id, number)
    assert row is not None and row.next is not None
    assert (row.next.purpose, row.next.by) == ("asked", "call")
    assert len(row.things) == 3 and all(one.at > theirs for one in row.things[1:])

    # The call is made and nobody has anything to say of it: now the others may speak, one at a
    # time.
    await s.passes(tenant_id, hours=20, minutes=5)
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    await s.ended(tenant_id, number, status="completed", outcome_tag="answered")
    await s.dial_due(tenant_id)
    await s.passes(tenant_id, hours=4)
    await s.drive_all(tenant_id)
    assert wire.names == ["offer"]


async def test_a_call_booked_before_they_named_a_time_stands_aside_at_the_dial() -> None:
    """FAILS IF: a call of a Follow-up already on its way rings them first."""
    tenant_id, agent_id = await _dialable_tenant()
    rings = await publish(
        tenant_id, steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id)}]
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    await runner.drive(tenant_id, await _start(tenant_id, rings, lead_id))
    call_id = await s.talk(
        tenant_id, agent_id, lead_id, number, direction="inbound", outcome="call_back_booked"
    )
    theirs = datetime.now(UTC) + timedelta(hours=5)
    await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, theirs)
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 0
    async with tenant_session(tenant_id) as session:
        at, reason = (
            await session.execute(
                text(
                    "SELECT next_attempt_at, last_refusal_reason FROM scheduled_callbacks "
                    "WHERE source_execution_id LIKE 'follow-up:%'"
                )
            )
        ).one()
    assert at > theirs and "asked for a call at another time" in reason


async def test_a_call_and_a_message_count_together_for_quiet_time(wire: s.Sent) -> None:
    """FAILS IF: two Follow-ups reach one person within the quiet hours, by either way."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "first", "second")
    one = await _sends_at_once(tenant_id, held["first"], "One")
    two = await _sends_at_once(tenant_id, held["second"], "Two")
    rings = await publish(
        tenant_id, steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id)}], name="Three"
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    for follow_up_id in (one, two, rings):
        await runner.drive(tenant_id, await _start(tenant_id, follow_up_id, lead_id))
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 0
    assert wire.names == ["first"]
    held_until = (await _run(tenant_id, two))["wake_at"]
    quiet = timedelta(hours=get_settings().follow_up_quiet_hours)
    assert abs(held_until - (datetime.now(UTC) + quiet)) < timedelta(minutes=5)
    row = await s.seen(tenant_id, number)
    assert row is not None and row.next is not None and row.next.at > datetime.now(UTC) + quiet / 2

    await s.passes(tenant_id, hours=quiet.total_seconds() / 3600, minutes=10)
    await s.drive_all(tenant_id)
    assert wire.names == ["first", "second"]
    assert (await s.dial_due(tenant_id))["dialled"] == 0, "the second message is a contact too"


async def test_quiet_time_is_the_consoles(wire: s.Sent, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "follow_up_quiet_hours", 0)
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "first", "second")
    lead_id, _number = await s.person(tenant_id, agent_id)
    for name in ("first", "second"):
        follow_up_id = await _sends_at_once(tenant_id, held[name], name)
        await runner.drive(tenant_id, await _start(tenant_id, follow_up_id, lead_id))
    assert wire.names == ["first", "second"]


async def test_the_message_after_its_own_call_is_about_that_talk(wire: s.Sent) -> None:
    """FAILS IF: quiet time holds back what a Follow-up sends about the call it has just made."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "price")
    follow_up_id = await publish(
        tenant_id,
        trigger={"kind": "call_ended", "calls": "both", "outcomes": ["answered"]},
        steps=[_message(held["price"])],
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    await s.read_call(tenant_id, await s.talk(tenant_id, agent_id, lead_id, number))
    await s.drive_all(tenant_id)
    assert wire.names == ["price"]
    assert (await _run(tenant_id, follow_up_id))["end_reason"] == "finished"


async def test_two_due_at_one_minute_go_one_at_a_time(wire: s.Sent) -> None:
    """FAILS IF: two workers, each with a message for the same person, both send it."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "first", "second")
    lead_id, _number = await s.person(tenant_id, agent_id)
    runs = [
        await _start(tenant_id, await _sends_at_once(tenant_id, held[name], name), lead_id)
        for name in ("first", "second")
    ]
    await asyncio.gather(*(runner.drive(tenant_id, run_id) for run_id in runs))
    assert len(wire.requests) == 1


async def test_a_worker_that_takes_a_message_twice_sends_it_once(wire: s.Sent) -> None:
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "first")
    lead_id, _number = await s.person(tenant_id, agent_id)
    run_id = await _start(tenant_id, await _sends_at_once(tenant_id, held["first"], "One"), lead_id)
    await asyncio.gather(*(runner.drive(tenant_id, run_id) for _ in range(3)))
    await runner.drive(tenant_id, run_id)
    assert wire.names == ["first"]


async def _in_three(tenant_id: UUID, agent_id: UUID, lead_id: UUID, template: UUID) -> list[UUID]:
    """One person in three Follow-ups: waiting for a day, for a call and for a message."""
    made = [
        await publish(
            tenant_id,
            steps=[{"id": "s1", "kind": "wait", "days": 2, "next": "s2"}, _message(template, "s2")],
            name="Waits",
        ),
        await publish(
            tenant_id,
            steps=[
                {"id": "s1", "kind": "call", "agent_id": str(agent_id), "wait_minutes": 60},
            ],
            name="Rings",
        ),
        await publish(
            tenant_id,
            steps=[{"id": "s1", "kind": "wait", "days": 5, "next": "s2"}, _message(template, "s2")],
            name="Writes",
        ),
    ]
    for follow_up_id in made:
        await runner.drive(tenant_id, await _start(tenant_id, follow_up_id, lead_id))
    return made


@pytest.mark.parametrize(
    ("what", "reason"),
    [
        ("no", "said_no"),
        ("campaign_no", "said_no"),
        ("person", "asked_for_person"),
        ("books", "booked"),
        ("colleague", "with_colleague"),
        ("never", "do_not_call"),
    ],
)
async def test_what_ends_it_ends_it_in_every_follow_up(what: str, reason: str) -> None:
    """FAILS IF: one of three Follow-ups goes on with somebody another one heard the end from."""
    tenant_id, agent_id, _ = await clinic()
    held = await s.whatsapp(tenant_id, "offer")
    lead_id, number = await s.person(tenant_id, agent_id)
    await _in_three(tenant_id, agent_id, lead_id, held["offer"])
    assert len(await s.waiting_calls(tenant_id, number)) == 1
    if what in ("no", "campaign_no", "person"):
        said: dict[str, Any] = {
            "no": {"refusal": "price"},
            "campaign_no": {"answer": {"group": "not_interested"}},
            "person": {"refusal": "wants_person", "outcome": "needs_you"},
        }[what]
        call_id = await s.talk(tenant_id, agent_id, lead_id, number, **said)
        await s.read_call(tenant_id, call_id)
        await s.read_call(tenant_id, call_id)
    elif what == "books":
        await _books(tenant_id, number)
    elif what == "never":
        async with tenant_session(tenant_id) as session:
            await add_to_dnc(session, tenant_id=tenant_id, phone_e164=number, source="manual")
    else:
        owner = await _owner(tenant_id)
        async with tenant_session(tenant_id) as session:
            await handing.give(
                session,
                tenant_id=tenant_id,
                shares={owner: [lead_id]},
                by_user_id=owner,
                actor="test",
                href="/x",
            )
    assert await s.runs_of(tenant_id, number) == [("stopped", reason)] * 3
    assert await s.waiting_calls(tenant_id, number) == []


async def _books(
    tenant_id: UUID, number: str, *, call_id: UUID | None = None, days: int = 2
) -> bookings.Row:
    at = datetime.now(UTC) + timedelta(days=days)
    async with tenant_session(tenant_id) as session:
        row, _ = await bookings.create(
            session,
            bookings.New(
                name="Asha",
                phone_e164=number,
                starts_at=at,
                ends_at=at + timedelta(minutes=30),
                source="typed" if call_id is None else "call",
                source_call_id=call_id,
            ),
            tenant_id=tenant_id,
            by=bookings.Actor("person" if call_id is None else "agent", call_id=call_id),
        )
    return row


async def test_an_ordinary_talk_ends_nothing() -> None:
    """FAILS IF: a call that said neither no nor anything else stops what was planned."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    lead_id, number = await s.person(tenant_id, agent_id)
    await _in_three(tenant_id, agent_id, lead_id, held["offer"])
    for said in ({}, {"refusal": "busy_now"}, {"business": "interested"}):
        call_id = await s.talk(tenant_id, agent_id, lead_id, number, **said)
        await s.read_call(tenant_id, call_id)
    assert {status for status, _ in await s.runs_of(tenant_id, number)} == {"waiting"}


async def test_the_one_that_heard_the_no_answers_it_and_then_leaves_them_alone(
    wire: s.Sent,
) -> None:
    """FAILS IF: the run a no was said to never marks it, or goes on to write to them."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "sorry")
    follow_up_id = await publish(
        tenant_id,
        steps=[
            {
                "id": "s1",
                "kind": "call",
                "agent_id": str(agent_id),
                "next": {"answered": "s2", "not_reached": None},
            },
            {"id": "s2", "kind": "decide", "on": {"not_interested": "s3"}, "other": None},
            {"id": "s3", "kind": "set_status", "status": "contacted", "next": "s4"},
            _message(held["sorry"], "s4"),
        ],
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    run_id = await _start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    await s.ended(
        tenant_id,
        number,
        status="completed",
        outcome_tag="answered",
        business_outcome="not_interested",
        refusal_reason="not_interested",
    )
    await s.drive_all(tenant_id)
    assert ("s3", "set_status", "status:contacted") in await _events(tenant_id, run_id)
    assert await s.runs_of(tenant_id, number) == [("stopped", "said_no")]
    assert wire.requests == []


async def test_a_follow_up_made_for_those_who_said_no_still_writes(wire: s.Sent) -> None:
    """FAILS IF: the call that starts a Follow-up its owner made for that result ends it."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "later")
    await publish(
        tenant_id,
        trigger={"kind": "call_ended", "calls": "both", "outcomes": ["not_interested"]},
        steps=[_message(held["later"])],
        name="For a no",
    )
    await publish(
        tenant_id,
        trigger={"kind": "call_ended", "calls": "both"},
        steps=[_message(held["later"])],
        name="For any call",
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    said = {"business": "not_interested", "refusal": "not_interested"}
    await s.read_call(tenant_id, await s.talk(tenant_id, agent_id, lead_id, number, **said))
    await s.drive_all(tenant_id)
    assert wire.names == ["later"]
    assert sorted(reason or "" for _, reason in await s.runs_of(tenant_id, number)) == [
        "finished",
        "said_no",
    ]


async def test_a_booking_calls_off_what_was_asked_before_it_and_not_on_it() -> None:
    """FAILS IF: somebody who booked is rung for a call they asked for earlier, or is not rung for
    the one they asked for as they booked."""
    tenant_id, agent_id, _ = await clinic()
    lead_id, number = await s.person(tenant_id, agent_id)
    earlier = await s.talk(tenant_id, agent_id, lead_id, number)
    tomorrow = datetime.now(UTC) + timedelta(hours=20)
    await s.asks_for(tenant_id, agent_id, lead_id, number, earlier, tomorrow)
    booking_call = await s.talk(tenant_id, agent_id, lead_id, number, direction="inbound")
    kept = await s.asks_for(tenant_id, agent_id, lead_id, number, booking_call, tomorrow)
    await _books(tenant_id, number, call_id=booking_call)
    async with tenant_session(tenant_id) as session:
        left = await session.execute(
            text("SELECT id FROM scheduled_callbacks WHERE status = 'scheduled'")
        )
        assert [UUID(str(one)) for one in left.scalars()] == [kept]


async def test_a_call_they_asked_for_and_missed_is_tried_again_as_the_console_says() -> None:
    """FAILS IF: nobody tries again, it never ends, or a try rings somebody who has since talked."""
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    await s.asks_for(
        tenant_id, agent_id, lead_id, number, call_id, datetime.now(UTC) + timedelta(hours=1)
    )
    platform = get_settings()
    await s.passes(tenant_id, hours=1, minutes=1)
    rung = 0
    # The talk they asked on is a day old, so the day's most calls to one person is not the matter.
    await _older(tenant_id, call_id, days=2)
    for _ in range(platform.asked_call_retries + 1):
        assert (await s.dial_due(tenant_id))["dialled"] == 1
        rung += 1
        await s.ended(tenant_id, number, status="no_answer")
        await s.dial_due(tenant_id)
        await s.passes(tenant_id, minutes=platform.asked_call_retry_minutes + 1)
    assert rung == 3 and await s.waiting_calls(tenant_id, number) == []
    row = await s.seen(tenant_id, number)
    assert row is not None and row.view == "needs_you" and row.need is not None
    assert row.need.kind == "not_reached"

    other, second = await s.person(tenant_id, agent_id)
    asked_on = await s.talk(tenant_id, agent_id, other, second)
    await s.asks_for(
        tenant_id, agent_id, other, second, asked_on, datetime.now(UTC) + timedelta(hours=1)
    )
    await s.passes(tenant_id, hours=1, minutes=1)
    await s.dial_due(tenant_id)
    await s.ended(tenant_id, second, status="no_answer")
    await s.dial_due(tenant_id)
    assert len(await s.waiting_calls(tenant_id, second)) == 1
    await s.passes(tenant_id, minutes=30)
    await s.talk(tenant_id, agent_id, other, second, direction="inbound")
    await s.passes(tenant_id, minutes=platform.asked_call_retry_minutes)
    assert (await s.dial_due(tenant_id))["dialled"] == 0
    assert await s.waiting_calls(tenant_id, second) == []


async def _older(tenant_id: UUID, call_id: UUID, *, days: int) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET created_at = created_at - :d WHERE id = :id"),
            {"id": call_id, "d": timedelta(days=days)},
        )


async def test_a_try_past_the_days_most_calls_waits_for_the_next_day() -> None:
    """FAILS IF: a try the gate is certain to refuse is booked all the same, and is then missed."""
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    for _ in range(get_settings().person_daily_call_cap - 1):
        call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    await s.asks_for(
        tenant_id, agent_id, lead_id, number, call_id, datetime.now(UTC) + timedelta(hours=1)
    )
    await s.passes(tenant_id, hours=1, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    await s.ended(tenant_id, number, status="no_answer")
    await s.dial_due(tenant_id)
    async with tenant_session(tenant_id) as session:
        at = await session.scalar(
            text("SELECT requested_at FROM scheduled_callbacks WHERE status = 'scheduled'")
        )
    assert at > datetime.now(UTC) + timedelta(hours=20)


async def _asked_and_rung(*, by_tap: bool = False) -> tuple[UUID, str]:
    """Somebody asked to be rung, by a tap or on a call, and their phone is ringing."""
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    at = datetime.now(UTC) + timedelta(hours=1)
    if by_tap:
        async with tenant_session(tenant_id) as session:
            await callbacks.book(
                session,
                callback_id=uuid7(),
                tenant_id=tenant_id,
                agent_id=agent_id,
                source_call_id=None,
                source_execution_id=f"{callbacks.TAPPED_PREFIX}{uuid7().hex}",
                lead_id=lead_id,
                phone_e164=number,
                requested_at=at,
                booked_at=datetime.now(UTC),
                note=None,
                language=None,
            )
    else:
        call_id = await s.talk(tenant_id, agent_id, lead_id, number)
        await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, at)
    await s.passes(tenant_id, hours=1, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    return tenant_id, number


async def test_a_missed_call_to_a_number_no_phone_has_is_not_tried_again() -> None:
    """FAILS IF: a number the phone company says nobody has is rung a second time."""
    tenant_id, number = await _asked_and_rung()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO voice_calls (id, tenant_id, engine_agent_ref, direction, carrier, "
                "status, cause, time_limit_s) SELECT id, tenant_id, 'pipecat:a', 'outbound', "
                "'plivo', 'no_answer', :cause, 600 FROM calls WHERE to_e164 = :p "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"p": number, "cause": sorted(carriers._PLIVO_NO_SUCH_NUMBER_CAUSES)[0]},
        )
    await s.ended(tenant_id, number, status="no_answer")
    await s.dial_due(tenant_id)
    assert await s.waiting_calls(tenant_id, number) == []


async def test_a_missed_call_is_not_booked_again_for_an_account_that_never_opens(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a try is booked at an hour the account does not call in."""
    tenant_id, number = await _asked_and_rung()
    await s.ended(tenant_id, number, status="no_answer")
    monkeypatch.setattr("apps.api.ingest.lead_policy.is_open", lambda _plan, _at: False)
    monkeypatch.setattr("apps.api.ingest.lead_policy.open_day", lambda _plan, _day: False)
    await s.dial_due(tenant_id)
    assert await s.waiting_calls(tenant_id, number) == []


@pytest.mark.parametrize("by_tap", [False, True])
async def test_the_yes_they_gave_by_asking_covers_the_next_try_as_well(by_tap: bool) -> None:
    """FAILS IF: their own request lapses between the call they missed and its next try."""
    tenant_id, number = await _asked_and_rung(by_tap=by_tap)
    async with tenant_session(tenant_id) as session:
        await record_call_consent(
            session,
            tenant_id=tenant_id,
            raw_phone=number,
            status="granted",
            source="web_form_optin",
            evidence={"form": "test"},
            expires_at=datetime.now(UTC) + timedelta(minutes=5),
        )
    await s.ended(tenant_id, number, status="no_answer")
    await s.dial_due(tenant_id)
    async with tenant_session(tenant_id) as session:
        due = await session.scalar(
            text("SELECT requested_at FROM scheduled_callbacks WHERE status = 'scheduled'")
        )
        consent = await latest_call_consent(session, tenant_id=tenant_id, phone_e164=number)
        source = await session.scalar(
            text(
                "SELECT consent_source FROM consent_ledger "
                "ORDER BY created_at DESC, id DESC LIMIT 1"
            )
        )
    assert consent is not None and tuple(consent) == ("granted", due + callbacks.GRACE)
    assert source == ("whatsapp_inbound_message" if by_tap else "inbound_call_verbal")


# --- buttons -------------------------------------------------------------------------


async def _reply(tenant_id: UUID, number: str, *, tap: str | None, about: str | None) -> str:
    """Somebody answers on WhatsApp, as Meta's delivery reaches the worker."""
    async with tenant_session(tenant_id) as session:
        account_id = UUID(str(await session.scalar(text("SELECT id FROM whatsapp_accounts"))))
    detail = {"from_e164": number}
    if tap:
        detail["tap"] = tap
    if about:
        detail["about"] = about
    at = str(int(datetime.now(UTC).timestamp()))
    event = WabaEvent("1", "reply", "messages", None, detail, at)
    return await _apply(account_id, tenant_id, event, last_try=True)


async def _asks_by_message(wire: s.Sent) -> tuple[UUID, UUID, str, str]:
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "still", replies=["Call me", "Not now"])
    follow_up_id = await publish(
        tenant_id,
        steps=[
            _message(held["still"], "s1", next={"sent": "s2", "not_sent": None}),
            {"id": "s2", "kind": "wait", "days": 4, "next": "s3"},
            _message(held["still"], "s3"),
        ],
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    await runner.drive(tenant_id, await _start(tenant_id, follow_up_id, lead_id))
    [request] = wire.requests
    buttons = [c for c in request["template"]["components"] if c["type"] == "button"]
    assert [b["parameters"][0]["payload"] for b in buttons] == ["call_me", "no"]
    async with tenant_session(tenant_id) as session:
        ref = str(
            await session.scalar(
                text("SELECT payload ->> 'message_ref' FROM lead_events WHERE type='notification'")
            )
        )
    assert ref and ref != message_ref("")
    return tenant_id, lead_id, number, ref


async def test_call_me_is_a_call_they_asked_for_and_once(wire: s.Sent) -> None:
    """FAILS IF: the tap books nothing, books twice, or leaves the Follow-up writing on."""
    tenant_id, _lead, number, ref = await _asks_by_message(wire)
    for _ in range(2):
        await _reply(tenant_id, number, tap="call_me", about=ref)
    assert await s.runs_of(tenant_id, number) == [("stopped", "asked_for_call")]
    assert len(await s.waiting_calls(tenant_id, number)) == 1
    row = await s.seen(tenant_id, number)
    assert row is not None and row.next is not None and row.next.purpose == "asked"
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1


async def test_call_me_rings_somebody_whose_enquiry_is_over(wire: s.Sent) -> None:
    """FAILS IF: pressing "Call me" weeks after an enquiry is refused as an enquiry gone by."""
    tenant_id, _lead, number, ref = await _asks_by_message(wire)
    await _enquired(tenant_id, number, days_ago=20)
    await _reply(tenant_id, number, tap="call_me", about=ref)
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1


async def _enquired(tenant_id: UUID, number: str, *, days_ago: int) -> None:
    """An enquiry of some days ago, whose permission to call ran out with its seven days."""
    at = datetime.now(UTC) - timedelta(days=days_ago)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO consent_ledger (id, tenant_id, phone_e164, purpose, status, "
                "consent_source, evidence, captured_at, expires_at) VALUES (:i, :t, :p, "
                "'callback', 'granted', 'web_form_optin', CAST(:e AS jsonb), :at, :until)"
            ),
            {
                "i": uuid7(),
                "t": tenant_id,
                "p": number,
                "e": '{"form": "test"}',
                "at": at,
                "until": at + timedelta(days=INQUIRY_CONSENT_WINDOW_DAYS),
            },
        )


async def test_not_now_ends_it_and_nobody_is_told(wire: s.Sent) -> None:
    tenant_id, _lead, number, ref = await _asks_by_message(wire)
    await _reply(tenant_id, number, tap="no", about=ref)
    assert await s.runs_of(tenant_id, number) == [("stopped", "not_now")]
    assert await s.waiting_calls(tenant_id, number) == []
    row = await s.seen(tenant_id, number)
    assert row is not None and row.view == "finished"


async def test_words_instead_of_a_button_stop_it_and_tell_the_owner(wire: s.Sent) -> None:
    """FAILS IF: a written answer leaves the owner unaware, or is shown after they saw to it."""
    tenant_id, lead_id, number, _ref = await _asks_by_message(wire)
    await _reply(tenant_id, number, tap=None, about=None)
    assert await s.runs_of(tenant_id, number) == [("stopped", "replied")]
    row = await s.seen(tenant_id, number)
    assert row is not None and row.need is not None and row.need.kind == "wrote"
    async with tenant_session(tenant_id) as session:
        kinds = (await session.execute(text("SELECT kind FROM notification_deliveries"))).scalars()
        assert "follow_up_reply" in list(kinds)
        from apps.api.follow_ups import plan

        await plan.handled(session, lead_id=lead_id, user_id=None)
    row = await s.seen(tenant_id, number)
    assert row is not None and row.view == "finished"


# --- still deciding ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "starts"),
    [
        ({"answer": {"group": "undecided"}}, True),
        ({"answer": {"group": "interested"}, "business": "interested"}, False),
        ({"answer": {"group": "unclear"}}, False),
        ({"business": "interested"}, True),
        ({"refusal": "busy_now"}, True),
        ({"business": "not_interested"}, False),
        ({"business": "interested", "refusal": "price"}, False),
        ({"business": "interested", "outcome": "hung_up_early"}, False),
        ({"business": "interested", "outcome": "call_back_booked"}, False),
        ({"business": "interested", "refusal": "wants_person"}, False),
        ({"status": "no_answer"}, False),
        ({}, False),
    ],
)
async def test_undecided_is_read_from_what_the_call_meant(
    said: dict[str, Any], starts: bool
) -> None:
    """FAILS IF: somebody who decided, or never said, is written to for two weeks; or somebody who
    needs time is not."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "one", "two")
    await _still_deciding(tenant_id, held)
    lead_id, number = await s.person(tenant_id, agent_id)
    await s.read_call(tenant_id, await s.talk(tenant_id, agent_id, lead_id, number, **said))
    assert bool(await s.runs_of(tenant_id, number)) is starts


async def _still_deciding(tenant_id: UUID, held: dict[str, UUID]) -> None:
    from apps.api.follow_ups import situations

    async with tenant_session(tenant_id) as session:
        await situations.change_follow_up(
            session,
            "deciding",
            situations.Change(on=True),
            tenant_id=tenant_id,
            user_id=None,
        )


async def test_an_outcomes_name_decides_nothing() -> None:
    """FAILS IF: "undecided" is recognised by a word: a business names its outcomes as it likes."""
    tenant_id, agent_id = await _dialable_tenant()
    await _still_deciding(tenant_id, await s.whatsapp(tenant_id, "one"))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET business_outcomes = CAST(:o AS jsonb) WHERE id = :a"),
            {
                "a": agent_id,
                "o": '[{"key": "zzz", "label": "Zzz", "lead_status": "interested"}, '
                '{"key": "undecided", "label": "Undecided", "lead_status": "contacted"}]',
            },
        )
    for key, starts in (("zzz", True), ("undecided", False)):
        lead_id, number = await s.person(tenant_id, agent_id)
        call_id = await s.talk(tenant_id, agent_id, lead_id, number, business=key)
        await s.read_call(tenant_id, call_id)
        assert bool(await s.runs_of(tenant_id, number)) is starts, key


async def test_still_deciding_writes_on_its_days_then_tells_the_owner_and_stops(
    wire: s.Sent,
) -> None:
    """FAILS IF: a message goes on another day, twice, or the end passes in silence."""
    tenant_id, agent_id = await _dialable_tenant()
    await _still_deciding(tenant_id, await s.whatsapp(tenant_id, "a_plan", "b_still", "c_price"))
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number, business="interested")
    await s.read_call(tenant_id, call_id)
    gone = []
    for day in range(1, 16):
        await s.drive_all(tenant_id)
        await s.passes(tenant_id, days=1)
        await s.drive_all(tenant_id)
        if len(wire.requests) > len(gone):
            gone.append(day)
    assert gone == [3, 7, 14] and wire.names == ["a_plan", "b_still", "c_price"]
    assert await s.runs_of(tenant_id, number) == [("done", "finished")]
    row = await s.seen(tenant_id, number)
    assert row is not None and row.need is not None and row.need.kind == "undecided"
    async with tenant_session(tenant_id) as session:
        bell = await session.scalar(
            text("SELECT title FROM notification_deliveries WHERE kind = 'follow_up_undecided'")
        )
    assert bell == "Asha has not decided yet"

    # Undecided once more, much later: nobody reads the same words twice.
    again = await s.talk(tenant_id, agent_id, lead_id, number, business="interested")
    await s.read_call(tenant_id, again)
    for _ in range(16):
        await s.drive_all(tenant_id)
        await s.passes(tenant_id, days=1)
    await s.drive_all(tenant_id)
    assert len(wire.requests) == 3


async def test_nobody_who_has_not_agreed_is_taken_into_still_deciding() -> None:
    """FAILS IF: the page says somebody will be written to who will not be."""
    tenant_id, agent_id = await _dialable_tenant()
    await _still_deciding(tenant_id, await s.whatsapp(tenant_id, "one"))
    lead_id, number = await s.person(tenant_id, agent_id, agrees=False)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number, business="interested")
    await s.read_call(tenant_id, call_id)
    assert await s.runs_of(tenant_id, number) == []


def test_every_view_has_people_in_it_once() -> None:
    assert len(set(people.VIEWS)) == len(people.VIEWS) == 4


async def test_a_message_of_the_business_may_ask_with_two_buttons_and_no_other_number() -> None:
    """FAILS IF: a button could be made whose tap nobody acts on."""
    from apps.api.core.errors import ProblemError
    from apps.api.whatsapp import template_edit

    def made(*texts: str, fresh: bool = True) -> Any:
        button = template_edit.ReplyButtons(kind="replies", texts=list(texts))
        return template_edit.check_extras(template_edit.MessageExtras(button=button), fresh=fresh)

    assert made("Call me", "Not now") == {"kind": "replies", "texts": ["Call me", "Not now"]}
    for texts, fresh in ((("Call me",), True), (("A", "B", "C"), True), (("A", "B"), False)):
        with pytest.raises(ProblemError) as refused:
            made(*texts, fresh=fresh)
        assert refused.value.code == "whatsapp_template_replies_new"


async def test_pip_says_the_pages_own_numbers() -> None:
    """FAILS IF: Pip counts people another way than the page does."""
    from apps.api.copilot.follow_up_actions import _people_lines

    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    lead_id, number = await s.person(tenant_id, agent_id, name="Meera")
    await _in_three(tenant_id, agent_id, lead_id, held["offer"])
    needs, its_number = await s.person(tenant_id, agent_id, name="Harish")
    await s.talk(tenant_id, agent_id, needs, its_number, outcome="needs_you")
    async with tenant_session(tenant_id) as session:
        first, *rest = await _people_lines(session)
    assert first.startswith("People: 1 need the owner, ")
    assert any("Harish" in line and "needs you" in line for line in rest)
    assert any("Meera" in line and "next: " in line for line in rest)
    assert number not in "".join(rest)
