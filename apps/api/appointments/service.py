"""Everything that changes an appointment (docs/APPOINTMENTS.md).

One writer: a person on the page, the agent on a call, an uploaded list and Google all come
through here, so each change does the same things in one transaction: the row, its line in the
history, the next call worked out again (`replan`), and the calendar told (`PUSH_JOB`), with the
client's sheet where the booking stands in one (`sheet_row`).

A row is locked before it is changed. `version` goes up with every change of time, person or
state: a call booked for an older one is stood down (`calls.still_wanted`), and the calendar holds
the version it was last given.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, ist_wall_clock

from apps.api.appointments import messages as booking_messages
from apps.api.appointments import rules, sheet_row
from apps.api.appointments import settings as own
from apps.api.appointments.messages import ABOUT_NOW
from apps.api.appointments.models import By, CallKind, Source, State
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.crm.lead_definition import DESK_ACTOR, lead_source_of_call
from apps.api.crm.one_call import make_lead
from apps.api.crm.outcomes import unserved_sql
from apps.api.crm.service import count_goal_on_call, emit_lead_updated, set_lead_status
from apps.api.db.base import uuid7
from apps.api.db.session import session_tenant
from apps.api.db.transition import _identifier
from apps.api.reliability.service import enqueue_outbox

log = get_logger(__name__)

#: Gives one appointment's present state to its calendar (`workers/appointments.push_appointment`).
PUSH_JOB: Final = "push_appointment"

_COLUMNS: Final = (
    "id, lead_id, name, phone_e164, starts_at, ends_at, with_whom, state, wanted_at, "
    "wanted_words, asked_at, answered_at, arrived_at, cancelled_at, source, agent_id, "
    "source_call_id, version, call_kind, call_attempt, next_call_at, call_booked_at, "
    "call_by_person, call_key, no_call_reason, no_whatsapp, calls_made, credential_id, "
    "calendar_id, event_id, event_etag, event_synced_version, calendar_problem, created_at, "
    "updated_at"
)


@dataclass(frozen=True, slots=True)
class Row:
    id: UUID
    lead_id: UUID | None
    name: str | None
    phone_e164: str | None
    starts_at: datetime
    ends_at: datetime
    with_whom: str | None
    state: State
    wanted_at: datetime | None
    wanted_words: str | None
    asked_at: datetime | None
    answered_at: datetime | None
    arrived_at: datetime | None
    cancelled_at: datetime | None
    source: Source
    agent_id: UUID | None
    source_call_id: UUID | None
    version: int
    call_kind: CallKind | None
    call_attempt: int
    next_call_at: datetime | None
    call_booked_at: datetime | None
    call_by_person: bool
    call_key: str | None
    no_call_reason: str | None
    no_whatsapp: bool
    calls_made: int
    credential_id: UUID | None
    calendar_id: str | None
    event_id: str | None
    event_etag: str | None
    event_synced_version: int | None
    calendar_problem: str | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class Actor:
    """Who made a change: a person of the account, the agent, the caller, Google or us."""

    kind: By
    user_id: UUID | None = None
    call_id: UUID | None = None


SYSTEM: Final = Actor("system")
CALENDAR: Final = Actor("calendar")


def _row(found: Any) -> Row:
    return Row(**dict(found))


def not_found() -> ProblemError:
    return ProblemError.not_found("booking")


# --- reading ------------------------------------------------------------------------------


async def get(session: AsyncSession, appointment_id: UUID, *, lock: bool = False) -> Row:
    found = (
        (
            await session.execute(
                text(
                    f"SELECT {_COLUMNS} FROM appointments WHERE id = :id"
                    + (" FOR UPDATE" if lock else "")
                ),
                {"id": appointment_id},
            )
        )
        .mappings()
        .first()
    )
    if found is None:
        raise not_found()
    return _row(found)


def day_bounds(day: date) -> tuple[datetime, datetime]:
    start = datetime.combine(day, datetime.min.time(), IST)
    return start, start + timedelta(days=1)


#: The most of one day a page shows: past a desk's whole day, and a bound on the read.
DAY_LIMIT: Final = 500


#: The bookings the owner has to do something about. Bind `**_NEEDS_OWNER`.
_NEEDS_OWNER_SQL: Final = "(state = ANY(:needs) OR coalesce(no_call_reason = ANY(:reasons), false))"
_NEEDS_OWNER: Final = {
    "needs": sorted(rules.NEEDS_OWNER),
    "reasons": sorted(rules.OWNER_REASONS),
}


async def of_day(session: AsyncSession, day: date) -> list[Row]:
    """The day's bookings in time order. On one with more than `DAY_LIMIT`, who needs the owner
    and who is still to come before those who came or cancelled; `counts_of` counts them all."""
    start, end = day_bounds(day)
    rows = (
        await session.execute(
            text(
                f"SELECT * FROM (SELECT {_COLUMNS} FROM appointments WHERE starts_at >= :start "
                f"AND starts_at < :end ORDER BY {_NEEDS_OWNER_SQL} DESC, state = ANY(:over), "
                "starts_at < now(), starts_at, id LIMIT :n) shown ORDER BY starts_at, id"
            ),
            {
                "start": start,
                "end": end,
                **_NEEDS_OWNER,
                "over": sorted(rules.OVER),
                "n": DAY_LIMIT,
            },
        )
    ).mappings()
    return [_row(row) for row in rows]


#: The most days a calendar shows at once: six weeks of a month.
SPAN_DAYS: Final = 42
#: The most bookings one answer holds, shared out over its days: a week is read whole for a desk of
#: 200 a day, a month is a glance and says how many more there are.
SPAN_LIMIT: Final = 1400
#: The most people a calendar can be narrowed to.
SPAN_PEOPLE: Final = 30


@dataclass(frozen=True, slots=True)
class SpanDay:
    total: int
    needs_you: int
    cancelled: int


@dataclass(frozen=True, slots=True)
class Span:
    days: dict[date, SpanDay]
    #: In time order, at most `SPAN_LIMIT // days` of each day.
    rows: list[Row]
    #: Everybody a booking of these days is with, whoever was asked for.
    with_whom: list[str]


async def of_span(
    session: AsyncSession, first: date, days: int, *, with_whom: str | None = None
) -> Span:
    """The bookings of some days in a row, for a calendar; `with_whom`, those of one person."""
    start, _ = day_bounds(first)
    bounds = {"start": start, "end": start + timedelta(days=days)}
    within = "starts_at >= :start AND starts_at < :end"
    theirs = "(CAST(:who AS text) IS NULL OR with_whom = :who)"
    on = "CAST(starts_at AT TIME ZONE 'Asia/Kolkata' AS date)"
    counted = await session.execute(
        text(
            f"SELECT {on}, count(*) FILTER (WHERE state <> 'cancelled'), "
            f"count(*) FILTER (WHERE state <> 'cancelled' AND {_NEEDS_OWNER_SQL}), "
            "count(*) FILTER (WHERE state = 'cancelled') "
            f"FROM appointments WHERE {within} AND {theirs} GROUP BY 1"
        ),
        {**bounds, "who": with_whom, **_NEEDS_OWNER},
    )
    held = {row[0]: SpanDay(int(row[1]), int(row[2]), int(row[3])) for row in counted}
    found = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM (SELECT *, row_number() OVER (PARTITION BY {on} "
                f"ORDER BY starts_at, id) AS nth FROM appointments WHERE {within} AND {theirs}) "
                "shown WHERE nth <= :each ORDER BY starts_at, id"
            ),
            {**bounds, "who": with_whom, "each": SPAN_LIMIT // days},
        )
    ).mappings()
    names = await session.scalars(
        text(
            f"SELECT DISTINCT with_whom FROM appointments WHERE {within} "
            "AND with_whom IS NOT NULL ORDER BY with_whom LIMIT :n"
        ),
        {**bounds, "n": SPAN_PEOPLE},
    )
    return Span(days=held, rows=[_row(row) for row in found], with_whom=list(names))


async def counts_of(session: AsyncSession, day: date) -> tuple[dict[State, int], int]:
    """How many of the day's bookings stand in each state, however many there are, and how many of
    them need the owner."""
    start, end = day_bounds(day)
    rows = await session.execute(
        text(
            f"SELECT state, count(*), count(*) FILTER (WHERE {_NEEDS_OWNER_SQL}) "
            "FROM appointments WHERE starts_at >= :start AND starts_at < :end GROUP BY state"
        ),
        {"start": start, "end": end, **_NEEDS_OWNER},
    )
    found = rows.all()
    return {row[0]: int(row[1]) for row in found}, sum(int(row[2]) for row in found)


async def per_day(session: AsyncSession, first: date, days: int) -> dict[date, tuple[int, int]]:
    """How many stand on each day, and how many of those need the owner."""
    start, _ = day_bounds(first)
    rows = await session.execute(
        text(
            "SELECT CAST(starts_at AT TIME ZONE 'Asia/Kolkata' AS date) AS day, count(*), "
            f"count(*) FILTER (WHERE {_NEEDS_OWNER_SQL}) FROM appointments "
            "WHERE starts_at >= :start AND starts_at < :end AND state <> 'cancelled' GROUP BY 1"
        ),
        {
            "start": start,
            "end": start + timedelta(days=days),
            **_NEEDS_OWNER,
        },
    )
    return {row[0]: (int(row[1]), int(row[2])) for row in rows}


#: The most bookings of one number held for one question: past a family's, or a course of visits.
_OF_ONE_PHONE: Final = 50


async def ahead_for_phone(session: AsyncSession, phone_e164: str, *, now: datetime) -> list[Row]:
    """The bookings somebody on the phone may mean, held for the change they ask for: those ahead,
    and one whose time passed a little while ago, for a person ringing to say they are late."""
    after = timedelta(minutes=get_settings().appointment_change_after_minutes)
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM appointments WHERE phone_e164 = :phone "
                "AND starts_at > :since AND state NOT IN ('arrived', 'cancelled') "
                "ORDER BY starts_at, id LIMIT :n FOR UPDATE"
            ),
            {"phone": phone_e164, "since": now - after, "n": _OF_ONE_PHONE},
        )
    ).mappings()
    return [_row(row) for row in rows]


async def of_call(session: AsyncSession, call_key: str, *, lock: bool = False) -> list[Row]:
    """The bookings one call speaks of (D-1370), each as it stands now."""
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM appointments WHERE call_key = :key "
                "ORDER BY starts_at, id" + (" FOR UPDATE" if lock else "")
            ),
            {"key": call_key},
        )
    ).mappings()
    return [_row(row) for row in rows]


async def also_in_the_call(
    session: AsyncSession, row: Row, *, within: timedelta, now: datetime
) -> list[UUID]:
    """The other bookings of this number that the call about to go out for `row` speaks of too:
    those no further than `within` from it whose question is still open. A late call asks only of
    the ones whose time has come. One being changed at this instant is left to its own call."""
    late = row.call_kind == "late"
    found = await session.execute(
        text(
            "SELECT id FROM appointments WHERE phone_e164 = :phone AND id <> :id "
            "AND call_booked_at IS NULL AND state = ANY(:states) "
            "AND no_call_reason IS DISTINCT FROM 'closed_day' "
            "AND starts_at BETWEEN :first AND :last AND (starts_at <= :now) = :late "
            "ORDER BY starts_at, id FOR UPDATE SKIP LOCKED"
        ),
        {
            "phone": row.phone_e164,
            "id": row.id,
            "states": sorted(rules.AWAITED if late else rules.UNANSWERED),
            "first": row.starts_at - within,
            "last": row.starts_at + within,
            "now": now,
            "late": late,
        },
    )
    return [UUID(str(one)) for one in found.scalars()]


async def also_after(session: AsyncSession, row: Row) -> list[UUID]:
    """The other visits of that day under this number whose own word after them is planned: one
    call asks how all of them went."""
    start, end = day_bounds(ist_wall_clock(row.starts_at).date())
    found = await session.execute(
        text(
            "SELECT id FROM appointments WHERE phone_e164 = :phone AND id <> :id "
            "AND state = 'arrived' AND call_kind = 'after' AND next_call_at IS NOT NULL "
            "AND call_booked_at IS NULL AND starts_at >= :start AND starts_at < :end "
            "ORDER BY starts_at, id FOR UPDATE SKIP LOCKED"
        ),
        {"phone": row.phone_e164, "id": row.id, "start": start, "end": end},
    )
    return [UUID(str(one)) for one in found.scalars()]


async def _call_once(
    session: AsyncSession, phone_e164: str, resolved: own.Resolved, *, now: datetime
) -> None:
    """Reminders of one number that go out as one call show one minute, the first one's; one whose
    company has moved away has its own again. A next try keeps the minute it was given."""
    rows = (
        await session.execute(
            text(
                "SELECT id, starts_at, next_call_at FROM appointments WHERE phone_e164 = :phone "
                "AND state = 'booked' AND call_kind = 'reminder' AND next_call_at IS NOT NULL "
                "AND call_booked_at IS NULL AND call_attempt = 0 AND NOT call_by_person "
                "AND starts_at > :now "
                # The call after a WhatsApp waits for its reply, not for the reminder's minute.
                "AND NOT EXISTS (SELECT 1 FROM appointment_messages m "
                "WHERE m.appointment_id = appointments.id AND m.kind = 'reminder' "
                f"AND {ABOUT_NOW}) "
                "ORDER BY starts_at, id FOR UPDATE SKIP LOCKED"
            ),
            {"phone": phone_e164, "now": now},
        )
    ).all()
    figures = resolved.figures
    talked = await _took_the_time(session, [row.id for row in rows])
    first: datetime | None = None
    at = now
    for appointment_id, starts_at, planned in rows:
        alone = (
            rules.reminder_at(starts_at, figures, now=now, talked_at=talked.get(appointment_id))
            or planned
        )
        if first is None or starts_at - first > resolved.one_call:
            first, at = starts_at, alone
        if planned != at:
            await session.execute(
                text("UPDATE appointments SET next_call_at = :at WHERE id = :id"),
                {"at": at, "id": appointment_id},
            )


async def on_do_not_call(session: AsyncSession, phones: Sequence[str]) -> set[str]:
    if not phones:
        return set()
    held = await session.execute(
        text("SELECT phone_e164 FROM dnc_list WHERE phone_e164 = ANY(:phones)"),
        {"phones": list(phones)},
    )
    return {str(phone) for phone in held.scalars()}


async def never_rung(session: AsyncSession, rows: Sequence[Row]) -> frozenset[UUID]:
    """Those of `rows` with a call planned to a number on the do-not-call list, which the gate
    will refuse. Asked when they are shown: numbers join and leave that list by many doors."""
    planned = {row.id: row.phone_e164 for row in rows if row.next_call_at and row.phone_e164}
    held = await on_do_not_call(session, list(planned.values()))
    return frozenset(row_id for row_id, phone in planned.items() if phone in held)


# --- the history ---------------------------------------------------------------------------


async def note(
    session: AsyncSession,
    appointment_id: UUID,
    kind: str,
    by: Actor,
    *,
    tenant_id: UUID,
    from_at: datetime | None = None,
    to_at: datetime | None = None,
    talked: bool = False,
) -> None:
    await session.execute(
        text(
            "INSERT INTO appointment_steps (id, tenant_id, appointment_id, kind, by_kind, by_user, "
            "call_id, from_at, to_at, talked) VALUES (:id, :tid, :aid, :kind, :by, :user, :call, "
            ":from_at, :to_at, :talked)"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "aid": appointment_id,
            "kind": kind,
            "by": by.kind,
            "user": by.user_id,
            "call": by.call_id,
            "from_at": from_at,
            "to_at": to_at,
            "talked": talked,
        },
    )


# --- the next call -------------------------------------------------------------------------


async def replan(session: AsyncSession, row: Row, resolved: own.Resolved, *, now: datetime) -> None:
    """Work the next call out again. A call already booked for this version is left to finish."""
    if row.call_booked_at is not None:
        return
    made = (
        await session.execute(
            text(
                "SELECT kind, count(*), max(at) FROM appointment_steps WHERE appointment_id = :id "
                "AND kind IN ('reminder_tried', 'reminder_answered', 'reminder_missed', "
                "'reminder_refused', 'late_answered', 'late_missed', 'late_refused', "
                "'after_answered', 'after_missed', 'after_refused', 'stopped') "
                "AND at >= coalesce((SELECT max(at) FROM appointment_steps "
                "WHERE appointment_id = :id AND kind IN ('booked', 'moved', 'new_number')), "
                "'-infinity') GROUP BY kind"
            ),
            {"id": row.id},
        )
    ).all()
    tried = next(((int(n), last) for kind, n, last in made if kind == "reminder_tried"), None)
    ended = {str(kind) for kind, _, _ in made} - {"reminder_tried"}
    if row.no_call_reason == "account":
        # The account's calls were stopped, so nobody was rung: that question is still to be asked.
        ended -= {"reminder_refused", "late_refused"}

    messages = await booking_messages.about_now(session, row.id)
    asked_in_writing = messages.get("reminder")
    figures = resolved.figures

    def plan(*, reminded: bool) -> rules.Planned | rules.NoCall:
        return rules.plan(
            state=row.state,
            starts_at=row.starts_at,
            figures=resolved.figures,
            now=now,
            has_number=row.phone_e164 is not None,
            reminded=reminded,
            called_late="late" in messages or any(kind.startswith("late_") for kind in ended),
            closed=closed,
            talked_at=talked_at,
            arrived_at=row.arrived_at,
            answered_at=row.answered_at,
            after_done="after" in messages or any(kind.startswith("after_") for kind in ended),
        )

    closed = await on_a_closed_day(session, row, resolved)
    talked_at = (await _took_the_time(session, [row.id])).get(row.id)

    reminded = any(kind.startswith("reminder_") for kind in ended)
    planned = plan(reminded=reminded)
    if (
        asked_in_writing is not None
        and not reminded
        and tried is None
        and row.state == "booked"
        and row.starts_at > now
        and not closed
        and row.phone_e164 is not None
    ):
        if asked_in_writing.may_be_there:
            planned = _after_its_whatsapp(row, asked_in_writing, figures, now=now) or plan(
                reminded=True
            )
        elif figures.reminder_by == "whatsapp":
            planned = plan(reminded=True)
            planned = "no_whatsapp" if planned == "answered" else planned
        else:
            # Its minute came and no WhatsApp could go, so the call goes in its place.
            at = rules.next_open(now)
            if row.starts_at - at >= figures.least_notice:
                planned = rules.Planned("reminder", at)
    if tried is not None and isinstance(planned, rules.Planned) and planned.kind == "reminder":
        # Rung already and not reached: the wait and the count go on from there.
        again = rules.next_try(
            rules.Planned("reminder", tried[1], tried[0] - 1),
            starts_at=row.starts_at,
            figures=resolved.figures,
            now=tried[1],
        )
        planned = (
            plan(reminded=True)
            if again is None
            else rules.Planned("reminder", max(again.at, now), again.attempt)
        )
    if row.no_whatsapp and isinstance(planned, rules.Planned):
        last = asked_in_writing if planned.kind == "reminder" else None
        by = booking_messages.goes_by(planned.kind, figures, last, writes=False)
        if by is None and planned.kind == "reminder":
            planned = plan(reminded=True)
            planned = "not_agreed" if planned == "answered" else planned
        elif by is None:
            planned = "not_agreed"
    if isinstance(planned, rules.Planned) and ("stopped" in ended or not resolved.shown):
        planned = "off"
    if isinstance(planned, rules.Planned) and resolved.agent_id is None:
        planned = "no_agent"
    if planned == rules.CLOSED_DAY and row.no_call_reason != rules.CLOSED_DAY:
        await note(
            session, row.id, rules.CLOSED_DAY, SYSTEM, tenant_id=await session_tenant(session)
        )
    await _set_plan(session, row.id, planned)
    if row.phone_e164 is not None:
        await _call_once(session, row.phone_e164, resolved, now=now)


def _after_its_whatsapp(
    row: Row, asked: booking_messages.Sent, figures: rules.Figures, *, now: datetime
) -> rules.Planned | None:
    """The call that follows a reminder sent as a WhatsApp, where both are used: once they have had
    time to answer it. Not once they have answered, by a button or in words."""
    if figures.reminder_by != "both" or asked.answer is not None:
        return None
    at = rules.called_after(asked.at, row.starts_at, figures)
    return None if at is None else rules.Planned("reminder", max(at, now))


async def on_a_closed_day(session: AsyncSession, row: Row, resolved: own.Resolved) -> bool:
    """Whether it falls on a day the business is closed, and nobody of its team has said since it
    was booked or moved there that they are to come all the same (`keep`)."""
    if ist_wall_clock(row.starts_at).date() not in resolved.closed:
        return False
    return not await session.scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM appointment_steps WHERE appointment_id = :id "
            "AND kind = 'kept' AND at >= (SELECT max(at) FROM appointment_steps "
            "WHERE appointment_id = :id AND kind IN ('booked', 'moved')))"
        ),
        {"id": row.id},
    )


async def follow_closed_days(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """After a holiday was added or taken away: what is booked on a day that is closed now is held
    for the owner, and what was held for one that is open is planned again. How many changed."""
    resolved = await own.resolve(session, tenant_id=tenant_id)
    if not resolved.shown:
        return 0
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM appointments WHERE starts_at > :now "
                "AND state = ANY(:awaited) AND call_booked_at IS NULL AND NOT call_by_person "
                "AND (no_call_reason IS NOT DISTINCT FROM 'closed_day' "
                "OR CAST(starts_at AT TIME ZONE 'Asia/Kolkata' AS date) = ANY(:closed)) "
                "ORDER BY id FOR UPDATE"
            ),
            {"now": now, "awaited": sorted(rules.AWAITED), "closed": sorted(resolved.closed)},
        )
    ).mappings()
    changed = 0
    for row in [_row(each) for each in rows]:
        shut = await on_a_closed_day(session, row, resolved)
        if (row.no_call_reason == rules.CLOSED_DAY) != shut:
            if not shut and row.source in _ONE_AT_A_TIME:
                await _in_writing(session, row, resolved, tenant_id=tenant_id, now=now)
            await replan(session, row, resolved, now=now)
            changed += 1
    return changed


async def keep(session: AsyncSession, row: Row, *, tenant_id: UUID, by: Actor) -> Row:
    """They are to come although the business is closed that day: their calls go out as ever."""
    now = datetime.now(UTC)
    await note(session, row.id, "kept", by, tenant_id=tenant_id)
    await session.execute(
        text("UPDATE appointments SET updated_at = now() WHERE id = :id"), {"id": row.id}
    )
    resolved = await own.resolve(session, tenant_id=tenant_id)
    if row.source in _ONE_AT_A_TIME:
        await _in_writing(session, row, resolved, tenant_id=tenant_id, now=now)
    await replan(session, row, resolved, now=now)
    return await get(session, row.id)


async def _took_the_time(session: AsyncSession, ids: Sequence[UUID]) -> dict[UUID, datetime]:
    """When each of these was last told of its time: on the call they took it on, or by the WhatsApp
    that gave it in writing, at the minute it goes. One the desk typed or a list brought says
    nothing of when they last spoke to anybody."""
    rows = await session.execute(
        text(
            "SELECT appointment_id, at FROM (SELECT DISTINCT ON (appointment_id) appointment_id, "
            "at, call_id, talked FROM appointment_steps WHERE appointment_id = ANY(:ids) "
            "AND kind IN ('booked', 'moved', 'new_number') "
            "ORDER BY appointment_id, at DESC, id DESC) AS last WHERE call_id IS NOT NULL OR talked"
        ),
        {"ids": list(ids)},
    )
    told = {UUID(str(appointment_id)): at for appointment_id, at in rows.all()}
    for appointment_id, at in (await booking_messages.confirmed_at(session, ids)).items():
        told[appointment_id] = max(at, told.get(appointment_id, at))
    return told


async def _set_plan(
    session: AsyncSession, appointment_id: UUID, planned: rules.Planned | rules.NoCall
) -> None:
    going = planned if isinstance(planned, rules.Planned) else None
    await session.execute(
        text(
            "UPDATE appointments SET call_kind = :kind, call_attempt = :attempt, "
            "next_call_at = :at, call_booked_at = NULL, call_by_person = false, "
            "no_call_reason = :why WHERE id = :id"
        ),
        {
            "id": appointment_id,
            "kind": going.kind if going else None,
            "attempt": going.attempt if going else 0,
            "at": going.at if going else None,
            "why": None if going else planned,
        },
    )


async def replan_all(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """After a change of the settings: every booking still ahead, or waiting on a late call."""
    resolved = await own.resolve(session, tenant_id=tenant_id)
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM appointments WHERE starts_at > :since "
                "AND state NOT IN ('arrived', 'cancelled') ORDER BY id FOR UPDATE"
            ),
            {"since": now - timedelta(minutes=2 * resolved.figures.late_minutes)},
        )
    ).mappings()
    # One a person asked for goes out whatever the settings now say.
    found = [row for each in rows if not (row := _row(each)).call_by_person]
    for row in found:
        await replan(session, row, resolved, now=now)
    return len(found)


async def follow_switches(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """After one of the console's master switches of bookings changed (D-1403): every plan is worked
    out again, as when the client changes its own settings, and so is the word after a visit for
    those who came and have not had theirs. How many were looked at."""
    looked = await replan_all(session, tenant_id=tenant_id, now=now)
    resolved = await own.resolve(session, tenant_id=tenant_id)
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM appointments WHERE state = 'arrived' "
                "AND arrived_at > :since AND NOT call_by_person AND call_booked_at IS NULL "
                "AND (call_kind = 'after' OR no_call_reason IN ('over', 'off')) "
                "ORDER BY id FOR UPDATE"
            ),
            {"since": now - timedelta(days=resolved.figures.after_days + 1)},
        )
    ).mappings()
    came = [_row(each) for each in rows]
    for row in came:
        await replan(session, row, resolved, now=now)
    return looked + len(came)


#: At most this many of one account's bookings are planned at once; the next pass takes the rest.
_STOPPED_AT_ONCE: Final = 500


async def calls_stopped(session: AsyncSession, tenant_id: UUID) -> str | None:
    """Why the account's own calls do not go out now, in the client's words, or None: open,
    verified and paid for."""
    from apps.api.compliance.service import account_dial_blockers, account_stopped_blocker

    stopped = await account_stopped_blocker(session, tenant_id=tenant_id)
    if stopped is not None:
        return stopped[1]
    found = await account_dial_blockers(session, tenant_id=tenant_id, trial_call=False)
    return found[0][1] if found else None


async def replan_stopped(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """Bookings ahead that no call was planned for because no agent could place one, because calls
    were off, or because the account's were stopped (its credit ran out), where that is so no
    longer. How many now have a call."""
    waiting = set(
        (
            await session.execute(
                text(
                    "SELECT DISTINCT no_call_reason FROM appointments WHERE starts_at > :now "
                    "AND no_call_reason IN ('no_agent', 'off', 'account')"
                ),
                {"now": now},
            )
        ).scalars()
    )
    if not waiting:
        return 0
    resolved = await own.resolve(session, tenant_id=tenant_id)
    figures = resolved.figures
    calls_on = figures.reminder_on or figures.late_on
    if not (resolved.shown and calls_on) or resolved.agent_id is None:
        return 0
    if "account" in waiting and await calls_stopped(session, tenant_id) is not None:
        waiting.discard("account")
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM appointments WHERE starts_at > :now "
                "AND no_call_reason = ANY(:why) ORDER BY starts_at, id LIMIT :n "
                "FOR UPDATE SKIP LOCKED"
            ),
            {"now": now, "why": sorted(waiting), "n": _STOPPED_AT_ONCE},
        )
    ).mappings()
    planned = 0
    for row in [_row(each) for each in rows]:
        await replan(session, row, resolved, now=now)
        planned += (await get(session, row.id)).next_call_at is not None
    return planned


async def unplan_without_agent(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """Bookings whose page still promises a call that nobody can place any more, because the last
    agent that calls was switched off or deleted. They say so now and not when the call is due,
    while there is time to ring by hand; `replan_stopped` plans them again once an agent calls. A
    call a person asked for is left for its own answer. How many."""
    promised = (
        "next_call_at > :now AND NOT call_by_person AND call_booked_at IS NULL "
        "AND state NOT IN ('arrived', 'cancelled')"
    )
    if (
        await session.scalar(
            text(f"SELECT 1 FROM appointments WHERE {promised} LIMIT 1"), {"now": now}
        )
        is None
        or (await own.resolve(session, tenant_id=tenant_id)).agent_id is not None
    ):
        return 0
    rows = await session.execute(
        text(
            "UPDATE appointments SET call_kind = NULL, call_attempt = 0, next_call_at = NULL, "
            f"no_call_reason = 'no_agent' WHERE {promised} RETURNING id"
        ),
        {"now": now},
    )
    return len(rows.all())


# --- changing one ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class New:
    name: str | None
    phone_e164: str | None
    starts_at: datetime
    ends_at: datetime
    source: Source
    with_whom: str | None = None
    agent_id: UUID | None = None
    source_call_id: UUID | None = None
    #: An event Google holds already: a booking made on a call, or one typed into the calendar.
    calendar: own.CalendarRef | None = None
    event_id: str | None = None
    event_etag: str | None = None
    #: The desk says they were given this time just now.
    just_booked: bool = False


async def _already(session: AsyncSession, new: New) -> Row | None:
    """The same calendar event, or the same person at the same time, is one booking. Two people of
    one family at one minute under their one number are two (D-1371)."""
    if new.event_id is not None and new.calendar is not None:
        held = await _of_event(session, new.calendar.calendar_id, new.event_id)
        if held is not None:
            return held
    if new.phone_e164 is None:
        return None
    then = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM appointments WHERE phone_e164 = :phone "
                "AND starts_at = :at AND state <> 'cancelled' ORDER BY id FOR UPDATE"
            ),
            {"phone": new.phone_e164, "at": new.starts_at},
        )
    ).mappings()
    theirs = [row for each in then if not rules.two_people((row := _row(each)).name, new.name)]
    if new.event_id is None or new.calendar is None:
        return theirs[0] if theirs else None
    held = next((row for row in theirs if row.event_id is None), None)
    if held is None:
        return theirs[0] if theirs else None
    # Written down in both places before either was told: the event there is this booking's.
    await session.execute(
        text(
            "UPDATE appointments SET credential_id = :cred, calendar_id = :cal, event_id = :event, "
            "event_etag = NULL, event_synced_version = NULL WHERE id = :id"
        ),
        {
            "id": held.id,
            "cred": new.calendar.credential_id,
            "cal": new.calendar.calendar_id,
            "event": new.event_id,
        },
    )
    return await get(session, held.id)


async def _of_event(session: AsyncSession, calendar_id: str, event_id: str) -> Row | None:
    found = (
        (
            await session.execute(
                text(
                    f"SELECT {_COLUMNS} FROM appointments WHERE calendar_id = :calendar "
                    "AND event_id = :event ORDER BY id LIMIT 1 FOR UPDATE"
                ),
                {"calendar": calendar_id, "event": event_id},
            )
        )
        .mappings()
        .first()
    )
    return _row(found) if found is not None else None


async def create(
    session: AsyncSession,
    new: New,
    *,
    tenant_id: UUID,
    by: Actor,
    now: datetime | None = None,
    resolved: own.Resolved | None = None,
) -> tuple[Row, bool]:
    """The booking, and whether it is new."""
    moment = now or datetime.now(UTC)
    settings = resolved or await own.resolve(session, tenant_id=tenant_id)
    # Two adds of the same person at the same time (a double press, a list sent twice) queue here.
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"appointment:{tenant_id}:{new.phone_e164}:{new.starts_at.isoformat()}"},
    )
    held = await _already(session, new)
    if held is not None:
        if new.event_id is not None and held.event_id == new.event_id:
            await tell_calendar(session, held, tenant_id=tenant_id)
        return held, False
    calendar = new.calendar or settings.calendar
    lead_id = await _lead_for(
        session,
        new.phone_e164,
        name=new.name if new.source in rules.NAMED_BY_A_PERSON else None,
        tenant_id=tenant_id,
        agent_id=new.agent_id or settings.agent_id,
        call_id=new.source_call_id,
    )
    appointment_id = uuid7()
    # An event made on a call is written over once with our marks, the name and the number, so it is
    # ours from then on; one typed into the calendar stays as it was typed.
    in_step = new.event_id is not None and new.source == "calendar"
    await session.execute(
        text(
            "INSERT INTO appointments (id, tenant_id, lead_id, name, phone_e164, starts_at, "
            "ends_at, with_whom, source, agent_id, source_call_id, created_by, credential_id, "
            "calendar_id, event_id, event_etag, event_synced_version) VALUES (:id, :tid, :lead, "
            ":name, :phone, :starts, :ends, :whom, :source, :agent, :call, :user, :cred, :cal, "
            ":event, :etag, :synced)"
        ),
        {
            "id": appointment_id,
            "tid": tenant_id,
            "lead": lead_id,
            "name": new.name,
            "phone": new.phone_e164,
            "starts": new.starts_at,
            "ends": new.ends_at,
            "whom": new.with_whom,
            "source": new.source,
            "agent": new.agent_id,
            "call": new.source_call_id,
            "user": by.user_id,
            "cred": calendar.credential_id if calendar else None,
            "cal": calendar.calendar_id if calendar else None,
            "event": new.event_id,
            "etag": new.event_etag,
            "synced": 1 if in_step else None,
        },
    )
    await note(
        session,
        appointment_id,
        "booked",
        by,
        tenant_id=tenant_id,
        to_at=new.starts_at,
        talked=new.just_booked,
    )
    row = await get(session, appointment_id)
    await _ends_what_was_asked(session, row, now=moment)
    if new.source in _ONE_AT_A_TIME:
        await _in_writing(session, row, settings, tenant_id=tenant_id, now=moment)
    await replan(session, row, settings, now=moment)
    if not in_step:
        await tell_calendar(session, row, tenant_id=tenant_id)
    await _move_lead(session, lead_id, "booked", tenant_id=tenant_id, by=by)
    return await get(session, appointment_id), True


#: What a call somebody asked for says once they have booked instead.
BOOKED_SINCE_REASON: Final = "They have a booking since, so this call was not needed."


async def _ends_what_was_asked(session: AsyncSession, row: Row, *, now: datetime) -> None:
    """Somebody with a time to come has arranged what every Follow-up was after, and what an earlier
    call was promised for (D-1418): from here only the booking speaks to them."""
    # Imported here: the runner reaches this package.
    from apps.api.callbacks.service import call_off_asked
    from apps.api.follow_ups.runner import stop_everywhere

    if row.phone_e164 is None or row.starts_at <= now:
        return
    on_call = row.source_call_id
    await stop_everywhere(session, phone_e164=row.phone_e164, reason="booked", but_of_call=on_call)
    if row.source in _ONE_AT_A_TIME:
        # A list or a calendar brought in may hold a booking older than what they asked since.
        await call_off_asked(
            session, phone_e164=row.phone_e164, reason=BOOKED_SINCE_REASON, but_of_call=on_call
        )


#: Bookings whose people hear of them from us as they are made.
_ONE_AT_A_TIME: Final[frozenset[Source]] = frozenset({"call", "typed"})


async def _in_writing(
    session: AsyncSession, row: Row, resolved: own.Resolved, *, tenant_id: UUID, now: datetime
) -> None:
    """Send them the time they have now, where the business does. A list or a calendar brought in
    says nothing new to the people on it, so only a booking made or changed one at a time does. Nor
    is one confirmed that stands on a closed day until the owner says that it holds."""
    if (
        resolved.shown
        and resolved.booked_message_on
        and row.phone_e164 is not None
        and row.state not in rules.OVER
        and row.starts_at > now
        and not await on_a_closed_day(session, row, resolved)
    ):
        await booking_messages.queue(session, row.id, "booked", tenant_id=tenant_id)


async def _lead_for(
    session: AsyncSession,
    phone_e164: str | None,
    *,
    name: str | None,
    tenant_id: UUID,
    agent_id: UUID | None,
    call_id: UUID | None = None,
) -> UUID | None:
    """The person's own record, made when they have none; None without a number, or for somebody
    whose record was deleted, who is not brought back. `call_id`: the call they booked on."""
    if phone_e164 is None:
        return None
    found = await session.scalar(
        text(
            "SELECT id FROM leads WHERE phone_e164 = :phone AND deleted_at IS NULL "
            "ORDER BY updated_at DESC, id LIMIT 1"
        ),
        {"phone": phone_e164},
    )
    if found is not None:
        return UUID(str(found))
    if agent_id is None:
        return None
    try:
        made, _ = await make_lead(
            session,
            tenant_id=tenant_id,
            phone=phone_e164,
            agent_id=agent_id,
            name=name,
            source=await _source_of(session, call_id),
        )
    except ProblemError:
        return None
    return made


async def _source_of(session: AsyncSession, call_id: UUID | None) -> str:
    """How somebody who booked came to us, as the call itself will say when it is written up."""
    call = (
        await session.execute(
            text(
                "SELECT direction, trial_call OR paid_test_call, campaign_id IS NOT NULL "
                "FROM calls WHERE id = :id"
            ),
            {"id": call_id},
        )
    ).first()
    if call is None:
        return "manual"
    return lead_source_of_call(direction=str(call[0]), trial=bool(call[1]), campaign=bool(call[2]))


async def tell_calendar(session: AsyncSession, row: Row, *, tenant_id: UUID) -> None:
    """Have the booking written to the calendar it is kept in, if it is kept in one."""
    if row.credential_id is None or row.calendar_id is None:
        return
    await enqueue_outbox(
        session,
        job=PUSH_JOB,
        payload={"tenant_id": str(tenant_id), "appointment_id": str(row.id)},
    )


_BOOKED_ON_A_CALL: Final = "booked_on_a_call"


async def _move_lead(
    session: AsyncSession, lead_id: UUID | None, what: str, *, tenant_id: UUID, by: Actor
) -> None:
    """Keep the person's stage with their booking, so nobody marks two places.

    A booking is this business's `hot` stage. Coming is its `won` only where coming is what the
    business wants of them, which its own details say (`own_words.arrived_is_won`)."""
    from apps.api.tenancy.own_words import words_for

    if lead_id is None:
        return
    current = await session.scalar(
        text("SELECT status FROM leads WHERE id = :id AND deleted_at IS NULL"), {"id": lead_id}
    )
    if current is None:
        return
    coming_wins = (await words_for(session, tenant_id)).arrived_is_won is True
    if what == "booked" and (current != "won" or coming_wins):
        target = "hot"
    elif what == "arrived" and coming_wins:
        target = "won"
    else:
        return
    on_a_call = by.kind in ("agent", "caller")
    if current == target:
        if on_a_call and by.call_id is not None:
            await count_goal_on_call(session, lead_id, call_id=by.call_id)
        return
    if await set_lead_status(
        session,
        lead_id,
        status=target,
        actor=_BOOKED_ON_A_CALL if on_a_call else DESK_ACTOR,
        on_call=by.call_id if on_a_call else None,
    ):
        # Left to its callers by `set_lead_status`: the client's CRM hears the move.
        await emit_lead_updated(session, [lead_id])


async def _take_stage_back(session: AsyncSession, lead_id: UUID | None, stage: str) -> None:
    """The stage a booking gave somebody by mistake (an arrival pressed wrongly, a number that was
    another person's) goes back to what it was, while nothing has moved them since."""
    if lead_id is None:
        return
    latest = (
        await session.execute(
            text(
                "SELECT e.actor, e.payload->>'status', e.payload->'before'->>'status', "
                "e.payload->'undone' IS NOT NULL FROM lead_events e "
                "JOIN leads l ON l.id = e.lead_id AND l.deleted_at IS NULL AND l.status = :stage "
                "WHERE e.lead_id = :id AND e.type = 'status_change' "
                "ORDER BY e.created_at DESC, e.id DESC LIMIT 1"
            ),
            {"id": lead_id, "stage": stage},
        )
    ).first()
    if latest is None or latest[2] is None or latest[3] or latest[1] != stage:
        return
    if latest[0] not in (DESK_ACTOR, _BOOKED_ON_A_CALL):
        return
    if await set_lead_status(
        session, lead_id, status=str(latest[2]), expected_status=stage, actor=DESK_ACTOR
    ):
        await emit_lead_updated(session, [lead_id])


async def _has_a_booking(session: AsyncSession, lead_id: UUID | None) -> bool:
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointments WHERE lead_id = :id "
                "AND state <> 'cancelled')"
            ),
            {"id": lead_id},
        )
    )


