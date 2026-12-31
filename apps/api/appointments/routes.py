"""`/v1/appointments` (D-1332), the client realm. The contract is docs/APPOINTMENTS.md §5.

Reads are `leads:read`. Adding bookings and ticking who came are the desk's, staff included
(`bookings:desk`, D-1371); every other change is `leads:dispatch`, as for a Follow-up, because a
booking places calls; the settings are the owner's (`org:manage`). Every write is audited in its own
transaction. Literal paths are declared before `/{appointment_id}`.
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Final, cast
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, Query, Request, UploadFile
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import ist_wall_clock

from apps.api.actions.execution import agent_language
from apps.api.appointments import calendar_sync, calls, lists, messages, rules, service
from apps.api.appointments import schemas as s
from apps.api.appointments import settings as own
from apps.api.appointments.agents import agents_follow
from apps.api.appointments.models import CallKind, ReachBy, State
from apps.api.compliance import dnc
from apps.api.compliance.audit import write_audit
from apps.api.compliance.service import may_ring, next_ring_opening
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.rbac import permission_meta
from apps.api.core.upload_route import UploadRoute
from apps.api.crm.lead_dial import calling_hours_reason
from apps.api.crm.one_call import normalised_phone
from apps.api.db.session import session_tenant, tenant_session
from apps.api.ingest.service import PUBLISHED_AGENT
from apps.api.teach.routes import read_bounded_upload
from apps.api.tenancy.own_words import words_for
from apps.api.whatsapp import booking_messages

log = get_logger(__name__)

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Desk = Annotated[Principal, Depends(requires("bookings:desk"))]
Writer = Annotated[Principal, Depends(requires("leads:dispatch"))]
Owner = Annotated[Principal, Depends(requires("org:manage"))]

router = APIRouter(prefix="/v1/appointments", tags=["appointments"], route_class=UploadRoute)

#: How far back and ahead a day may be asked for.
_REACH: Final = timedelta(days=400)
LIST_MAX_BYTES: Final = 4 * 1024 * 1024
#: A file is read while its owner waits, in a process that is stopped after this.
LIST_READ_S: Final = 25.0
LIST_WAIT_S: Final = 15.0
_LIST_ENDINGS: Final = frozenset({"xlsx", "csv", "tsv", "txt", "docx", "pdf"})


def _tenant(principal: Principal) -> UUID:
    assert principal.tenant_id is not None
    return principal.tenant_id


def _actor(principal: Principal) -> service.Actor:
    return service.Actor("person", user_id=principal.client_user_id)


async def _audit(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    what: str,
    *,
    object_id: UUID | None = None,
    summary: dict[str, Any] | None = None,
) -> None:
    await write_audit(
        session,
        action=f"appointment.{what}",
        actor=principal,
        tenant_id=_tenant(principal),
        object_type="appointment",
        object_id=str(object_id) if object_id else None,
        ip=client_request_ip(request),
        summary=summary or {},
    )


# --- shaping --------------------------------------------------------------------------------

#: The last call about the booking as it stands: one made before it was moved asked about another
#: time, and what they said then is no answer to this one.
_LAST_CALLS: Final = text(
    "SELECT DISTINCT ON (s.appointment_id) s.appointment_id, s.kind, s.at "
    "FROM appointment_steps s WHERE s.appointment_id = ANY(:ids) AND s.kind IN "
    "('reminder_answered', 'reminder_missed', 'reminder_tried', 'late_answered', 'late_missed') "
    "AND NOT EXISTS (SELECT 1 FROM appointment_steps m WHERE m.appointment_id = s.appointment_id "
    "AND m.kind IN ('moved', 'new_number') AND m.at > s.at) "
    "ORDER BY s.appointment_id, s.at DESC, s.id DESC"
)


async def _shaped(
    session: AsyncSession, rows: Sequence[service.Row], *, now: datetime
) -> list[s.AppointmentOut]:
    found = await session.execute(_LAST_CALLS, {"ids": [row.id for row in rows]})
    last = {UUID(str(r[0])): (str(r[1]), r[2]) for r in found}
    never = await service.never_rung(session, rows)
    sent = await messages.latest(session, [row.id for row in rows])
    tenant_id = await session_tenant(session)
    figures = (await own.resolve(session, tenant_id=tenant_id)).figures
    by_whatsapp = [
        row.phone_e164
        for row in rows
        if row.phone_e164 is not None
        and row.next_call_at is not None
        and messages.goes_by(row.call_kind, figures, sent.get(row.id)) == "whatsapp"
    ]
    agreed = await messages.agreed(session, by_whatsapp, tenant_id=tenant_id)
    return [
        _out(
            row,
            last.get(row.id),
            now,
            never=row.id in never,
            by=messages.goes_by(
                row.call_kind,
                figures,
                sent.get(row.id),
                writes=not row.no_whatsapp and row.phone_e164 in agreed,
            ),
            message=sent.get(row.id),
        )
        for row in rows
    ]


def _out(
    row: service.Row,
    last: tuple[str, datetime] | None,
    now: datetime,
    *,
    never: bool,
    by: ReachBy | None,
    message: messages.Sent | None,
) -> s.AppointmentOut:
    called = None
    if last is not None:
        kind, _, ended = last[0].partition("_")
        called = s.LastCallOut(kind=cast(Any, kind), at=last[1], reached=ended == "answered")
    if row.credential_id is None:
        calendar = None
    elif row.calendar_problem is not None:
        calendar = "problem"
    else:
        calendar = "in_step" if row.event_synced_version == row.version else "waiting"
    planned = row.call_kind is not None and row.next_call_at is not None
    # Only a WhatsApp was to go, and they have not agreed to any.
    unreached = planned and by is None
    return s.AppointmentOut(
        id=row.id,
        starts_at=row.starts_at,
        ends_at=row.ends_at,
        name=row.name,
        phone_e164=row.phone_e164,
        lead_id=row.lead_id,
        with_whom=row.with_whom,
        state=row.state,
        needs_you=rules.needs_owner(row.state, row.no_call_reason),
        late=rules.is_late(row.state, row.starts_at, now=now),
        wanted_at=row.wanted_at,
        wanted_words=row.wanted_words,
        next_call=s.NextCallOut(kind=row.call_kind, at=row.next_call_at, by=by)
        if row.call_kind is not None
        and row.next_call_at is not None
        and by is not None
        and not never
        else None,
        no_call_reason="refused"
        if never
        else "not_agreed"
        if unreached
        else cast(Any, row.no_call_reason),
        last_call=called,
        last_message=None
        if message is None
        else s.BookingMessageSentOut(
            kind=message.kind,
            at=message.at,
            sent=message.sent,
            reason=message.reason,
            answer=message.answer,
        ),
        calls_made=row.calls_made,
        answered_at=row.answered_at,
        arrived_at=row.arrived_at,
        source=row.source,
        calendar=cast(Any, calendar),
        updated_at=row.updated_at,
    )


async def _one(session: AsyncSession, row: service.Row) -> s.AppointmentOut:
    return (await _shaped(session, [row], now=datetime.now(UTC)))[0]


def _counts(held: Mapping[State, int], needs_you: int) -> s.BookingCountsOut:
    """Each counted once, in the order the page reads them."""
    cancelled = held.get("cancelled", 0)
    return s.BookingCountsOut(
        total=sum(held.values()) - cancelled,
        arrived=held.get("arrived", 0),
        coming=held.get("coming", 0),
        needs_you=needs_you,
        not_asked=held.get("booked", 0),
        cancelled=cancelled,
    )


def _within_reach(day: date) -> None:
    if abs(day - service.today()) > _REACH:
        raise ProblemError(
            kind="validation",
            code="appointment_day_too_far",
            title="That day is too far away",
            detail="Choose a day within a year of today.",
        )


# --- reading --------------------------------------------------------------------------------


@router.get(
    "",
    response_model=s.DayOut,
    openapi_extra=permission_meta("leads:read"),
    summary="One day's bookings, who has arrived and who needs you",
)
async def read_day(
    session: Session,
    _: Reader,
    day: Annotated[date | None, Query(description="A day in India; today when left out.")] = None,
) -> s.DayOut:
    wanted, now = day or service.today(), datetime.now(UTC)
    _within_reach(wanted)
    rows = await service.of_day(session, wanted)
    ahead = next(
        (row for row in rows if row.starts_at >= now and row.state not in rules.OVER), None
    )
    return s.DayOut(
        day=wanted,
        today=service.today(),
        counts=_counts(*await service.counts_of(session, wanted)),
        next=s.NextOut(
            id=ahead.id, name=ahead.name, phone_e164=ahead.phone_e164, starts_at=ahead.starts_at
        )
        if ahead is not None
        else None,
        items=await _shaped(session, rows, now=now),
    )


@router.get(
    "/days",
    response_model=s.DaysOut,
    openapi_extra=permission_meta("leads:read"),
    summary="How many bookings each of the next days holds",
)
async def read_days(
    session: Session,
    _: Reader,
    start: Annotated[date | None, Query(alias="from")] = None,
    days: Annotated[int, Query(ge=1, le=62)] = 7,
) -> s.DaysOut:
    first = start or service.today()
    _within_reach(first)
    held = await service.per_day(session, first, days)
    return s.DaysOut(
        days=[
            s.DayCountOut(day=on, total=held.get(on, (0, 0))[0], needs_you=held.get(on, (0, 0))[1])
            for on in (first + timedelta(days=n) for n in range(days))
        ]
    )


@router.get(
    "/people",
    response_model=s.PeopleOut,
    openapi_extra=permission_meta("leads:read"),
    summary="Whom bookings have been with, the most used first",
)
async def read_people(session: Session, _: Reader) -> s.PeopleOut:
    return s.PeopleOut(with_whom=list(await service.names_with(session)))


@router.get(
    "/next-call",
    response_model=s.NextCallPreviewOut,
    openapi_extra=permission_meta("leads:read"),
    summary="When a booking at this time would be called, before it is saved",
)
async def preview_next_call(
    session: Session,
    principal: Reader,
    starts_at: Annotated[datetime, Query()],
    just_booked: Annotated[bool, Query()] = False,
) -> s.NextCallPreviewOut:
    if starts_at.tzinfo is None:
        raise ProblemError(
            kind="validation",
            code="appointment_time_unclear",
            title="Choose the time again",
            detail="The time came without its time zone.",
        )
    now = datetime.now(UTC)
    _refuse_far(starts_at, now)
    resolved = await own.resolve(session, tenant_id=_tenant(principal))
    planned = rules.plan(
        state="booked",
        starts_at=starts_at,
        figures=resolved.figures,
        now=now,
        has_number=True,
        reminded=False,
        called_late=False,
        # A time gone by is answered as such; the first day a date can hold has no day in India.
        closed=starts_at > now and ist_wall_clock(starts_at).date() in resolved.closed,
        talked_at=now if just_booked else None,
    )
    if isinstance(planned, rules.Planned) and resolved.agent_id is None:
        planned = "no_agent"
    going = planned if isinstance(planned, rules.Planned) else None
    return s.NextCallPreviewOut(
        kind=going.kind if going else None,
        at=going.at if going else None,
        by=messages.goes_by(going.kind, resolved.figures, None) if going else None,
        agent_name=await _agent_name(session, resolved.agent_id),
        reason=None if isinstance(planned, rules.Planned) else planned,
    )


async def _agent_name(session: AsyncSession, agent_id: UUID | None) -> str | None:
    if agent_id is None:
        return None
    name = await session.scalar(text("SELECT name FROM agents WHERE id = :id"), {"id": agent_id})
    return str(name) if name else None


# --- the settings ---------------------------------------------------------------------------


@router.get(
    "/settings",
    response_model=s.AppointmentSettingsOut,
    openapi_extra=permission_meta("leads:read"),
    summary="When bookings place their calls, who calls, and the calendar they are kept in",
)
async def read_settings(session: Session, principal: Reader) -> s.AppointmentSettingsOut:
    return await _settings(session, _tenant(principal))


#: The calls whose words are approved lines, which the screen shows; the other two are said in the
#: agent's own.
SPOKEN_KINDS: Final[tuple[CallKind, ...]] = ("reminder", "late")


async def _settings(session: AsyncSession, tenant_id: UUID) -> s.AppointmentSettingsOut:
    resolved = await own.resolve(session, tenant_id=tenant_id)
    figures, offered = resolved.figures, own.choices()
    agents = (
        await session.execute(
            text(
                f"SELECT id, name FROM agents WHERE {PUBLISHED_AGENT} AND direction <> 'inbound' "
                "ORDER BY created_at, id LIMIT 100"
            )
        )
    ).all()

    def with_own(key: str, value: Any) -> list[Any]:
        """The values offered, with the one in force among them whoever set it."""
        return sorted({*offered[key], value})

    language = await agent_language(session, resolved.agent_id) if resolved.agent_id else None
    # Said with a time of the coming hours, for the words on the screen only.
    now = datetime.now(UTC)
    says = {
        kind: await calls.line_for(
            session,
            kind,
            (now + timedelta(hours=2)).replace(minute=30),
            tenant_id=tenant_id,
            language=language,
            now=now,
        )
        or None
        for kind in SPOKEN_KINDS
    }
    parts = resolved.offered
    return s.AppointmentSettingsOut(
        offered=s.OfferedPartsOut(
            page=parts.page,
            booked=parts.booked,
            reminder=parts.reminder,
            late=parts.late,
            after=parts.after,
        ),
        shown=resolved.shown,
        reminder_on=figures.reminder_on,
        reminder_minutes=figures.reminder_minutes,
        evening_at=figures.evening_at,
        tries=figures.tries,
        retry_minutes=figures.retry_minutes,
        late_on=figures.late_on,
        late_minutes=figures.late_minutes,
        duration_minutes=resolved.duration_minutes,
        agent_id=resolved.agent_id,
        agent_name=await _agent_name(session, resolved.agent_id),
        own=sorted(resolved.own),
        choices=s.ChoicesOut(
            reminder_minutes=with_own("reminder_minutes", figures.reminder_minutes),
            evening_at=with_own("evening_at", figures.evening_at.isoformat("minutes")),
            tries=with_own("tries", figures.tries),
            retry_minutes=with_own("retry_minutes", figures.retry_minutes),
            late_minutes=with_own("late_minutes", figures.late_minutes),
            duration_minutes=with_own("duration_minutes", resolved.duration_minutes),
            reply_wait_minutes=with_own("reply_wait_minutes", figures.reply_wait_minutes),
            after_days=with_own("after_days", figures.after_days),
            after_at=with_own("after_at", figures.after_at.isoformat("minutes")),
        ),
        booked_message_on=resolved.booked_message_on,
        booked_message_address=resolved.booked_message_address,
        address=await messages.address(session, tenant_id=tenant_id),
        reminder_by=figures.reminder_by,
        reply_wait_minutes=figures.reply_wait_minutes,
        late_by=figures.late_by,
        after_on=figures.after_on,
        after_by=figures.after_by,
        after_days=figures.after_days,
        after_at=figures.after_at,
        after_talk_minutes=figures.after_talk_minutes,
        least_notice_percent=figures.least_notice_percent,
        whatsapp=s.BookingWhatsAppOut(**await messages.connection(session)),
        messages=[
            s.BookingMessageOut(**one)
            for one in await messages.shown(
                session, resolved, tenant_id=tenant_id, language=language, now=now
            )
        ],
        agents=[s.AgentChoiceOut(id=row[0], name=row[1]) for row in agents],
        calendars=await _calendars(session, tenant_id),
        calendar=await _calendar_state(session, resolved),
        says=s.SaysOut(**says),
    )


async def _calendars(session: AsyncSession, tenant_id: UUID) -> list[s.CalendarChoiceOut]:
    """Every calendar this account can keep bookings in: its connections' main ones, and any an
    agent books in already."""
    names = {
        UUID(str(row[0])): str(row[1])
        for row in await session.execute(
            text(
                "SELECT id, label FROM integration_credentials WHERE kind = 'google_calendar' "
                "ORDER BY created_at, id LIMIT 50"
            )
        )
    }
    held = {(credential, "primary") for credential in names} | {
        (ref.credential_id, ref.calendar_id)
        for ref in await calendar_sync.calendars_in_use(session, tenant_id=tenant_id)
        if ref.credential_id in names
    }
    return [
        s.CalendarChoiceOut(
            credential_id=credential,
            calendar_id=calendar,
            label=names[credential]
            if calendar == "primary"
            else f"{names[credential]}: {calendar}",
        )
        for credential, calendar in sorted(held, key=lambda one: (names[one[0]], one[1]))
    ]


async def _calendar_state(session: AsyncSession, resolved: own.Resolved) -> s.CalendarStateOut:
    calendar = resolved.calendar
    row = (
        (
            await session.execute(
                text(
                    "SELECT last_pulled_at, last_problem FROM calendar_channels "
                    "WHERE credential_id = :cred AND calendar_id = :cal"
                ),
                {"cred": calendar.credential_id, "cal": calendar.calendar_id},
            )
        ).first()
        if calendar is not None
        else None
    )
    problem = str(row[1]) if row is not None and row[1] is not None else None
    if calendar is not None and problem is None:
        # A calendar that may be read and not written in reads well, and holds none of ours.
        refused = await session.scalar(
            text(
                "SELECT calendar_problem FROM appointments WHERE credential_id = :cred "
                "AND calendar_id = :cal AND calendar_problem IS NOT NULL AND starts_at > now() "
                "ORDER BY starts_at, id LIMIT 1"
            ),
            {"cred": calendar.credential_id, "cal": calendar.calendar_id},
        )
        problem = str(refused) if refused is not None else None
    state = None
    if calendar is not None:
        state = (
            "problem"
            if problem is not None
            else "checking"
            if row is None or row[0] is None
            else "in_step"
        )
    return s.CalendarStateOut(
        credential_id=calendar.credential_id if calendar else None,
        calendar_id=calendar.calendar_id if calendar else None,
        state=cast(Any, state),
        problem=problem,
        last_checked_at=row[0] if row is not None else None,
        take_new_events=resolved.take_new_events,
    )


@router.put(
    "/settings",
    response_model=s.AppointmentSettingsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Change when bookings place their calls, who calls, or their calendar",
)
async def save_settings(
    body: s.AppointmentSettingsIn, session: Session, request: Request, principal: Owner
) -> s.AppointmentSettingsOut:
    tenant_id = _tenant(principal)
    changes = body.model_dump(exclude_unset=True)
    if "calendar" in changes:
        chosen = body.calendar
        changes.pop("calendar")
        if chosen is not None and not any(
            (c.credential_id, c.calendar_id) == (chosen.credential_id, chosen.calendar_id)
            for c in await _calendars(session, tenant_id)
        ):
            raise ProblemError.not_found("calendar")
        changes["credential_id"] = chosen.credential_id if chosen else None
        changes["calendar_id"] = chosen.calendar_id if chosen else None
    if body.agent_id is not None:
        callable_agent = await session.scalar(
            text(
                f"SELECT 1 FROM agents WHERE id = :id AND {PUBLISHED_AGENT} "
                "AND direction <> 'inbound'"
            ),
            {"id": body.agent_id},
        )
        if callable_agent is None:
            raise ProblemError.business_rule(
                "appointment_agent_cannot_call",
                "This agent cannot make calls.",
                remediation="Choose an agent that is switched on and makes calls.",
            )
    was = await own.resolve(session, tenant_id=tenant_id)
    before = (was.shown, await messages.uses_whatsapp(session, was))
    await own.save(session, tenant_id=tenant_id, changes=changes)
    await _whatsapp_can_go(session, changes, tenant_id=tenant_id)
    if changes.keys() & {"reminder_on", "reminder_by", "reminder_minutes", "reply_wait_minutes"}:
        _the_call_still_fits((await own.resolve(session, tenant_id=tenant_id)).figures)
    await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
    await calendar_sync.ensure_rows(session, tenant_id=tenant_id)
    await _audit(
        session, request, principal, "settings_changed", summary={"fields": sorted(changes)}
    )
    now_is = await own.resolve(session, tenant_id=tenant_id)
    if (now_is.shown, await messages.uses_whatsapp(session, now_is)) != before:
        await agents_follow(session)
    return await _settings(session, tenant_id)


#: The settings that decide whether a WhatsApp is sent.
_ABOUT_WHATSAPP: Final = frozenset(
    {
        "booked_message_on",
        "reminder_on",
        "reminder_by",
        "late_on",
        "late_by",
        "after_on",
        "after_by",
    }
)


async def _whatsapp_can_go(
    session: AsyncSession, changes: Mapping[str, Any], *, tenant_id: UUID
) -> None:
    """A WhatsApp is chosen only where one can be sent, so a choice never stands for messages that
    cannot exist; and Meta is sent the messages this account does not have yet."""
    if not _ABOUT_WHATSAPP & changes.keys():
        return
    if not messages.wants_whatsapp(await own.resolve(session, tenant_id=tenant_id)):
        return
    if (await messages.connection(session))["state"] in ("not_connected", "provider_setup"):
        raise ProblemError.business_rule(
            "whatsapp_not_connected",
            "Connect your WhatsApp first. These messages go from your own number.",
            remediation="Open Integrations and connect WhatsApp.",
        )
    await booking_messages.ensure_submitted(session, tenant_id=tenant_id)


def _the_call_still_fits(figures: rules.Figures) -> None:
    """With both chosen, the wait for a reply has to leave time for the call after it."""
    if not figures.reminder_on or figures.reminder_by != "both":
        return
    if figures.reply_wait_minutes > figures.longest_wait:
        raise ProblemError.business_rule(
            "appointment_reply_wait_too_long",
            "That leaves no time for the call after the WhatsApp.",
            remediation="Remind them earlier, or wait less for their reply.",
        )


# --- a list ---------------------------------------------------------------------------------


def _columns(raw: str | None) -> dict[lists.Part, int | None] | None:
    if not raw:
        return None
    try:
        found = json.loads(raw)
        return {part: None if found.get(part) is None else int(found[part]) for part in lists.PARTS}
    except (ValueError, TypeError, AttributeError) as exc:
        raise ProblemError(
            kind="validation",
            code="appointment_list_columns",
            title="Choose the columns again",
            detail="We could not read which column is which.",
        ) from exc


@router.post(
    "/list/read",
    response_model=s.ListReadOut,
    openapi_extra=permission_meta("bookings:desk"),
    summary="Read a list of bookings from a file or pasted text. Nothing is saved.",
)
async def read_list(
    principal: Desk,
    file: Annotated[UploadFile | None, File()] = None,
    pasted: Annotated[str | None, Form(max_length=200_000)] = None,
    day: Annotated[date | None, Form()] = None,
    columns: Annotated[str | None, Form(max_length=400)] = None,
) -> s.ListReadOut:
    # No `Session`: a file is read for up to `LIST_WAIT_S + LIST_READ_S`, and a connection held
    # through that by each person waiting leaves the rest of the API without one.
    table = await _table(file, pasted)
    if len(table.rows) > lists.MAX_BOOKINGS:
        raise ProblemError(
            kind="validation",
            code="appointment_list_too_long",
            title="That list is too long",
            detail=f"One list can hold up to {lists.MAX_BOOKINGS} rows.",
            remediation="Split it and add each part.",
        )
    async with tenant_session(_tenant(principal)) as session:
        person = (await words_for(session, _tenant(principal))).person
    found = await asyncio.to_thread(
        lists.read,
        table,
        now=datetime.now(UTC),
        day=day,
        person=person,
        columns=_columns(columns),
    )
    return s.ListReadOut(
        headers=list(found.headers),
        columns=s.ListColumnsOut.model_validate(found.columns),
        rows=[
            s.ListRowOut(
                row=one.row,
                name=one.name,
                phone=one.phone_e164,
                starts_at=one.starts_at,
                with_whom=one.with_whom,
            )
            for one in found.bookings
        ],
        left_out=[
            s.BookingLeftOutOut(row=one.row, why=one.why, said=one.said) for one in found.left_out
        ],
    )


async def _table(file: UploadFile | None, pasted: str | None) -> Any:
    from apps.api.campaigns.list_table import from_text

    if file is None:
        if not (pasted or "").strip():
            raise ProblemError(
                kind="validation",
                code="appointment_list_empty",
                title="There is nothing to read",
                detail="Choose a file, or paste the list.",
            )
        # Off the loop, as a campaign's pasted list is: everybody else's requests would wait.
        return await asyncio.to_thread(from_text, pasted or "")
    from apps.workers.read_apart import NoPlaceError, ReadStoppedError, read_apart

    ending = (file.filename or "").rpartition(".")[2].lower()
    if ending not in _LIST_ENDINGS:
        raise ProblemError(
            kind="validation",
            code="appointment_list_file",
            title="We can't read that kind of file",
            detail="Add an Excel, CSV, Word or PDF file, or paste the list.",
        )
    data = await read_bounded_upload(
        file,
        LIST_MAX_BYTES,
        remediation="Split the list and add each part, or copy the rows and paste them.",
    )
    try:
        table, _, _ = await read_apart(
            "people_list", data, ending, seconds=LIST_READ_S, wait_s=LIST_WAIT_S
        )
    except NoPlaceError as busy:
        raise ProblemError(
            kind="transient",
            code="appointment_list_readers_busy",
            title="We are reading other files just now",
            detail="Nothing is wrong with your file. Add it again in a minute.",
            status=503,
            headers={"Retry-After": "30"},
        ) from busy
    except ReadStoppedError as stopped:
        raise _unreadable() from stopped
    except ProblemError:
        raise
    except Exception as exc:
        log.info("appointment_list_unreadable", extra={"error": type(exc).__name__})
        raise _unreadable() from exc
    return table


def _unreadable() -> ProblemError:
    return ProblemError(
        kind="validation",
        code="appointment_list_unreadable",
        title="We could not read that file",
        detail="Save a fresh copy and add it again, or paste the list.",
    )


@router.post(
    "/list",
    response_model=s.BookingListAddedOut,
    openapi_extra=permission_meta("bookings:desk"),
    summary="Add the bookings of a list that was read and checked",
)
async def add_list(
    body: s.ListIn, session: Session, request: Request, principal: Desk
) -> s.BookingListAddedOut:
    tenant_id, now = _tenant(principal), datetime.now(UTC)
    resolved = await own.resolve(session, tenant_id=tenant_id)
    added = there = left = 0
    for one in body.rows:
        if one.starts_at <= now or _too_far(one.starts_at, now):
            left += 1
            continue
        try:
            phone = normalised_phone(one.phone)
        except ProblemError:
            left += 1
            continue
        _, new = await service.create(
            session,
            service.New(
                name=one.name,
                phone_e164=phone,
                starts_at=one.starts_at,
                ends_at=one.starts_at + timedelta(minutes=resolved.duration_minutes),
                source="list",
                with_whom=one.with_whom,
            ),
            tenant_id=tenant_id,
            by=_actor(principal),
            now=now,
            resolved=resolved,
        )
        if new:
            added += 1
        else:
            there += 1
    await _audit(session, request, principal, "list_added", summary={"added": added})
    return s.BookingListAddedOut(added=added, already_there=there, left_out=left)


# --- one booking ----------------------------------------------------------------------------


@router.post(
    "",
    response_model=s.AppointmentOut,
    status_code=201,
    openapi_extra=permission_meta("bookings:desk"),
    summary="Add one person's booking",
)
async def add_one(
    body: s.AppointmentIn, session: Session, request: Request, principal: Desk
) -> s.AppointmentOut:
    tenant_id, now = _tenant(principal), datetime.now(UTC)
    _refuse_past(body.starts_at, now)
    resolved = await own.resolve(session, tenant_id=tenant_id)
    lasts = timedelta(minutes=body.duration_minutes or resolved.duration_minutes)
    row, new = await service.create(
        session,
        service.New(
            name=body.name,
            phone_e164=normalised_phone(body.phone),
            starts_at=body.starts_at,
            ends_at=body.starts_at + lasts,
            source="typed",
            with_whom=body.with_whom,
            just_booked=body.just_booked,
        ),
        tenant_id=tenant_id,
        by=_actor(principal),
        now=now,
        resolved=resolved,
    )
    if new:
        await _audit(session, request, principal, "added", object_id=row.id)
    return await _one(session, row)


def _too_far(starts_at: datetime, now: datetime) -> bool:
    return starts_at > now + _REACH


def _refuse_far(starts_at: datetime, now: datetime) -> None:
    if _too_far(starts_at, now):
        raise ProblemError(
            kind="validation",
            code="appointment_day_too_far",
            title="That day is too far away",
            detail="Choose a day within a year of today.",
            remediation="Nothing was saved.",
        )


def _refuse_past(starts_at: datetime, now: datetime) -> None:
    _refuse_far(starts_at, now)
    if starts_at <= now:
        raise ProblemError(
            kind="validation",
            code="appointment_in_past",
            title="That time has passed",
            detail="Choose a time from now on.",
            remediation="Nothing was saved.",
        )


@router.get(
    "/{appointment_id}",
    response_model=s.AppointmentDetailOut,
    openapi_extra=permission_meta("leads:read"),
    summary="One booking and what has happened to it",
)
async def read_one(appointment_id: UUID, session: Session, _: Reader) -> s.AppointmentDetailOut:
    row = await service.get(session, appointment_id)
    shaped = await _one(session, row)
    return s.AppointmentDetailOut(
        **shaped.model_dump(),
        steps=[
            s.StepOut(
                kind=step["kind"],
                at=step["at"],
                by=step["by_kind"],
                by_name=step["by_name"],
                call_id=step["call_id"],
                from_at=step["from_at"],
                to_at=step["to_at"],
            )
            for step in await service.steps(session, appointment_id)
        ],
    )


async def _held(session: AsyncSession, appointment_id: UUID) -> service.Row:
    return await service.get(session, appointment_id, lock=True)


@router.patch(
    "/{appointment_id}",
    response_model=s.AppointmentOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Move a booking, or change who it is for or with",
)
async def change_one(
    appointment_id: UUID,
    body: s.AppointmentEditIn,
    session: Session,
    request: Request,
    principal: Writer,
) -> s.AppointmentOut:
    row = await _held(session, appointment_id)
    if row.updated_at != body.expected_updated_at:
        raise ProblemError.conflict(
            "appointment_changed",
            "This changed since you opened it.",
            remediation="Look at it again, then change it.",
        )
    sets: dict[str, Any] = {}
    if "name" in body.model_fields_set:
        sets["name"] = body.name or None
    if "with_whom" in body.model_fields_set:
        sets["with_whom"] = body.with_whom or None
    if body.phone is not None:
        sets["phone_e164"] = normalised_phone(body.phone)
    lasts = (
        timedelta(minutes=body.duration_minutes)
        if body.duration_minutes is not None
        else row.ends_at - row.starts_at
    )
    starts_at = body.starts_at or row.starts_at
    ends_at = starts_at + lasts
    by, tenant_id = _actor(principal), _tenant(principal)
    # The time it had before its event was made to last all day is an answer too.
    given_back = body.starts_at is not None and await service.waits_for_a_time(session, row)
    if (starts_at, ends_at) != (row.starts_at, row.ends_at) or given_back:
        _refuse_past(starts_at, datetime.now(UTC))
        row = await service.move(
            session,
            row,
            starts_at=starts_at,
            ends_at=ends_at,
            tenant_id=tenant_id,
            by=by,
            also=sets,
        )
    elif sets:
        row = await service.edit(session, row, tenant_id=tenant_id, by=by, sets=sets)
    await _audit(session, request, principal, "changed", object_id=row.id)
    return await _one(session, row)


@router.post(
    "/{appointment_id}/arrived",
    response_model=s.AppointmentOut,
    openapi_extra=permission_meta("bookings:desk"),
    summary="Mark somebody as arrived, or take it back",
)
async def mark_arrived(
    appointment_id: UUID,
    body: s.ArrivedIn,
    session: Session,
    request: Request,
    principal: Desk,
) -> s.AppointmentOut:
    row = await service.mark_arrived(
        session,
        await _held(session, appointment_id),
        arrived=body.arrived,
        tenant_id=_tenant(principal),
        by=_actor(principal),
    )
    await _audit(
        session,
        request,
        principal,
        "arrived" if body.arrived else "arrival_taken_back",
        object_id=row.id,
    )
    return await _one(session, row)


@router.post(
    "/{appointment_id}/cancel",
    response_model=s.AppointmentOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Cancel a booking and every call it would have placed",
)
async def cancel_one(
    appointment_id: UUID, session: Session, request: Request, principal: Writer
) -> s.AppointmentOut:
    row = await service.cancel(
        session,
        await _held(session, appointment_id),
        tenant_id=_tenant(principal),
        by=_actor(principal),
    )
    await _audit(session, request, principal, "cancelled", object_id=row.id)
    return await _one(session, row)


@router.post(
    "/{appointment_id}/keep",
    response_model=s.AppointmentOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Keep a booking on a day you are closed, and remind them of it",
)
async def keep_one(
    appointment_id: UUID, session: Session, request: Request, principal: Writer
) -> s.AppointmentOut:
    row = await _held(session, appointment_id)
    if row.no_call_reason != rules.CLOSED_DAY:
        raise ProblemError.conflict(
            "appointment_not_waiting", "This one is not waiting for you to keep it any more."
        )
    kept = await service.keep(session, row, tenant_id=_tenant(principal), by=_actor(principal))
    await _audit(session, request, principal, "kept", object_id=row.id)
    return await _one(session, kept)


@router.post(
    "/{appointment_id}/take-wanted-time",
    response_model=s.AppointmentOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Move a booking to the time they asked for",
)
async def take_wanted_time(
    appointment_id: UUID, session: Session, request: Request, principal: Writer
) -> s.AppointmentOut:
    row = await _held(session, appointment_id)
    if row.wanted_at is None:
        raise ProblemError.conflict(
            "appointment_no_wanted_time", "They are not asking for another time any more."
        )
    _refuse_past(row.wanted_at, datetime.now(UTC))
    moved = await service.move(
        session,
        row,
        starts_at=row.wanted_at,
        ends_at=row.wanted_at + (row.ends_at - row.starts_at),
        tenant_id=_tenant(principal),
        by=_actor(principal),
    )
    await _audit(session, request, principal, "moved_to_wanted_time", object_id=row.id)
    return await _one(session, moved)


@router.post(
    "/{appointment_id}/call-now",
    response_model=s.AppointmentOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Have the agent call about this booking now",
)
async def call_now(
    appointment_id: UUID, session: Session, request: Request, principal: Writer
) -> s.AppointmentOut:
    """Through the same tick as a planned one, so the gate decides it: within the minute."""
    row, now = await _held(session, appointment_id), datetime.now(UTC)
    resolved = await own.resolve(session, tenant_id=_tenant(principal))
    if resolved.agent_id is None:
        raise ProblemError.conflict(
            "appointment_cannot_be_called",
            "None of your agents makes calls.",
            remediation="Put an agent that makes calls live, then try again.",
        )
    if row.state in rules.OVER or row.phone_e164 is None:
        raise ProblemError.conflict(
            "appointment_cannot_be_called",
            "This one cannot be called: it is over, or has no phone number.",
        )
    if row.call_booked_at is not None:
        raise ProblemError.conflict(
            "appointment_being_called",
            "They are being called already.",
            remediation="Wait until that call has ended.",
        )
    stopped = await service.calls_stopped(session, _tenant(principal))
    if stopped is not None:
        raise ProblemError.conflict("appointment_calls_stopped", stopped)
    blocked = await dnc.check_number(session, tenant_id=_tenant(principal), raw=row.phone_e164)
    if blocked.scope == "global":
        raise ProblemError.conflict(
            "appointment_cannot_be_called",
            "We have blocked this number for every business, so it cannot be called from here.",
            remediation="Write to us if you think this is a mistake.",
        )
    if blocked.suppressed:
        raise ProblemError.conflict(
            "appointment_cannot_be_called",
            "This number is on your do-not-call list.",
            remediation="Take it off the list first, if they have agreed to be called.",
        )
    local = ist_wall_clock(now)
    if not may_ring(local):
        raise ProblemError.conflict(
            "appointment_outside_calling_hours",
            calling_hours_reason(next_ring_opening(local), now=now, verb="call"),
            remediation="Press Call now again then.",
        )
    called = await service.call_at(session, row, now=now)
    await _audit(session, request, principal, "called_now", object_id=row.id)
    return await _one(session, called)


__all__ = ["router"]
