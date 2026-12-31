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
from whyb_shared.calling_window import ist_wall_clock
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
from apps.api.compliance.consent import read_messaging_consent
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
#: Why one was not sent although nothing refused it: the booking had changed meanwhile, the
#: business had switched it off, it had waited too long, or they said no while they booked.
STALE: Final = "booking_changed"
SWITCHED_OFF: Final = "switched_off"
TOO_LATE: Final = "too_late"
DECLINED: Final = "whatsapp_caller_declined"
_SAME_DAY: Final = (
    "(a.starts_at AT TIME ZONE 'Asia/Kolkata')::date = (t.starts_at AT TIME ZONE "
    "'Asia/Kolkata')::date"
)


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


def still_on(kind: MessageKind, resolved: own.Resolved) -> bool:
    """Whether the business still sends this one."""
    figures = resolved.figures
    return (
        resolved.shown
        and {
            "booked": resolved.booked_message_on,
            "reminder": figures.reminder_on and figures.reminder_by != "call",
            "late": figures.late_on and figures.late_by == "whatsapp",
            "after": figures.after_on and figures.after_by == "whatsapp",
        }[kind]
    )


async def agreed(session: AsyncSession, phones: Sequence[str], *, tenant_id: UUID) -> set[str]:
    """Those of `phones` who have agreed to WhatsApp, as the sender will ask."""
    return {
        phone
        for phone in dict.fromkeys(phones)
        if (await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=phone)).messageable
    }


def goes_by(
    kind: CallKind | None, figures: rules.Figures, last: Sent | None, *, writes: bool = True
) -> ReachBy | None:
    """How the next word of this kind reaches them. After a reminder's WhatsApp comes its call.
    `writes`: they may be written to; where they may not, a reminder by both is its call, and what
    only goes as a WhatsApp does not reach them (None)."""
    by: ReachBy | None = "call"
    if kind is None:
        return None
    if kind == "reminder":
        first: ReachBy = "call" if last is not None and last.kind == "reminder" else "whatsapp"
        by = (first if writes else "call") if figures.reminder_by == "both" else figures.reminder_by
    elif kind == "late":
        by = figures.late_by
    elif kind == "after":
        by = figures.after_by
    return None if by == "whatsapp" and not writes else by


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
        written = await wa.language_sent(session, kind, agent_language=language)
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
        seen = await wa.sent_as(session, template, language=written, details=details)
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
    """Whether a booking made now sends them a WhatsApp, so that the agent asks on the call whether
    they want one: something before their visit is switched on, and Meta lets it go."""
    before: tuple[MessageKind, ...] = ("booked", "reminder")
    asks = [kind for kind in before if still_on(kind, resolved)]
    return any([bool((await wa.readiness(session, kind)).routes) for kind in asks])


# --- sending --------------------------------------------------------------------------------


async def queue(
    session: AsyncSession, appointment_id: UUID, kind: MessageKind, *, tenant_id: UUID
) -> bool:
    """Write one down and hand it to its worker, in the caller's transaction. False when this
    message about this time has been before.

    A number that holds several bookings at one minute, a mother's two children, is told once: the
    others' rows say which message speaks for them (`told_by`) and follow what becomes of it. The
    word after a visit names no time, so one speaks for the whole day."""
    same_time = "a.starts_at = t.starts_at" if kind != "after" else _SAME_DAY
    made = (
        await session.execute(
            text(
                "INSERT INTO appointment_messages (id, tenant_id, appointment_id, step_id, kind, "
                "told_by, status, sent_at, updated_at) "
                "SELECT :id, :tid, t.id, s.id, :kind, lead.id, "
                "coalesce(lead.status, 'queued'), lead.sent_at, coalesce(lead.updated_at, now()) "
                "FROM appointments t "
                "JOIN LATERAL (SELECT id FROM appointment_steps WHERE appointment_id = t.id "
                f"AND kind IN {GIVES_A_TIME} ORDER BY at DESC, id DESC LIMIT 1) s ON true "
                "LEFT JOIN LATERAL (SELECT m.id, m.status, m.sent_at, m.updated_at "
                "FROM appointment_messages m JOIN appointments a ON a.id = m.appointment_id "
                f"WHERE a.phone_e164 = t.phone_e164 AND a.id <> t.id AND {same_time} "
                "AND m.kind = :kind AND m.told_by IS NULL "
                f"AND m.status IN ('queued', 'sending', 'sent') AND {ABOUT_NOW} "
                "ORDER BY m.created_at, m.id LIMIT 1) lead ON true "
                "WHERE t.id = :aid AND NOT t.no_whatsapp "
                "ON CONFLICT (appointment_id, kind, step_id) DO NOTHING RETURNING id, told_by"
            ),
            {"id": uuid7(), "tid": tenant_id, "aid": appointment_id, "kind": kind},
        )
    ).first()
    if made is None:
        return False
    if made.told_by is None:
        await _hand_over(session, made.id, tenant_id=tenant_id)
    return True