#: What a call is about: a change of any of these is a new version, and a new question.
_ASKED_ABOUT: Final = frozenset({"starts_at", "state", "phone_e164"})


async def _changed(
    session: AsyncSession,
    row: Row,
    *,
    tenant_id: UUID,
    kind: str,
    by: Actor,
    now: datetime,
    sets: dict[str, Any],
    etag: str | None = None,
) -> Row:
    """Write `sets`, move the version on, note it, plan the calls again and tell the calendar.

    `etag`: the change came FROM the calendar, which therefore holds this version already.

    A change of the name, whom it is with or how long it takes leaves the version and the calls as
    they are: a new version would stand down the call on the line now, or the wait for the next
    try, and ring them again at once."""
    asks_again = bool(_ASKED_ABOUT & sets.keys())
    resolved = await own.resolve(session, tenant_id=tenant_id) if asks_again else None
    renumbered = sets.get("phone_e164", row.phone_e164) != row.phone_e164
    if resolved is not None and renumbered:
        # Another number is another person: the record it was kept on is not theirs.
        sets = {
            **sets,
            "lead_id": await _lead_for(
                session,
                sets["phone_e164"],
                name=sets.get("name", row.name) if row.source in rules.NAMED_BY_A_PERSON else None,
                tenant_id=tenant_id,
                agent_id=row.agent_id or resolved.agent_id,
            ),
        }
    moved = "starts_at" in sets and sets["starts_at"] != row.starts_at
    named = {**sets, **({"event_etag": etag, "calendar_problem": None} if etag else {})}
    columns = [_identifier(key, "column") for key in named]
    assignments = ", ".join(f"{column} = :{column}" for column in columns)
    if asks_again:
        follows = "version = version + 1, call_booked_at = NULL" + (
            ", event_synced_version = version + 1" if etag else ""
        )
    else:
        follows = f"event_synced_version = {'version' if etag else 'NULL'}"
    await session.execute(
        text(
            f"UPDATE appointments SET {assignments}, {follows}, updated_at = now() WHERE id = :id"
        ),
        {**named, "id": row.id},
    )
    await note(
        session,
        row.id,
        kind,
        by,
        tenant_id=tenant_id,
        from_at=row.starts_at if moved else None,
        to_at=sets.get("starts_at") if moved else sets.get("wanted_at"),
    )
    fresh = await get(session, row.id)
    if resolved is not None:
        if moved or renumbered:
            await _in_writing(session, fresh, resolved, tenant_id=tenant_id, now=now)
        await replan(session, fresh, resolved, now=now)
        if renumbered and row.phone_e164 is not None:
            await _call_once(session, row.phone_e164, resolved, now=now)
    if renumbered and fresh.state not in rules.OVER:
        await _move_lead(session, fresh.lead_id, "booked", tenant_id=tenant_id, by=by)
    if row.lead_id != fresh.lead_id and not await _has_a_booking(session, row.lead_id):
        await _take_stage_back(session, row.lead_id, "hot")
    if etag is None:
        await tell_calendar(session, fresh, tenant_id=tenant_id)
    await sheet_row.tell(session, row, fresh, tenant_id=tenant_id)
    return await get(session, row.id)


