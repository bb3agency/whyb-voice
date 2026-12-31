"""Whom a booking calls, and what Call now says."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.appointments import rules, service
from apps.api.db.session import tenant_session
from tests.appointments_calls_test import PERSON
from tests.appointments_routes_test import BASE
from tests.appointments_support import RAVI, book, clinic, google, held, soon
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.lead_columns_test import _client

__all__ = ["_daytime", "google"]


async def _booked_on_a_call(tenant_id: UUID, agent_id: UUID, starts_at: datetime) -> service.Row:
    async with tenant_session(tenant_id) as session:
        row, _ = await service.create(
            session,
            service.New(
                name="Ravi",
                phone_e164=RAVI,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(minutes=30),
                source="call",
                agent_id=agent_id,
            ),
            tenant_id=tenant_id,
            by=service.Actor("agent", call_id=uuid4()),
        )
    return row


async def test_somebody_who_has_just_booked_on_the_phone_is_not_rung_a_minute_later(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(rules, "within_window", lambda _: True)
    tenant_id, agent_id, _ = await clinic(reminder_minutes=120)
    near = await _booked_on_a_call(tenant_id, agent_id, datetime.now(UTC) + timedelta(minutes=90))
    assert (near.next_call_at, near.no_call_reason) == (None, "just_told")
    async with tenant_session(tenant_id) as session:
        await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
    assert (await held(tenant_id, near.id)).next_call_at is None, "nor after a change of settings"

    later = await _booked_on_a_call(tenant_id, agent_id, datetime.now(UTC) + timedelta(hours=6))
    assert later.next_call_at == later.starts_at - timedelta(hours=2)
    typed = await book(tenant_id, datetime.now(UTC) + timedelta(minutes=95))
    assert typed.next_call_at is not None, "one the desk typed is still told"


async def test_call_now_says_what_stops_the_account_s_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    owner = await _owner(tenant_id)

    async def broke(*_: Any, **__: Any) -> bool:
        return True

    monkeypatch.setattr("apps.api.compliance.service.credits_exhausted", broke)
    async with _client() as client:
        answer = await client.post(f"{BASE}/{row.id}/call-now", headers=owner)
    assert answer.status_code == 409, answer.text
    assert answer.json()["type"].endswith("/appointment_calls_stopped")
    assert not (await held(tenant_id, row.id)).call_by_person


async def test_an_arrival_taken_back_leaves_a_cancelled_booking_cancelled() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        now = await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )
        for arrived in (True, False):
            now = await service.mark_arrived(
                session, now, arrived=arrived, tenant_id=tenant_id, by=PERSON
            )
    assert (now.state, now.next_call_at) == ("cancelled", None)