async def _hand_over(session: AsyncSession, message_id: UUID, *, tenant_id: UUID) -> None:
    await enqueue_outbox(
        session,
        job=SEND_JOB,
        payload={"tenant_id": str(tenant_id), "message_id": str(message_id)},
    )


async def pass_on(session: AsyncSession, message_id: UUID, *, tenant_id: UUID) -> None:
    """The booking this message was asked for no longer wants it. Another it speaks for still may,
    so the first of those takes its place and is asked about as it stands."""
    following = await session.scalar(
        text(
            "SELECT id FROM appointment_messages WHERE told_by = :id "
            "ORDER BY created_at, id LIMIT 1"
        ),
        {"id": message_id},
    )
    if following is None:
        return
    await session.execute(
        text("UPDATE appointment_messages SET told_by = :next WHERE told_by = :id AND id <> :next"),
        {"id": message_id, "next": following},
    )
    await session.execute(
        text(
            "UPDATE appointment_messages SET told_by = NULL, status = 'queued', updated_at = now() "
            "WHERE id = :next"
        ),
        {"next": following},
    )
    await _hand_over(session, UUID(str(following)), tenant_id=tenant_id)


async def answered_on_call(
    session: AsyncSession, appointment_id: UUID, *, wants: bool, tenant_id: UUID
) -> None:
    """Whether they want WhatsApp about this booking, as they said on the call they made it on. A
    no is of this booking alone: a yes they gave the business before still stands."""
    changed = await session.scalar(
        text(
            "UPDATE appointments SET no_whatsapp = :no WHERE id = :id AND no_whatsapp <> :no "
            "RETURNING id"
        ),
        {"id": appointment_id, "no": not wants},
    )
    if changed is None or wants:
        return
    waiting = await session.execute(
        text(
            "SELECT id FROM appointment_messages WHERE appointment_id = :id AND status = 'queued' "
            "ORDER BY id FOR UPDATE"
        ),
        {"id": appointment_id},
    )
    for message_id in [UUID(str(one)) for one in waiting.scalars()]:
        await pass_on(session, message_id, tenant_id=tenant_id)
        await write(session, message_id, status="refused", reason=DECLINED)
    await plan_again(session, appointment_id)


