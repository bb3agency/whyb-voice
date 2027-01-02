"""Bookings kept the same here and in the client's Google Calendar (D-1333).

docs/APPOINTMENTS.md §6. `push` gives Google one booking as it stands; `pull` reads the calendar
and applies what changed there; `keep_channel` asks Google to tell us of changes. All three are run
by workers (`workers/appointments`), never in a request.

WHICH SIDE WINS: the later change. Our own write comes back with the `etag` we stored and is passed
over. A patch goes with the etag we last saw, so a change made in Google meanwhile refuses it (412),
and the two times are then compared.
"""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID, uuid4

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import calendar as gcal
from apps.api.actions import execution
from apps.api.actions.credentials import CredentialUnusableError, resolve_credential
from apps.api.actions.schema import PreparedRequest
from apps.api.appointments import events, rules, service
from apps.api.appointments import settings as own
from apps.api.appointments.settings import CalendarRef
from apps.api.compliance.deletion import erased_since
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings, is_public_callback_base
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.integrations.egress_guard import EgressRefusedError, egress_client
from apps.workers.google_sheets import asked_too_often

log = get_logger(__name__)

HOOK_PATH: Final = "/hooks/v1/google/calendar"
#: Reads one calendar (`workers/appointments.pull_calendar`).
PULL_JOB: Final = "pull_calendar"
#: A page of events is far larger than an action's answer.
_LIST_MAX_BYTES: Final = 8 * 1024 * 1024
_TIMEOUT_S: Final = 20.0
#: Pages read of one calendar's window; a calendar past this is not a diary of bookings.
_MAX_PAGES: Final = 4
#: A channel is made anew this long before it ends, so there is never a gap between two.
_RENEW_BEFORE: Final = timedelta(days=1)
#: The id of one day of a repeating event: the event's own, then when that day was to start.
_ONE_OF_MANY: Final = re.compile(r"(.+)_\d{8}(?:T\d{6}Z)?")


class CalendarUnavailableError(Exception):
    """Google could not answer now, or the calendar is being read: tried again later."""


@dataclass(frozen=True, slots=True)
class _Gone:
    """The calendar cannot be used until the client does something, as a code for the screen."""

    problem: str


async def _token(
    session: AsyncSession, *, tenant_id: UUID, credential_id: UUID, client: httpx.AsyncClient
) -> str | _Gone:
    try:
        cred = await resolve_credential(session, tenant_id=tenant_id, credential_id=credential_id)
    except CredentialUnusableError:
        return _Gone("reconnect")
    if cred is None:
        return _Gone("disconnected")
    try:
        token = await execution.access_token_for(
            cred, credential_id=credential_id, client=client, raise_unavailable=True
        )
    except (execution.TokenRefreshUnavailableError, *_NOT_REACHED) as exc:
        raise CalendarUnavailableError from exc
    return token or _Gone("reconnect")


#: What a request that never got an answer raises.
_NOT_REACHED: Final = (httpx.HTTPError, TimeoutError, EgressRefusedError)


async def _ask(
    request: PreparedRequest,
    *,
    client: httpx.AsyncClient,
    max_bytes: int = execution.MAX_RESPONSE_BYTES,
) -> httpx.Response:
    try:
        return await execution.send_prepared(request, client=client, max_bytes=max_bytes)
    except _NOT_REACHED as exc:
        raise CalendarUnavailableError from exc


def _problem_of(response: httpx.Response) -> str:
    """A refusal that waiting cannot lift, as a code; raises for one it can."""
    status = response.status_code
    if status == 429 or status >= 500 or asked_too_often(response):
        raise CalendarUnavailableError
    return {401: "reconnect", 403: "read_only", 404: "not_found"}.get(status, "refused")


# --- which calendars ------------------------------------------------------------------------


