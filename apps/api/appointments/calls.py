"""The calls an appointment places, through the call-back tick (docs/APPOINTMENTS.md §3).

No second dial path. A due call becomes a `scheduled_callbacks` row keyed
`appointment:<id>:<version>:<kind>:<attempt>`; `workers/callbacks` puts it through the gate and
dials it, and asks `still_wanted` first. `settle` then reads what became of it off that row and
its call.

One call speaks of every booking of its number close to the one it is placed for (D-1370): each of
those rows carries its `call_key`, is asked about on it, and is settled by it.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, clock_words, ist_wall_clock
from whyb_shared.spoken_numbers import said_at, said_when
from whyb_shared.spoken_style import booking_line_in

from apps.api.actions.execution import agent_language
from apps.api.appointments import messages, rules, service
from apps.api.appointments import settings as own
from apps.api.appointments.models import CALL_KINDS, MESSAGE_KINDS, CallKind
from apps.api.callbacks import service as callbacks
from apps.api.compliance.models import CALLBACK_SUPPRESSED_REASON
from apps.api.compliance.service import PERSON_LEVEL_REFUSALS
from apps.api.core.logging import get_logger
from apps.api.crm.outcomes import unserved_sql
from apps.api.db.base import uuid7
from apps.api.db.session import session_tenant
from apps.api.tenancy.own_words import words_for

log = get_logger(__name__)

KEY_PREFIX: Final = "appointment:"
#: At most this many of one account's calls are booked per tick; the next takes the rest.
BOOKED_PER_TICK: Final = 50
#: What the client reads on a call that was stood down before it was dialled.
STALE_REASON: Final = "The booking changed, so this call was not needed."
#: And on a reminder nobody may place before the time it reminds of.
NO_TIME_LEFT_REASON: Final = "They could not be called before their time."


@dataclass(frozen=True, slots=True)
class CallRef:
    appointment_id: UUID
    version: int
    kind: CallKind
    attempt: int


def key_of(ref: CallRef) -> str:
    return f"{KEY_PREFIX}{ref.appointment_id}:{ref.version}:{ref.kind}:{ref.attempt}"


def parse_key(key: str | None) -> CallRef | None:
    if not key or not key.startswith(KEY_PREFIX):
        return None
    parts = key.removeprefix(KEY_PREFIX).split(":")
    if len(parts) != 4 or parts[2] not in CALL_KINDS:
        return None
    try:
        return CallRef(UUID(parts[0]), int(parts[1]), parts[2], int(parts[3]))
    except ValueError:
        return None


# --- booking what is due -------------------------------------------------------------------


async def _somebody_arrived(session: AsyncSession, now: datetime) -> bool:
    """Has anybody booked for today been marked as arrived today? A desk that marks nobody would
    have everyone in its waiting room rung to ask where they are, and one that ticks yesterday's
    this morning is not marking today's."""
    start, end = service.day_bounds(ist_wall_clock(now).date())
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointments WHERE arrived_at >= :start "
                "AND arrived_at < :end AND starts_at >= :start AND starts_at < :end)"
            ),
            {"start": start, "end": end},
        )
    )


async def _marked_since(session: AsyncSession, row: service.Row) -> bool:
    """Has anybody been marked as arrived since this booking's time? Then its desk was marking when
    this person should have come, and theirs was not. One marked in the morning says nothing of the
    afternoon, and "we missed you" to somebody who came is worse than no message."""
    start, end = service.day_bounds(ist_wall_clock(row.starts_at).date())
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointments WHERE arrived_at >= :since "
                "AND arrived_at < :end AND starts_at >= :start AND starts_at < :end)"
            ),
            {"since": row.starts_at, "start": start, "end": end},
        )
    )


