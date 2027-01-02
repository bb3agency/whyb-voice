"""The sheets of free times agents book into, looked at on a timer (D-1427).

* `booking_sheet_tick`: each account with an agent that books into a sheet; a sheet whose turn has
  come gets a look.
* `look_at_booking_sheet`: one look: the days that have come within reach are added to a sheet we
  made (`actions/sheet_filling`).

Ids only in every log line (hard rule 6).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import sheet_filling
from apps.api.actions.sheet_filling import Use
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session
from apps.api.ingest import form_sheets
from apps.api.tenancy.members import account_is_open
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

LOOK_JOB: Final = "look_at_booking_sheet"
#: How often the sheets are looked over; each is read only when its own turn has come.
TICK_MINUTES: Final = 5
TICK_SECOND: Final = 20
TICK_BUDGET: Final = timedelta(seconds=45)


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
        due = [
            row_id
            for use in await sheet_filling.sheets_in_use(session)
            if (row_id := await _due(session, use, tenant_id=tenant_id)) is not None
        ]
    for row_id in due:
        await enqueue(
            LOOK_JOB,
            {"tenant_id": str(tenant_id), "sheet_id": str(row_id)},
            job_id=job_id_for(LOOK_JOB, str(row_id), str(int(now.timestamp()) // 60)),
        )
    return len(due)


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
    except form_sheets.SheetAwayError:
        return "google_away"
    except form_sheets.SheetRefusedError as refused:
        log.warning("booking_sheet_unreadable", extra={**ids, "reason": refused.problem})
        return refused.problem
    if looked is None:
        return "being_booked"
    if looked.added:
        log.info("booking_sheet_filled", extra={**ids, "rows": looked.added})
    return f"added={looked.added}"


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
    "LOOK_JOB",
    "TICK_MINUTES",
    "TICK_SECOND",
    "booking_sheet_tick",
    "look_at_booking_sheet",
]