async def calendars_in_use(session: AsyncSession, *, tenant_id: UUID) -> set[CalendarRef]:
    """The one bookings are kept in, those the agents book in, and any that still holds one."""
    chosen = (await own.resolve(session, tenant_id=tenant_id)).calendar
    rows = await session.execute(
        text(
            "SELECT credential_id, coalesce(config->>'calendar_id', 'primary') FROM action_tools "
            "WHERE kind = 'calendar' AND provider IS DISTINCT FROM 'sheet' "
            "AND credential_id IS NOT NULL "
            "AND config->>'operation' = 'book' "
            "UNION SELECT credential_id, calendar_id FROM appointments "
            "WHERE credential_id IS NOT NULL AND calendar_id IS NOT NULL AND starts_at > now()"
        )
    )
    found = {CalendarRef(UUID(str(r[0])), str(r[1])) for r in rows}
    return found | ({chosen} if chosen is not None else set())


async def ensure_rows(session: AsyncSession, *, tenant_id: UUID) -> list[UUID]:
    """A row per calendar in use; the ones no longer used go. Returns the rows that are left."""
    wanted = await calendars_in_use(session, tenant_id=tenant_id)
    for calendar in sorted(wanted, key=lambda c: (str(c.credential_id), c.calendar_id)):
        await session.execute(
            text(
                "INSERT INTO calendar_channels (id, tenant_id, credential_id, calendar_id) "
                "VALUES (:id, :tid, :cred, :cal) "
                "ON CONFLICT (tenant_id, credential_id, calendar_id) DO NOTHING"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "cred": calendar.credential_id,
                "cal": calendar.calendar_id,
            },
        )
    rows = (
        await session.execute(
            text("SELECT id, credential_id, calendar_id FROM calendar_channels ORDER BY id")
        )
    ).all()
    kept = []
    for row in rows:
        if CalendarRef(UUID(str(row[1])), str(row[2])) in wanted:
            kept.append(UUID(str(row[0])))
        else:
            # Google ends the channel by itself within the week; its notices find no row till then.
            await session.execute(
                text("DELETE FROM calendar_channels WHERE id = :id"), {"id": row[0]}
            )
    return kept


# --- from us to Google ----------------------------------------------------------------------


async def push(tenant_id: UUID, appointment_id: UUID, *, title: str) -> str:
    """Give Google this booking as it stands. Raises `CalendarUnavailableError` to be tried again.

    The row stays locked while Google answers, so a change made here meanwhile waits for this one
    and is pushed after it, never before."""
    async with (
        tenant_session(tenant_id) as session,
        egress_client(timeout=_TIMEOUT_S, follow_redirects=False) as client,
    ):
        row = await service.get(session, appointment_id, lock=True)
        if row.credential_id is None or row.calendar_id is None:
            return "no_calendar"
        if row.event_synced_version == row.version:
            return "in_step"
        token = await _token(
            session, tenant_id=tenant_id, credential_id=row.credential_id, client=client
        )
        if isinstance(token, _Gone):
            await _problem(session, row.id, token.problem)
            return token.problem
        return await _write(session, row, token, client, tenant_id=tenant_id, title=title)


