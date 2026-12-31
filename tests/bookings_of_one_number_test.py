"""A mother with two children: one call about both, and each answer on the right child (D-1370); two
of one family at one minute are two bookings everywhere (D-1371)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import calendar_sync, calls, lists, rules, service
from apps.api.campaigns.list_table import from_text
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from apps.workers.appointments import appointment_tick
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.appointments_calendar_test import _channel
from tests.appointments_calls_test import _ends, _ring, _says
from tests.appointments_routes_test import BASE
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    due_now,
    google,
    held,
    history,
    soon,
    times,
)
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.lead_columns_test import _client
from whyb_shared.calling_window import IST
from whyb_shared.engine import CallContext

__all__ = ["_daytime", "google"]

FIRST, SECOND = "11:00", "11:05"


@pytest.fixture
def said(monkeypatch: pytest.MonkeyPatch) -> list[CallContext]:
    """What each call that goes out is told it is for."""
    seen: list[CallContext] = []
    engine = get_engine()
    start = engine.start_outbound_call

    async def spy(ref: str, to: str, ctx: CallContext) -> Any:
        seen.append(ctx)
        return await start(ref, to, ctx)

    monkeypatch.setattr(engine, "start_outbound_call", spy)
    return seen


async def _two(
    tenant_id: UUID, first: str = FIRST, second: str = SECOND
) -> tuple[service.Row, service.Row]:
    ravi = await book(tenant_id, soon(clock=first))
    kiran = await book(tenant_id, soon(clock=second), name="Kiran")
    return await held(tenant_id, ravi.id), kiran


async def _the_call(tenant_id: UUID) -> UUID:
    async with tenant_session(tenant_id) as session:
        found = await session.scalar(
            text("SELECT last_call_id FROM scheduled_callbacks ORDER BY created_at DESC LIMIT 1")
        )
    return UUID(str(found))


async def _states(tenant_id: UUID, *rows: service.Row) -> list[str]:
    return [(await held(tenant_id, row.id)).state for row in rows]


async def test_two_children_minutes_apart_are_one_call(
    said: list[CallContext], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: their mother is rung at 9:00 and at 9:05, and again after each."""
    monkeypatch.setattr(rules, "within_window", lambda _at: True)
    tenant_id, _, _ = await clinic(tries=1, retry_minutes=20)
    ravi, kiran = await _two(tenant_id)
    # Both show the minute that the one call goes out.
    assert ravi.next_call_at == kiran.next_call_at == soon(clock=FIRST) - timedelta(hours=2)

    assert (await _ring(tenant_id, ravi.id))["dialled"] == 1
    await due_now_if_planned(tenant_id, kiran.id)
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    (context,) = said
    note = context.context_note or ""
    assert "11:00 am for Ravi" in note and "11:05 am for Kiran" in note
    assert context.lead_name == "Ravi"

    # Nobody answers: one more try, about both; then both are left to the owner.
    await _ends(tenant_id, spoke=False)
    assert [(await held(tenant_id, r.id)).call_attempt for r in (ravi, kiran)] == [1, 1]
    await due_now(tenant_id, kiran.id)
    assert (await _ring(tenant_id, ravi.id))["dialled"] == 1
    await _ends(tenant_id, spoke=False)
    assert len(said) == 2
    for row in (ravi, kiran):
        now = await held(tenant_id, row.id)
        assert (now.state, now.calls_made, now.next_call_at) == ("no_answer", 2, None)
        assert await history(tenant_id, row.id) == ["booked", "reminder_tried", "reminder_missed"]


async def due_now_if_planned(tenant_id: UUID, appointment_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET next_call_at = now() "
                "WHERE id = :id AND next_call_at IS NOT NULL"
            ),
            {"id": appointment_id},
        )


async def test_bookings_further_apart_are_called_each_in_its_time(said: list[CallContext]) -> None:
    tenant_id, _, _ = await clinic()
    morning, evening = await _two(tenant_id, "11:00", "17:00")
    assert evening.next_call_at == soon(clock="17:00") - timedelta(hours=2)
    assert (await _ring(tenant_id, morning.id))["dialled"] == 1
    assert "Kiran" not in (said[0].context_note or "")
    assert (await held(tenant_id, evening.id)).next_call_at == evening.next_call_at