async def write(
    session: AsyncSession,
    message_id: UUID,
    *,
    status: str,
    reason: str | None = None,
    language: str | None = None,
    account_id: UUID | None = None,
    ref: str | None = None,
) -> list[UUID]:
    """What became of it, for the bookings it speaks for too. Those bookings."""
    rows = await session.execute(
        text(
            "UPDATE appointment_messages SET status = :status, refusal_code = :reason, "
            "language = coalesce(:language, language), "
            "account_id = coalesce(:account, account_id), "
            # A tap names one message: only the one that was sent holds its reference.
            "message_ref = CASE WHEN id = :id THEN coalesce(:ref, message_ref) END, "
            "sent_at = CASE WHEN :status = 'sent' THEN now() ELSE sent_at END, updated_at = now() "
            "WHERE id = :id OR told_by = :id RETURNING appointment_id"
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
    return [UUID(str(one)) for one in rows.scalars()]


async def confirmed_at(session: AsyncSession, ids: Sequence[UUID]) -> dict[UUID, datetime]:
    """When the WhatsApp with the time these hold went, or goes: one put off to the morning is
    told then."""
    rows = await session.execute(
        text(
            "SELECT m.appointment_id, coalesce(m.sent_at, m.updated_at) "
            "FROM appointment_messages m WHERE m.appointment_id = ANY(:ids) AND m.kind = 'booked' "
            f"AND m.status IN ('queued', 'sending', 'sent') AND {ABOUT_NOW}"
        ),
        {"ids": list(ids)},
    )
    return {UUID(str(appointment_id)): at for appointment_id, at in rows.all()}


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
        text("SELECT id FROM appointment_messages WHERE message_ref = :ref AND status = 'sent'"),
        {"ref": ref},
    )
    if found is None:
        return False
    for appointment_id in await write(
        session, UUID(str(found)), status="not_delivered", reason="whatsapp_not_delivered"
    ):
        await plan_again(session, appointment_id)
    return True


async def sent_to(session: AsyncSession, *, ref: str) -> str | None:
    """Whose phone the message with this reference went to; None once the booking has another
    number, whose owner never had it."""
    found = await session.scalar(
        text(
            "SELECT a.phone_e164 FROM appointment_messages m JOIN appointments a "
            "ON a.id = m.appointment_id WHERE m.message_ref = :ref AND NOT EXISTS ("
            "SELECT 1 FROM appointment_steps s WHERE s.appointment_id = m.appointment_id "
            "AND s.kind = 'new_number' AND s.id <> m.step_id AND s.at > m.created_at) LIMIT 1"
        ),
        {"ref": ref},
    )
    return str(found) if found else None


async def plan_again(session: AsyncSession, appointment_id: UUID) -> None:
    from apps.api.appointments import service
    from apps.api.db.session import session_tenant

    tenant_id = await session_tenant(session)
    row = await service.get(session, appointment_id, lock=True)
    if row.call_by_person and row.next_call_at is not None:
        # Somebody asked for this call: nothing that became of a message takes it away.
        return
    await service.replan(
        session, row, await own.resolve(session, tenant_id=tenant_id), now=datetime.now(UTC)
    )


# --- a tap, or words -------------------------------------------------------------------------


async def tapped(
    session: AsyncSession, *, tenant_id: UUID, ref: str, answer: MessageAnswer, at: datetime
) -> bool:
    """They tapped a button of the message with this reference. False when it is none of ours.

    The last tap stands: somebody who says they are coming and then cancels has cancelled. A tap on
    a message about a time since moved, or on a booking that is over, is kept and changes nothing.
    It answers for every booking the message spoke for.
    """
    from apps.api.appointments import service

    found = (
        await session.execute(
            text(
                "SELECT m.id, m.appointment_id, m.kind, m.answered_at, m.created_at, "
                f"{ABOUT_NOW} AS current FROM appointment_messages m WHERE m.id IN ("
                "SELECT id FROM appointment_messages WHERE message_ref = :ref UNION ALL "
                "SELECT f.id FROM appointment_messages f JOIN appointment_messages l "
                "ON l.id = f.told_by WHERE l.message_ref = :ref) "
                "ORDER BY m.told_by NULLS FIRST, m.id FOR UPDATE OF m"
            ),
            {"ref": ref},
        )
    ).all()
    if not found:
        return False
    if found[0].answered_at is not None and found[0].answered_at >= at:
        return True
    await _answered(session, [one.id for one in found], answer=answer, at=at)
    called = False
    for one in found:
        row = await service.get(session, UUID(str(one.appointment_id)), lock=True)
        if not one.current or row.phone_e164 is None:
            # About a time since changed, or a person whose details are erased.
            continue
        called |= await _follow(session, row, answer, tenant_id=tenant_id, called=called)
        log.info(
            "booking_message_tapped",
            extra={"appointment_id": str(row.id), "kind": str(one.kind), "answer": answer},
        )
    return True


async def _answered(
    session: AsyncSession, ids: Sequence[UUID], *, answer: MessageAnswer, at: datetime
) -> None:
    await session.execute(
        text(
            "UPDATE appointment_messages SET answer = :answer, answered_at = :at, "
            "updated_at = now() WHERE id = ANY(:ids)"
        ),
        {"ids": list(ids), "answer": answer, "at": at},
    )


async def _follow(
    session: AsyncSession,
    row: Any,
    answer: MessageAnswer,
    *,
    tenant_id: UUID,
    called: bool,
) -> bool:
    """Do what one tap asks for this booking. True when it has the agent call them, which one call
    does for all of them."""
    from apps.api.appointments import service

    by, now = service.Actor("caller"), datetime.now(UTC)
    if answer == "call_me":
        if not called:
            await service.call_them(session, row, "after")
        return True
    if row.state in rules.OVER:
        return False
    if answer == "new_time":
        waiting = row.state == "wants_time" and row.call_kind == "new_time"
        if not waiting or not (row.call_booked_at or row.next_call_at):
            row = await service.wants_time(
                session, row, wanted_at=None, words=None, tenant_id=tenant_id, by=by
            )
            if not called:
                await service.call_them(session, row, "new_time")
        return True
    # Once their time has passed, "coming" is news only that day, and there is nothing to cancel.
    passed = row.starts_at <= now
    same_day = ist_wall_clock(row.starts_at).date() == ist_wall_clock(now).date()
    if answer == "coming" and (not passed or same_day):
        await service.said_coming(session, row, tenant_id=tenant_id, by=by)
    elif answer == "cancel" and not passed:
        await service.cancel(session, row, tenant_id=tenant_id, by=by)
    return False


async def wrote(session: AsyncSession, *, phone_e164: str, at: datetime) -> int:
    """They wrote to the business instead of pressing a button. We never read what, so nothing
    about the booking changes; but they did reply, and the call that follows a silent reminder does
    not go. How many reminders that was an answer to."""
    rows = await session.execute(
        text(
            "SELECT m.id, m.appointment_id FROM appointment_messages m "
            "JOIN appointments a ON a.id = m.appointment_id WHERE a.phone_e164 = :phone "
            "AND m.kind = 'reminder' AND m.status = 'sent' AND m.answer IS NULL "
            "AND m.sent_at < CAST(:at AS timestamptz) + interval '1 second' "
            f"AND a.starts_at > now() AND a.state = 'booked' AND {ABOUT_NOW} FOR UPDATE OF m"
        ),
        {"phone": phone_e164, "at": at},
    )
    found = rows.all()
    if not found:
        return 0
    await _answered(session, [one.id for one in found], answer="wrote", at=at)
    for one in found:
        await plan_again(session, UUID(str(one.appointment_id)))
    return len(found)


__all__ = [
    "ABOUT_NOW",
    "DECLINED",
    "GIVES_A_TIME",
    "LOST_AFTER",
    "SEND_JOB",
    "STALE",
    "SWITCHED_OFF",
    "TOO_LATE",
    "UNANSWERED",
    "Sent",
    "about_now",
    "address",
    "agreed",
    "answered_on_call",
    "close_lost",
    "confirmed_at",
    "connection",
    "details_for",
    "goes_by",
    "in_language",
    "latest",
    "not_delivered",
    "pass_on",
    "plan_again",
    "queue",
    "sent_to",
    "shown",
    "still_on",
    "tapped",
    "template_of",
    "uses_whatsapp",
    "wants_whatsapp",
    "with_phone",
    "write",
    "wrote",
]
