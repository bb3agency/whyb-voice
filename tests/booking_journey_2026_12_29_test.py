"""A booking walked from the call that makes it to the call that reminds of it."""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.appointments import routes as appointment_routes
from apps.api.appointments import service
from apps.api.callbacks import service as callbacks
from apps.api.copilot.appointment_actions import APPOINTMENTS_LIST
from apps.api.copilot.tools import ToolContext
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from apps.api.engine.in_call_actions import CALL_ID_HEADER, SECRET_HEADER
from apps.api.ingest.service import normalize_phone
from apps.workers.appointments import appointment_tick, bookings_catch_up
from apps.workers.callbacks import CANCELLED_BY_CALLER_REASON, dispatch_due_callbacks
from sqlalchemy import text
from tests.appointments_calls_test import PERSON, _ring, _says
from tests.appointments_routes_test import BASE
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    due_now,
    google,
    held,
    soon,
)
from tests.bookings_on_a_call_test import _agent_books
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.closed_days_test import _put
from tests.lead_columns_test import _client
from tests.own_call_loop_test import SECRET, Place, carrier, loop, place, rings
from whyb_shared.engine import CallContext

__all__ = ["_daytime", "carrier", "google", "loop", "place"]

LAKSHMI = "+919876543211"


async def _dials(monkeypatch: pytest.MonkeyPatch, tenant_id: UUID, booking: UUID) -> CallContext:
    seen: list[CallContext] = []
    engine = get_engine()
    original = engine.start_outbound_call

    async def spy(ref: str, to: str, ctx: CallContext) -> str:
        seen.append(ctx)
        return await original(ref, to, ctx)

    monkeypatch.setattr(engine, "start_outbound_call", spy)
    assert (await _ring(tenant_id, booking))["dialled"] == 1
    return seen[0]


async def test_nobody_is_booked_on_a_day_callers_are_told_the_business_is_shut(
    google: Calendar,
) -> None:
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None
    row = await book(tenant_id, soon(), phone=LAKSHMI)
    owner = await _owner(tenant_id)
    shut, open_again = soon(5, "11:00"), soon(6, "11:00")
    await _put(owner, holidays=[f"{shut:%Y-%m-%d}"], tell_callers_closed=True)

    assert await _agent_books(tenant_id, account, agent_id, shut) == "outside_hours"
    wants: dict[str, Any] = {"answer": "new_time", "time": "11:00 am", "confirmed": "yes"}
    said = await _says(tenant_id, agent_id, LAKSHMI, **wants, day=f"{shut:%Y-%m-%d}")
    assert said.status == "taken"
    assert (await held(tenant_id, row.id)).starts_at == soon()

    assert await _agent_books(tenant_id, account, agent_id, open_again) == "booked"
    # Only the outgoing calls stop on a day the business has not said it is shut.
    await _put(owner, holidays=[f"{shut:%Y-%m-%d}"], tell_callers_closed=False)
    assert await _agent_books(tenant_id, account, agent_id, shut) == "booked"


async def test_a_caller_whose_number_is_hidden_is_told_of_nobodys_booking(
    place: Place, loop: httpx.AsyncClient
) -> None:
    """A forwarded call shows the shop's own number, and the desk books walk-ins under it."""
    shop = normalize_phone("9876500011")
    assert shop is not None
    row = await book(place.tenant, soon(), phone=shop)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO forwarded_lines (id, tenant_id, e164, line_kind, carrier, mode, "
                "ring_seconds, attested_at) VALUES (gen_random_uuid(), :t, :e, 'mobile', "
                "'airtel', 'conditional', 20, now())"
            ),
            {"t": place.tenant, "e": shop},
        )
    opened = await rings(loop, place.e164, caller=shop)
    answer = await loop.post(
        "/v1/worker/engine-actions/pipecat/booking",
        params={"agent": place.ref},
        json={"answer": "cancel"},
        headers={SECRET_HEADER: SECRET, CALL_ID_HEADER: opened["engine_call_id"]},
    )
    assert answer.json()["status"] == "caller_not_matched"
    assert (await held(place.tenant, row.id)).state == "booked"