async def move(
    session: AsyncSession,
    row: Row,
    *,
    starts_at: datetime,
    ends_at: datetime,
    tenant_id: UUID,
    by: Actor,
    now: datetime | None = None,
    etag: str | None = None,
    also: dict[str, Any] | None = None,
) -> Row:
    """To another time. They have to be asked about the new one, unless they chose it themselves
    just now for later the same day. The same time for longer is no move: what they said stands,
    unless the booking had lost its time and this gives it back."""
    if (
        starts_at == row.starts_at
        and row.state != "cancelled"
        and not await waits_for_a_time(session, row)
    ):
        return await edit(
            session,
            row,
            tenant_id=tenant_id,
            by=by,
            sets={"ends_at": ends_at, **(also or {})},
            now=now,
            etag=etag,
        )
    moment = now or datetime.now(UTC)
    chose = by.kind == "caller"
    settled = chose and ist_wall_clock(starts_at).date() == ist_wall_clock(moment).date()
    return await _changed(
        session,
        row,
        tenant_id=tenant_id,
        kind="moved",
        by=by,
        now=moment,
        etag=etag,
        sets={
            "starts_at": starts_at,
            "ends_at": ends_at,
            "state": "coming" if settled else "booked",
            "wanted_at": None,
            "wanted_words": None,
            "arrived_at": None,
            "cancelled_at": None,
            "answered_at": moment if chose else None,
            **(also or {}),
        },
    )


