"""The WhatsApps a booking sends, and what a tap on one does (docs/APPOINTMENTS.md §8, D-1400).

One message of each kind about one time they were given: `appointment_messages` is unique on the
booking, the kind and the step that gave the time, so whatever runs twice sends once. A row is
written `queued` with its job in the outbox; `workers/booking_messages` asks the gate and the
person's own consent, claims it (`sending`), sends it and writes what became of it here.

WHEN a reminder, a missed time or the word after a visit goes is `rules.plan`'s, the same for a
message as for a call. A WhatsApp nobody may be sent (no consent, none connected) is no reminder:
where both are used the call goes in its place at once, and where only WhatsApp is, the page says
so.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any, Final, cast
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.written_days import written_when

from apps.api.appointments import rules
from apps.api.appointments import settings as own
from apps.api.appointments.models import (
    MESSAGE_KINDS,
    CallKind,
    MessageAnswer,
    MessageKind,
    ReachBy,
)
from apps.api.core.logging import get_logger
from apps.api.db.base import uuid7
from apps.api.reliability.service import enqueue_outbox
from apps.api.whatsapp import booking_messages as wa

log = get_logger(__name__)

SEND_JOB: Final = "send_booking_message"
#: The steps that give somebody a time: what each message is about.
GIVES_A_TIME: Final = "('booked', 'moved', 'new_number')"
#: A message whose job never came back is closed as unanswered: it may be on their phone.
LOST_AFTER: Final = timedelta(minutes=10)
UNANSWERED: Final = "whatsapp_unanswered"
#: Why one was not sent although nothing refused it: the booking had changed meanwhile.
STALE: Final = "booking_changed"


@dataclass(frozen=True, slots=True)
class Sent:
    id: UUID
    kind: MessageKind
    status: str
    at: datetime
    reason: str | None
    answer: MessageAnswer | None

    @property
    def sent(self) -> bool:
        return self.status == "sent"

    @property
    def may_be_there(self) -> bool:
        """On its way, on their phone, or possibly so: they are not asked the same by a second."""
        return self.status in ("queued", "sending", "sent") or self.reason == UNANSWERED


_COLUMNS: Final = (
    "m.id, m.kind, m.status, coalesce(m.sent_at, m.updated_at) AS at, "
    "m.refusal_code AS reason, m.answer"
)
#: About the time they hold now: one sent before it was moved spoke of another.
ABOUT_NOW: Final = (
    "m.step_id = (SELECT s.id FROM appointment_steps s WHERE s.appointment_id = m.appointment_id "
    f"AND s.kind IN {GIVES_A_TIME} ORDER BY s.at DESC, s.id DESC LIMIT 1)"
)


def _sent(row: Any) -> Sent:
    return Sent(
        id=row.id,
        kind=cast(MessageKind, row.kind),
        status=str(row.status),
        at=row.at,
        reason=row.reason,
        answer=cast("MessageAnswer | None", row.answer),
    )


async def latest(session: AsyncSession, ids: Sequence[UUID]) -> dict[UUID, Sent]:
    """The last message about the time each booking holds."""
    if not ids:
        return {}
    rows = await session.execute(
        text(
            f"SELECT DISTINCT ON (m.appointment_id) m.appointment_id, {_COLUMNS} "
            f"FROM appointment_messages m WHERE m.appointment_id = ANY(:ids) AND {ABOUT_NOW} "
            "ORDER BY m.appointment_id, m.created_at DESC, m.id DESC"
        ),
        {"ids": list(ids)},
    )
    return {UUID(str(row.appointment_id)): _sent(row) for row in rows}


async def about_now(session: AsyncSession, appointment_id: UUID) -> dict[MessageKind, Sent]:
    """Every message about the time this booking holds, by its kind."""
    rows = await session.execute(
        text(
            f"SELECT {_COLUMNS} FROM appointment_messages m "
            f"WHERE m.appointment_id = :id AND {ABOUT_NOW}"
        ),
        {"id": appointment_id},
    )
    return {(one := _sent(row)).kind: one for row in rows}


def goes_by(kind: CallKind | None, figures: rules.Figures, last: Sent | None) -> ReachBy | None:
    """How the next word of this kind reaches them. After a reminder's WhatsApp comes its call."""
    if kind is None:
        return None
    if kind == "reminder":
        if figures.reminder_by == "both":
            return "call" if last is not None and last.kind == "reminder" else "whatsapp"
        return figures.reminder_by
    if kind == "late":
        return figures.late_by
    return figures.after_by if kind == "after" else "call"


# --- what the screen shows ------------------------------------------------------------------


async def address(session: AsyncSession, *, tenant_id: UUID) -> str | None:
    """Where people come: the first place on the business's details, on one line."""
    from apps.api.tenancy.business_profile import load_profile

    branches = (await load_profile(session, tenant_id=tenant_id)).branches
    return " ".join(branches[0].address.split()) or None if branches else None