async def book_due(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    rows = (
        await session.execute(
            text(
                "SELECT id FROM appointments WHERE next_call_at <= :now AND call_booked_at IS NULL "
                "ORDER BY next_call_at, starts_at, id LIMIT :n FOR UPDATE SKIP LOCKED"
            ),
            {"now": now, "n": BOOKED_PER_TICK},
        )
    ).scalars()
    due = [UUID(str(row)) for row in rows]
    if not due:
        return 0
    resolved = await own.resolve(session, tenant_id=tenant_id)
    marks_arrivals = await _somebody_arrived(session, now)
    booked = 0
    for appointment_id in due:
        row = await service.get(session, appointment_id)
        if row.call_booked_at is not None:
            # Spoken of on the call just booked for another of this number's.
            continue
        kind = row.call_kind
        assert kind is not None
        if row.phone_e164 is None:
            # Erased, or its number taken away, since the call was planned.
            await _no_call(session, appointment_id, "no_number")
            continue
        if kind == "late" and not (marks_arrivals or row.call_by_person):
            # Not "off": the business has its late calls on, and the page would say otherwise.
            await _no_call(session, appointment_id, "answered")
            continue
        if kind == "late" and not row.call_by_person and await service.no_late_word(session, row):
            await _no_call(session, appointment_id, "answered")
            continue
        if not row.call_by_person and await service.on_a_closed_day(session, row, resolved):
            # Closed since this call was planned: the owner says first what becomes of it.
            await service.replan(session, row, resolved, now=now)
            continue
        assert row.next_call_at is not None
        if kind == "late" and now - row.next_call_at > timedelta(
            minutes=resolved.figures.late_lasts_minutes
        ):
            await _no_call(session, appointment_id, "answered")
            continue
        if not resolved.offered.page or not (row.call_by_person or _switched_on(resolved, kind)):
            await _no_call(session, appointment_id, "off")
            continue
        if (
            kind == "late"
            and not row.call_by_person
            and resolved.figures.late_by == "whatsapp"
            and not await _marked_since(session, row)
        ):
            await _ask_later(session, row, resolved, now=now)
            continue
        if not row.call_by_person and await _goes_in_writing(
            session, row, resolved, tenant_id=tenant_id, now=now
        ):
            continue
        if resolved.agent_id is None:
            await _no_call(session, appointment_id, "no_agent")
            continue
        if not await _booked(
            session, row, tenant_id=tenant_id, agent_id=resolved.agent_id, now=now
        ):
            row = await service.next_version(session, row)
            await _booked(session, row, tenant_id=tenant_id, agent_id=resolved.agent_id, now=now)
        others = (
            await service.also_in_the_call(session, row, within=resolved.one_call, now=now)
            if kind in ("reminder", "late")
            else await service.also_after(session, row)
            if kind == "after"
            else []
        )
        await session.execute(
            text(
                "UPDATE appointments SET next_call_at = NULL, call_booked_at = :now, "
                "call_kind = :kind, call_key = :key, no_call_reason = NULL WHERE id = ANY(:ids)"
            ),
            {
                "ids": [row.id, *others],
                "now": now,
                "kind": kind,
                "key": key_of(CallRef(row.id, row.version, kind, row.call_attempt)),
            },
        )
        booked += 1
    return booked


async def _ask_later(
    session: AsyncSession, row: service.Row, resolved: own.Resolved, *, now: datetime
) -> None:
    """Look again in a while, for as long as that day's calling hours last, whether the desk has
    marked anybody."""
    again = now + timedelta(minutes=resolved.figures.retry_minutes)
    day = ist_wall_clock(row.starts_at).date()
    if rules.next_open(again) != again or ist_wall_clock(again).date() != day:
        await _no_call(session, row.id, "answered")
        return
    await session.execute(
        text("UPDATE appointments SET next_call_at = :at WHERE id = :id"),
        {"id": row.id, "at": again},
    )


async def _goes_in_writing(
    session: AsyncSession,
    row: service.Row,
    resolved: own.Resolved,
    *,
    tenant_id: UUID,
    now: datetime,
) -> bool:
    """Send this one as a WhatsApp where the business has it so. What follows it is planned at once,
    and again when it is known what became of it."""
    kind = row.call_kind
    if kind not in MESSAGE_KINDS:
        return False
    sent = (await messages.about_now(session, row.id)).get(kind)
    by = messages.goes_by(kind, resolved.figures, sent, writes=not row.no_whatsapp)
    if by is None:
        await _no_call(session, row.id, "not_agreed")
        return True
    if by == "call":
        return False
    await messages.queue(session, row.id, kind, tenant_id=tenant_id)
    await service.replan(session, row, resolved, now=now)
    return True


def _switched_on(resolved: own.Resolved, kind: CallKind) -> bool:
    figures = resolved.figures
    on = {
        "reminder": figures.reminder_on,
        "late": figures.late_on,
        "after": figures.after_on,
        # Placed because they asked, whatever is switched on.
        "new_time": True,
    }
    return resolved.shown and on[kind]


async def _booked(
    session: AsyncSession, row: service.Row, *, tenant_id: UUID, agent_id: UUID, now: datetime
) -> bool:
    """Hand this call to the call-back tick; False when one of the same key has been before."""
    assert row.call_kind is not None and row.phone_e164 is not None
    ref = CallRef(row.id, row.version, row.call_kind, row.call_attempt)
    done = await callbacks.book(
        session,
        callback_id=uuid7(),
        tenant_id=tenant_id,
        agent_id=agent_id,
        source_call_id=None,
        source_execution_id=key_of(ref),
        lead_id=row.lead_id,
        phone_e164=row.phone_e164,
        requested_at=now,
        booked_at=now,
        note=None,
        language=None,
    )
    return done is not None


async def _no_call(session: AsyncSession, appointment_id: UUID, why: rules.NoCall) -> None:
    await session.execute(
        text(
            "UPDATE appointments SET next_call_at = NULL, call_booked_at = NULL, call_kind = NULL, "
            "no_call_reason = :why WHERE id = :id"
        ),
        {"id": appointment_id, "why": why},
    )


# --- before the dial -----------------------------------------------------------------------


async def still_wanted(session: AsyncSession, ref: CallRef, *, now: datetime | None = None) -> bool:
    """Asked at the moment of dialling: the booking is as it was when this call was planned, its
    question is still open, a reminder still comes before the time, and calls of this kind have
    not been switched off nor its day closed since."""
    moment = now or datetime.now(UTC)
    row = await service.get(session, ref.appointment_id)
    if row.version != ref.version or row.call_booked_at is None:
        return False
    if row.state in rules.OVER and not (ref.kind == "after" and row.state == "arrived"):
        return False
    # With bookings off for every client (D-1403), not even one somebody pressed for.
    if not own.offered_now().page:
        return False
    if not row.call_by_person:
        resolved = await own.resolve(session, tenant_id=await session_tenant(session))
        if not _switched_on(resolved, ref.kind) or await service.on_a_closed_day(
            session, row, resolved
        ):
            return False
    if ref.kind == "reminder":
        return row.state == "booked" and moment < row.starts_at
    if ref.kind == "new_time":
        return row.state == "wants_time"
    if ref.kind == "after":
        return True
    lasts = timedelta(minutes=(await _figures(session)).late_lasts_minutes)
    if row.state == "wants_time" or moment - row.call_booked_at > lasts:
        return False
    return row.call_by_person or not await service.no_late_word(session, row)


async def _figures(session: AsyncSession) -> rules.Figures:
    return (await own.resolve(session, tenant_id=await session_tenant(session))).figures


async def comes_in_time(session: AsyncSession, ref: CallRef, *, at: datetime) -> bool:
    """Whether a call that has to wait until `at` still comes before the time it reminds of."""
    if ref.kind != "reminder":
        return True
    starts_at = await session.scalar(
        text("SELECT starts_at FROM appointments WHERE id = :id"), {"id": ref.appointment_id}
    )
    return starts_at is not None and at < starts_at


def link_if_wanted(
    ref: CallRef, callback_id: UUID, link: Callable[[AsyncSession, UUID], Awaitable[None]]
) -> Callable[[AsyncSession, UUID], Awaitable[None]]:
    """`dispatch_call`'s last word before the phone can ring: the booking asked about once more, for
    a change made while the gate was deciding."""

    async def linked(session: AsyncSession, call_id: UUID) -> None:
        if not await still_wanted(session, ref):
            raise callbacks.CallbackNoLongerClaimedError(callback_id)
        await link(session, call_id)

    return linked


async def what_for(
    session: AsyncSession, ref: CallRef, *, agent_id: UUID
) -> tuple[str, str | None]:
    """What the agent is told this call is for: the day and time of every booking it speaks of, and
    nothing of what a visit is about, because whoever picks up may not be the person. And whom to
    ask for, where the desk wrote it: one phone may hold bookings for a whole family."""
    asked = [row for row in await service.of_call(session, key_of(ref)) if row.call_booked_at]
    rows = asked or [await service.get(session, ref.appointment_id)]
    row = rows[0]
    language = await agent_language(session, agent_id)
    now, tenant_id = datetime.now(UTC), await session_tenant(session)
    line = (
        await line_for(
            session, ref.kind, row.starts_at, tenant_id=tenant_id, language=language, now=now
        )
        if ref.kind in ("reminder", "late")
        else ""
    )
    words = await words_for(session, tenant_id)
    if len(rows) == 1 or ref.kind in ("after", "new_time"):
        name = await name_to_say(session, row)
        return brief(row, ref.kind, booking=words.booking, line=line, now=now), name
    each = [
        _Told(
            row=one,
            name=await name_to_say(session, one),
            said=said_when(one.starts_at, language, now=now) or _when(one.starts_at, now),
        )
        for one in rows
    ]
    told = brief_of_several(each, ref.kind, bookings=words.bookings, line=line, now=now)
    return told, next((one.name for one in each if one.name), None)


async def name_to_say(session: AsyncSession, row: service.Row) -> str | None:
    """The name a call may say, one a person typed as a name. Not once its title was changed in the
    calendar, unless it was changed here after that."""
    if row.source not in rules.NAMED_BY_A_PERSON:
        return None
    last = await session.scalar(
        text(
            "SELECT by_kind FROM appointment_steps WHERE appointment_id = :id "
            "AND kind IN ('edited', 'new_number') ORDER BY at DESC, id DESC LIMIT 1"
        ),
        {"id": row.id},
    )
    return row.name if last != "calendar" else None


async def line_for(
    session: AsyncSession,
    kind: CallKind,
    at: datetime,
    *,
    tenant_id: UUID,
    language: str | None,
    now: datetime,
) -> str:
    """The approved line of this call with the business's own words in it, or ""."""
    when = said_when(at, language, now=now) or _when(at, now)
    local = ist_wall_clock(at)
    today = local.date() == ist_wall_clock(now).date()
    business = await session.scalar(
        text("SELECT name FROM organizations WHERE id = :id"), {"id": tenant_id}
    )
    return booking_line_in(
        language,
        kind,
        booking=(await words_for(session, tenant_id)).booking,
        business=str(business or ""),
        when=when,
        # The time alone means today's.
        time=said_at(local, language) if today else when,
    )


def _when(at: datetime, now: datetime) -> str:
    local = at.astimezone(IST)
    days = (local.date() - ist_wall_clock(now).date()).days
    day = {0: "today", 1: "tomorrow"}.get(days, f"on {local:%A} {local.day} {local:%B}")
    return f"{day} at {clock_words(local).lower()}"


def brief(row: service.Row, kind: CallKind, *, booking: str, line: str, now: datetime) -> str:
    when = _when(row.starts_at, now)
    whom = f" It is with {row.with_whom}." if row.with_whom else ""
    if kind == "after":
        return (
            f"First make sure it is them. They came {when} for their {booking}.{whom} Ask how it "
            "went and what they thought, answer their questions from what you know, and note what "
            "they want next. To anyone else say only that you will call again, and never what the "
            f"{booking} was for."
        )
    if kind == "new_time":
        was = "is" if row.starts_at > now else "was"
        return (
            f"First make sure it is them. They answered our WhatsApp that they want another time "
            f"for their {booking}, which {was} {when}.{whom} Ask which day and time suits them and "
            "give both to answer_booking with new_time. To anyone else say only that you will call "
            f"again, and never what the {booking} is for. Nothing else from your script."
        )
    asks = (
        f"Their {booking} is {when}.{whom} Remind them and ask only if they are coming."
        if kind == "reminder"
        else f"Their {booking} was {when} and they have not come.{whom} Ask only if they are still "
        "coming or want another time."
    )
    said = f' Say it like this: "{line}"' if line else ""
    return (
        f"First make sure it is them. {asks}{said} Record their answer with answer_booking. To "
        f"anyone else say only that you will call again, and never what the {booking} is for. "
        "Nothing else from your script."
    )


@dataclass(frozen=True, slots=True)
class _Told:
    row: service.Row
    name: str | None
    #: Its day and time as this call's language says them.
    said: str


def brief_of_several(
    each: list[_Told], kind: CallKind, *, bookings: str, line: str, now: datetime
) -> str:
    """One call about every booking of this number close together: all of them are said, and what
    they answer is kept for the ones they mean."""
    listed = "; ".join(
        _when(one.row.starts_at, now)
        + (f" for {one.name}" if one.name else "")
        + (f" with {one.row.with_whom}" if one.row.with_whom else "")
        for one in each
    )
    asks = (
        f"They have {len(each)} {bookings} close together: {listed}. Tell them every one on this "
        "call and ask only if they are coming to them all."
        if kind == "reminder"
        else f"They had {len(each)} {bookings} and have not come: {listed}. Ask only if they are "
        "still coming or want another time."
    )
    others = ", ".join(f'"{one.said}"' for one in each[1:])
    said = f' Say the first like this: "{line}" Then say the others: {others}.' if line else ""
    return (
        f"First make sure it is them, or whoever answers for them. {asks}{said} Record their "
        "answer with answer_booking: a yes is for all of them. For one of them alone, and to "
        "cancel or move, give which: its name or time as written here, or all. To anyone else say "
        f"only that you will call again, and never what the {bookings} are for. Nothing else from "
        "your script."
    )


# --- after it ------------------------------------------------------------------------------

#: `unplaced`: no phone rang. `unsure`: one may have, so it is not tried again.
Ended = Literal["answered", "missed", "refused", "unplaced", "unsure"]

_ENDED_SQL: Final = text(
    "SELECT s.status, s.last_refusal_rule, s.last_refusal_reason, c.id AS call_id, "
    "c.status AS call_status, "
    f"(c.status = 'completed' AND coalesce(c.outcome_tag, '') <> 'missed' AND NOT "
    f"{unserved_sql('c')}) AS spoke "
    "FROM scheduled_callbacks s LEFT JOIN calls c ON c.id = s.last_call_id "
    "WHERE s.source_execution_id = :key"
)


async def settle(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """Read back every call booked and not yet read, and plan what follows."""
    rows = (
        await session.execute(
            text(
                "SELECT id FROM appointments WHERE call_booked_at IS NOT NULL ORDER BY id "
                "LIMIT :n FOR UPDATE SKIP LOCKED"
            ),
            {"n": BOOKED_PER_TICK * 4},
        )
    ).scalars()
    waiting = [UUID(str(row)) for row in rows]
    if not waiting:
        return 0
    # Imported here: the call-back tick reaches this module.
    from apps.workers.callbacks import CANCELLED_BY_CALLER_REASON

    said_no: dict[str, rules.NoCall] = {
        CALLBACK_SUPPRESSED_REASON: "refused",
        CANCELLED_BY_CALLER_REASON: "answered",
        NO_TIME_LEFT_REASON: "too_late",
    }
    resolved = await own.resolve(session, tenant_id=tenant_id)
    done = 0
    for appointment_id in waiting:
        row = await service.get(session, appointment_id)
        assert row.call_kind is not None and row.call_booked_at is not None
        ref = CallRef(row.id, row.version, row.call_kind, row.call_attempt)
        key = row.call_key or key_of(ref)
        found = (await session.execute(_ENDED_SQL, {"key": key})).first()
        if found is not None and found.status in callbacks.LIVE_STATUSES:
            continue
        call_id = UUID(str(found.call_id)) if found is not None and found.call_id else None
        if found is not None and found.status == "cancelled":
            await _called_off(
                session,
                row,
                ref,
                said_no=said_no.get(str(found.last_refusal_reason)),
                resolved=resolved,
                tenant_id=tenant_id,
                now=now,
            )
            continue
        ended = _ended(found)
        await _record(
            session,
            row,
            ref,
            ended,
            rule=found.last_refusal_rule if found is not None else None,
            call_id=call_id,
            resolved=resolved,
            tenant_id=tenant_id,
            now=now,
        )
        done += 1
    return done


def _ended(found: Any) -> Ended:
    if found is None or found.status == "missed":
        return "unplaced"
    if found.status == "refused":
        return "refused"
    if found.status == "failed" and found.call_status not in ("completed", "no_answer"):
        return "unplaced" if found.call_status in (None, "failed") else "unsure"
    return "answered" if found.spoke else "missed"


async def _called_off(
    session: AsyncSession,
    row: service.Row,
    ref: CallRef,
    *,
    said_no: rules.NoCall | None,
    resolved: own.Resolved,
    tenant_id: UUID,
    now: datetime,
) -> None:
    """Stopped before it was dialled. By what changed here: planned again as the booking stands
    now. By the person, who may not be called or told us on a call of theirs not to ring back:
    they are not planned again, and `said_no` is why. For want of time before it: a late call may
    still follow."""
    await _read_back(session, row, rang=False)
    if said_no is not None:
        await service.note(
            session, row.id, f"{ref.kind}_refused", service.SYSTEM, tenant_id=tenant_id
        )
        if said_no == "too_late":
            fresh = await service.get(session, row.id)
            await service.replan(session, fresh, resolved, now=now)
            if (await service.get(session, row.id)).next_call_at is not None:
                return
        await _no_call(session, row.id, said_no)
        return
    await service.replan(session, await service.get(session, row.id), resolved, now=now)


async def _read_back(session: AsyncSession, row: service.Row, *, rang: bool) -> None:
    """The call is over. Counted here and not when it is booked: one the gate holds for hours, or
    turns away, is no call they had."""
    await session.execute(
        text(
            "UPDATE appointments SET call_booked_at = NULL, "
            "calls_made = calls_made + CAST(:rang AS int) WHERE id = :id"
        ),
        {"id": row.id, "rang": int(rang)},
    )


async def _record(
    session: AsyncSession,
    row: service.Row,
    ref: CallRef,
    ended: Ended,
    *,
    rule: str | None,
    call_id: UUID | None,
    resolved: own.Resolved,
    tenant_id: UUID,
    now: datetime,
) -> None:
    by = service.Actor("agent", call_id=call_id)
    rang = ended not in ("unplaced", "refused")
    await _read_back(session, row, rang=rang)
    if ended == "answered":
        await session.execute(
            text("UPDATE appointments SET asked_at = :now WHERE id = :id"),
            {"id": row.id, "now": now},
        )
    if ended in ("missed", "unplaced"):
        planned = rules.Planned(ref.kind, row.call_booked_at or now, ref.attempt)
        again = rules.next_try(
            planned,
            starts_at=row.starts_at,
            figures=resolved.figures,
            now=now,
            asked_for=row.call_by_person,
        )
        still = {"after": "arrived", "new_time": "wants_time"}.get(ref.kind, "booked")
        if again is not None and row.state == still:
            if rang:
                await service.note(session, row.id, f"{ref.kind}_tried", by, tenant_id=tenant_id)
            await session.execute(
                text(
                    "UPDATE appointments SET call_kind = :kind, call_attempt = :attempt, "
                    "call_by_person = :person, next_call_at = :at, "
                    "no_call_reason = NULL WHERE id = :id"
                ),
                {
                    "id": row.id,
                    "kind": again.kind,
                    "attempt": again.attempt,
                    "at": again.at,
                    # What they asked for is a call each time it is tried.
                    "person": row.call_by_person and again.kind != "reminder",
                },
            )
            return
    kind = "answered" if ended == "answered" else "missed" if rang else "refused"
    await service.note(session, row.id, f"{ref.kind}_{kind}", by, tenant_id=tenant_id)
    if ref.kind == "reminder" and kind == "missed" and row.state == "booked":
        await session.execute(
            text("UPDATE appointments SET state = 'no_answer', updated_at = now() WHERE id = :id"),
            {"id": row.id},
        )
    fresh = await service.get(session, row.id)
    await service.replan(session, fresh, resolved, now=now)
    if kind == "refused":
        why: rules.NoCall = "refused" if rule in PERSON_LEVEL_REFUSALS else "account"
        if ended == "unplaced" and fresh.starts_at - now < resolved.figures.least_notice:
            # Not made in time. With time left it waits as the account's own stop does, for
            # `service.replan_stopped` to plan it again.
            why = "too_late"
        await _no_call(session, row.id, why)
    elif ref.kind == "after" and kind == "missed" and row.call_by_person:
        await _no_call(session, row.id, rules.NOT_REACHED)
    log.info(
        "appointment_call_ended",
        extra={"appointment_id": str(row.id), "kind": ref.kind, "ended": ended},
    )


__all__ = [
    "KEY_PREFIX",
    "NO_TIME_LEFT_REASON",
    "STALE_REASON",
    "CallRef",
    "book_due",
    "brief",
    "brief_of_several",
    "comes_in_time",
    "key_of",
    "line_for",
    "link_if_wanted",
    "name_to_say",
    "parse_key",
    "settle",
    "still_wanted",
    "what_for",
]
