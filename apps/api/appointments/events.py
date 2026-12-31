"""An event of Google's as one of our bookings, and one of our bookings as an event.

Pure: no reads and no requests. The one place that says what in a calendar is a booking: our own
event, or a timed one with a phone number written in it that the business wrote or said yes to.
Everything else in a client's calendar is read past and never kept.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, cast
from uuid import UUID

from apps.api.actions import calendar as gcal
from apps.api.appointments.service import Row
from apps.api.ingest.service import normalize_phone

#: A run of digits long enough to be a number somebody typed, with the marks people put in one.
_NUMBER: Final = re.compile(r"\+?\d(?:[\s\-().]*\d){9,14}")
#: Where an invitation to a call begins in an event: the numbers after it dial into a meeting.
_MEETING: Final = re.compile(
    r"\b(?:zoom\.(?:us|com)|meet\.google\.com|tel\.meet|teams\.(?:microsoft|live)\.com"
    r"|webex\.com|gotomeet|join (?:zoom|with google meet|microsoft teams)|one tap mobile"
    r"|or dial\b|dial by your location|is inviting you to a)",
    re.I,
)
#: What is left around a name once the number is taken out.
_EDGES: Final = " \t\r\n-\u2013,;:|()/"
NAME_MAX: Final = 120


@dataclass(frozen=True, slots=True)
class Event:
    id: str
    etag: str
    updated: datetime
    #: When it was written down; one Google gives no such time for counts from its last change.
    created: datetime
    cancelled: bool
    #: None for a cancelled event Google sends without its times, and for one lasting whole days.
    starts_at: datetime | None
    ends_at: datetime | None
    name: str | None
    phone_e164: str | None
    #: The booking it was made for, on an event of ours.
    booking_id: UUID | None
    #: It lasts whole days, so nothing in it says at what time anybody comes.
    all_day: bool = False
    #: Somebody else's invitation the business has not said yes to.
    unanswered: bool = False


#: The answers of this calendar's own guest that are not a yes. The names are Google's (events
#: resource, `attendees[].self` and `responseStatus`), REPORTED and not read at the source; an
#: event without them counts as the business's own.
_NOT_A_YES: Final = frozenset({"needsAction", "declined"})


def _unanswered(raw: dict[str, Any]) -> bool:
    guests = raw.get("attendees")
    return isinstance(guests, list) and any(
        isinstance(guest, dict)
        and guest.get("self") is True
        and guest.get("responseStatus") in _NOT_A_YES
        for guest in guests
    )


def _moment(raw: Any) -> datetime | None:
    value = raw.get("dateTime") if isinstance(raw, dict) else None
    if not isinstance(value, str):
        return None
    try:
        at = datetime.fromisoformat(value)
    except ValueError:
        return None
    return at.astimezone(UTC) if at.tzinfo is not None else None


def _whole_days(raw: Any) -> bool:
    return isinstance(raw, dict) and isinstance(raw.get("date"), str)


def _stamp(raw: Any) -> datetime | None:
    try:
        at = datetime.fromisoformat(str(raw or ""))
    except ValueError:
        return None
    return at if at.tzinfo is not None else at.replace(tzinfo=UTC)


def _number_in(text: str) -> tuple[str | None, str]:
    """The first phone number in `text`, and `text` without it."""
    for found in _NUMBER.finditer(text):
        for start, end in _spans(found):
            phone = normalize_phone(text[start:end])
            if phone is not None:
                return phone, text[:start] + text[end:]
    return None, text


def _spans(run: re.Match[str]) -> Iterator[tuple[int, int]]:
    """What in a run of digits may be the number: all of it, else a stretch of its parts, for an
    age, a token or a day written beside it ("Ravi 45 98765 43210")."""
    yield run.span()
    parts = [(p.start(), p.end()) for p in re.finditer(r"\+?\d+", run.group())]
    for first, (start, _) in enumerate(parts):
        for _, end in reversed(parts[first:]):
            if sum(char.isdigit() for char in run.group()[start:end]) >= 10:
                yield run.start() + start, run.start() + end


def _before_a_meeting(text: str) -> str:
    found = _MEETING.search(text)
    return text[: found.start()] if found is not None else text


def read(raw: Any) -> Event | None:
    """One item of `events.list` or the answer of `events.get`; None for what is not an event."""
    if not isinstance(raw, dict) or not isinstance(raw.get("id"), str):
        return None
    title = str(raw.get("summary") or "")
    phone, left = _number_in(title)
    if phone is None:
        for field in ("description", "location"):
            said = _before_a_meeting(str(raw.get(field) or ""))
            phone, _ = _number_in(re.sub(r"<[^>]+>", " ", said))
            if phone is not None:
                break
    marks = (raw.get("extendedProperties") or {}).get("private") or {}
    try:
        booking = UUID(str(marks.get(gcal.BOOKING_MARK) or ""))
    except ValueError:
        booking = None
    name = " ".join(left.split()).strip(_EDGES)[:NAME_MAX]
    updated = _stamp(raw.get("updated")) or datetime.now(UTC)
    starts_at, ends_at = _moment(raw.get("start")), _moment(raw.get("end"))
    if starts_at is not None and (ends_at is None or ends_at <= starts_at):
        ends_at = starts_at + timedelta(minutes=1)
    return Event(
        id=str(raw["id"]),
        etag=str(raw.get("etag") or ""),
        updated=updated,
        created=_stamp(raw.get("created")) or updated,
        cancelled=raw.get("status") == "cancelled",
        starts_at=starts_at,
        ends_at=ends_at,
        name=name or None,
        phone_e164=phone,
        booking_id=booking,
        all_day=starts_at is None and _whole_days(raw.get("start")),
        unanswered=_unanswered(raw),
    )


def is_booking(event: Event) -> bool:
    """Whether an event nobody here made is somebody's booking: it has a time and a number, and
    the business put it there. Anybody can send an invitation, and a booking rings the number."""
    return (
        not event.cancelled
        and not event.unanswered
        and event.starts_at is not None
        and event.phone_e164 is not None
    )


def id_for(row: Row, *, again: bool = False) -> str:
    """The id our event is made under: letters a to v and digits only, the same every time it is
    asked for, so a repeat finds the event it already made. `again`: the one we hold was deleted
    in the calendar, and Google never gives a deleted id back. The id after that one, and not one
    of the booking's version: an answer lost and a change made here since still name one event."""
    base = f"ap{row.id.hex}"
    if not again:
        return base
    _, _, earlier = (row.event_id or "").partition(f"{base}v")
    return f"{base}v{int(earlier) + 1 if earlier.isdigit() else 1}"