async def _write(
    session: AsyncSession,
    row: service.Row,
    token: str,
    client: httpx.AsyncClient,
    *,
    tenant_id: UUID,
    title: str,
) -> str:
    assert row.calendar_id is not None
    where = {"calendar_id": row.calendar_id, "access_token": token}
    if row.state == "cancelled" or (row.event_id is None and _was_erased(row)):
        # With no event known it is asked for by the id it would have: Google may have made it and
        # its answer been lost.
        event_id = row.event_id or events.id_for(row)
        response = await _ask(gcal.build_delete_event(event_id=event_id, **where), client=client)
        if response.status_code not in (200, 204, 404, 410):
            await _problem(session, row.id, _problem_of(response))
            return "refused"
        if row.event_id is None and response.status_code == 404:
            await _in_step(session, row, event_id=None, etag=None)
            return "never_there"
        if row.event_id is not None and response.status_code in (404, 410):
            # Deleted there before: we may have written it again and that answer been lost.
            second = events.id_for(row, again=True)
            response = await _ask(gcal.build_delete_event(event_id=second, **where), client=client)
            if response.status_code not in (200, 204, 404, 410):
                await _problem(session, row.id, _problem_of(response))
                return "refused"
            event_id = second if response.status_code != 404 else event_id
        await _in_step(session, row, event_id=event_id, etag=row.event_etag)
        return "deleted"
    if row.event_id is not None:
        response = await _ask(gcal.build_get_event(event_id=row.event_id, **where), client=client)
        there = _body(response)
        theirs = events.read(there) if response.status_code == 200 else None
        if theirs is None and response.status_code not in (404, 410):
            await _problem(session, row.id, _problem_of(response))
            return "refused"
        # An erased person is taken out of the event whatever was changed there since, and out of
        # the notes on it, which may name them.
        erased = _was_erased(row)
        if theirs is not None and not erased and _changed_there_since(row, theirs):
            await _apply(session, row, theirs, tenant_id=tenant_id)
            return "theirs"
        if theirs is not None and not theirs.cancelled:
            untimed = theirs.all_day and await service.waits_for_a_time(session, row)
            response = await _ask(
                gcal.build_patch_event(
                    event_id=row.event_id,
                    event=events.body_for(
                        row, title=title, there=None if erased else there, timed=not untimed
                    ),
                    etag=theirs.etag or None,
                    **where,
                ),
                client=client,
            )
            if response.status_code == 412:
                # Changed there in the moment between the two requests: read again.
                raise CalendarUnavailableError
            if response.status_code not in (404, 410):
                return await _written(session, row, response, row.event_id)
        # Deleted in the calendar, and changed here since: ours is the later word.
    body = events.body_for(row, title=title)
    event_id = events.id_for(row, again=row.event_id is not None)
    response = await _ask(
        gcal.build_insert_event(event={**body, "id": event_id}, **where), client=client
    )
    if response.status_code == 409:
        # Made by an earlier try whose answer was lost.
        response = await _ask(
            gcal.build_patch_event(event_id=event_id, event=body, etag=None, **where), client=client
        )
    return await _written(session, row, response, event_id)


def _changed_there_since(row: service.Row, theirs: events.Event) -> bool:
    """Changed on both sides since they were last the same, and there later.

    With no version of theirs to go by (the calendar was disconnected, and is connected again) only
    another time or a deletion is a change: our own last write of it is later than our row too."""
    if theirs.updated <= row.updated_at:
        return False
    if row.event_etag is not None:
        return theirs.etag != row.event_etag
    return theirs.cancelled or (
        theirs.starts_at is not None
        and (theirs.starts_at, theirs.ends_at) != (row.starts_at, row.ends_at)
    )


async def _written(
    session: AsyncSession, row: service.Row, response: httpx.Response, event_id: str
) -> str:
    if response.status_code not in (200, 201):
        await _problem(session, row.id, _problem_of(response))
        return "refused"
    event = events.read(_body(response))
    await _in_step(session, row, event_id=event_id, etag=event.etag if event else None)
    return "written"


def _body(response: httpx.Response) -> Any:
    try:
        return response.json()
    except ValueError:
        return None


async def _in_step(
    session: AsyncSession, row: service.Row, *, event_id: str | None, etag: str | None
) -> None:
    await session.execute(
        text(
            "UPDATE appointments SET event_id = :event, event_etag = :etag, "
            "event_synced_version = :version, calendar_problem = NULL WHERE id = :id"
        ),
        {"id": row.id, "event": event_id, "etag": etag, "version": row.version},
    )


async def _problem(session: AsyncSession, appointment_id: UUID, problem: str) -> None:
    await session.execute(
        text("UPDATE appointments SET calendar_problem = :problem WHERE id = :id"),
        {"id": appointment_id, "problem": problem},
    )


# --- from Google to us ----------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Pulled:
    changed: int = 0
    added: int = 0
    problem: str | None = None


