"""A client's own settings for its bookings and their calls, over the platform's (§1).

A column left NULL follows the console's value, so a platform change reaches every client that
never chose. `choices()` are the values the screen offers, kept in `appointment_choices.json`.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date, time, timedelta
from functools import cache
from importlib import resources
from typing import Any, Final
from uuid import UUID

import whyb_shared
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.appointments.rules import Figures
from apps.api.core.settings import get_settings
from apps.api.ingest.service import PUBLISHED_AGENT, account_calling_agent
from apps.api.tenancy.business_copy import capabilities_for
from apps.api.tenancy.closed_days import closed_on

#: The columns a client may set, which are also the names the API uses.
COLUMNS: Final = (
    "shown",
    "agent_id",
    "reminder_on",
    "reminder_minutes",
    "evening_at",
    "tries",
    "retry_minutes",
    "late_on",
    "late_minutes",
    "duration_minutes",
    "credential_id",
    "calendar_id",
    "take_new_events",
    "booked_message_on",
    "booked_message_address",
    "reminder_by",
    "reply_wait_minutes",
    "late_by",
    "after_on",
    "after_by",
    "after_days",
    "after_at",
)


@dataclass(frozen=True, slots=True)
class CalendarRef:
    credential_id: UUID
    calendar_id: str


@dataclass(frozen=True, slots=True)
class Resolved:
    """What is in force, and which of it the client chose."""

    figures: Figures
    duration_minutes: int
    #: The page is in the menu: the client's own switch, else what the business does.
    shown: bool
    #: The agent chosen, or the account's oldest that places calls; None when none can.
    agent_id: UUID | None
    calendar: CalendarRef | None
    #: Events typed into Google are brought in: the client's switch and the platform's.
    take_new_events: bool
    #: Bookings of one number no further apart than this are one call (D-1370).
    one_call: timedelta
    #: The days the business is closed besides its weekly hours, as callers are told.
    closed: frozenset[date]
    own: frozenset[str]
    #: A WhatsApp with the time goes to somebody who books, and says where to come (D-1400).
    booked_message_on: bool
    booked_message_address: bool


@cache
def choices() -> Mapping[str, tuple[Any, ...]]:
    raw = json.loads(
        resources.files(whyb_shared)
        .joinpath("appointment_choices.json")
        .read_text(encoding="utf-8")
    )
    return {key: tuple(values) for key, values in raw.items()}


async def _row(session: AsyncSession) -> dict[str, Any]:
    found = (
        (await session.execute(text(f"SELECT {', '.join(COLUMNS)} FROM appointment_settings")))
        .mappings()
        .first()
    )
    return dict(found) if found is not None else dict.fromkeys(COLUMNS)


async def resolve(session: AsyncSession, *, tenant_id: UUID) -> Resolved:
    """The tenant's own session."""
    row, platform = await _row(session), get_settings()

    def of(column: str, fallback: Any) -> Any:
        return fallback if row[column] is None else row[column]

    shown = row["shown"]
    if shown is None:
        shown = (await capabilities_for(session, tenant_id)).takes_bookings.applies is True
    calendar = (
        CalendarRef(UUID(str(row["credential_id"])), str(row["calendar_id"]))
        if row["credential_id"] is not None
        else await _booking_calendar(session)
    )
    return Resolved(
        figures=Figures(
            reminder_on=of("reminder_on", platform.appointment_reminder_on),
            reminder_minutes=of("reminder_minutes", platform.appointment_reminder_minutes),
            evening_at=of("evening_at", time(platform.appointment_evening_hour)),
            tries=of("tries", platform.appointment_tries),
            retry_minutes=of("retry_minutes", platform.appointment_retry_minutes),
            late_on=of("late_on", platform.appointment_late_on),
            late_minutes=of("late_minutes", platform.appointment_late_minutes),
            after_talk_minutes=platform.appointment_after_talk_minutes,
            least_notice_percent=platform.appointment_least_notice_percent,
            late_lasts_minutes=platform.appointment_late_lasts_minutes,
            reminder_by=of("reminder_by", platform.appointment_reminder_by),
            reply_wait_minutes=of("reply_wait_minutes", platform.appointment_reply_wait_minutes),
            late_by=of("late_by", platform.appointment_late_by),
            after_on=of("after_on", platform.appointment_after_on),
            after_by=of("after_by", platform.appointment_after_by),
            after_days=of("after_days", platform.appointment_after_days),
            after_at=of("after_at", time(platform.appointment_after_hour)),
        ),
        duration_minutes=of("duration_minutes", platform.appointment_duration_minutes),
        shown=bool(shown),
        agent_id=await _agent(session, row["agent_id"]),
        calendar=calendar,
        take_new_events=platform.appointment_calendar_new_events
        and row["take_new_events"] is not False,
        one_call=timedelta(minutes=platform.appointment_one_call_minutes),
        closed=await closed_on(session) if shown else frozenset(),
        own=frozenset(column for column in COLUMNS if row[column] is not None),
        booked_message_on=of("booked_message_on", platform.appointment_booked_message_on),
        booked_message_address=of(
            "booked_message_address", platform.appointment_booked_message_address
        ),
    )