async def test_a_moved_child_has_a_reminder_of_its_own_again() -> None:
    """FAILS IF: the second child goes on being called by the time of a first who has moved, been
    cancelled or been put under another number."""
    tenant_id, _, _ = await clinic()
    alone = soon(clock=SECOND) - timedelta(hours=2)
    for change in ("move", "cancel", "number"):
        ravi, kiran = await _two(tenant_id)
        assert kiran.next_call_at == alone - timedelta(minutes=5)
        async with tenant_session(tenant_id) as session:
            row, by = await service.get(session, ravi.id, lock=True), service.Actor("person")
            if change == "move":
                at = soon(4, FIRST)
                await service.move(
                    session,
                    row,
                    starts_at=at,
                    ends_at=at + timedelta(minutes=30),
                    tenant_id=tenant_id,
                    by=by,
                )
            elif change == "cancel":
                await service.cancel(session, row, tenant_id=tenant_id, by=by)
            else:
                await service.edit(
                    session, row, tenant_id=tenant_id, by=by, sets={"phone_e164": "+919876543299"}
                )
        assert (await held(tenant_id, kiran.id)).next_call_at == alone, change
        async with tenant_session(tenant_id) as session:
            await service.cancel(
                session,
                await service.get(session, kiran.id, lock=True),
                tenant_id=tenant_id,
                by=service.Actor("person"),
            )


async def test_one_moved_before_the_dial_is_not_spoken_of(said: list[CallContext]) -> None:
    tenant_id, _, _ = await clinic()
    ravi, kiran = await _two(tenant_id)
    await due_now(tenant_id, ravi.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, kiran.id, lock=True),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1
    assert "11:05" not in (said[0].context_note or "")


async def test_the_first_cancelled_before_the_dial_leaves_the_second_its_call(
    said: list[CallContext],
) -> None:
    """FAILS IF: the call placed for one child is stood down, and the other is never reminded."""
    tenant_id, _, _ = await clinic()
    ravi, kiran = await _two(tenant_id)
    await due_now(tenant_id, ravi.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, ravi.id, lock=True),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    await appointment_tick({})
    assert (await held(tenant_id, kiran.id)).next_call_at is not None
    assert (await _ring(tenant_id, kiran.id))["dialled"] == 1
    assert "11:05" in (said[0].context_note or "")


async def test_both_late_are_one_late_call(said: list[CallContext]) -> None:
    tenant_id, _, _ = await clinic(late_on=True, late_minutes=10)
    ravi, kiran = await _two(tenant_id)
    later = await book(tenant_id, soon(clock="11:30"), name="Uma")
    async with tenant_session(tenant_id) as session:
        for row, ago in ((ravi, 12), (kiran, 7), (later, -18)):
            await session.execute(
                text(
                    "UPDATE appointments SET starts_at = now() - make_interval(mins => :m), "
                    "ends_at = now() + interval '1 hour', call_kind = 'late', state = 'coming', "
                    "next_call_at = now() + interval '5 minutes' WHERE id = :id"
                ),
                {"m": ago, "id": row.id},
            )
        await service.call_at(
            session, await service.get(session, ravi.id, lock=True), now=datetime.now(UTC)
        )
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1
    note = said[0].context_note or ""
    assert "have not come" in note and "Kiran" in note and "Uma" not in note
    await _ends(tenant_id, spoke=True)
    assert (await history(tenant_id, kiran.id))[-1] == "late_answered"
    assert (await held(tenant_id, later.id)).next_call_at is not None


# --- what they answer ----------------------------------------------------------------------------


async def test_a_yes_is_for_both() -> None:
    """FAILS IF: "yes, we are coming" leaves the second child "not asked yet"."""
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    await _ring(tenant_id, rows[0].id)
    done = await _says(tenant_id, agent_id, call_id=await _the_call(tenant_id), answer="coming")
    assert done.status == "coming" and "for all" in done.say
    await _ends(tenant_id, spoke=True)
    assert await _states(tenant_id, *rows) == ["coming", "coming"]


