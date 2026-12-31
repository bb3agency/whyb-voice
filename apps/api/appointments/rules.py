"""When an appointment places its next call: arithmetic only, no reads (docs/APPOINTMENTS.md §3).

Everything here takes the figures it uses (`Figures`), so a client's own settings and the
platform's go through one path and a test names the ones it means.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time, timedelta
from typing import Final, Literal

from whyb_shared.calling_window import DEFAULT_WINDOW, IST, ist_wall_clock, within_window

from apps.api.appointments.models import CallKind, ReachBy, ReminderBy, Source, State

#: States in which a reminder still has a question to ask, and a late call somebody to ask about.
_ASKABLE: Final[frozenset[State]] = frozenset({"booked"})
AWAITED: Final[frozenset[State]] = frozenset({"booked", "coming", "no_answer"})
#: States of somebody who has not said yet whether they are coming.
UNANSWERED: Final[frozenset[State]] = frozenset({"booked", "no_answer"})
#: States the owner has to do something about.
NEEDS_OWNER: Final[frozenset[State]] = frozenset({"wants_time", "no_answer"})
#: States that end an appointment.
OVER: Final[frozenset[State]] = frozenset({"arrived", "cancelled"})

#: Bookings whose name a person typed as one. A calendar's title and an agent's words may say what
#: the visit is for, so neither is ever said on a call nor kept as somebody's name.
NAMED_BY_A_PERSON: Final[frozenset[Source]] = frozenset({"typed", "list"})

#: Why no call is planned: a code, worded on the page.
NoCall = Literal[
    "off",
    "too_late",
    "just_told",
    "no_number",
    "answered",
    "over",
    "no_agent",
    "refused",
    "account",
    "closed_day",
    "no_whatsapp",
    "not_agreed",
    "not_reached",
]
#: The business is closed that day, so nobody is asked to come until the owner says what becomes of
#: the booking (D-1370).
CLOSED_DAY: Final[NoCall] = "closed_day"
#: They asked us to call and never picked up, so somebody of the business has to.
NOT_REACHED: Final[NoCall] = "not_reached"
#: Reasons only the owner can settle.
OWNER_REASONS: Final[frozenset[str]] = frozenset({CLOSED_DAY, NOT_REACHED})


def _name_words(name: str | None) -> frozenset[str]:
    return frozenset(
        filter(None, (part.strip(".,;:()-") for part in (name or "").casefold().split()))
    )


def two_people(one: str | None, other: str | None) -> bool:
    """Whether these names, booked for one time under one number, are of two people: a mother's two
    children. "Ravi" and "Ravi Kumar" are one person, and so is somebody with no name beside
    anybody: the same booking put down twice is far commoner."""
    first, second = _name_words(one), _name_words(other)
    return bool(first and second) and not (first <= second or second <= first)


@dataclass(frozen=True, slots=True)
class Figures:
    """The settings in force for one account."""

    reminder_on: bool
    reminder_minutes: int
    evening_at: time
    tries: int
    retry_minutes: int
    late_on: bool
    late_minutes: int
    #: How long after they took a time on a call a reminder of it is still too soon.
    after_talk_minutes: int
    #: How each of these reaches them, and how long a WhatsApp waits for its reply (D-1400).
    reminder_by: ReminderBy
    reply_wait_minutes: int
    late_by: ReachBy
    after_on: bool
    after_by: ReachBy
    after_days: int
    after_at: time
    #: The share of the usual notice that must be left for a reminder to help.
    least_notice_percent: int
    #: How long after its own minute a late call is still worth making.
    late_lasts_minutes: int

    @property
    def least_notice(self) -> timedelta:
        return timedelta(minutes=self.reminder_minutes) * self.least_notice_percent / 100

    @property
    def longest_wait(self) -> int:
        """The longest a WhatsApp reminder may wait for its reply with time left for the call."""
        left = timedelta(minutes=self.reminder_minutes) - self.least_notice
        return int(left.total_seconds() // 60)


@dataclass(frozen=True, slots=True)
class Planned:
    kind: CallKind
    at: datetime
    attempt: int = 0


def _evening_before(starts_at: datetime, evening_at: time) -> datetime:
    day = ist_wall_clock(starts_at).date() - timedelta(days=1)
    return datetime.combine(day, evening_at, IST)


def next_open(at: datetime) -> datetime:
    """`at`, or the next minute calls may be placed."""
    local = ist_wall_clock(at)
    if within_window(local):
        return at
    opens = datetime.combine(local.date(), DEFAULT_WINDOW[0], IST)
    return opens if local < opens else opens + timedelta(days=1)


def own_minute(starts_at: datetime, figures: Figures) -> datetime:
    """The minute a reminder is meant for, whether or not it has passed: before the time by the
    chosen notice, or the evening before when that falls outside calling hours."""
    wanted = starts_at - timedelta(minutes=figures.reminder_minutes)
    if within_window(ist_wall_clock(wanted)):
        return wanted
    return _evening_before(starts_at, figures.evening_at)


def reminder_at(
    starts_at: datetime, figures: Figures, *, now: datetime, talked_at: datetime | None = None
) -> datetime | None:
    """When the reminder goes out, or None when none helps any more.

    Its own minute first; the evening before when that minute is outside calling hours. One added
    after its minute has passed goes out at once, as long as the person is told in time to
    matter: with little of the usual notice left (`least_notice`), a "reminder" is only noise.

    `talked_at`: when they took this time themselves on a call. Nobody is rung about a time they
    chose a moment ago, so the reminder keeps `after_talk_minutes` from that talk: later the same
    day, or as calls open on the day they come, while it still leaves the least notice."""
    clear = now if talked_at is None else talked_at + timedelta(minutes=figures.after_talk_minutes)
    wanted = own_minute(starts_at, figures)
    if wanted >= max(now, clear):
        return wanted
    soonest = next_open(max(now, clear))
    if clear > now and (day := ist_wall_clock(starts_at).date()) > ist_wall_clock(soonest).date():
        soonest = datetime.combine(day, DEFAULT_WINDOW[0], IST)
    left = starts_at - soonest
    return soonest if left >= figures.least_notice else None


def late_at(starts_at: datetime, figures: Figures, *, now: datetime) -> datetime | None:
    """When the late call goes out; None outside calling hours or once its moment is well past."""
    wanted = starts_at + timedelta(minutes=figures.late_minutes)
    if not within_window(ist_wall_clock(wanted)):
        return None
    if wanted >= now:
        return wanted
    grace = timedelta(minutes=figures.late_lasts_minutes)
    return now if now - wanted <= grace and within_window(ist_wall_clock(now)) else None


def after_at(done_at: datetime, figures: Figures, *, now: datetime) -> datetime | None:
    """When somebody who came is reached afterwards; None once that hour of that day has gone by."""
    day = ist_wall_clock(done_at).date() + timedelta(days=figures.after_days)
    wanted = datetime.combine(day, figures.after_at, IST)
    return wanted if wanted >= max(now, done_at) else None


def called_after(sent_at: datetime, starts_at: datetime, figures: Figures) -> datetime | None:
    """When somebody who has not answered a reminder's WhatsApp is called about it, or None when
    that would no longer come before their time."""
    at = next_open(sent_at + timedelta(minutes=figures.reply_wait_minutes))
    return at if starts_at - at >= figures.least_notice else None


def plan(
    *,
    state: State,
    starts_at: datetime,
    figures: Figures,
    now: datetime,
    has_number: bool,
    reminded: bool,
    called_late: bool,
    closed: bool = False,
    talked_at: datetime | None = None,
    arrived_at: datetime | None = None,
    answered_at: datetime | None = None,
    after_done: bool = False,
) -> Planned | NoCall:
    """The next call of an appointment as it stands now, or why there is none.

    `reminded`: this version's reminder has been made, however it ended; `called_late` the same
    of the late call; `closed`: its day is one the business is closed on, and the owner has not said
    that it stands; `talked_at`: when they took this time themselves on a call."""
    if state == "arrived" and figures.after_on and arrived_at and not after_done and has_number:
        at = after_at(arrived_at, figures, now=now)
        if at is not None:
            return Planned("after", at)
    if state in OVER:
        return "over"
    if closed and state in AWAITED:
        return CLOSED_DAY
    if not has_number:
        return "no_number"
    why: NoCall = "answered"
    if state in _ASKABLE and not reminded and starts_at > now:
        if not figures.reminder_on:
            why = "off"
        else:
            at = reminder_at(starts_at, figures, now=now, talked_at=talked_at)
            if at is not None:
                return Planned("reminder", at)
            alone = reminder_at(starts_at, figures, now=now)
            why = "too_late" if alone is None else "just_told"
    # Somebody who has told us since their time that they are coming is not asked where they are.
    heard = answered_at is not None and answered_at >= starts_at
    if figures.late_on and state in AWAITED and not called_late and not heard:
        at = late_at(starts_at, figures, now=now)
        if at is not None:
            return Planned("late", at)
    return why


def next_try(
    planned: Planned,
    *,
    starts_at: datetime,
    figures: Figures,
    now: datetime,
    asked_for: bool = False,
) -> Planned | None:
    """The try after one nobody answered, or None when they are used up or the time is near.

    Only a reminder and a call they asked for are tried again: a second late call rings somebody who
    is not coming."""
    if planned.attempt >= figures.tries:
        return None
    if asked_for and planned.kind in ("after", "new_time"):
        # They asked us to call, so it is tried again whatever their time was.
        at = next_open(now + timedelta(minutes=figures.retry_minutes))
        return Planned(planned.kind, at, planned.attempt + 1)
    if planned.kind != "reminder":
        return None
    at = now + timedelta(minutes=figures.retry_minutes)
    if at >= starts_at or not within_window(ist_wall_clock(at)):
        return None
    return Planned("reminder", at, planned.attempt + 1)


def needs_owner(state: State, no_call_reason: str | None) -> bool:
    return state in NEEDS_OWNER or no_call_reason in OWNER_REASONS


def is_late(state: State, starts_at: datetime, *, now: datetime) -> bool:
    return state not in OVER and now >= starts_at


__all__ = [
    "AWAITED",
    "CLOSED_DAY",
    "NAMED_BY_A_PERSON",
    "NEEDS_OWNER",
    "NOT_REACHED",
    "OVER",
    "OWNER_REASONS",
    "UNANSWERED",
    "Figures",
    "NoCall",
    "Planned",
    "after_at",
    "called_after",
    "is_late",
    "late_at",
    "needs_owner",
    "next_open",
    "next_try",
    "plan",
    "reminder_at",
    "two_people",
]