#: The step of a booking whose event was made to last all day in the calendar.
LOST_ITS_TIME: Final = "all_day"


async def lost_its_time(
    session: AsyncSession,
    row: Row,
    *,
    tenant_id: UUID,
    by: Actor,
    etag: str,
    also: dict[str, Any] | None = None,
) -> Row:
    """Its event lasts all day in the calendar now (D-1359): at what time they come is no longer
    known, so the owner is asked, and nobody is rung by the old time until it has one again."""
    return await _changed(
        session,
        row,
        tenant_id=tenant_id,
        kind=LOST_ITS_TIME,
        by=by,
        now=datetime.now(UTC),
        etag=etag,
        sets={"state": "wants_time", **(also or {})},
    )


async def waits_for_a_time(session: AsyncSession, row: Row) -> bool:
    """Whether the booking stands without a time since `lost_its_time`. Nobody but the desk made
    it so: a person who asked for another time on a call is answered by a new one."""
    return row.state == "wants_time" and await _without_a_time(session, row)


async def _without_a_time(session: AsyncSession, row: Row) -> bool:
    latest = await session.scalar(
        text(
            "SELECT kind FROM appointment_steps WHERE appointment_id = :id "
            "AND kind IN (:lost, 'moved', 'asked_time') ORDER BY at DESC, id DESC LIMIT 1"
        ),
        {"id": row.id, "lost": LOST_ITS_TIME},
    )
    return bool(latest == LOST_ITS_TIME)


