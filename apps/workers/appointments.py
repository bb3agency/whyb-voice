"""Appointments' workers (D-1332, D-1333): the minute tick, the calendar's writes and reads.

* `appointment_tick` (every minute): one scan finds the accounts with a call to book or to read
  back (`appointment_scan`); each is handled in its own tenant session.
* `push_appointment`: one booking to Google, from the outbox.
* `pull_calendar`: one calendar read, queued by Google's notice or by the timer.
* `bookings_catch_up`: plans the calls of bookings made while nobody could place them, and all of
  them again after one of the console's master switches changed (D-1403).
* `calendar_tick`: keeps each connected calendar's channel alive, and reads those not read for
  `appointment_calendar_poll_minutes`, because some of Google's notices are lost.

Ids only in every log line (hard rule 6).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final, cast
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared.backoff import ladder_delay_s

from apps.api.appointments import calendar_sync, calls, service
from apps.api.appointments import settings as own
from apps.api.appointments.agents import agents_follow
from apps.api.campaigns.engine_numbers import live_tenants
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_id_for, job_try
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session
from apps.api.reliability.service import enqueue_outbox
from apps.api.tenancy.members import account_is_open
from apps.api.tenancy.own_words import capitalised, words_for
from apps.workers.booking_messages import close_lost_messages
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

PUSH_JOB: Final = "push_appointment"
PULL_JOB: Final = "pull_calendar"
#: One tick ends well inside the next one's minute.
TICK_BUDGET: Final = timedelta(seconds=45)
#: The second of every minute the call tick fires: after the Follow-ups' and before the next
#: call-back tick, so a call due now is dialled in the same minute.
TICK_SECOND: Final = 5
#: How often the calendars are looked over; each is read only when its own turn has come.
CALENDAR_TICK_MINUTES: Final = 5
CALENDAR_TICK_SECOND: Final = 40
#: How often bookings nobody could be called about are looked at again.
CATCH_UP_MINUTES: Final = 10
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (30.0, 180.0)
#: At most this many of one account's unsent bookings are sent again in one look.
SENT_AGAIN_AT_ONCE: Final = 50
#: The master switches each account's bookings were last planned under.
FOLLOWED_KEY: Final = "bookings:switches_followed"

assert PUSH_JOB == service.PUSH_JOB and PULL_JOB == calendar_sync.PULL_JOB


async def appointment_tick(ctx: dict[str, Any]) -> str:
    del ctx
    async with admin_session() as directory:
        tenants = (
            (await directory.execute(text("SELECT scanned_tenant_id FROM appointment_scan()")))
            .scalars()
            .all()
        )
    booked = settled = failed = 0
    async for tenant in resumed_walk("appointment_tick", tenants, WalkBudget(TICK_BUDGET), key=str):
        tenant_id, now = UUID(str(tenant)), datetime.now(UTC)
        try:
            async with tenant_session(tenant_id) as session:
                if not await account_is_open(session, tenant_id):
                    continue
                settled += await calls.settle(session, tenant_id=tenant_id, now=now)
                booked += await calls.book_due(session, tenant_id=tenant_id, now=now)
        except Exception as exc:
            failed += 1
            log.warning(
                "appointment_tick_tenant_failed",
                extra={"tenant_id": str(tenant), "error": type(exc).__name__},
            )
    log.info(
        "appointment_tick",
        extra={"tenants": len(tenants), "booked": booked, "settled": settled, "failed": failed},
    )
    return f"booked={booked} settled={settled} failed={failed}"


def _switches() -> str:
    """Those a plan hangs on. Whether events typed into Google are brought in is no plan's."""
    now = own.offered_now()
    return "".join(str(int(on)) for on in (now.page, now.booked, now.reminder, now.late, now.after))


async def _switches_changed(tenant_id: UUID) -> bool:
    """Whether the console's switches of bookings stand otherwise than when this account's calls
    were last planned by them. Told by the switches and not by the save: each process hears of a
    save at its own time, and a plan made on what this one knew before is made again. With nothing
    kept, only a switch that is off is a change: they all start on."""
    now = _switches()
    try:
        held = await cast("Any", get_redis().hget(FOLLOWED_KEY, str(tenant_id)))
    except Exception as exc:
        # No call goes out on an old plan meanwhile: each is asked about again before it is dialled.
        log.warning("bookings_switches_unread", extra={"error": type(exc).__name__})
        return False
    return "0" in now if held is None else held != now


async def _switches_followed(tenant_id: UUID, under: str) -> None:
    """Kept once the new plans are committed. Then the agents: what they may answer about a booking,
    and whether they ask about WhatsApp, goes with the switches. The drift sweep repairs any that
    could not be told."""
    await cast("Any", get_redis().hset(FOLLOWED_KEY, str(tenant_id), under))
    async with tenant_session(tenant_id) as session:
        await agents_follow(session)


async def bookings_catch_up(ctx: dict[str, Any]) -> str:
    """Bookings made before the account had an agent that calls, or while its page was off, are
    planned once that has changed, and those planned for an agent that is gone say so: an agent put
    live, switched off or deleted, a business judged to take bookings or a console value says so to
    nobody else. So are those on a day the business came to be closed on, or open on, where that was
    changed among the business's details."""
    del ctx
    planned = unplanned = moved = lost = failed = 0
    tenants = await live_tenants()
    async for tenant_id in resumed_walk("bookings_catch_up", tenants, WalkBudget(TICK_BUDGET)):
        try:
            under, follow = _switches(), await _switches_changed(tenant_id)
            async with tenant_session(tenant_id) as session:
                if is_open := await account_is_open(session, tenant_id):
                    now = datetime.now(UTC)
                    if follow:
                        await service.follow_switches(session, tenant_id=tenant_id, now=now)
                    planned += await service.replan_stopped(session, tenant_id=tenant_id, now=now)
                    unplanned += await service.unplan_without_agent(
                        session, tenant_id=tenant_id, now=now
                    )
                    moved += await service.follow_closed_days(session, tenant_id=tenant_id, now=now)
                    lost += await close_lost_messages(session, tenant_id=tenant_id, now=now)
            if is_open and follow:
                await _switches_followed(tenant_id, under)
        except Exception as exc:
            failed += 1
            log.warning(
                "bookings_catch_up_tenant_failed",
                extra={"tenant_id": str(tenant_id), "error": type(exc).__name__},
            )
    return (
        f"planned={planned} unplanned={unplanned} closed_days={moved} messages={lost} "
        f"failed={failed}"
    )