async def _booking_calendar(session: AsyncSession) -> CalendarRef | None:
    """The calendar the agents book in, for a client that has not named one: connecting it is
    already saying where bookings go."""
    found = (
        await session.execute(
            text(
                "SELECT credential_id, coalesce(config->>'calendar_id', 'primary') "
                "FROM action_tools WHERE kind = 'calendar' AND credential_id IS NOT NULL "
                "AND config->>'operation' = 'book' ORDER BY enabled DESC, created_at, id LIMIT 1"
            )
        )
    ).first()
    return None if found is None else CalendarRef(UUID(str(found[0])), str(found[1]))


async def _agent(session: AsyncSession, chosen: UUID | None) -> UUID | None:
    """The one chosen while it can still call, else the account's own calling agent."""
    if chosen is not None:
        found = await session.scalar(
            text(
                f"SELECT id FROM agents WHERE id = :id AND {PUBLISHED_AGENT} "
                "AND direction <> 'inbound'"
            ),
            {"id": chosen},
        )
        if found is not None:
            return UUID(str(found))
    return await account_calling_agent(session)


async def save(session: AsyncSession, *, tenant_id: UUID, changes: Mapping[str, Any]) -> None:
    """Set the named columns; a NULL follows the platform again."""
    named = [column for column in COLUMNS if column in changes]
    if not named:
        return
    await session.execute(
        text(
            f"INSERT INTO appointment_settings (tenant_id, {', '.join(named)}) "
            f"VALUES (:tenant_id, {', '.join(f':{c}' for c in named)}) "
            "ON CONFLICT (tenant_id) DO UPDATE SET "
            + ", ".join(f"{c} = EXCLUDED.{c}" for c in named)
            + ", updated_at = now()"
        ),
        {"tenant_id": tenant_id, **{c: changes[c] for c in named}},
    )


async def take_up_calendar(session: AsyncSession, *, tenant_id: UUID, credential_id: UUID) -> None:
    """A Google account connected again keeps the bookings the one before it kept: disconnecting
    took the choice of calendar with it. Only for bookings no calendar keeps now."""
    if await _booking_calendar(session) is not None or (await _row(session))["credential_id"]:
        return
    calendar_id = await session.scalar(
        text(
            "SELECT calendar_id FROM appointments WHERE credential_id IS NULL "
            "AND calendar_id IS NOT NULL AND starts_at > now() - interval '30 days' "
            "ORDER BY updated_at DESC, id LIMIT 1"
        )
    )
    if calendar_id is not None:
        await save(
            session,
            tenant_id=tenant_id,
            changes={"credential_id": credential_id, "calendar_id": str(calendar_id)},
        )


__all__ = ["COLUMNS", "CalendarRef", "Resolved", "choices", "resolve", "save", "take_up_calendar"]
