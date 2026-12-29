"""A clinic's week, followed across the parts: what one of them does, every other one says."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.appointments import calendar_sync, service
from apps.api.crm import attention
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.appointments_calendar_test import PERSON, _channel, _in_google, _move, _push
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    google,
    held,
    soon,
)
from tests.callback_dispatch_test import _daytime

__all__ = ["_daytime", "google"]

LAKSHMI = "+919876543211"


async def _written_again_and_not_told(
    tenant_id: UUID, google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> service.Row:
    """Deleted in Google, moved here since, and written there again with the answer lost."""
    row, event_id = await _in_google(tenant_id, google)
    google.by_hand(event_id, status="cancelled")
    await _move(tenant_id, row.id, soon(3))
    answer = google._insert

    def lost(sent: dict[str, Any]) -> httpx.Response:
        answer(sent)
        raise httpx.ReadTimeout("no answer")

    with monkeypatch.context() as patch:
        patch.setattr(google, "_insert", lost)
        with pytest.raises(calendar_sync.CalendarUnavailableError):
            await _push(tenant_id, row.id)
    return await held(tenant_id, row.id)


def _standing(google: Calendar) -> list[datetime]:
    return [
        datetime.fromisoformat(event["start"]["dateTime"])
        for event in google.events.values()
        if event["status"] != "cancelled"
    ]


async def test_one_written_again_and_then_changed_stands_once_in_the_calendar(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the calendar keeps the event whose answer was lost beside the later one, and its
    next read books, and rings, the same person twice."""
    tenant_id, _, _ = await clinic(calendar=True)
    row = await _written_again_and_not_told(tenant_id, google, monkeypatch)
    await _move(tenant_id, row.id, soon(4))
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 0
    assert await _push(tenant_id, row.id) == "written"
    assert _standing(google) == [soon(4)]
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 0
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM appointments")) == 1


async def test_one_written_again_and_then_cancelled_leaves_the_calendar(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await _written_again_and_not_told(tenant_id, google, monkeypatch)
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )
    assert await _push(tenant_id, row.id) == "deleted"
    assert _standing(google) == []
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("cancelled", None)


async def test_one_deleted_there_twice_is_written_a_third_time(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    for day in (3, 4):
        google.by_hand(event_id, status="cancelled")
        await _move(tenant_id, row.id, soon(day))
        assert await _push(tenant_id, row.id) == "written"
        event_id = str((await held(tenant_id, row.id)).event_id)
        assert _standing(google) == [soon(day)]
    assert len(google.events) == 3


async def _put_right(tenant_id: UUID, row_id: UUID, phone: str) -> None:
    async with tenant_session(tenant_id) as session:
        await service.edit(
            session,
            await service.get(session, row_id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
            sets={"phone_e164": phone},
        )


async def test_a_wrong_number_put_right_leaves_nobody_else_as_booked() -> None:
    """FAILS IF: the person whose number was typed by mistake stays at the booked stage, and the
    owner is told to follow them up."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon(), phone=LAKSHMI)
    other = row.lead_id
    await _put_right(tenant_id, row.id, RAVI)
    async with tenant_session(tenant_id) as session:
        stages = dict(
            (await session.execute(text("SELECT phone_e164, status FROM leads"))).tuples().all()
        )
        waiting = await attention.hot_leads(session)
    assert stages == {LAKSHMI: "new", RAVI: "hot"}
    assert waiting.items == []

    # Somebody with a booking of their own keeps the stage it gave them.
    await book(tenant_id, soon(3), phone=LAKSHMI, name="Lakshmi")
    twice = await book(tenant_id, soon(4), phone=LAKSHMI)
    assert twice.lead_id == other
    await _put_right(tenant_id, twice.id, RAVI)
    async with tenant_session(tenant_id) as session:
        stage = await session.scalar(text("SELECT status FROM leads WHERE id = :i"), {"i": other})
    assert stage == "hot"
