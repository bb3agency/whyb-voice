"""The sheets of free times agents book into, looked at on a timer (D-1427).

* `booking_sheet_tick`: each account with an agent that books into a sheet; a sheet whose turn has
  come gets a look.
* `look_at_booking_sheet`: one look: the days that have come within reach are added to a sheet we
  made (`actions/sheet_filling`), and what is free is counted, for the owner's warning that few
  times are left (`notifications/few_times`).
* `notify_few_times_left`: the email of that warning.
* `follow_booking_in_sheet`: one booking made on a call and since cancelled, moved or brought back
  here, from the outbox: its row in the sheet is given up and the one at its new time taken
  (`actions/sheet_booking.follow`).

Ids only in every log line (hard rule 6).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.actions import execution, sheet_booking, sheet_filling
from apps.api.actions.sheet_booking import open_on
from apps.api.actions.sheet_filling import Looked, Use
from apps.api.appointments import service as appointments
from apps.api.appointments import sheet_row
from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_id_for, job_try
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session
from apps.api.ingest import form_sheets
from apps.api.notifications import few_times, preferences
from apps.api.tenancy.closed_days import closed_on
from apps.api.tenancy.members import account_is_open
from apps.workers.account_closure import account_recipients
from apps.workers.auth_email import CONSOLE_BASE
from apps.workers.email_render import product_email
from apps.workers.fleet_walk import WalkBudget, resumed_walk
from apps.workers.notifications import send_to_each

log = get_logger(__name__)

LOOK_JOB: Final = "look_at_booking_sheet"
#: Its own spelling, which `scripts/check_job_wiring.py` reads.
FOLLOW_JOB: Final = "follow_booking_in_sheet"
#: How often the sheets are looked over; each is read only when its own turn has come.
TICK_MINUTES: Final = 5
TICK_SECOND: Final = 20
TICK_BUDGET: Final = timedelta(seconds=45)
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (30.0, 180.0)
#: Longer for a booking changed here: nobody waits for it, no later look would mend it, and Google
#: may be away for some minutes.
FOLLOW_BACKOFF_S: Final[tuple[float, ...]] = (60.0, 1800.0)

assert FOLLOW_JOB == sheet_row.SHEET_JOB


async def booking_sheet_tick(ctx: dict[str, Any]) -> str:
    del ctx
    async with admin_session() as directory:
        tenants = (
            (await directory.execute(text("SELECT scanned_tenant_id FROM booking_sheet_scan()")))
            .scalars()
            .all()
        )
    looks = failed = 0
    async for tenant in resumed_walk("booking_sheets", tenants, WalkBudget(TICK_BUDGET), key=str):
        try:
            looks += await _one_account(UUID(str(tenant)))
        except Exception as exc:
            failed += 1
            log.warning(
                "booking_sheet_tick_tenant_failed",
                extra={"tenant_id": str(tenant), "error": type(exc).__name__},
            )
    return f"looks={looks} failed={failed}"


async def _one_account(tenant_id: UUID) -> int:
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return 0
        uses = await sheet_filling.sheets_in_use(session)
        await _uncount(session, [use for use in uses if use.live])
        due = [
            row_id
            for use in uses
            if (row_id := await _due(session, use, tenant_id=tenant_id)) is not None
        ]
    for row_id in due:
        await enqueue(
            LOOK_JOB,
            {"tenant_id": str(tenant_id), "sheet_id": str(row_id)},
            job_id=job_id_for(LOOK_JOB, str(row_id), str(int(now.timestamp()) // 60)),
        )
    return len(due)


async def _uncount(session: AsyncSession, live: list[Use]) -> None:
    """Nothing is running low in a sheet that no running campaign or live line books into."""
    await session.execute(
        text(
            "UPDATE booking_sheets SET free = NULL, updated_at = now() WHERE free IS NOT NULL "
            "AND NOT EXISTS (SELECT 1 FROM unnest(CAST(:sheets AS text[]), "
            "CAST(:tabs AS text[])) AS u(sheet, tab) "
            "WHERE u.sheet = spreadsheet_id AND u.tab = worksheet)"
        ),
        {
            "sheets": [use.sheet.spreadsheet_id for use in live],
            "tabs": [use.sheet.worksheet for use in live],
        },
    )


async def _due(session: AsyncSession, use: Use, *, tenant_id: UUID) -> UUID | None:
    """This sheet's own row, made the first time it is seen, where its turn has come. Taking the
    turn moves the next one, so a tick asked twice looks once."""
    where = {"sheet": use.sheet.spreadsheet_id, "tab": use.sheet.worksheet}
    await session.execute(
        text(
            "INSERT INTO booking_sheets (id, tenant_id, spreadsheet_id, worksheet) "
            "VALUES (:id, :tid, :sheet, :tab) "
            "ON CONFLICT (tenant_id, spreadsheet_id, worksheet) DO NOTHING"
        ),
        {"id": uuid7(), "tid": tenant_id, **where},
    )
    row_id = await session.scalar(
        text(
            "UPDATE booking_sheets SET next_look_at = now() + CAST(:wait AS interval), "
            "updated_at = now() WHERE spreadsheet_id = :sheet AND worksheet = :tab "
            "AND next_look_at <= now() RETURNING id"
        ),
        {"wait": timedelta(minutes=get_settings().sheet_times_look_minutes), **where},
    )
    return None if row_id is None else UUID(str(row_id))


async def look_at_booking_sheet(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """One look at one sheet. What went wrong is for the next look: a sheet that cannot be read is
    told to its owner by the calls it fails (`crm/attention.broken_actions`)."""
    del ctx
    tenant_id, row_id = UUID(str(payload["tenant_id"])), UUID(str(payload["sheet_id"]))
    ids = {"tenant_id": str(tenant_id), "sheet_id": str(row_id)}
    try:
        async with tenant_session(tenant_id) as session, form_sheets.google() as client:
            use = await _use_of(session, row_id)
            if use is None:
                return "not_used"
            looked = await sheet_filling.look(session, use, tenant_id=tenant_id, client=client)
            if looked is not None:
                await _count(session, use, looked, tenant_id=tenant_id, row_id=row_id)
    except form_sheets.SheetAwayError:
        return "google_away"
    except form_sheets.SheetRefusedError as refused:
        log.warning("booking_sheet_unreadable", extra={**ids, "reason": refused.problem})
        async with tenant_session(tenant_id) as session:
            # What was counted may be long untrue, and a lost sheet is told as one.
            await session.execute(
                text("UPDATE booking_sheets SET free = NULL WHERE id = :id"), {"id": row_id}
            )
        return refused.problem
    if looked is None:
        return "being_booked"
    if looked.added:
        log.info("booking_sheet_filled", extra={**ids, "rows": looked.added})
    return f"added={looked.added}"


async def _count(
    session: AsyncSession, use: Use, looked: Looked, *, tenant_id: UUID, row_id: UUID
) -> None:
    """How many times an agent could still offer. One that is low is looked at on every tick, so
    that the warning goes soon after the owner has added more."""
    settings = get_settings()
    until = datetime.now(UTC) + timedelta(days=settings.sheet_times_days_ahead)
    closed = await closed_on(session)
    ahead = [one for one in open_on(looked.times.slots, closed) if one.at <= until]
    free = sum(one.free for one in ahead) if use.live else None
    await few_times.count(
        session,
        tenant_id=tenant_id,
        sheet_id=row_id,
        name=use.config.spreadsheet_name,
        free=free,
        times=len(looked.times.slots),
        most=settings.sheet_times_low,
    )
    if free is not None and free <= settings.sheet_times_low:
        await session.execute(
            text("UPDATE booking_sheets SET next_look_at = now() WHERE id = :id"), {"id": row_id}
        )


async def notify_few_times_left(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """The email, unless times were added before it went."""
    attempt = job_try(ctx)
    tenant_id, row_id = UUID(str(payload["tenant_id"])), UUID(str(payload["sheet_id"]))
    since = datetime.fromisoformat(str(payload["since"]))
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        row = (
            await session.execute(
                text(
                    "SELECT spreadsheet_id, name, free FROM booking_sheets "
                    "WHERE id = :id AND low_since = :since AND free <= :most"
                ),
                {"id": row_id, "since": since, "most": get_settings().sheet_times_low},
            )
        ).first()
        if row is None:
            return "no_longer_low"
        title = few_times.title(row.free, row.name)
        decision = await preferences.gate(
            session,
            tenant_id=tenant_id,
            kind=few_times.KIND,
            channel="email",
            dedupe_key=few_times.dedupe_key(row_id, since),
            title=title,
            href="/attention",
        )
        recipients = await account_recipients(session, tenant_id=tenant_id)
        slug = str(
            (
                await session.execute(
                    text("SELECT slug FROM organizations WHERE id = :id"), {"id": tenant_id}
                )
            ).scalar_one()
        )
    if decision != "send":
        return f"email_{decision}"
    if not recipients:
        log.warning("few_times_no_recipient", extra={"sheet_id": str(row_id)})
        return "no_recipient"
    email = product_email(
        look="alerts",
        tag=("Running low", "warn"),
        subject=few_times.SUBJECT,
        preheader=title,
        heading=few_times.SUBJECT,
        lines=[f"{title}.", few_times.DETAIL],
        cta="Open the sheet",
        url=few_times.sheet_address(row.spreadsheet_id),
        reason="You got this because alerts about free times are on in your alert settings.",
        settings_url=f"{CONSOLE_BASE}/c/{slug}/settings/alerts",
    )
    if await send_to_each(email, recipients):
        log.info("few_times_notified", extra={"sheet_id": str(row_id)})
        return "sent"
    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "few_times_undelivered",
        detail=f"few free times email undelivered after {attempt} attempt(s)",
        tenant_id=str(tenant_id),
        sheet_id=str(row_id),
    )
    return f"exhausted after {attempt}"


async def follow_booking_in_sheet(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """A sheet its owner must mend is told to them as when a call finds it so, and not tried
    again."""
    tenant_id = UUID(str(payload["tenant_id"]))
    appointment_id = UUID(str(payload["appointment_id"]))
    was_at = datetime.fromisoformat(str(payload["was_at"]))
    renamed = bool(payload["renamed"])
    ids = {"tenant_id": str(tenant_id), "appointment_id": str(appointment_id)}
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        try:
            row = await appointments.get(session, appointment_id)
        except ProblemError:
            return "gone"
        booked = await sheet_row.booked_with(session, row)
        if booked is None:
            return "no_sheet"
        tool, job = booked
        result = await execution.run_beside(
            session,
            tool=tool,
            job_id=None if job is None else job.id,
            doing=lambda client: sheet_booking.follow(
                session,
                tool=tool,
                appointment_id=appointment_id,
                was_at=was_at,
                renamed=renamed,
                client=client,
            ),
        )
    if result.ok:
        return result.status
    passing = result.status == "calendar_busy" or execution.failed_in_passing(
        result.status, result.payload
    )
    attempt = job_try(ctx)
    if passing and attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(FOLLOW_BACKOFF_S, attempt))
    log.warning("booking_sheet_not_followed", extra={**ids, "status": result.status})
    if passing:
        alert(
            "WORKER_TERMINAL",
            "booking_sheet_not_followed",
            detail=(
                f"a booking changed here and the client's sheet of times could not be told after "
                f"{attempt} attempt(s) (last outcome {result.status}); its row there is out of step"
            ),
            **ids,
        )
    return result.status


async def _use_of(session: AsyncSession, row_id: UUID) -> Use | None:
    row = (
        await session.execute(
            text("SELECT spreadsheet_id, worksheet FROM booking_sheets WHERE id = :id"),
            {"id": row_id},
        )
    ).first()
    if row is None:
        return None
    return next(
        (
            use
            for use in await sheet_filling.sheets_in_use(session)
            if (use.sheet.spreadsheet_id, use.sheet.worksheet) == (row[0], row[1])
        ),
        None,
    )


__all__ = [
    "FOLLOW_JOB",
    "LOOK_JOB",
    "TICK_MINUTES",
    "TICK_SECOND",
    "booking_sheet_tick",
    "follow_booking_in_sheet",
    "look_at_booking_sheet",
    "notify_few_times_left",
]