async def pull(tenant_id: UUID, channel_row_id: UUID) -> Pulled:
    """Read one calendar and make our bookings say what it says."""
    now = datetime.now(UTC)
    async with (
        tenant_session(tenant_id) as session,
        egress_client(timeout=_TIMEOUT_S, follow_redirects=False) as client,
    ):
        # One read of a calendar at a time: a burst of notices asks for the same one.
        held = (
            await session.execute(
                text(
                    "SELECT credential_id, calendar_id FROM calendar_channels WHERE id = :id "
                    "FOR UPDATE SKIP LOCKED"
                ),
                {"id": channel_row_id},
            )
        ).first()
        if held is None:
            if await session.scalar(
                text("SELECT 1 FROM calendar_channels WHERE id = :id"), {"id": channel_row_id}
            ):
                # Another read is on, and its list may be older than the change we were told of.
                raise CalendarUnavailableError
            return Pulled()
        calendar = CalendarRef(UUID(str(held[0])), str(held[1]))
        resolved = await own.resolve(session, tenant_id=tenant_id)
        token = await _token(
            session, tenant_id=tenant_id, credential_id=calendar.credential_id, client=client
        )
        if isinstance(token, _Gone):
            return await _pulled(session, channel_row_id, Pulled(problem=token.problem), now)
        # The start of today, so a booking moved or called off this morning is still seen.
        first, _ = service.day_bounds(service.today())
        last = now + timedelta(days=get_settings().appointment_calendar_days)
        etags = await _etags(session, calendar)
        listed = await _listed(
            calendar,
            token,
            client,
            first=first,
            last=last,
            ours_only=not (resolved.take_new_events and resolved.shown),
        )
        if isinstance(listed, _Gone):
            return await _pulled(session, channel_row_id, Pulled(problem=listed.problem), now)
        changed = 0
        added: list[events.Event] = []
        seen: set[str] = set()
        for event in listed:
            seen.add(event.id)
            row = await _row_of(session, calendar, event)
            if row is None:
                if (
                    events.is_booking(event)
                    and resolved.take_new_events
                    and resolved.shown
                    and await _add(session, calendar, event, tenant_id, resolved, now)
                ):
                    added.append(event)
                continue
            if etags.get(event.id, row.event_etag) == row.event_etag:
                changed += await _meet(session, row, event, tenant_id=tenant_id)
        changed += await _missing(
            session, calendar, token, client, seen, first=first, last=last, tenant_id=tenant_id
        )
        for event in added:
            # An erasure that ran while this read went on could not see what it adds.
            if await _erased(session, event):
                raise CalendarUnavailableError
        return await _pulled(session, channel_row_id, Pulled(changed, len(added)), now)


async def _etags(session: AsyncSession, calendar: CalendarRef) -> dict[str, str | None]:
    """The version of each event we hold before Google is asked. One we wrote while its list was
    on the way is not judged by that list, which still says the old time: our own write brings a
    notice, and the next read sees both."""
    rows = await session.execute(
        text(
            "SELECT event_id, event_etag FROM appointments WHERE calendar_id = :cal "
            "AND credential_id = :cred AND event_id IS NOT NULL AND starts_at >= :from"
        ),
        {
            "cal": calendar.calendar_id,
            "cred": calendar.credential_id,
            "from": service.day_bounds(service.today())[0],
        },
    )
    return {str(row[0]): row[1] for row in rows}


async def _pulled(session: AsyncSession, row_id: UUID, out: Pulled, now: datetime) -> Pulled:
    await session.execute(
        text(
            "UPDATE calendar_channels SET last_pulled_at = :now, last_problem = :problem, "
            "updated_at = now() WHERE id = :id"
        ),
        {"id": row_id, "now": now, "problem": out.problem},
    )
    return out


async def _listed(
    calendar: CalendarRef,
    token: str,
    client: httpx.AsyncClient,
    *,
    first: datetime,
    last: datetime,
    ours_only: bool,
) -> list[events.Event] | _Gone:
    out: list[events.Event] = []
    page: str | None = None
    for _ in range(_MAX_PAGES):
        response = await _ask(
            gcal.build_list_events(
                calendar_id=calendar.calendar_id,
                time_min=first.isoformat(),
                time_max=last.isoformat(),
                access_token=token,
                ours_only=ours_only,
                page_token=page,
            ),
            client=client,
            max_bytes=_LIST_MAX_BYTES,
        )
        if response.status_code != 200:
            return _Gone(_problem_of(response))
        body = _body(response)
        if not isinstance(body, dict):
            raise CalendarUnavailableError
        out += [e for item in body.get("items") or [] if (e := events.read(item)) is not None]
        page = body.get("nextPageToken")
        if not page:
            return out
    log.warning("calendar_too_long", extra={"pages": _MAX_PAGES})
    return out


