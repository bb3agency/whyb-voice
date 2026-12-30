"""Pip reads and changes bookings (D-1332), area `callbacks`.

`appointments_list` is one day of the page. The two actions, `confirm` and `leads:dispatch` as
every `/v1/appointments` write is, call the functions those routes call
(`appointments/service`): `appointment_add`, and `appointment_change` for a new time, an arrival
or a cancellation. Neither has an Undo: the calendar has been told, and somebody may have been.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, clock_words, day_words

from apps.api.appointments import rules, service
from apps.api.appointments import settings as own
from apps.api.copilot.actions import (
    PROPOSES_ONLY,
    ActionTool,
    Executed,
    Plan,
    ToolActor,
    WriteRefusedError,
    action_schema,
    on_card,
    parse_args,
)
from apps.api.copilot.tools import ReadTool, ToolContext, _clean
from apps.api.core.errors import ProblemError
from apps.api.crm.one_call import normalised_phone
from apps.api.tenancy.own_words import with_article, words_for

_WHERE: Final = "on the bookings page"
_PERMISSION: Final = "leads:dispatch"
_BILLED: Final = "A call it places is billed per minute at your plan's rate."
_SHOWN: Final = 60
_STATE_WORDS: Final[dict[str, str]] = {
    "booked": "not asked yet",
    "coming": "coming",
    "wants_time": "wants another time",
    "no_answer": "did not answer",
    "arrived": "arrived",
    "cancelled": "cancelled",
}
Change = Literal["move", "cancel", "arrived", "not_arrived"]


def _when(at: datetime) -> str:
    local = at.astimezone(IST)
    return f"{local:%a} {day_words(local)}, {clock_words(local)}"


def _instant(raw: str) -> datetime:
    try:
        local = datetime.fromisoformat(raw.strip())
    except ValueError as exc:
        raise WriteRefusedError(
            "`at` must look like 2026-10-12T10:30 (India time)",
            plain="Say the day and the time, and I will try again.",
        ) from exc
    at = (local if local.tzinfo else local.replace(tzinfo=IST)).astimezone(UTC)
    if at <= datetime.now(UTC):
        raise WriteRefusedError(
            "`at` is in the past, so ask the person for a later time",
            plain="That time has passed. Choose a later one.",
        )
    if at > datetime.now(UTC) + timedelta(days=366):
        raise WriteRefusedError(
            "`at` is more than a year away, so ask for a nearer day",
            plain="That is more than a year away. Choose a nearer day.",
        )
    return at


async def _appointments_list(
    session: AsyncSession, context: ToolContext, args: Mapping[str, Any]
) -> str:
    del context
    raw = args.get("day")
    try:
        day = date.fromisoformat(raw) if raw else service.today()
    except (TypeError, ValueError):
        return "`day` must look like 2026-10-12."
    rows = await service.of_day(session, day)
    if not rows:
        return f"Nobody is booked on {day:%a} {day_words(day)}."
    counts, never = (
        await service.counts_of(session, day),
        await service.never_rung(session, rows[:_SHOWN]),
    )
    needs = sum(counts.get(state, 0) for state in rules.NEEDS_OWNER)
    off, booked = counts.get("cancelled", 0), sum(counts.values())
    lines = [
        f"{day:%a} {day_words(day)}: {booked - off} booked"
        + (f", {off} cancelled" if off else "")
        + f", {needs} waiting on the owner.",
        *(
            _clean(
                f"- {clock_words(row.starts_at.astimezone(IST))} · {row.name or 'no name'} · "
                f"{_STATE_WORDS[row.state]}"
                + (f" · wants {_when(row.wanted_at)}" if row.wanted_at else "")
                + (f" · with {row.with_whom}" if row.with_whom else "")
                + (
                    " · will not be called, on the do-not-call list"
                    if row.id in never
                    else f" · call due {_when(row.next_call_at)}"
                    if row.next_call_at
                    else ""
                )
            )
            + f" [appointment_id {row.id}]"
            + (f" [lead_id {row.lead_id}]" if row.lead_id else "")
            for row in rows[:_SHOWN]
        ),
    ]
    if len(rows) > _SHOWN:
        lines.append(f"The first {_SHOWN} are listed; the rest are on the page.")
    return "\n".join(lines)


APPOINTMENTS_LIST: Final = ReadTool(
    name="appointments_list",
    description="Who is booked on one day, when, whether they are coming, and their ids.",
    parameters={
        "type": "object",
        "properties": {
            "day": {
                "anyOf": [{"type": "string"}, {"type": "null"}],
                "description": "Like 2026-10-12; null for today.",
            }
        },
        "required": ["day"],
        "additionalProperties": False,
    },
    permission="leads:read",
    run=_appointments_list,
)


class _AddArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    phone: str
    name: Annotated[str, Field(max_length=120)] | None
    at: str
    with_whom: Annotated[str, Field(max_length=120)] | None


async def _plan_add(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    parsed = parse_args(_AddArgs, args)
    at = _instant(parsed.at)
    try:
        phone = normalised_phone(parsed.phone)
    except ProblemError as problem:
        raise WriteRefusedError(
            f"{problem.detail} Ask the person for the number", plain=problem.detail
        ) from problem
    booking = (await words_for(session, actor.tenant_id)).booking
    whom = f" with {parsed.with_whom}" if parsed.with_whom else ""
    return Plan(
        object_id=str(actor.tenant_id),
        title=f"Add this {booking}",
        summary=f"Add {with_article(booking)} for {_when(at)}{whom}.",
        current=None,
        # The number whole, as every card about one typed in the chat: a digit read wrong would
        # have a stranger rung about somebody's booking.
        proposed=f"{' on '.join(part for part in (parsed.name, phone) if part)}, {_when(at)}{whom}",
        cost=_BILLED,
        reversal=f"You can move or cancel the {booking} at any time.",
        args={
            "phone": phone,
            "name": parsed.name,
            "at": at.isoformat(),
            "with_whom": parsed.with_whom,
        },
    )


async def _execute_add(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    parsed = parse_args(_AddArgs, args)
    at = _instant(parsed.at)
    resolved = await own.resolve(session, tenant_id=actor.tenant_id)
    row, new = await service.create(
        session,
        service.New(
            name=parsed.name,
            phone_e164=normalised_phone(parsed.phone),
            starts_at=at,
            ends_at=at + timedelta(minutes=resolved.duration_minutes),
            source="typed",
            with_whom=parsed.with_whom,
        ),
        tenant_id=actor.tenant_id,
        by=service.Actor("person", user_id=actor.user_id),
        resolved=resolved,
    )
    return Executed(
        applied=new,
        detail=f"Added for {_when(row.starts_at)}."
        if new
        else f"This number is already booked for {_when(row.starts_at)}, for {row.name}."
        if service.of_another(row, parsed.name)
        else f"They were already booked for {_when(row.starts_at)}.",
        audit_summary={"appointment_id": str(row.id)},
    )


APPOINTMENT_ADD: Final = ActionTool(
    name="appointment_add",
    tier="confirm",
    undo=None,
    permission=_PERMISSION,
    object_type="appointment",
    audit_action="appointment.added",
    where=_WHERE,
    own_card=True,
    schema=action_schema(
        "appointment_add",
        "Propose adding one person's booking; an agent then calls them before it, as the "
        "account's settings say." + PROPOSES_ONLY,
        {
            "phone": {"type": "string", "description": "Exactly as the person gave it."},
            "name": {"anyOf": [{"type": "string"}, {"type": "null"}]},
            "at": {"type": "string", "description": "India time, like 2026-10-12T10:30."},
            "with_whom": {
                "anyOf": [{"type": "string"}, {"type": "null"}],
                "description": "Whom they will see, if the person said.",
            },
        },
    ),
    plan=_plan_add,
    execute=_execute_add,
)


class _ChangeArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")

    appointment_id: UUID
    change: Change
    at: str | None


async def _plan_change(session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]) -> Plan:
    parsed = parse_args(_ChangeArgs, args)
    row = await service.get(session, parsed.appointment_id)
    booking = (await words_for(session, actor.tenant_id)).booking
    at = _time_of(parsed)
    if row.state == "cancelled" and parsed.change != "move":
        raise WriteRefusedError(
            f"that {booking} is cancelled; offer `appointment_add` instead",
            plain=f"That {booking} is cancelled. Add it again if they are coming.",
        )
    said = {
        "move": ("Move", f"to {_when(at)}" if at else ""),
        "cancel": ("Cancel", "and its calls"),
        "arrived": ("Mark as arrived for", ""),
        "not_arrived": ("Take back the arrival for", ""),
    }[parsed.change]
    who = on_card(row.name, row.phone_e164) if row.phone_e164 else (row.name or "no name")
    return Plan(
        object_id=str(row.id),
        title=f"{said[0]} this {booking}",
        summary=f"{said[0]} the {booking} of {_when(row.starts_at)} {said[1]}".strip() + ".",
        current=f"{who}, {_when(row.starts_at)}, {_STATE_WORDS[row.state]}",
        proposed=_when(at)
        if at
        else {"cancel": "Cancelled", "arrived": "Arrived"}.get(parsed.change, "Not arrived"),
        cost=_BILLED if parsed.change == "move" else None,
        reversal=f"Add the {booking} again to undo it."
        if parsed.change == "cancel"
        else "You can change it again.",
        args={
            "appointment_id": str(row.id),
            "change": parsed.change,
            "at": at.isoformat() if at else None,
        },
    )


def _time_of(parsed: _ChangeArgs) -> datetime | None:
    if parsed.change != "move":
        return None
    if parsed.at is None:
        raise WriteRefusedError(
            "a move needs `at`, the new time", plain="Say the new day and time to move it to."
        )
    return _instant(parsed.at)


async def _execute_change(
    session: AsyncSession, actor: ToolActor, args: Mapping[str, Any]
) -> Executed:
    parsed = parse_args(_ChangeArgs, args)
    row = await service.get(session, parsed.appointment_id, lock=True)
    by, tenant_id = service.Actor("person", user_id=actor.user_id), actor.tenant_id
    at = _time_of(parsed)
    if at is not None:
        ends_at = at + (row.ends_at - row.starts_at)
        await service.move(session, row, starts_at=at, ends_at=ends_at, tenant_id=tenant_id, by=by)
        done = f"Moved to {_when(at)}."
    elif parsed.change == "cancel":
        await service.cancel(session, row, tenant_id=tenant_id, by=by)
        done = "Cancelled. They will not be called about it."
    else:
        arrived = parsed.change == "arrived"
        await service.mark_arrived(session, row, arrived=arrived, tenant_id=tenant_id, by=by)
        done = "Marked as arrived." if arrived else "The arrival is taken back."
    return Executed(applied=True, detail=done, audit_summary={"change": parsed.change})


APPOINTMENT_CHANGE: Final = ActionTool(
    name="appointment_change",
    tier="confirm",
    undo=None,
    permission=_PERMISSION,
    object_type="appointment",
    audit_action="appointment.changed",
    where=_WHERE,
    schema=action_schema(
        "appointment_change",
        "Propose moving or cancelling one booking, or marking the person as arrived."
        + PROPOSES_ONLY,
        {
            "appointment_id": {"type": "string", "description": "From `appointments_list`."},
            "change": {"type": "string", "enum": ["move", "cancel", "arrived", "not_arrived"]},
            "at": {
                "anyOf": [{"type": "string"}, {"type": "null"}],
                "description": "For move: the new India time, like 2026-10-12T10:30; else null.",
            },
        },
    ),
    plan=_plan_change,
    execute=_execute_change,
)

APPOINTMENT_READS: Final[tuple[ReadTool, ...]] = (APPOINTMENTS_LIST,)
#: Appended to `WRITE_TOOLS` in this order (wire order).
APPOINTMENT_ACTIONS: Final[tuple[ActionTool, ...]] = (APPOINTMENT_ADD, APPOINTMENT_CHANGE)

__all__ = ["APPOINTMENTS_LIST", "APPOINTMENT_ACTIONS", "APPOINTMENT_READS"]
