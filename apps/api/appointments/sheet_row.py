"""The row a booking made on a call holds in the client's own Google Sheet, told of what happens to
the booking here (D-1441).

Which sheet is asked of the agent that made the booking, as the campaign or line of its call uses
it, and kept nowhere else: a sheet chosen since is the one callers are offered times from now.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Final
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions.jobs import tools_for
from apps.api.actions.service import LoadedTool, kept_in_a_sheet
from apps.api.campaigns.job_ref import Job, job_of_call
from apps.api.reliability.service import enqueue_outbox

if TYPE_CHECKING:
    from apps.api.appointments.service import Row

#: Makes the sheet say what a booking says now (`workers/booking_sheets.follow_booking_in_sheet`).
SHEET_JOB: Final = "follow_booking_in_sheet"


async def booked_with(session: AsyncSession, row: Row) -> tuple[LoadedTool, Job | None] | None:
    """The action that keeps this booking in a sheet, and the campaign or line it was made for.
    One switched off since still names the sheet: who is coming stands in it all the same."""
    if row.source != "call" or row.agent_id is None:
        return None
    job = None if row.source_call_id is None else await job_of_call(session, row.source_call_id)
    for tool in await tools_for(session, agent_id=row.agent_id, job=job):
        if kept_in_a_sheet(tool) and tool.config.get("operation") == "book":
            return tool, job
    return None


async def tell(session: AsyncSession, was: Row, now: Row, *, tenant_id: UUID) -> None:
    """After a change, in its transaction: nothing unless the booking gave up its time or took
    another."""
    called_off = "cancelled" in (was.state, now.state) and was.state != now.state
    if was.starts_at == now.starts_at and not called_off:
        return
    if await booked_with(session, now) is None:
        return
    await enqueue_outbox(
        session,
        job=SHEET_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "appointment_id": str(now.id),
            "was_at": was.starts_at.isoformat(),
            "renamed": was.name != now.name,
        },
    )


__all__ = ["SHEET_JOB", "booked_with", "tell"]