async def test_a_number_put_right_is_the_right_persons_booking(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Typed with somebody else's number first: that person's record keeps nothing of it."""
    tenant_id, _, _ = await clinic()
    other = await book(tenant_id, soon(), phone=LAKSHMI, name="Lakshmi")
    row = await book(tenant_id, soon(clock="17:30"), phone=LAKSHMI, name="Ravi")
    assert row.lead_id == other.lead_id
    async with tenant_session(tenant_id) as session:
        await service.edit(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
            sets={"phone_e164": RAVI},
        )
        whose = await session.scalar(
            text(
                "SELECT l.phone_e164 FROM appointments a JOIN leads l ON l.id = a.lead_id "
                "WHERE a.id = :id"
            ),
            {"id": row.id},
        )
    assert whose == RAVI


async def test_the_agent_asks_for_the_person_the_booking_is_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """One phone in a family: the record says Lakshmi, and this booking is Ravi's."""
    tenant_id, _, _ = await clinic()
    await book(tenant_id, soon(3), phone=LAKSHMI, name="Lakshmi")
    row = await book(tenant_id, soon(), phone=LAKSHMI, name="Ravi")
    context = await _dials(monkeypatch, tenant_id, row.id)
    assert context.lead_name == "Ravi"


async def test_bookings_made_before_an_agent_could_call_are_reminded_once_one_can() -> None:
    tenant_id, agent_id, _ = await clinic()

    async def can_call(can: bool) -> None:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE agents SET direction = :way WHERE id = :id"),
                {"way": "outbound" if can else "inbound", "id": agent_id},
            )

    await can_call(False)
    row = await book(tenant_id, soon())
    assert (row.no_call_reason, row.next_call_at) == ("no_agent", None)
    await bookings_catch_up({})
    assert (await held(tenant_id, row.id)).no_call_reason == "no_agent"
    await can_call(True)
    await bookings_catch_up({})
    after = await held(tenant_id, row.id)
    assert (after.no_call_reason, after.next_call_at) == (None, soon() - timedelta(minutes=120))

    # The agent is gone again: the page says so now, and not two hours before the booking.
    await can_call(False)
    await bookings_catch_up({})
    gone = await held(tenant_id, row.id)
    assert (gone.no_call_reason, gone.next_call_at, gone.call_kind) == ("no_agent", None, None)
    await can_call(True)
    await bookings_catch_up({})
    assert (await held(tenant_id, row.id)).next_call_at == after.next_call_at


async def test_bookings_kept_while_the_page_was_off_are_reminded_once_it_is_on() -> None:
    """The page follows what the business is judged to do, which no save of its settings tells."""
    tenant_id, _, _ = await clinic(shown=None)
    row = await book(tenant_id, soon())
    assert (row.no_call_reason, row.next_call_at) == ("off", None)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE appointment_settings SET shown = true"))
    await bookings_catch_up({})
    after = await held(tenant_id, row.id)
    assert (after.no_call_reason, after.call_kind) == (None, "reminder")


async def test_somebody_who_said_not_to_ring_back_is_not_planned_again() -> None:
    """Their reminder was waiting for a line when they rang in themselves."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        cancelled = await callbacks.cancel_for_phones(
            session, phones=[RAVI], reason=CANCELLED_BY_CALLER_REASON
        )
    assert cancelled == 1
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.next_call_at, after.call_booked_at, after.state) == (None, None, "booked")
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0


async def test_nobody_is_said_to_be_rung_within_a_minute_at_night(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await clinic()
    row, owner = await book(tenant_id, soon()), await _owner(tenant_id)
    monkeypatch.setattr(appointment_routes, "within_window", lambda _at: False)
    async with _client() as http:
        ring = await http.post(f"{BASE}/{row.id}/call-now", headers=owner)
    assert ring.status_code == 409
    assert "between 9 am and 9 pm" in ring.json()["detail"]
    assert "Reload" not in ring.json()["remediation"], "nothing has changed since they opened it"
    assert (await held(tenant_id, row.id)).next_call_at == row.next_call_at


async def test_a_day_or_time_we_cannot_read_is_asked_for_again_and_never_guessed() -> None:
    """The owner takes what is noted with one press, so "Friday at 5" must not become the
    booking's own day at 5."""
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    asked: tuple[dict[str, Any], ...] = (
        {"day": "Friday", "time": "5 pm"},
        {"day": "tomorrow", "time": "evening"},
    )
    for args in asked:
        told = await _says(tenant_id, agent_id, answer="new_time", **args)
        assert told.status == "unreadable_time" and "YYYY-MM-DD" in told.say
        assert (await held(tenant_id, row.id)).state == "booked"
    told = await _says(tenant_id, agent_id, answer="new_time", day=f"{soon(3):%Y-%m-%d}")
    assert told.status == "asked"
    assert (await held(tenant_id, row.id)).wanted_at == soon(3)


async def test_pip_counts_who_is_booked_and_not_who_cancelled() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await book(tenant_id, soon(clock="17:30"), phone=LAKSHMI, name="Lakshmi")
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )
        told = await APPOINTMENTS_LIST.run(
            session,
            ToolContext(tenant_id=tenant_id, role="client_owner"),
            {"day": f"{soon():%Y-%m-%d}"},
        )
    assert "1 booked" in told and "1 cancelled" in told
