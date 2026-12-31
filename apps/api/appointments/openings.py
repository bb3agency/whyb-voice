"""Is a time free in the client's calendar, inside the hours it takes bookings?

The booking action already answers this on a call (`actions/execution._run_calendar`); this asks
the same questions of the calendar the client's bookings are kept in, for a booking being moved.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Final
from uuid import UUID

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import execution
from apps.api.actions.credentials import CredentialUnusableError, resolve_credential
from apps.api.actions.schema import CalendarConfig
from apps.api.appointments.settings import CalendarRef
from apps.api.integrations.egress_guard import EgressRefusedError, egress_client
from apps.api.tenancy.closed_days import closed_on

#: How long the question may take while somebody waits on the phone: with the wait for another
#: booking of the same calendar (`in_call.TURN_WAIT_S`), an in-call action's six seconds.
BUDGET_S: Final = 4.5


@dataclass(frozen=True, slots=True)
class Openings:
    free: bool
    #: Other times that day, soonest after the one asked for first.
    offers: tuple[datetime, ...]


async def _hours(session: AsyncSession, calendar: CalendarRef, lasts: timedelta) -> CalendarConfig:
    """The booking hours of the action that books in this calendar, else the business's own week."""
    raw = await session.scalar(
        text(
            "SELECT config FROM action_tools WHERE kind = 'calendar' AND credential_id = :cred "
            "AND config->>'operation' = 'book' "
            "AND coalesce(config->>'calendar_id', 'primary') = :cal "
            "ORDER BY enabled DESC, id LIMIT 1"
        ),
        {"cred": calendar.credential_id, "cal": calendar.calendar_id},
    )
    week = await execution.opening_hours(session)
    if isinstance(raw, dict):
        return execution.inside_the_sittings(CalendarConfig.model_validate(raw), week)
    config = CalendarConfig(
        operation="book",
        calendar_id=calendar.calendar_id,
        start_param="start",
        duration_min=int(lasts.total_seconds() // 60),
    )
    return execution.within_the_week(config, week)


async def look(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    calendar: CalendarRef,
    starts_at: datetime,
    lasts: timedelta,
    own: Collection[tuple[datetime, datetime]] = (),
    own_ids: Collection[UUID] = (),
) -> Openings | None:
    """None when the calendar could not say. `own` and `own_ids`: the slots of the bookings
    being moved, which are busy with themselves."""
    config, closed = await _hours(session, calendar, lasts), await closed_on(session)
    try:
        cred = await resolve_credential(
            session, tenant_id=tenant_id, credential_id=calendar.credential_id
        )
    except CredentialUnusableError:
        return None
    if cred is None:
        return None
    day_ends = starts_at + timedelta(days=1)
    kept = await execution.kept_here(
        session,
        credential_id=calendar.credential_id,
        calendar_id=calendar.calendar_id,
        start_at=starts_at,
        end_at=day_ends,
        but=own_ids,
    )
    try:
        async with (
            asyncio.timeout(BUDGET_S),
            egress_client(timeout=BUDGET_S, follow_redirects=False) as client,
        ):
            token = await execution.access_token_for(
                cred, credential_id=calendar.credential_id, client=client
            )
            if token is None:
                return None
            busy = await execution.read_busy(
                config, client=client, token=token, start_at=starts_at, end_at=day_ends
            )
    except (TimeoutError, httpx.HTTPError, EgressRefusedError):
        return None
    if isinstance(busy, execution.ExecutionResult):
        return None
    taken = [block for block in busy if block not in own] + kept
    slots = execution.free_slots(
        window_start=starts_at,
        window_end=day_ends,
        minutes=int(lasts.total_seconds() // 60),
        busy=taken,
        allowed=lambda start, end: execution.takes_booking(config, closed, start, end),
    )
    free = bool(slots) and slots[0] == starts_at
    return Openings(free=free, offers=tuple(s for s in slots if s != starts_at))


__all__ = ["Openings", "look"]