async def edit(
    session: AsyncSession,
    row: Row,
    *,
    tenant_id: UUID,
    by: Actor,
    sets: dict[str, Any],
    now: datetime | None = None,
    etag: str | None = None,
) -> Row:
    """The name, number or whom it is with; the time goes through `move`.

    Another number is another phone to remind: the calls to the wrong one do not count."""
    renumbered = "phone_e164" in sets and sets["phone_e164"] != row.phone_e164
    if not renumbered:
        sets = {key: value for key, value in sets.items() if key != "phone_e164"}
    elif row.state == "no_answer":
        sets = {**sets, "state": "booked"}
    if not sets:
        return row
    return await _changed(
        session,
        row,
        tenant_id=tenant_id,
        kind="new_number" if renumbered else "edited",
        by=by,
        now=now or datetime.now(UTC),
        sets=sets,
        etag=etag,
    )


async def mark_arrived(
    session: AsyncSession, row: Row, *, arrived: bool, tenant_id: UUID, by: Actor
) -> Row:
    now = datetime.now(UTC)
    if arrived == (row.state == "arrived"):
        return row
    # The time they asked for is kept, so that undoing a wrong press leaves it still to be decided.
    untimed = not arrived and await _without_a_time(session, row)
    back: State = (
        "wants_time"
        if row.wanted_at is not None or row.wanted_words is not None or untimed
        else "cancelled"
        if row.cancelled_at is not None
        else "coming"
        if row.answered_at is not None
        else "booked"
    )
    done = await _changed(
        session,
        row,
        tenant_id=tenant_id,
        kind="arrived" if arrived else "not_arrived",
        by=by,
        now=now,
        sets={
            "state": "arrived" if arrived else back,
            "arrived_at": now if arrived else None,
        },
    )
    if arrived:
        await _move_lead(session, row.lead_id, "arrived", tenant_id=tenant_id, by=by)
    else:
        await _take_stage_back(session, row.lead_id, "won")
    return done


