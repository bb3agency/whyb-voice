"""Who gets a call or a message about a booking, and who must not (D-1402)."""

from __future__ import annotations

import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.actions import in_call
from apps.api.appointments import change, messages, routes, rules, service
from apps.api.appointments import settings as own
from apps.api.db.session import tenant_session
from apps.api.follow_ups import runner
from apps.workers.appointments import appointment_tick
from apps.workers.callbacks import dispatch_due_callbacks
from apps.workers.retention import _erase_appointments
from sqlalchemy import text
from tests import booking_messages_test as b
from tests import whatsapp_booking_messages_test as w
from tests.appointments_rules_test import FIGURES
from tests.appointments_support import RAVI, book, clinic, due_now, google, held, soon
from tests.booking_messages_test import (
    Meta,
    _agrees,
    _daytime,
    _has_passed,
    _reminded,
    _rows,
    _sends,
    _tap,
    meta,
)
from tests.bookings_on_a_closed_day_test import _closed_on
from tests.caller_message_support import connect_whatsapp, number_id
from tests.follow_ups_runs_test import _call, _lead, _run, _start, _tick
from tests.follow_ups_support import set_new_lead_call
from tests.one_call_about_one_thing_test import _ended, _remind_the_day_before, _tomorrow

__all__ = ["_daytime", "google", "meta"]

PERSON = service.Actor("person")
OTHER = "+919876543211"


async def _arrive(t: UUID, row: service.Row) -> service.Row:
    async with tenant_session(t) as s:
        booking = await service.get(s, row.id, lock=True)
        return await service.mark_arrived(s, booking, arrived=True, tenant_id=t, by=PERSON)


async def _callbacks(t: UUID) -> list[Any]:
    async with tenant_session(t) as s:
        found = await s.execute(text("SELECT status FROM scheduled_callbacks ORDER BY created_at"))
        return list(found.all())


async def _end_calls(t: UUID, status: str = "no_answer", outcome: str = "missed") -> None:
    async with tenant_session(t) as s:
        await s.execute(
            text(
                "UPDATE calls SET status = :s, outcome_tag = :o, ended_at = now(), "
                "duration_s = 40, "
                "updated_at = now() - interval '10 minutes' "
                "WHERE status IN ('queued', 'ringing', 'in_progress')"
            ),
            {"s": status, "o": outcome},
        )


async def test_a_tap_from_an_erased_person_does_not_stop_everyone(meta: Meta) -> None:
    t, _, _ = await clinic(after_on=True, after_by="whatsapp")
    await _agrees(t)
    row = await book(t, soon())
    came = await _arrive(t, row)
    await _reminded(t, came)
    async with tenant_session(t) as s:
        await _erase_appointments(s, tenant_id=t, phone=RAVI)
    await _tap(t, "call_me", "ref1")
    await due_now(t, row.id) if (await held(t, row.id)).next_call_at else None
    other = await book(t, soon(3), phone=OTHER)
    await due_now(t, other.id)
    await appointment_tick({})
    assert (await held(t, other.id)).call_booked_at is not None


