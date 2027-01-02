"""Few free times are left in a sheet an agent books into (D-1427).

With none left an agent can only note the time a caller wants. Told once as the free ones come down
to `sheet_times_low`, and not again until times have been added and run low once more: a cancelled
visit that frees one place, and the next caller who takes it, is no second warning.

Counted by the look the worker takes at each sheet (`workers/booking_sheets`), and only for one that
a running campaign or a live line books into. Needs attention shows it while it is so.
"""

from __future__ import annotations

from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.reliability.service import enqueue_outbox_once

JOB: Final = "notify_few_times_left"
KIND: Final = "few_times"
DETAIL: Final = "Add more rows. With none left, your agent can only note the time a caller wants."
SUBJECT: Final = "Few free times are left"


def title(free: int, name: str | None) -> str:
    where = f"“{' '.join(name.split())[:80]}”" if name else "your sheet"
    if free == 0:
        return f"No free times left in {where}"
    if free == 1:
        return f"1 free time left in {where}"
    return f"{free} free times left in {where}"


def sheet_address(spreadsheet_id: str) -> str:
    return f"https://docs.google.com/spreadsheets/d/{spreadsheet_id}/edit"


async def count(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    sheet_id: UUID,
    name: str | None,
    free: int | None,
    times: int,
    most: int,
) -> bool:
    """Write down what a look found. `free` None: no running campaign or live line uses the sheet.
    True when it has just run low, which queues the email; the bell, the computer and the phone
    hear of it from Needs attention."""
    held = (
        await session.execute(
            text("SELECT low_since, low_times FROM booking_sheets WHERE id = :id FOR UPDATE"),
            {"id": sheet_id},
        )
    ).one()
    told_since: datetime | None = held.low_since
    low = free is not None and free <= most
    added = told_since is not None and times > (held.low_times or 0)
    fresh = low and told_since is None
    # It is over once there are enough again AND somebody put times in: see the module's docstring.
    over = free is not None and not low and added
    since = await session.scalar(
        text(
            "UPDATE booking_sheets SET name = :name, free = :free, "
            "low_since = CASE WHEN :over THEN NULL WHEN :fresh THEN now() ELSE low_since END, "
            # The days that pass take times with them, so the smallest number seen is what more
            # times are measured against.
            "low_times = CASE WHEN :over THEN NULL WHEN :fresh THEN :times "
            "ELSE least(low_times, :times) END, updated_at = now() WHERE id = :id "
            "RETURNING low_since"
        ),
        {
            "id": sheet_id,
            "name": name,
            "free": free,
            "times": times,
            "over": over,
            "fresh": fresh,
        },
    )
    if fresh and since is not None:
        await enqueue_outbox_once(
            session,
            job=JOB,
            payload={
                "tenant_id": str(tenant_id),
                "sheet_id": str(sheet_id),
                "since": since.isoformat(),
            },
            dedupe_key=dedupe_key(sheet_id, since),
        )
    return fresh


def dedupe_key(sheet_id: UUID, since: datetime) -> str:
    return f"few-times:{sheet_id}:{since.isoformat()}"


__all__ = [
    "DETAIL",
    "JOB",
    "KIND",
    "SUBJECT",
    "count",
    "dedupe_key",
    "sheet_address",
    "title",
]