@pytest.mark.parametrize("which", ["Kiran", "11:05 AM", "{day} 11:05 am for Kiran", "kiran."])
async def test_one_is_cancelled_and_the_other_still_stands(which: str) -> None:
    """FAILS IF: a mother cancels one child's visit and both are cancelled, or the wrong one."""
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    await _ring(tenant_id, rows[0].id)
    call = await _the_call(tenant_id)
    asked = await _says(tenant_id, agent_id, call_id=call, answer="cancel")
    assert asked.status == "which_one"
    assert await _states(tenant_id, *rows) == ["booked", "booked"]
    named = which.format(day=f"{soon():%Y-%m-%d}")
    done = await _says(tenant_id, agent_id, call_id=call, answer="cancel", which=named)
    assert done.status == "cancelled" and "still booked" in done.say
    assert await _states(tenant_id, *rows) == ["booked", "cancelled"]
    # Said again, it is of the same one; and the other's answer is its own.
    again = await _says(tenant_id, agent_id, call_id=call, answer="cancel", confirmed="yes")
    assert again.status == "already_cancelled"
    yes = await _says(tenant_id, agent_id, call_id=call, answer="coming")
    assert yes.status == "coming"
    assert await _states(tenant_id, *rows) == ["coming", "cancelled"]
    for_the_cancelled = await _says(
        tenant_id, agent_id, call_id=call, answer="coming", which="Kiran"
    )
    assert for_the_cancelled.status == "already_cancelled"


async def test_all_are_cancelled_when_they_say_all() -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    await _ring(tenant_id, rows[0].id)
    call = await _the_call(tenant_id)
    done = await _says(tenant_id, agent_id, call_id=call, answer="cancel", which="all")
    assert done.status == "cancelled" and "2 bookings" in done.say
    assert await _states(tenant_id, *rows) == ["cancelled", "cancelled"]
    after = await _says(tenant_id, agent_id, call_id=call, answer="cancel")
    assert after.status == "already_cancelled"


async def test_a_yes_for_one_asks_about_the_other() -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    await _ring(tenant_id, rows[0].id)
    call = await _the_call(tenant_id)
    one = await _says(tenant_id, agent_id, call_id=call, answer="coming", which="Ravi")
    assert "Not answered yet" in one.say and "11:05" in one.say
    assert await _states(tenant_id, *rows) == ["coming", "booked"]
    # A name that is neither of theirs is noted for nobody.
    other = await _says(tenant_id, agent_id, call_id=call, answer="coming", which="Suresh")
    assert other.status == "which_one"
    assert await _states(tenant_id, *rows) == ["coming", "booked"]
    asks = await _says(tenant_id, agent_id, call_id=call, answer="ask", which="11:05 am")
    assert asks.status == "tell_time" and "still booked" in asks.say


async def test_both_move_together_and_keep_their_minutes(google: Calendar) -> None:
    """FAILS IF: both children are given one minute, or the desk's own two events are read as
    somebody else having the time."""
    tenant_id, agent_id, _ = await clinic(calendar=True)
    rows = await _two(tenant_id)
    google.busy = [
        {
            "start": soon(clock=FIRST).isoformat(),
            "end": (soon(clock=SECOND) + timedelta(minutes=30)).isoformat(),
        }
    ]
    await _ring(tenant_id, rows[0].id)
    call = await _the_call(tenant_id)
    wants = {"answer": "new_time", "day": f"{soon():%Y-%m-%d}", "time": "11:10 AM"}
    assert (await _says(tenant_id, agent_id, call_id=call, **wants)).status == "which_one"
    wants["which"] = "all"
    free = await _says(tenant_id, agent_id, call_id=call, **wants)
    assert free.status == "free" and "for all 2" in free.say
    done = await _says(tenant_id, agent_id, call_id=call, **wants, confirmed="yes")
    assert done.status == "moved" and "All 2 are moved" in done.say
    now = [(await held(tenant_id, row.id)).starts_at for row in rows]
    assert now == [soon(clock="11:10"), soon(clock="11:15")]


async def test_another_time_we_cannot_give_waits_for_the_owner_for_the_one_named() -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    wants = {"answer": "new_time", "day": f"{soon(3):%Y-%m-%d}", "time": "4:00 PM"}
    asked = await _says(tenant_id, agent_id, **wants, which="Kiran")
    assert asked.status == "asked" and "still booked" in asked.say
    assert await _states(tenant_id, *rows) == ["booked", "wants_time"]
    assert (await held(tenant_id, rows[1].id)).wanted_at == soon(3, "16:00")