async def _row_of(
    session: AsyncSession, calendar: CalendarRef, event: events.Event
) -> service.Row | None:
    found = await session.scalar(
        text(
            "SELECT id FROM appointments WHERE (calendar_id = :cal AND event_id = :event) "
            # By our mark only while we hold no event for it: a copy made in the calendar carries
            # the mark too, and is another booking.
            "OR (id = :booking AND event_id IS NULL) "
            "ORDER BY (event_id = :event) DESC NULLS LAST LIMIT 1"
        ),
        {"cal": calendar.calendar_id, "event": event.id, "booking": event.booking_id},
    )
    if found is not None:
        return await service.get(session, UUID(str(found)), lock=True)
    if event.booking_id is None:
        return None
    # Ours, written again after the desk deleted the first, with Google's answer lost.
    held = await session.scalar(
        text("SELECT id FROM appointments WHERE id = :id AND calendar_id = :cal"),
        {"id": event.booking_id, "cal": calendar.calendar_id},
    )
    row = await service.get(session, UUID(str(held)), lock=True) if held is not None else None
    return row if row is not None and events.id_for(row, again=True) == event.id else None


async def _erased(session: AsyncSession, event: events.Event) -> bool:
    """Whether its person asked to be erased after it was written down. That emptied the bookings
    we held; an event further ahead, or the next of a repeating one, still names them and would
    have them rung."""
    assert event.phone_e164 is not None
    return await erased_since(session, phone_e164=event.phone_e164, at=event.created)


async def _add(
    session: AsyncSession,
    calendar: CalendarRef,
    event: events.Event,
    tenant_id: UUID,
    resolved: own.Resolved,
    now: datetime,
) -> bool:
    assert event.starts_at is not None and event.ends_at is not None
    if event.starts_at <= now or await _erased(session, event):
        return False
    _, new = await service.create(
        session,
        service.New(
            name=event.name,
            phone_e164=event.phone_e164,
            starts_at=event.starts_at,
            ends_at=event.ends_at,
            source="calendar",
            calendar=calendar,
            event_id=event.id,
            event_etag=event.etag,
        ),
        tenant_id=tenant_id,
        by=service.CALENDAR,
        now=now,
        resolved=resolved,
    )
    return new


async def _meet(
    session: AsyncSession, row: service.Row, event: events.Event, *, tenant_id: UUID
) -> int:
    """One event we hold a booking for. Ours is left alone while it has a later word to send."""
    if event.etag and event.etag == row.event_etag:
        return 0
    if row.state == "cancelled" and row.event_id is None and not event.cancelled:
        # Ours, and made after we had taken it for never made: it goes, and they stay cancelled.
        await _write_again(session, row, tenant_id=tenant_id)
        return 0
    unsent = row.event_synced_version != row.version
    if unsent and row.updated_at >= event.updated:
        return 0
    return await _apply(session, row, event, tenant_id=tenant_id)


def _was_erased(row: service.Row) -> bool:
    """Emptied because its person asked to be erased (`retention._erase_appointments`), which
    leaves it over. Their name and number may still stand in the client's own event, and a change
    to it must not book and ring them again."""
    return row.state in rules.OVER and row.name is None and row.phone_e164 is None


