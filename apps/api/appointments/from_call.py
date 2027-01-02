"""A booking an agent made in the client's calendar or sheet on a call, kept here as well (D-1332,
D-1427).

The booking action has already written it and told the caller, so nothing here may fail the call:
what cannot be kept is logged, and the calendar's own read brings it in later.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions.execution import CallFacts
from apps.api.actions.schema import CalendarConfig
from apps.api.actions.service import LoadedTool, kept_in_a_sheet
from apps.api.appointments import service
from apps.api.appointments.events import NAME_MAX
from apps.api.appointments.settings import CalendarRef
from apps.api.core.logging import get_logger
from apps.api.ingest.service import normalize_phone
from apps.api.retrieval.query_terms import words

log = get_logger(__name__)


async def keep(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    payload: dict[str, Any],
    args: dict[str, Any],
    call: CallFacts,
) -> UUID | None:
    try:
        async with session.begin_nested():
            return await _keep(session, tool=tool, payload=payload, args=args, call=call)
    except Exception as exc:
        log.warning(
            "booking_not_kept", extra={"tool_id": str(tool.id), "error": type(exc).__name__}
        )
        return None


async def name_held(session: AsyncSession, phone: str | None) -> str | None:
    """The name on this person's record."""
    name = await session.scalar(
        text(
            "SELECT btrim(name) FROM leads WHERE phone_e164 = :phone AND deleted_at IS NULL "
            "AND btrim(coalesce(name, '')) <> '' ORDER BY updated_at DESC LIMIT 1"
        ),
        {"phone": phone},
    )
    return str(name) if name else None


def one_person(held: str, title: str) -> bool:
    """Whether the title the agent wrote is for the person whose name we hold."""
    first = words(held)[:1]
    return not first or first[0] in words(title)


def _whose(held: str | None, title: str | None) -> str | None:
    """Whom the booking is for. The name held for the caller is surer than the title the agent
    wrote, unless that title names somebody else: a mother booking for each of her children."""
    if held is None or title is None:
        return held or title
    return held if one_person(held, title) else title


async def _keep(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    payload: dict[str, Any],
    args: dict[str, Any],
    call: CallFacts,
) -> UUID | None:
    starts, ends = payload.get("starts_at"), payload.get("ends_at")
    if tool.credential_id is None or not isinstance(starts, str) or not isinstance(ends, str):
        return None
    config = CalendarConfig.model_validate(tool.config)
    title = str(args.get(config.summary_param) or "").strip() if config.summary_param else ""
    phone = normalize_phone(call.caller_e164) if call.caller_e164 else None
    row, _ = await service.create(
        session,
        service.New(
            name=_whose(await name_held(session, phone), title[:NAME_MAX] or None),
            phone_e164=phone,
            starts_at=datetime.fromisoformat(starts),
            ends_at=datetime.fromisoformat(ends),
            source="call",
            agent_id=tool.agent_id,
            source_call_id=call.call_id,
            # One kept in a sheet goes to the calendar the business chose for its bookings, if any,
            # as one its desk types does.
            calendar=None
            if kept_in_a_sheet(tool)
            else CalendarRef(tool.credential_id, config.calendar_id),
            event_id=str(payload.get("event_id") or "") or None,
        ),
        tenant_id=tool.tenant_id,
        by=service.Actor("agent", call_id=call.call_id),
    )
    return row.id


__all__ = ["keep", "name_held", "one_person"]