async def phone_to_call(session: AsyncSession, *, agent_id: UUID | None) -> str | None:
    """The number a person rings to change it: the one that calls them, else the business's
    first number."""
    from apps.api.agents.service import resolve_caller_id

    calls = None if agent_id is None else await resolve_caller_id(session, agent_id=agent_id)
    if calls:
        return calls
    found = await session.scalar(
        text(
            "SELECT e164 FROM phone_numbers WHERE released_at IS NULL "
            "ORDER BY created_at, id LIMIT 1"
        )
    )
    return str(found) if found else None


async def connection(session: AsyncSession) -> dict[str, Any]:
    ready = await wa.readiness(session, "reminder")
    account = ready.account
    return {
        "state": ready.state,
        "number": account.display_phone_number if account is not None else None,
    }


async def business_name(session: AsyncSession, *, tenant_id: UUID) -> str:
    return str(
        await session.scalar(
            text("SELECT name FROM organizations WHERE id = :id"), {"id": tenant_id}
        )
        or ""
    )


async def details_for(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID | None,
    at: datetime,
    language: str,
    now: datetime,
    with_address: bool,
) -> wa.Details:
    return wa.Details(
        business=await business_name(session, tenant_id=tenant_id),
        when=written_when(at, language, now=now),
        phone=await phone_to_call(session, agent_id=agent_id) or "",
        address=(await address(session, tenant_id=tenant_id) or "") if with_address else "",
    )


def in_language(details: wa.Details, at: datetime, language: str, *, now: datetime) -> wa.Details:
    return replace(details, when=written_when(at, language, now=now))


def with_phone(details: wa.Details, phone: str) -> wa.Details:
    return replace(details, phone=phone)


def template_of(kind: MessageKind, details: wa.Details) -> wa.BookingMessage:
    return "booked_at" if kind == "booked" and details.address else kind


async def shown(
    session: AsyncSession,
    resolved: own.Resolved,
    *,
    tenant_id: UUID,
    language: str | None,
    now: datetime,
) -> list[dict[str, Any]]:
    """Each message as somebody booked for this afternoon would read it."""
    # A time of the clock, as somebody would book it.
    soon = (now + timedelta(hours=2)).replace(minute=30, second=0, microsecond=0)
    out: list[dict[str, Any]] = []
    for kind in MESSAGE_KINDS:
        written = wa.language_for(kind, agent_language=language)
        details = await details_for(
            session,
            tenant_id=tenant_id,
            agent_id=resolved.agent_id,
            at=soon + timedelta(days=2) if kind == "booked" else soon,
            language=written,
            now=now,
            with_address=kind == "booked" and resolved.booked_message_address,
        )
        template = template_of(kind, details)
        seen = wa.preview(template, language=written, details=details)
        out.append(
            {
                "kind": kind,
                "title": seen.title,
                "body": seen.body,
                "buttons": list(seen.buttons),
                "state": (await wa.readiness(session, template)).state,
            }
        )
    return out


def wants_whatsapp(resolved: own.Resolved) -> bool:
    """Whether anything the business has switched on goes as a WhatsApp."""
    figures = resolved.figures
    return (
        resolved.booked_message_on
        or (figures.reminder_on and figures.reminder_by != "call")
        or (figures.late_on and figures.late_by == "whatsapp")
        or (figures.after_on and figures.after_by == "whatsapp")
    )


async def uses_whatsapp(session: AsyncSession, resolved: own.Resolved) -> bool:
    """Whether a booking of this account sends a WhatsApp, so that its agent asks on the call
    whether they want one."""
    if not (resolved.shown and wants_whatsapp(resolved)):
        return False
    return (await wa.readiness(session, "reminder")).account is not None


# --- sending --------------------------------------------------------------------------------


async def queue(
    session: AsyncSession, appointment_id: UUID, kind: MessageKind, *, tenant_id: UUID
) -> bool:
    """Write one down and hand it to its worker, in the caller's transaction. False when this
    message about this time has been before."""
    message_id = await session.scalar(
        text(
            "INSERT INTO appointment_messages (id, tenant_id, appointment_id, step_id, kind) "
            "SELECT :id, :tid, CAST(:aid AS uuid), s.id, :kind FROM appointment_steps s "
            f"WHERE s.appointment_id = CAST(:aid AS uuid) AND s.kind IN {GIVES_A_TIME} "
            "ORDER BY s.at DESC, s.id DESC LIMIT 1 "
            "ON CONFLICT (appointment_id, kind, step_id) DO NOTHING RETURNING id"
        ),
        {"id": uuid7(), "tid": tenant_id, "aid": appointment_id, "kind": kind},
    )
    if message_id is None:
        return False
    await enqueue_outbox(
        session,
        job=SEND_JOB,
        payload={"tenant_id": str(tenant_id), "message_id": str(message_id)},
    )
    return True


