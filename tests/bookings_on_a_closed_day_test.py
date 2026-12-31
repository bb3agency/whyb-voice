"""A holiday added late: nobody is reminded to come to a shut door, and the owner says what becomes
of each booking (D-1370)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import service
from apps.api.crm import attention
from apps.api.db.session import tenant_session
from apps.api.ingest import lead_policy
from apps.api.tenancy import closed_days
from apps.workers.appointments import appointment_tick, bookings_catch_up
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.appointments_calls_test import _ring
from tests.appointments_routes_test import BASE
from tests.appointments_support import book, clinic, due_now, held, history, soon
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.lead_columns_test import _client

__all__ = ["_daytime"]

ASHA = "+919876543211"


async def _closed_on(tenant_id: UUID, *days: date, tell: bool = True) -> None:
    async with tenant_session(tenant_id) as session:
        plan = await lead_policy.load_plan(session)
        await lead_policy.save_and_apply(
            session,
            tenant_id=tenant_id,
            plan=lead_policy.replace(plan, holidays=days),
            user_id=None,
            tell_callers=tell,
        )


async def _asked_of_the_owner(tenant_id: UUID) -> list[attention.AttentionItem]:
    async with tenant_session(tenant_id) as session:
        return (await attention.bookings_waiting(session)).items


async def test_those_booked_that_day_are_held_and_the_owner_is_told(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a doctor closes for a festival and our agent goes on ringing people to come."""
    tenant_id, _, _ = await clinic()
    first, coming = await book(tenant_id, soon()), await book(tenant_id, soon(), phone=ASHA)
    other = await book(tenant_id, soon(3), phone=ASHA)
    async with tenant_session(tenant_id) as session:
        await service.said_coming(session, coming, tenant_id=tenant_id, by=service.Actor("caller"))
    assert await _asked_of_the_owner(tenant_id) == []
    day = soon().date()
    await _closed_on(tenant_id, day)

    for row in (first, coming):
        now = await held(tenant_id, row.id)
        assert (now.next_call_at, now.no_call_reason) == (None, "closed_day")
    assert (await held(tenant_id, coming.id)).state == "coming"
    assert (await held(tenant_id, other.id)).next_call_at is not None
    (item,) = await _asked_of_the_owner(tenant_id)
    assert item.title == "2 people are booked on a day you are closed"
    assert item.href == f"/appointments?day={day.isoformat()}"
    assert datetime.now(UTC) - item.occurred_at < timedelta(minutes=1)

    owner = await _owner(tenant_id)
    async with _client() as http:
        page = (await http.get(f"{BASE}?day={day}", headers=owner)).json()
        strip = (await http.get(f"{BASE}/days?from={day}&days=1", headers=owner)).json()
        ahead = await http.get(
            f"{BASE}/next-call", params={"starts_at": soon().isoformat()}, headers=owner
        )
    assert page["counts"]["needs_you"] == strip["days"][0]["needs_you"] == 2
    assert all(one["needs_you"] for one in page["items"])
    assert ahead.json()["reason"] == "closed_day"
    # Nothing a minute later, nor ten, changes that.
    await bookings_catch_up({})
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0


@pytest.mark.parametrize("answer", ["keep", "move", "cancel", "open"])
async def test_it_is_held_until_somebody_answers(answer: str) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await _closed_on(tenant_id, soon().date())
    owner, url = await _owner(tenant_id), f"{BASE}/{row.id}"
    async with _client() as http:
        if answer == "keep":
            done = await http.post(f"{url}/keep", headers=owner)
            again = await http.post(f"{url}/keep", headers=owner)
            assert (done.status_code, again.status_code) == (200, 409)
            assert not done.json()["needs_you"]
        elif answer == "move":
            seen = (await http.get(url, headers=owner)).json()["updated_at"]
            body: dict[str, Any] = {
                "expected_updated_at": seen,
                "starts_at": soon(4).isoformat(),
            }
            assert (await http.patch(url, json=body, headers=owner)).status_code == 200
        elif answer == "cancel":
            assert (await http.post(f"{url}/cancel", headers=owner)).status_code == 200
        else:
            await _closed_on(tenant_id)
    now = await held(tenant_id, row.id)
    assert await _asked_of_the_owner(tenant_id) == []
    assert (now.next_call_at is None) == (answer == "cancel")
    if answer == "keep":
        # What was kept stays so through every look, and is asked again on another closed day.
        await _closed_on(tenant_id, soon().date(), soon(5).date())
        await bookings_catch_up({})
        assert (await held(tenant_id, row.id)).next_call_at is not None
        assert (await history(tenant_id, row.id)) == ["booked", "closed_day", "kept"]
        async with tenant_session(tenant_id) as session:
            await service.move(
                session,
                await service.get(session, row.id, lock=True),
                starts_at=soon(5),
                ends_at=soon(5) + timedelta(minutes=30),
                tenant_id=tenant_id,
                by=service.Actor("person"),
            )
        assert len(await _asked_of_the_owner(tenant_id)) == 1


async def test_a_call_already_on_its_way_is_stood_down() -> None:
    tenant_id, _, _ = await clinic()
    waiting, due = await book(tenant_id, soon()), await book(tenant_id, soon(), phone=ASHA)
    await due_now(tenant_id, waiting.id)
    await appointment_tick({})
    await _closed_on(tenant_id, soon().date())
    # Closed among the business's details, which nobody tells the bookings of at once.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET next_call_at = now(), call_kind = 'reminder', "
                "no_call_reason = NULL WHERE id = :id"
            ),
            {"id": due.id},
        )
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    await appointment_tick({})
    for row in (waiting, due):
        now = await held(tenant_id, row.id)
        assert (now.no_call_reason, now.call_booked_at) == ("closed_day", None)


async def test_a_change_among_the_business_details_is_followed() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await _closed_on(tenant_id, soon().date())
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE business_profiles SET facts = '[]'"))
        assert not await closed_days.closed_on(session)
    await bookings_catch_up({})
    assert (await held(tenant_id, row.id)).next_call_at is not None


async def test_a_holiday_the_business_is_open_on_changes_nothing() -> None:
    """A temple calls nobody on a festival and is open: callers are not told that it is shut."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await _closed_on(tenant_id, soon().date(), tell=False)
    assert (await held(tenant_id, row.id)).next_call_at == row.next_call_at
    assert await _asked_of_the_owner(tenant_id) == []


async def test_call_now_is_somebody_s_own_word() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await _closed_on(tenant_id, soon().date())
    async with tenant_session(tenant_id) as session:
        await service.call_at(
            session, await service.get(session, row.id, lock=True), now=datetime.now(UTC)
        )
    assert (await _ring(tenant_id, row.id))["dialled"] == 1


async def test_one_person_is_named_and_a_page_that_is_off_asks_nothing() -> None:
    tenant_id, _, _ = await clinic()
    await book(tenant_id, soon())
    await _closed_on(tenant_id, soon().date())
    (item,) = await _asked_of_the_owner(tenant_id)
    assert item.title == "Ravi is booked on a day you are closed"
    async with _client() as http:
        off = await http.put(
            f"{BASE}/settings", json={"shown": False}, headers=await _owner(tenant_id)
        )
    assert off.status_code == 200
    assert await _asked_of_the_owner(tenant_id) == []