async def test_somebody_who_rings_in_is_told_their_times_and_no_names() -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    asks = await _says(tenant_id, agent_id, answer="ask")
    assert asks.status == "tell_time" and "2 bookings" in asks.say
    assert "Ravi" not in asks.say and "Kiran" not in asks.say
    assert (await _says(tenant_id, agent_id, answer="coming")).status == "coming"
    assert await _states(tenant_id, *rows) == ["coming", "coming"]
    # A course of visits further apart is asked about.
    await book(tenant_id, soon(9))
    assert (await _says(tenant_id, agent_id, answer="coming")).status == "which_one"


async def test_a_long_course_is_told_four_at_a_time_and_cancelled_whole() -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = [await book(tenant_id, soon(day)) for day in range(2, 8)]
    asked = await _says(tenant_id, agent_id, answer="cancel")
    assert "2 later ones" in asked.say
    one = {"which": f"{soon(3):%Y-%m-%d} 4:30 PM"}
    told = await _says(tenant_id, agent_id, answer="ask", **one)
    assert "still booked" not in told.say, "the other days of a course are not read out each time"
    wants = {"answer": "new_time", "day": f"{soon(9):%Y-%m-%d}", "time": "4:00 PM"}
    apart = await _says(tenant_id, agent_id, **wants, which="all")
    assert apart.status == "which_one" and "too far apart" in apart.say
    done = await _says(tenant_id, agent_id, answer="cancel", which="all")
    assert done.status == "cancelled"
    assert set(await _states(tenant_id, *rows)) == {"cancelled"}


async def test_a_time_changed_by_the_desk_while_they_talk_is_told_first() -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    await _ring(tenant_id, rows[0].id)
    call = await _the_call(tenant_id)
    async with tenant_session(tenant_id) as session:
        at = soon(clock="11:20")
        await service.move(
            session,
            await service.get(session, rows[1].id, lock=True),
            starts_at=at,
            ends_at=at + timedelta(minutes=30),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    told = await _says(tenant_id, agent_id, call_id=call, answer="coming")
    assert told.status == "tell_time" and "just moved it" in told.say
    agreed = await _says(tenant_id, agent_id, call_id=call, answer="coming", confirmed="yes")
    assert agreed.status == "coming"
    assert await _states(tenant_id, *rows) == ["coming", "coming"]


async def test_one_marked_as_here_is_left_as_it_is() -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id)
    await _ring(tenant_id, rows[0].id)
    call = await _the_call(tenant_id)
    for row in rows:
        async with tenant_session(tenant_id) as session:
            await service.mark_arrived(
                session,
                await service.get(session, row.id, lock=True),
                arrived=True,
                tenant_id=tenant_id,
                by=service.Actor("person"),
            )
    done = await _says(tenant_id, agent_id, call_id=call, answer="cancel", which="all")
    assert done.status == "here"
    assert await _states(tenant_id, *rows) == ["arrived", "arrived"]


# --- two at one minute ---------------------------------------------------------------------------


def test_the_same_person_and_two_people() -> None:
    assert rules.two_people("Ravi", "Kiran") and rules.two_people("Mr. Ravi", "Mr. Kiran")
    assert not rules.two_people("Ravi", "ravi kumar,") and not rules.two_people("Ravi", None)


def test_a_pasted_list_keeps_two_of_one_family_at_one_minute() -> None:
    """FAILS IF: the second child of a pasted line is left out as "in the list twice"."""
    found = lists.read(
        from_text("11 am Ravi 9876543210\n11 am Kiran 9876543210\n11 am Ravi 9876543210"),
        now=datetime(2026, 12, 31, 8, tzinfo=IST),
        day=datetime(2027, 1, 2, tzinfo=IST).date(),
        person="patient",
    )
    assert [row.name for row in found.bookings] == ["Ravi", "Kiran"]
    assert [row.why for row in found.left_out] == ["twice"]


async def test_the_page_takes_two_of_one_family_at_one_minute() -> None:
    tenant_id, _, _ = await clinic()
    owner = await _owner(tenant_id)
    at = soon().isoformat()
    async with _client() as http:
        ids = {
            (
                await http.post(
                    BASE, json={"name": name, "phone": RAVI, "starts_at": at}, headers=owner
                )
            ).json()["id"]
            for name in ("Ravi", "Kiran", "Ravi")
        }
        rows = [{"name": n, "phone": RAVI, "starts_at": at} for n in ("Kiran", "Uma", "Uma")]
        listed = await http.post(f"{BASE}/list", json={"rows": rows}, headers=owner)
        day = await http.get(f"{BASE}?day={soon():%Y-%m-%d}", headers=owner)
    assert len(ids) == 2
    assert listed.json() == {"added": 1, "already_there": 2, "left_out": 0}
    assert sorted(item["name"] for item in day.json()["items"]) == ["Kiran", "Ravi", "Uma"]