async def cancel(
    session: AsyncSession,
    row: Row,
    *,
    tenant_id: UUID,
    by: Actor,
    now: datetime | None = None,
    etag: str | None = None,
) -> Row:
    if row.state == "cancelled":
        return row
    moment = now or datetime.now(UTC)
    return await _changed(
        session,
        row,
        tenant_id=tenant_id,
        kind="cancelled",
        by=by,
        now=moment,
        etag=etag,
        sets={
            "state": "cancelled",
            "cancelled_at": moment,
            "wanted_at": None,
            "wanted_words": None,
        },
    )


async def next_version(session: AsyncSession, row: Row) -> Row:
    """The same booking, to be called about again: a key names one call for good, so a second
    needs a version of its own. The calendar holds what it held."""
    await session.execute(
        text(
            "UPDATE appointments SET version = version + 1, event_synced_version = CASE WHEN "
            "event_synced_version = version THEN version + 1 ELSE event_synced_version END "
            "WHERE id = :id"
        ),
        {"id": row.id},
    )
    return await get(session, row.id)


async def said_coming(session: AsyncSession, row: Row, *, tenant_id: UUID, by: Actor) -> Row:
    """They will come. The version stays: nothing a booked call or the calendar holds changed."""
    now = datetime.now(UTC)
    if row.state != "coming":
        await note(session, row.id, "coming", by, tenant_id=tenant_id)
    await session.execute(
        text(
            "UPDATE appointments SET state = 'coming', answered_at = :now, wanted_at = NULL, "
            "wanted_words = NULL, updated_at = now() WHERE id = :id"
        ),
        {"id": row.id, "now": now},
    )
    fresh = await get(session, row.id)
    await replan(session, fresh, await own.resolve(session, tenant_id=tenant_id), now=now)
    return await get(session, row.id)