async def _apply(
    session: AsyncSession, row: service.Row, event: events.Event, *, tenant_id: UUID
) -> int:
    if row.state == "arrived" or _was_erased(row):
        return 0
    if event.cancelled:
        if row.state == "cancelled":
            return 0
        etag = event.etag or row.event_etag
        await service.cancel(session, row, tenant_id=tenant_id, by=service.CALENDAR, etag=etag)
        return 1
    if (event.starts_at is None or event.ends_at is None) and not event.all_day:
        return 0
    also: dict[str, Any] = {}
    renamed = False
    if event.name and event.name != row.name and event.name != row.phone_e164:
        also["name"] = event.name
        renamed = True
    if row.source == "calendar" and event.phone_e164 and event.phone_e164 != row.phone_e164:
        also["phone_e164"] = event.phone_e164
    if event.starts_at is None or event.ends_at is None:
        if row.state == "cancelled":
            return 0
        if row.state != "wants_time":
            etag = event.etag or row.event_etag or "all-day"
            await service.lost_its_time(
                session, row, tenant_id=tenant_id, by=service.CALENDAR, etag=etag, also=also
            )
            return 1
    elif (
        (event.starts_at, event.ends_at) != (row.starts_at, row.ends_at)
        or row.state == "cancelled"
        or await service.waits_for_a_time(session, row)
    ):
        await service.move(
            session,
            row,
            starts_at=event.starts_at,
            ends_at=event.ends_at,
            tenant_id=tenant_id,
            by=service.CALENDAR,
            etag=event.etag,
            also=also,
        )
        if renamed:
            # A line of its own: whose word the name is decides if a call may say it.
            await service.note(session, row.id, "edited", service.CALENDAR, tenant_id=tenant_id)
        return 1
    if also:
        await service.edit(
            session, row, tenant_id=tenant_id, by=service.CALENDAR, sets=also, etag=event.etag
        )
        return 1
    await session.execute(
        text("UPDATE appointments SET event_etag = :etag WHERE id = :id"),
        {"id": row.id, "etag": event.etag},
    )
    return 0


async def _missing(
    session: AsyncSession,
    calendar: CalendarRef,
    token: str,
    client: httpx.AsyncClient,
    seen: set[str],
    *,
    first: datetime,
    last: datetime,
    tenant_id: UUID,
) -> int:
    """Bookings of this calendar that its list no longer holds: each is asked for by its id before
    it is taken as deleted, since a list can be cut short."""
    rows = (
        await session.execute(
            text(
                "SELECT id, event_id, event_etag FROM appointments WHERE calendar_id = :cal "
                "AND credential_id = :cred AND event_id IS NOT NULL AND starts_at >= :first "
                "AND starts_at < :last AND state NOT IN ('arrived', 'cancelled') "
                "AND event_synced_version = version ORDER BY starts_at, id"
            ),
            {
                "cal": calendar.calendar_id,
                "cred": calendar.credential_id,
                "first": first,
                "last": last,
            },
        )
    ).all()
    changed = 0
    for row_id, event_id, event_etag in rows:
        if event_id in seen:
            continue
        response = await _ask(
            gcal.build_get_event(
                calendar_id=calendar.calendar_id, event_id=event_id, access_token=token
            ),
            client=client,
        )
        gone = response.status_code == 410
        if response.status_code == 404 and (repeats := _ONE_OF_MANY.fullmatch(event_id)):
            # Where the repeating event itself is in this calendar, this day was taken out of it.
            whole = await _ask(
                gcal.build_get_event(
                    calendar_id=calendar.calendar_id, event_id=repeats[1], access_token=token
                ),
                client=client,
            )
            if whole.status_code not in (200, 404, 410):
                _problem_of(whole)
                continue
            gone = whole.status_code != 404
        row = await service.get(session, UUID(str(row_id)), lock=True)
        if row.event_etag != event_etag:
            continue
        if response.status_code == 404 and not gone:
            # Never in this calendar, since a deleted event answers as cancelled
            # (`actions/calendar`): another account was signed in to. It is written there.
            await _write_again(session, row, tenant_id=tenant_id)
            continue
        if gone:
            etag = row.event_etag or "gone"
            await service.cancel(session, row, tenant_id=tenant_id, by=service.CALENDAR, etag=etag)
            changed += 1
            continue
        if response.status_code != 200:
            _problem_of(response)
            continue
        event = events.read(_body(response))
        if event is not None:
            changed += await _meet(session, row, event, tenant_id=tenant_id)
    return changed