async def test_google_holds_an_event_for_each_and_neither_takes_the_others(
    google: Calendar,
) -> None:
    """FAILS IF: the second child typed into Google is taken for the first's booking and renamed."""
    tenant_id, _, _ = await clinic(calendar=True)
    ravi = await book(tenant_id, soon())
    google.by_hand("typed", summary="Kiran 98765 43210", **times(soon()))
    channel = await _channel(tenant_id)
    assert (await calendar_sync.pull(tenant_id, channel)).added == 1
    uma = await book(tenant_id, soon(), name="Uma")
    for row in (ravi, uma):
        assert await calendar_sync.push(tenant_id, row.id, title="Appointment") == "written"
    await calendar_sync.pull(tenant_id, channel)
    async with tenant_session(tenant_id) as session:
        found = await session.execute(text("SELECT name, event_id FROM appointments ORDER BY name"))
        rows = {str(row[0]): str(row[1]) for row in found}
    assert set(rows) == {"Kiran", "Ravi", "Uma"} and rows["Kiran"] == "typed"
    assert len(set(rows.values())) == 3 == len(google.events)
    # One deleted there is one cancelled here.
    google.events[rows["Uma"]] |= {"status": "cancelled"}
    google.by_hand(rows["Uma"], status="cancelled")
    await calendar_sync.pull(tenant_id, channel)
    assert await _states(tenant_id, ravi, uma) == ["booked", "cancelled"]


async def test_two_at_one_minute_are_one_call_and_told_apart_by_name(
    said: list[CallContext],
) -> None:
    tenant_id, agent_id, _ = await clinic()
    rows = await _two(tenant_id, FIRST, FIRST)
    await _ring(tenant_id, rows[0].id)
    note = said[0].context_note or ""
    assert "for Ravi" in note and "for Kiran" in note
    call = await _the_call(tenant_id)
    asked = await _says(tenant_id, agent_id, call_id=call, answer="cancel", which="11:00 AM")
    assert asked.status == "which_one" and "Ravi" in asked.say and "Kiran" in asked.say
    done = await _says(tenant_id, agent_id, call_id=call, answer="cancel", which="Kiran")
    assert done.status == "cancelled" and "for Kiran" in done.say and "for Ravi" in done.say
    assert await _states(tenant_id, *rows) == ["booked", "cancelled"]


async def test_two_titles_of_a_calendar_at_one_minute_are_never_read_out(
    google: Calendar,
) -> None:
    """A title may say what the visit is for, so the caller is asked whose they mean."""
    tenant_id, agent_id, _ = await clinic(calendar=True)
    for event, title in (("a", "Priya fever"), ("b", "Rahul fever")):
        google.by_hand(event, summary=f"{title} 98765 43210", **times(soon()))
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 2
    call = uuid.uuid4()
    asked = await _says(tenant_id, agent_id, call_id=call, answer="cancel")
    assert "fever" not in asked.say and "ask whose they mean" in asked.say
    await _says(tenant_id, agent_id, call_id=call, answer="cancel", which="Rahul")
    async with tenant_session(tenant_id) as session:
        found = await session.execute(text("SELECT state FROM appointments ORDER BY name"))
        assert found.scalars().all() == ["booked", "cancelled"]


async def test_the_minutes_apart_are_an_operators_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "appointment_one_call_minutes", 0)
    tenant_id, _, _ = await clinic()
    ravi, kiran = await _two(tenant_id)
    assert ravi.next_call_at is not None
    assert kiran.next_call_at == ravi.next_call_at + timedelta(minutes=5)


async def test_another_account_reads_none_of_a_calls_bookings() -> None:
    tenant_id, _, _ = await clinic()
    ravi, _ = await _two(tenant_id)
    await _ring(tenant_id, ravi.id)
    key = calls.key_of(calls.CallRef(ravi.id, ravi.version, "reminder", 0))
    other, _, _ = await clinic()
    async with tenant_session(tenant_id) as session:
        assert len(await service.of_call(session, key)) == 2
    async with tenant_session(other) as session:
        assert await service.of_call(session, key) == []