async def push_appointment(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        title = capitalised((await words_for(session, tenant_id)).booking)
    attempt = job_try(ctx)
    try:
        return await calendar_sync.push(
            tenant_id, UUID(str(payload["appointment_id"])), title=title
        )
    except calendar_sync.CalendarUnavailableError as exc:
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt)) from exc
        # Left behind its version: `calendar_tick` sends what is still unsent.
        return "calendar_unavailable"


async def pull_calendar(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
    attempt = job_try(ctx)
    try:
        pulled = await calendar_sync.pull(tenant_id, UUID(str(payload["channel_row_id"])))
    except calendar_sync.CalendarUnavailableError as exc:
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt)) from exc
        return "calendar_unavailable"
    log.info(
        "calendar_pulled",
        extra={
            "tenant_id": str(tenant_id),
            "changed": pulled.changed,
            "added": pulled.added,
            "problem": pulled.problem,
        },
    )
    return f"changed={pulled.changed} added={pulled.added}"


async def _tenant_calendars(tenant_id: UUID, now: datetime) -> int:
    poll = timedelta(minutes=get_settings().appointment_calendar_poll_minutes)
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return 0
        rows = await calendar_sync.ensure_rows(session, tenant_id=tenant_id)
        due = {
            UUID(str(row))
            for row in (
                await session.execute(
                    text(
                        "SELECT id FROM calendar_channels WHERE last_pulled_at IS NULL "
                        "OR last_pulled_at < :before"
                    ),
                    {"before": now - poll},
                )
            ).scalars()
        }
        chosen = (await own.resolve(session, tenant_id=tenant_id)).calendar
        if chosen is not None:
            # Bookings made before a calendar was connected, or kept in one since disconnected.
            await session.execute(
                text(
                    "UPDATE appointments SET credential_id = :cred, calendar_id = :cal, "
                    "event_id = CASE WHEN calendar_id = :cal THEN event_id END, "
                    "event_etag = NULL, event_synced_version = NULL WHERE credential_id IS NULL "
                    "AND starts_at > now() AND (state <> 'cancelled' "
                    # Called off meanwhile: its event still holds the slot there.
                    "OR (event_id IS NOT NULL AND calendar_id = :cal "
                    "AND event_synced_version IS DISTINCT FROM version))"
                ),
                {"cred": chosen.credential_id, "cal": chosen.calendar_id},
            )
        # One that is over is sent only to take an erased person out of the event we wrote, and for
        # a week: past it the calendar is not ours to reach any more.
        unsent = (
            await session.execute(
                text(
                    "SELECT id FROM appointments WHERE credential_id IS NOT NULL "
                    "AND event_synced_version IS DISTINCT FROM version AND (starts_at > now() "
                    "OR (coalesce(phone_e164, name) IS NULL "
                    "AND updated_at > now() - interval '7 days')) "
                    "AND updated_at < now() - interval '10 minutes' "
                    # One a calendar refuses is refused again: it must not keep the others back.
                    "ORDER BY calendar_problem IS NOT NULL, starts_at, id LIMIT :n"
                ),
                {"n": SENT_AGAIN_AT_ONCE},
            )
        ).scalars()
        for appointment_id in unsent.all():
            await enqueue_outbox(
                session,
                job=PUSH_JOB,
                payload={"tenant_id": str(tenant_id), "appointment_id": str(appointment_id)},
            )
    for row_id in rows:
        try:
            await calendar_sync.keep_channel(tenant_id, row_id)
        except calendar_sync.CalendarUnavailableError:
            log.info("calendar_channel_later", extra={"tenant_id": str(tenant_id)})
    for row_id in due:
        await enqueue(
            PULL_JOB,
            {"tenant_id": str(tenant_id), "channel_row_id": str(row_id)},
            job_id=job_id_for(PULL_JOB, str(row_id), f"timer:{int(now.timestamp()) // 60}"),
        )
    return len(due)


async def calendar_tick(ctx: dict[str, Any]) -> str:
    """Every account with a Google Calendar connected, in turn."""
    del ctx
    now = datetime.now(UTC)
    async with admin_session() as directory:
        tenants = (
            (await directory.execute(text("SELECT scanned_tenant_id FROM calendar_scan()")))
            .scalars()
            .all()
        )
    read = failed = 0
    async for tenant in resumed_walk("calendar_tick", tenants, WalkBudget(TICK_BUDGET), key=str):
        try:
            read += await _tenant_calendars(UUID(str(tenant)), now)
        except Exception as exc:
            failed += 1
            log.warning(
                "calendar_tick_tenant_failed",
                extra={"tenant_id": str(tenant), "error": type(exc).__name__},
            )
    return f"queued={read} failed={failed}"


__all__ = [
    "CALENDAR_TICK_MINUTES",
    "CALENDAR_TICK_SECOND",
    "CATCH_UP_MINUTES",
    "TICK_SECOND",
    "appointment_tick",
    "bookings_catch_up",
    "calendar_tick",
    "pull_calendar",
    "push_appointment",
]