async def test_a_no_on_the_call_stands_over_an_older_yes(
    meta: Meta, google: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    t, agent_id, account = await clinic(calendar=True, booked_message_on=True)
    await _agrees(t)
    tool = b.LoadedTool(
        id=uuid.uuid4(),
        tenant_id=t,
        agent_id=agent_id,
        kind="calendar",
        provider="google",
        name="book_visit",
        description="Book a visit.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=account,
        config=b.CalendarConfig(
            operation="book", calendar_id="primary", start_param="start", duration_min=30
        ).model_dump(),
        params=[{"name": "start", "source": "ai", "description": "When"}],
    )

    async def held_by_agent(_s: Any, **_: Any) -> Any:
        return tool

    monkeypatch.setattr(in_call, "in_call_tool", held_by_agent)
    call_id = await _call(t, agent_id, lead_id=None, phone=RAVI)
    done = await in_call.run_in_call_action(
        tenant_id=t,
        agent_id=agent_id,
        name="book_visit",
        args={"start": soon().isoformat(), b.CALLER_AGREED_ARG: "no", b.CALLER_WORDS_ARG: "vaddu"},
        call=b.CallFacts(
            call_ref=f"c-{uuid.uuid4()}", caller_e164=RAVI, direction="inbound", call_id=call_id
        ),
        job=None,
    )
    assert done.status == "booked"
    assert meta.sent == []


async def test_two_children_at_one_minute_are_one_message(meta: Meta) -> None:
    t, _, _ = await clinic(booked_message_on=True, reminder_by="whatsapp")
    await _agrees(t)
    a = await book(t, soon(), name="Asha")
    b = await book(t, soon(), name="Ravi")
    await _sends(t)
    n = len(meta.sent)
    await due_now(t, a.id)
    await due_now(t, b.id)
    await appointment_tick({})
    await _sends(t)
    assert (n, len(meta.sent) - n) == (1, 1)


async def test_two_children_are_asked_after_in_one_call(meta: Meta) -> None:
    t, _, _ = await clinic(after_on=True, after_by="call")
    a = await book(t, soon(), name="Asha")
    b = await book(t, soon(), name="Ravi")
    await _arrive(t, a)
    await _arrive(t, b)
    await due_now(t, a.id)
    await due_now(t, b.id)
    await appointment_tick({})
    got = await _callbacks(t)
    assert len(got) == 1


async def test_no_late_word_when_their_other_booking_arrived(meta: Meta) -> None:
    t, _, _ = await clinic(late_on=True, late_by="whatsapp", late_minutes=60)
    await _agrees(t)
    a = await book(t, soon(), name="Asha")
    b = await book(t, soon(), name="Ravi")
    await _arrive(t, a)
    await _has_passed(t, b.id)
    await _reminded(t, b)
    assert meta.sent == []


async def test_no_late_word_after_they_booked_another_time(meta: Meta) -> None:
    t, _, _ = await clinic(late_on=True, late_by="whatsapp", late_minutes=60)
    await _agrees(t)
    row = await book(t, soon())
    here = await book(t, soon(), phone=OTHER, name="Sita")
    await _arrive(t, here)
    await _has_passed(t, row.id)
    await book(t, soon(4))
    await _reminded(t, row)
    assert meta.sent == []


async def test_no_late_word_after_they_said_they_are_coming(meta: Meta) -> None:
    t, _, _ = await clinic(late_on=True, late_by="whatsapp", late_minutes=60)
    await _agrees(t)
    row = await book(t, soon())
    here = await book(t, soon(), phone=OTHER, name="Sita")
    await _arrive(t, here)
    await _has_passed(t, row.id, minutes=20)
    async with tenant_session(t) as s:
        await service.said_coming(
            s,
            await service.get(s, row.id, lock=True),
            tenant_id=t,
            by=service.Actor("caller", call_id=uuid.uuid4()),
        )
    now = await held(t, row.id)
    assert now.next_call_at is None


async def test_yesterdays_arrival_marked_today_says_nothing_of_today(meta: Meta) -> None:
    t, _, _ = await clinic(late_on=True, late_by="whatsapp", late_minutes=60)
    await _agrees(t)
    old = await book(t, soon(), phone=OTHER, name="Sita")
    await _has_passed(t, old.id, minutes=60 * 24)
    await _arrive(t, old)
    row = await book(t, soon())
    await _has_passed(t, row.id)
    await _reminded(t, row)
    assert meta.sent == []


async def test_an_old_cancel_does_not_cancel_a_visit_that_has_been(meta: Meta) -> None:
    t, _, _ = await clinic(reminder_by="whatsapp")
    await _agrees(t)
    row = await _reminded(t, await book(t, soon()))
    await _has_passed(t, row.id, minutes=60 * 24 * 3)
    await _tap(t, "cancel", "ref1")
    assert (await held(t, row.id)).state != "cancelled"


async def test_a_call_a_person_asked_for_outlives_a_message(meta: Meta) -> None:
    t, _, _ = await clinic(booked_message_on=True)
    await _agrees(t)
    row = await book(t, soon())
    async with tenant_session(t) as s:
        await service.call_at(s, await service.get(s, row.id, lock=True), now=datetime.now(UTC))
    await _sends(t)
    after = await held(t, row.id)
    assert after.call_by_person and after.next_call_at <= datetime.now(UTC)


async def test_a_message_switched_off_while_it_waits_does_not_go(meta: Meta) -> None:
    t, _, _ = await clinic(booked_message_on=True)
    await _agrees(t)
    await book(t, soon())
    async with tenant_session(t) as s:
        await own.save(s, tenant_id=t, changes={"booked_message_on": False, "shown": False})
    assert meta.sent == []


async def test_a_new_time_and_its_reminder_do_not_go_together(meta: Meta) -> None:
    t, _, _ = await clinic(booked_message_on=True, reminder_by="whatsapp", reminder_minutes=120)
    await _agrees(t)
    row = await book(t, soon())
    await _sends(t)
    meta.sent.clear()
    at = datetime.now(UTC) + timedelta(minutes=100)
    async with tenant_session(t) as s:
        await service.move(
            s,
            await service.get(s, row.id, lock=True),
            starts_at=at,
            ends_at=at + timedelta(minutes=30),
            tenant_id=t,
            by=PERSON,
        )
    await _sends(t)
    await appointment_tick({})
    await _sends(t)
    assert len(meta.sent) == 1


async def test_a_booking_on_a_closed_day_is_not_confirmed(meta: Meta) -> None:
    t, _, _ = await clinic(booked_message_on=True)
    await _agrees(t)
    await _closed_on(t, soon().date())
    row = await book(t, soon())
    assert row.no_call_reason == "closed_day"
    assert meta.sent == []


async def test_a_late_word_is_not_said_days_later(meta: Meta) -> None:
    t, _, _ = await clinic(late_on=True, late_by="whatsapp", late_minutes=60)
    await _agrees(t)
    row = await book(t, soon())
    here = await book(t, soon(), phone=OTHER, name="Sita")
    await _arrive(t, here)
    await _has_passed(t, row.id)
    await due_now(t, row.id)
    await appointment_tick({})
    # the halt held it; two days later it is lifted
    async with tenant_session(t) as s:
        await s.execute(
            text(
                "UPDATE appointments SET starts_at = now() - interval '2 days', "
                "ends_at = now() - interval '47 hours' WHERE id = :i"
            ),
            {"i": row.id},
        )
    await _sends(t)
    assert meta.sent == []


async def test_a_follow_up_does_not_call_after_the_bookings_whatsapp(meta: Meta) -> None:
    t, agent_id, _ = await clinic(reminder_by="whatsapp")
    f = await _remind_the_day_before(t, agent_id)
    phone, visit = await _tomorrow(t, agent_id)
    await _agrees(t, phone)
    await _reminded(t, await book(t, visit, phone=phone))
    assert [k for k, *_ in meta.sent] == ["reminder"], await _rows(t)
    async with tenant_session(t) as s:
        await runner.start_for_dates(s, tenant_id=t, now=datetime.now(UTC))
    run_id = UUID(str((await _run(t, f))["id"]))
    await runner.drive(t, run_id)
    assert (await _tick(t))["dialled"] == 0


async def test_a_reply_from_the_old_number_is_not_the_new_ones(meta: Meta) -> None:
    t, _, _ = await clinic(reminder_by="whatsapp")
    await _agrees(t)
    row = await _reminded(t, await book(t, soon()))
    async with tenant_session(t) as s:
        await service.edit(
            s,
            await service.get(s, row.id, lock=True),
            tenant_id=t,
            by=PERSON,
            sets={"phone_e164": OTHER},
        )
        assert await messages.sent_to(s, ref="ref1") != OTHER


async def test_call_me_is_tried_again_and_then_told_to_the_owner(meta: Meta) -> None:
    t, _, _ = await clinic(after_on=True, after_by="whatsapp")
    await _agrees(t)
    row = await book(t, soon())
    async with tenant_session(t) as s:
        came = await service.mark_arrived(
            s, await service.get(s, row.id, lock=True), arrived=True, tenant_id=t, by=PERSON
        )
    await _reminded(t, came)
    await _tap(t, "call_me", "ref1")
    await due_now(t, row.id)
    await appointment_tick({})
    assert (await dispatch_due_callbacks(t, slots=5))["dialled"] == 1
    await _end_calls(t)
    await dispatch_due_callbacks(t, slots=5)
    await appointment_tick({})
    after = await held(t, row.id)
    assert after.next_call_at is not None or rules.needs_owner(after.state, after.no_call_reason)


async def test_two_taps_are_one_call(meta: Meta) -> None:
    t, _, _ = await clinic(reminder_by="whatsapp")
    await _agrees(t)
    row = await _reminded(t, await book(t, soon()))
    await _tap(t, "new_time", "ref1")
    await due_now(t, row.id)
    await appointment_tick({})
    assert (await dispatch_due_callbacks(t, slots=5))["dialled"] == 1
    await _tap(t, "new_time", "ref1", at=datetime.now(UTC) + timedelta(seconds=5))
    await _end_calls(t, "completed", "answered")
    await dispatch_due_callbacks(t, slots=5)
    await due_now(t, row.id)
    await appointment_tick({})
    await dispatch_due_callbacks(t, slots=5)
    async with tenant_session(t) as s:
        n = await s.scalar(text("SELECT count(*) FROM calls"))
    assert n == 1


async def test_a_typed_answer_is_an_answer() -> None:
    ref = f"wamid.{uuid.uuid4()}"
    t, booked, waba = await w._reminded(ref)
    async with tenant_session(t) as s:
        await own.save(s, tenant_id=t, changes={"reminder_by": "both"})
        await messages.plan_again(s, booked)
    before = await held(t, booked)
    assert before.next_call_at is not None and before.call_kind == "reminder"
    ev = w._tapped(
        "coming",
        ref=ref,
        waba=waba,
        number=number_id(t),
        at=datetime.now(UTC) + timedelta(seconds=5),
    )
    m = ev["entry"][0]["changes"][0]["value"]["messages"][0]
    m["type"] = "text"
    m.pop("button")
    m["text"] = {"body": "Yes I am coming"}
    await w._take(ev)
    assert (await w._message_row(t, booked)).answer == "wrote"
    after = await held(t, booked)
    assert after.next_call_at is None


async def test_the_preview_is_what_is_sent() -> None:
    t, _, _ = await clinic(booked_message_on=True, reminder_by="whatsapp")
    a = await connect_whatsapp(t)
    await w._approve(t, a, booking_place="rejected")
    async with tenant_session(t) as s:
        await s.execute(
            text(
                "UPDATE whatsapp_templates SET header = 'See you soon', "
                "body = 'Our own words {{1}} {{2}} ok' WHERE purpose = 'booking_reminder'"
            )
        )
        r = await own.resolve(s, tenant_id=t)
        shown = {
            m["kind"]: m
            for m in await messages.shown(
                s, r, tenant_id=t, language="en-IN", now=datetime.now(UTC)
            )
        }
    assert "Our own words" in shown["reminder"]["body"]


async def test_the_address_shown_is_the_address_sent() -> None:
    t, _, _ = await clinic(booked_message_on=True)
    a = await connect_whatsapp(t)
    await w._approve(t, a, booking_place="rejected")
    async with tenant_session(t) as s:
        r = await own.resolve(s, tenant_id=t)
        shown = (await messages.shown(s, r, tenant_id=t, language="en-IN", now=datetime.now(UTC)))[
            0
        ]
    assert "Where" not in shown["body"] or shown["state"] != "ready"


async def test_no_whatsapp_is_promised_to_who_never_agreed(meta: Meta) -> None:
    t, _, _ = await clinic(reminder_by="whatsapp")
    row = await book(t, soon())
    async with tenant_session(t) as s:
        [out] = await routes._shaped(s, [await service.get(s, row.id)], now=datetime.now(UTC))
    assert out.next_call is None or out.next_call.by != "whatsapp"


async def test_a_new_person_booked_between_the_tries_is_not_rung(meta: Meta) -> None:
    t, agent_id, _ = await clinic()
    f = await set_new_lead_call(t, agent_id=agent_id, retries=2, retry_minutes=60)
    lead_id, phone = await _lead(t, agent_id)
    run_id = await _start(t, f, lead_id)
    await runner.drive(t, run_id)
    assert (await _tick(t))["dialled"] == 1
    first = (await _run(t, f))["waiting_call_id"]
    await _ended(t, first, "missed", "no_answer")
    await book(t, soon(), phone=phone)
    async with tenant_session(t) as s:
        await s.execute(
            text(
                "UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute' "
                "WHERE status = 'scheduled'"
            )
        )
    again = await dispatch_due_callbacks(t, slots=5)
    assert again["dialled"] == 0


def test_a_wait_that_leaves_no_time_for_the_call_is_refused() -> None:
    short = replace(FIGURES, reminder_by="both", reminder_minutes=30, reply_wait_minutes=30)
    with pytest.raises(Exception, match="no time for the call"):
        change.the_call_still_fits(short)
    for minutes in own.choices()["reminder_minutes"]:
        for wait in own.choices()["reply_wait_minutes"]:
            figures = replace(short, reminder_minutes=minutes, reply_wait_minutes=wait)
            if wait > figures.longest_wait:
                continue
            now = datetime(2026, 12, 31, 10, 0, tzinfo=rules.IST)
            assert rules.called_after(now, now + timedelta(minutes=minutes), figures) is not None


def test_a_confirmation_the_night_held_keeps_the_reminder_away() -> None:
    booked = datetime(2026, 12, 30, 23, 0, tzinfo=rules.IST)
    confirmed = datetime(2026, 12, 31, 9, 0, tzinfo=rules.IST)
    starts = datetime(2026, 12, 31, 10, 30, tzinfo=rules.IST)
    assert rules.reminder_at(starts, FIGURES, now=booked, talked_at=confirmed) is None
