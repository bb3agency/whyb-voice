"""Work one service out afresh and record it (D-1168): what the hourly watch does for all of them
and the balances page for one, when somebody has typed something or asks for it."""

from __future__ import annotations

from datetime import UTC, datetime

from sqlalchemy import select

from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.ops.balance_models import OutsideServiceState
from apps.api.ops.balance_reading import entries_of, judge, levels_for, what_is_left
from apps.api.ops.balance_registry import Service
from apps.api.ops.service_changes import close_alarm, raise_alarm, settle


async def work_out(service: Service, *, now: datetime | None = None) -> str:
    """Its state now. No session is open while a vendor or every account is read."""
    now = now or datetime.now(UTC)
    async with untenanted_session() as session:
        entries = await entries_of(session, service.key)
    if not service.set_up(get_settings(), typed=bool(entries)):
        return "not_in_use"
    left = await what_is_left(service, entries, now=now)
    async with untenanted_session() as session:
        held = (
            await session.execute(
                select(OutsideServiceState).where(OutsideServiceState.service_key == service.key)
            )
        ).scalar_one_or_none()
        before = "not_known" if held is None else held.state
        refused = held is not None and held.refused_why is not None
        judged = judge(service, left, levels_for(service, held), before=before, now=now)
        settled = await settle(session, service.key, judged, now=now)
        state = settled.state
    if not refused:
        # A refusal raises and closes its own (`service_hold`).
        if state == "out":
            raise_alarm(service.key, judged.why or "figure", calls_stopped=False)
        else:
            close_alarm(service.key)
    return state


__all__ = ["work_out"]