async def call_at(session: AsyncSession, row: Row, *, now: datetime) -> Row:
    """A call a person asked for, placed by the next tick whatever has been said or made so far.
    One whose time has passed is asked where they are; any other is asked if they are coming."""
    kind: CallKind = "late" if row.starts_at <= now else "reminder"
    await session.execute(
        text(
            "UPDATE appointments SET state = CASE WHEN state = 'arrived' THEN state ELSE 'booked' "
            "END, call_kind = :kind, call_attempt = 0, next_call_at = :now, call_by_person = true, "
            "no_call_reason = NULL, version = version + 1, "
            "event_synced_version = CASE WHEN event_synced_version = version "
            "THEN version + 1 ELSE event_synced_version END, updated_at = now() WHERE id = :id"
        ),
        {"id": row.id, "kind": kind, "now": now},
    )
    return await get(session, row.id)


async def no_late_word(session: AsyncSession, row: Row) -> bool:
    """Whether "we missed you" or "where are you?" would be untrue or unwanted: they have told us
    something since their time, spoken with the business since, came for another booking of that
    day under the same number, or hold a newer one ahead."""
    day_start, day_end = day_bounds(ist_wall_clock(row.starts_at).date())
    return bool(
        await session.scalar(
            text(
                "SELECT (CAST(:answered AS timestamptz) >= CAST(:starts AS timestamptz)) IS TRUE "
                "OR EXISTS (SELECT 1 FROM appointments b WHERE b.phone_e164 = :phone "
                "AND b.id <> :id AND ((b.state = 'arrived' AND b.starts_at >= :day_start "
                "AND b.starts_at < :day_end) OR (b.state <> 'cancelled' AND b.starts_at > :starts "
                "AND b.created_at > :created AND b.starts_at > now()))) "
                "OR EXISTS (SELECT 1 FROM calls k WHERE (k.from_e164 = :phone OR k.to_e164 = "
                ":phone) AND k.created_at >= :starts AND k.played_s IS NULL "
                "AND (k.status = 'in_progress' OR (k.status = 'completed' "
                f"AND k.outcome_tag IS DISTINCT FROM 'missed' AND NOT {unserved_sql('k')})))"
            ),
            {
                "id": row.id,
                "phone": row.phone_e164,
                "answered": row.answered_at,
                "starts": row.starts_at,
                "created": row.created_at,
                "day_start": day_start,
                "day_end": day_end,
            },
        )
    )