async def _write_again(session: AsyncSession, row: service.Row, *, tenant_id: UUID) -> None:
    await session.execute(
        text("UPDATE appointments SET event_synced_version = NULL WHERE id = :id"), {"id": row.id}
    )
    await service.tell_calendar(session, row, tenant_id=tenant_id)


# --- the channel ----------------------------------------------------------------------------


def _address() -> str | None:
    base = (get_settings().engine_actions_base_url or "").strip().rstrip("/")
    return f"{base}{HOOK_PATH}" if is_public_callback_base(base) else None


def token_for(tenant_id: UUID, secret: str) -> str:
    """What Google hands back with every notice: the account, so its own session can be opened,
    and the secret that proves the notice is of a channel we made."""
    return f"{tenant_id}.{secret}"


def read_token(token: str) -> tuple[UUID, str] | None:
    tenant, _, secret = token.partition(".")
    try:
        return (UUID(tenant), secret) if secret else None
    except ValueError:
        return None


def hashed(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


async def channel_named(session: AsyncSession, *, channel_id: UUID, secret: str) -> UUID | None:
    """The calendar a notice is about, when its secret is the one we gave that channel."""
    found = (
        await session.execute(
            text("SELECT id, token_hash FROM calendar_channels WHERE channel_id = :id"),
            {"id": channel_id},
        )
    ).first()
    if found is None or not hmac.compare_digest(str(found[1] or ""), hashed(secret)):
        return None
    return UUID(str(found[0]))


async def keep_channel(tenant_id: UUID, channel_row_id: UUID) -> str:
    """Have Google tell us of this calendar's changes for as long as it is in use."""
    address = _address()
    if address is None:
        return "no_address"
    now = datetime.now(UTC)
    async with (
        tenant_session(tenant_id) as session,
        egress_client(timeout=_TIMEOUT_S, follow_redirects=False) as client,
    ):
        row = (
            await session.execute(
                text(
                    "SELECT credential_id, calendar_id, channel_id, resource_id, expires_at "
                    "FROM calendar_channels WHERE id = :id FOR UPDATE"
                ),
                {"id": channel_row_id},
            )
        ).first()
        if row is None:
            return "gone"
        if row[4] is not None and row[4] - now > _RENEW_BEFORE:
            return "kept"
        token = await _token(
            session, tenant_id=tenant_id, credential_id=UUID(str(row[0])), client=client
        )
        if isinstance(token, _Gone):
            return token.problem
        channel, secret = uuid4(), secrets.token_urlsafe(32)
        response = await _ask(
            gcal.build_watch(
                calendar_id=str(row[1]),
                channel_id=str(channel),
                address=address,
                token=token_for(tenant_id, secret),
                access_token=token,
            ),
            client=client,
        )
        if response.status_code != 200:
            log.info("calendar_channel_refused", extra={"status": response.status_code})
            return _problem_of(response)
        body = _body(response)
        expires = str(body.get("expiration") or "") if isinstance(body, dict) else ""
        await session.execute(
            text(
                "UPDATE calendar_channels SET channel_id = :channel, token_hash = :hash, "
                "resource_id = :resource, expires_at = :expires, updated_at = now() WHERE id = :id"
            ),
            {
                "id": channel_row_id,
                "channel": channel,
                "hash": hashed(secret),
                "resource": str(body.get("resourceId") or "") if isinstance(body, dict) else "",
                "expires": datetime.fromtimestamp(int(expires) / 1000, UTC)
                if expires.isdigit()
                else now + 2 * _RENEW_BEFORE,
            },
        )
        if row[2] is not None and row[3]:
            await _ask(
                gcal.build_stop(
                    channel_id=str(row[2]), resource_id=str(row[3]), access_token=token
                ),
                client=client,
            )
        return "made"


__all__ = [
    "HOOK_PATH",
    "PULL_JOB",
    "CalendarUnavailableError",
    "Pulled",
    "channel_named",
    "ensure_rows",
    "hashed",
    "keep_channel",
    "pull",
    "push",
    "read_token",
    "token_for",
]