def body_for(row: Row, *, title: str, there: Any = None, timed: bool = True) -> dict[str, object]:
    """What our event says: who and when, with the number for the desk. Never what it is for.

    `there`: the event as Google holds it, for a change of one. What the desk wrote on it stays:
    on an event of its own only the time is changed, unless the name or number was put right here;
    on one of ours, only the lines we wrote ourselves. `timed` False: the desk made it last all day
    and nobody has said at what time they come, so its day is left as they put it."""
    said = "\n".join(line for line in (row.phone_e164, row.with_whom) if line)
    marks = {gcal.MARK: "1", gcal.BOOKING_MARK: str(row.id)}
    when: dict[str, object] = {
        "start": {"dateTime": row.starts_at.isoformat(), "timeZone": gcal.CALENDAR_TIME_ZONE},
        "end": {"dateTime": row.ends_at.isoformat(), "timeZone": gcal.CALENDAR_TIME_ZONE},
    }
    if not timed:
        when = {}
    elif isinstance(there, dict) and _whole_days(there.get("start")):
        # A patch merges: the day it lasted would stay beside the time, and an event has one.
        when = {key: {**cast(dict[str, object], at), "date": None} for key, at in when.items()}
    who = row.name or row.phone_e164 or title
    held = read(there) if there is not None else None
    if held is not None and row.source == "calendar":
        same = (held.name, held.phone_e164) == (row.name, row.phone_e164)
        named = " ".join(part for part in (row.name, row.phone_e164) if part)
        return {
            **when,
            **({} if same else {"summary": named or title}),
            "extendedProperties": {"private": marks},
        }
    return {
        **when,
        "summary": who,
        "description": said if held is None else _with_notes(said, there),
        "extendedProperties": {"private": {**marks, gcal.SAID_MARK: said}},
    }


def _with_notes(said: str, there: Any) -> str:
    """Our lines, then whatever else the description holds."""
    written = str(there.get("description") or "")
    ours = str(((there.get("extendedProperties") or {}).get("private") or {}).get(gcal.SAID_MARK))
    if written.startswith(gcal.BOOKED_ON_A_CALL):
        written = ""
    elif written.startswith(ours):
        written = written.removeprefix(ours)
    return "\n".join(part for part in (said, written.strip("\n")) if part)


__all__ = ["Event", "body_for", "id_for", "is_booking", "read"]