async def call_them(session: AsyncSession, row: Row, kind: CallKind) -> Row:
    """A call they asked for themselves, by a tap on a WhatsApp: placed as calls open. Asked for
    twice, it is the one that is on its way already."""
    if row.call_kind == kind and (row.call_booked_at or row.next_call_at) and row.call_by_person:
        return row
    at = rules.next_open(datetime.now(UTC))
    await session.execute(
        text(
            "UPDATE appointments SET call_kind = :kind, call_attempt = 0, next_call_at = :at, "
            "call_booked_at = NULL, call_by_person = true, no_call_reason = NULL, "
            "version = version + 1, "
            "event_synced_version = CASE WHEN event_synced_version = version "
            "THEN version + 1 ELSE event_synced_version END, updated_at = now() WHERE id = :id"
        ),
        {"id": row.id, "kind": kind, "at": at},
    )
    return await get(session, row.id)


#: As much of their own words about the time they want as is kept.
WANTED_WORDS_MAX: Final = 120


async def wants_time(
    session: AsyncSession,
    row: Row,
    *,
    wanted_at: datetime | None,
    words: str | None,
    tenant_id: UUID,
    by: Actor,
) -> Row:
    """They asked for another time that could not be given on the call: the owner decides."""
    now = datetime.now(UTC)
    await note(session, row.id, "asked_time", by, tenant_id=tenant_id, to_at=wanted_at)
    await session.execute(
        text(
            "UPDATE appointments SET state = 'wants_time', wanted_at = :at, wanted_words = :words, "
            "answered_at = :now, next_call_at = NULL, no_call_reason = 'answered', "
            "call_kind = CASE WHEN call_booked_at IS NULL THEN NULL ELSE call_kind END, "
            "updated_at = now() WHERE id = :id"
        ),
        {
            "id": row.id,
            "at": wanted_at,
            "words": (words or "").strip()[:WANTED_WORDS_MAX] or None,
            "now": now,
        },
    )
    return await get(session, row.id)


async def stop_contact(
    session: AsyncSession, *, phone_e164: str, tenant_id: UUID, by: Actor, now: datetime
) -> int:
    """Somebody of the business stopped everything that goes out to this person by itself (D-1418):
    each booking stands, and nothing more is called or sent about the time it holds. Another time
    starts anew. How many bookings had something stopped."""
    since = now - timedelta(minutes=get_settings().appointment_change_after_minutes)
    rows = (
        await session.execute(
            text(
                # One they have come to may still have its call afterwards to come.
                f"SELECT {_COLUMNS} FROM appointments WHERE phone_e164 = :phone "
                "AND state <> 'cancelled' AND ((starts_at > :since AND state <> 'arrived') "
                "OR next_call_at IS NOT NULL OR call_booked_at IS NOT NULL) "
                "ORDER BY starts_at, id FOR UPDATE"
            ),
            {"phone": phone_e164, "since": since},
        )
    ).mappings()
    # A call that is ringing now is left to end and be read back.
    ringing = await session.scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM scheduled_callbacks WHERE phone_e164 = :phone "
            "AND status = 'dialing' AND left(source_execution_id, 12) = 'appointment:')"
        ),
        {"phone": phone_e164},
    )
    stopped = 0
    for row in [_row(one) for one in rows]:
        already = await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointment_steps WHERE appointment_id = :id "
                "AND kind = 'stopped' AND at >= coalesce((SELECT max(at) FROM appointment_steps "
                "WHERE appointment_id = :id AND kind IN ('booked', 'moved', 'new_number')), "
                "'-infinity'))"
            ),
            {"id": row.id},
        )
        if already and row.next_call_at is None and row.call_booked_at is None:
            continue
        if not already:
            await note(session, row.id, "stopped", by, tenant_id=tenant_id)
        if row.call_booked_at is None or not ringing:
            await _set_plan(session, row.id, "off")
        stopped += 1
    return stopped


async def steps(session: AsyncSession, appointment_id: UUID) -> list[dict[str, Any]]:
    rows = (
        await session.execute(
            text(
                "SELECT s.kind, s.at, s.by_kind, s.call_id, s.from_at, s.to_at, "
                "coalesce(u.name, a.name) AS by_name FROM appointment_steps s "
                "LEFT JOIN users u ON u.id = s.by_user LEFT JOIN calls c ON c.id = s.call_id "
                "LEFT JOIN agents a ON a.id = c.agent_id WHERE s.appointment_id = :id "
                "ORDER BY s.at DESC, s.id DESC LIMIT 50"
            ),
            {"id": appointment_id},
        )
    ).mappings()
    return [dict(row) for row in rows]


async def names_with(session: AsyncSession, *, limit: int = 30) -> Sequence[str]:
    """Whom bookings have been with, the most used first, for the box that asks."""
    rows = await session.execute(
        text(
            "SELECT with_whom FROM appointments WHERE with_whom IS NOT NULL "
            "AND starts_at > now() - interval '180 days' GROUP BY with_whom "
            "ORDER BY count(*) DESC, with_whom LIMIT :n"
        ),
        {"n": limit},
    )
    return [str(name) for name in rows.scalars()]


def today() -> date:
    return ist_wall_clock(datetime.now(UTC)).date()


__all__ = [
    "CALENDAR",
    "PUSH_JOB",
    "SYSTEM",
    "Actor",
    "New",
    "Row",
    "ahead_for_phone",
    "also_after",
    "also_in_the_call",
    "call_at",
    "call_them",
    "calls_stopped",
    "cancel",
    "counts_of",
    "create",
    "day_bounds",
    "edit",
    "follow_closed_days",
    "follow_switches",
    "get",
    "keep",
    "mark_arrived",
    "move",
    "names_with",
    "never_rung",
    "next_version",
    "no_late_word",
    "not_found",
    "note",
    "of_call",
    "of_day",
    "on_a_closed_day",
    "on_do_not_call",
    "per_day",
    "replan",
    "replan_all",
    "replan_stopped",
    "said_coming",
    "steps",
    "tell_calendar",
    "today",
    "unplan_without_agent",
    "waits_for_a_time",
    "wants_time",
]