async def write(
    session: AsyncSession,
    message_id: UUID,
    *,
    status: str,
    reason: str | None = None,
    language: str | None = None,
    account_id: UUID | None = None,
    ref: str | None = None,
) -> None:
    await session.execute(
        text(
            "UPDATE appointment_messages SET status = :status, refusal_code = :reason, "
            "language = coalesce(:language, language), "
            "account_id = coalesce(:account, account_id), "
            "message_ref = coalesce(:ref, message_ref), "
            "sent_at = CASE WHEN :status = 'sent' THEN now() ELSE sent_at END, updated_at = now() "
            "WHERE id = :id"
        ),
        {
            "id": message_id,
            "status": status,
            "reason": reason,
            "language": language,
            "account": account_id,
            "ref": ref,
        },
    )


async def close_lost(session: AsyncSession) -> list[UUID]:
    """Messages whose worker never came back, and the bookings to plan again for them."""
    rows = await session.execute(
        text(
            "UPDATE appointment_messages SET status = 'failed', refusal_code = :why, "
            "updated_at = now() WHERE status = 'sending' AND updated_at < now() - "
            "make_interval(secs => :old) RETURNING appointment_id"
        ),
        {"why": UNANSWERED, "old": LOST_AFTER.total_seconds()},
    )
    return [UUID(str(row)) for row in rows.scalars()]


async def not_delivered(session: AsyncSession, *, ref: str) -> bool:
    """Meta took it and could not deliver it. Whether one of ours was."""
    found = await session.scalar(
        text(
            "UPDATE appointment_messages SET status = 'not_delivered', "
            "refusal_code = 'whatsapp_not_delivered', updated_at = now() "
            "WHERE message_ref = :ref AND status = 'sent' RETURNING appointment_id"
        ),
        {"ref": ref},
    )
    if found is None:
        return False
    await plan_again(session, UUID(str(found)))
    return True


async def sent_to(session: AsyncSession, *, ref: str) -> str | None:
    """Whose phone the message with this reference went to."""
    found = await session.scalar(
        text(
            "SELECT a.phone_e164 FROM appointment_messages m JOIN appointments a "
            "ON a.id = m.appointment_id WHERE m.message_ref = :ref LIMIT 1"
        ),
        {"ref": ref},
    )
    return str(found) if found else None


async def plan_again(session: AsyncSession, appointment_id: UUID) -> None:
    from apps.api.appointments import service
    from apps.api.db.session import session_tenant

    tenant_id = await session_tenant(session)
    row = await service.get(session, appointment_id, lock=True)
    await service.replan(
        session, row, await own.resolve(session, tenant_id=tenant_id), now=datetime.now(UTC)
    )


# --- a tap ----------------------------------------------------------------------------------


async def tapped(
    session: AsyncSession, *, tenant_id: UUID, ref: str, answer: MessageAnswer, at: datetime
) -> bool:
    """They tapped a button of the message with this reference. False when it is none of ours.

    The last tap stands: somebody who says they are coming and then cancels has cancelled. A tap on
    a message about a time since moved, or on a booking that is over, is kept and changes nothing.
    """
    from apps.api.appointments import service

    found = (
        await session.execute(
            text(
                f"SELECT m.id, m.appointment_id, m.kind, m.answered_at, {ABOUT_NOW} AS current "
                "FROM appointment_messages m WHERE m.message_ref = :ref FOR UPDATE OF m"
            ),
            {"ref": ref},
        )
    ).first()
    if found is None:
        return False
    if found.answered_at is not None and found.answered_at >= at:
        return True
    await session.execute(
        text(
            "UPDATE appointment_messages SET answer = :answer, answered_at = :at, "
            "updated_at = now() WHERE id = :id"
        ),
        {"id": found.id, "answer": answer, "at": at},
    )
    row = await service.get(session, UUID(str(found.appointment_id)), lock=True)
    if not found.current:
        return True
    by = service.Actor("caller")
    if answer == "call_me":
        await service.call_them(session, row, "after")
    elif row.state in rules.OVER:
        pass
    elif answer == "coming":
        await service.said_coming(session, row, tenant_id=tenant_id, by=by)
    elif answer == "cancel":
        await service.cancel(session, row, tenant_id=tenant_id, by=by)
    elif answer == "new_time":
        asked = await service.wants_time(
            session, row, wanted_at=None, words=None, tenant_id=tenant_id, by=by
        )
        await service.call_them(session, asked, "new_time")
    log.info(
        "booking_message_tapped",
        extra={"appointment_id": str(row.id), "kind": str(found.kind), "answer": answer},
    )
    return True


__all__ = [
    "ABOUT_NOW",
    "GIVES_A_TIME",
    "LOST_AFTER",
    "SEND_JOB",
    "STALE",
    "UNANSWERED",
    "Sent",
    "about_now",
    "address",
    "close_lost",
    "connection",
    "details_for",
    "goes_by",
    "in_language",
    "latest",
    "not_delivered",
    "plan_again",
    "queue",
    "sent_to",
    "shown",
    "tapped",
    "template_of",
    "uses_whatsapp",
    "wants_whatsapp",
    "with_phone",
    "write",
]
