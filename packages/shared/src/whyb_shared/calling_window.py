"""THE ONE answer to "may we telephone somebody at this instant", for every deployable.

`IST` and `DEFAULT_WINDOW` were defined in `apps/api/compliance/service.py` and could not
leave it: hard rule 3 forbids `apps/voice-runtime` importing a business module, and
`tests/voice_runtime_import_surface_test.py` enforces that by booting the service and
reading `sys.modules`. So the in-call tool that BOOKS a callback — which has to tell a
caller "we cannot ring you at ten at night" while they are still on the phone — had a
choice between a second spelling of the window and not answering at all. Both are wrong:
a second spelling of a legal boundary is the "one way per problem" defect on the one
constant in this repo where the two copies disagreeing means dialling a household at
04:00.

So the constants moved here and `compliance.service` imports them. Nothing else changed:
`within_calling_hours`, `campaigns.scheduling` and `campaigns.service` all still read the
same two objects, from the same names, and this module imports nothing but the standard
library so it costs the ack path one dict lookup and no IO.

WHAT ELSE IS HERE, AND WHY IT IS HERE RATHER THAN IN THE ROUTE
--------------------------------------------------------------------------------------
`resolve_slot` turns "the model heard 2026-09-08 and 16:00" into either a lawful instant
or a refusal a person can act on. It is pure arithmetic over two short strings, which is
what makes it legal on the 100ms in-call budget (TRD §6.2) — and it must run THERE rather
than in the worker behind it, because a refusal that arrives after the caller has hung up
is not a refusal, it is a broken promise. See `apps/api/worker/in_call_tools.book_callback_for`.

THE HALF-OPEN WINDOW IS THE SAME HALF-OPEN WINDOW (D-311). `start <= t < end`: 09:00:00
is inside, 21:00:00 is the first forbidden instant. `compliance.within_calling_hours` and
`campaigns.scheduling.first_dial_not_before` were both corrected to it, and a third
comparison written the obvious way here would put the boundary back one function along.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Final
from zoneinfo import ZoneInfo

#: India Standard Time, the zone everything shown, scheduled or bucketed into a day is in
#: (D-709). THE one Python spelling: `billing.plans.IST` and every other module import this
#: object. Convert an aware instant with `astimezone(IST)` and build a wall-clock instant
#: with `tzinfo=IST`; never add a fixed offset to a UTC value, which yields a datetime whose
#: wall clock and tzinfo disagree and compares wrongly against a real instant. Defined here
#: rather than in `apps/api` because `packages/shared` and `apps/voice-runtime` may not
#: import a business module (hard rule 3). The zone file comes from the image's `tzdata`
#: (`Dockerfile`); on Windows from the `tzdata` wheel.
IST: Final = ZoneInfo("Asia/Kolkata")

#: The platform calling window, IST wall clock (TRAI/TCCCPR; SEC-COMP §3). Half-open.
DEFAULT_WINDOW = (time(9, 0), time(21, 0))

#: The refusal code for a dial outside `DEFAULT_WINDOW`, whether our gate refused it or the
#: voice platform refused it against the hours we sent (D-872). One code, so every caller
#: defers both the same way.
CALLING_HOURS_RULE = "calling_hours"

#: How soon a booked callback may be. A caller who says "call me back in a minute" is
#: asking for something the tick cannot promise (it runs every 30 seconds and the dial
#: takes a round trip), and a slot already in the past is a slot the dispatcher fires
#: immediately — which is not what "call me at four" meant. Five minutes is long enough
#: that the tick and the engine have room and short enough that "call me in ten minutes"
#: still books.
MIN_LEAD = timedelta(minutes=5)

#: The read-back and the caller's yes, between a time being worked out and it being booked. Without
#: it "in five minutes" is too soon by the time they have agreed to it.
SAYING_IT = timedelta(minutes=2)

#: How far ahead a caller may book. The bound is `campaigns.scheduling.MAX_HORIZON`'s
#: argument in miniature — the failure it catches is a year typo — sized much shorter
#: because a promise made in a phone call decays: nobody remembers, three months later,
#: the conversation that produced the call they are now receiving. Thirty days.
MAX_AHEAD = timedelta(days=30)


def ist_wall_clock(moment: datetime) -> datetime:
    """`moment` as an aware IST datetime: same instant, India's wall clock."""
    return moment.astimezone(IST)


def within_window(moment_ist: datetime, window: tuple[time, time] = DEFAULT_WINDOW) -> bool:
    """Is this IST wall-clock instant inside the window? Half-open: `start <= t < end`."""
    start, end = window
    return start <= moment_ist.time() < end


def next_window_opening(
    moment_ist: datetime, window: tuple[time, time] = DEFAULT_WINDOW
) -> datetime:
    """The first instant at or after `moment_ist` that the window admits, in IST.

    Returns `moment_ist` unchanged when it is already inside. Before the window opens the
    answer is today's opening; at or after it closes, tomorrow's — which is the same walk
    `campaigns.scheduling.first_dial_not_before` makes, and it is deliberately duplicated
    in neither direction: that function answers for a CAMPAIGN and takes the campaign's
    own narrowed hours, this one answers for a person on a phone and only ever knows the
    platform window.
    """
    start, end = window
    if moment_ist.time() < start:
        return moment_ist.replace(hour=start.hour, minute=start.minute, second=0, microsecond=0)
    if moment_ist.time() >= end:
        return (moment_ist + timedelta(days=1)).replace(
            hour=start.hour, minute=start.minute, second=0, microsecond=0
        )
    return moment_ist


@dataclass(frozen=True, slots=True)
class Slot:
    """A time we are willing to ring somebody at, and the sentence that names it."""

    #: The instant, UTC, for the database (repo convention: timestamptz UTC in the DB).
    at_utc: datetime
    #: The same instant as IST wall clock, for anything a person reads.
    at_ist: datetime
    #: The unambiguous spoken form: "Tuesday 8 September at 4:00 PM". Weekday and month
    #: NAME, never a numeric date — "8/9" is the 9th of August to half the world — and a
    #: 12-hour clock with AM/PM, because that is what the caller said and what they will
    #: recognise when it is read back. The zone is not in the string: the caller is in
    #: India, the agent is speaking Indian time, and "IST" in a spoken sentence is noise.
    spoken: str


@dataclass(frozen=True, slots=True)
class SlotRefusal:
    """A time we will not book, and what the agent should offer instead.

    `say` is ENGLISH GUIDANCE FOR THE MODEL, not a script. The caller may be speaking
    Telugu or Hindi; Bolna feeds our response back to the agent's LLM, which "continues
    the conversation naturally"
    (`bolna-findings/mirror/pages/tool-calling/custom-function-calls.md:42-44`,
    VERIFIED-VENDOR-DOCS), so the model renders this into the caller's own language. What
    we must not do is send back a bare error: the vendor's own troubleshooting section
    treats an error response as a misconfiguration, and the caller would hear nothing
    useful.
    """

    code: str
    say: str
    #: For `outside_calling_hours` only: the nearest lawful slot, so the agent can offer a
    #: real alternative instead of asking an open question the caller has already answered.
    alternative: Slot | None = None


#: Every refusal `resolve_slot` can give. Enumerated so the tool route, the tests and the
#: agent's function description are provably talking about the same set — the vocabulary a
#: caller can hit is small, and a route that invented a fifth code would be a code nobody
#: had written a sentence for.
SLOT_REFUSALS: frozenset[str] = frozenset(
    {"unreadable_time", "too_soon", "too_far_ahead", "outside_calling_hours"}
)


def clock_words(at: datetime | time) -> str:
    """ "4:10 PM". The only form of a clock time an agent is given: shown "16:10", it said "16:10"
    to the caller (20 Dec 2026, D-1163)."""
    # `%-I` is platform-dependent; the arithmetic is not.
    return f"{at.hour % 12 or 12}:{at.minute:02d} {'AM' if at.hour < 12 else 'PM'}"


def _this_year() -> int:
    return ist_wall_clock(datetime.now(UTC)).year


def moment_words(at: datetime) -> str:
    """ "Fri 1 Jan 2027, 11:00 AM": a moment in India as a sentence, an email or Pip says it."""
    local = ist_wall_clock(at)
    return f"{local:%a} {day_words(local)}, {clock_words(local)}"


def day_words(day: date, *, now: datetime | None = None) -> str:
    """ "30 Dec" as a person reads a day, and "30 Dec 2026" where that is not this year in India.

    `day`: a calendar day, or an instant already read in India's time."""
    this_year = _this_year() if now is None else ist_wall_clock(now).year
    return f"{day.day} {day:%b}" + ("" if day.year == this_year else f" {day.year}")


def _spoken(at_ist: datetime) -> str:
    return f"{at_ist:%A} {at_ist.day} {at_ist:%B} at {clock_words(at_ist)}"


def _slot(at_ist: datetime) -> Slot:
    return Slot(at_utc=at_ist.astimezone(UTC), at_ist=at_ist, spoken=_spoken(at_ist))


_CLOCK: Final = re.compile(
    r"(?P<hour>\d{1,2})(?:[:.](?P<minute>[0-5]\d))?\s*(?:(?P<half>[ap])\.?\s?m\.?)?", re.IGNORECASE
)


def parse_clock(text: str) -> time | None:
    """ "4:10 PM", "4 pm" or "16:10" as a time of day; None for anything else.

    "2:10" with nothing to say which half is the afternoon: 2:10 in the morning is a time we may
    never ring, so there is one reading of it. "02:10" is a 24-hour clock and stays the night."""
    found = _CLOCK.fullmatch(text.strip())
    if found is None or (found["minute"] is None and found["half"] is None):
        return None
    hour, minute = int(found["hour"]), int(found["minute"] or 0)
    half = (found["half"] or "").lower()
    if half and 1 <= hour <= 12:
        hour = hour % 12 + (12 if half == "p" else 0)
    elif not half and len(found["hour"]) == 1 and 1 <= hour < DEFAULT_WINDOW[0].hour:
        hour += 12
    return time(hour, minute) if hour < 24 else None


def parse_day(text: str, now: datetime) -> date | None:
    """ "2026-12-20", "today" or "tomorrow" as a day in India."""
    said = " ".join(text.lower().split())
    today = ist_wall_clock(now).date()
    ahead = {"today": 0, "tomorrow": 1, "day after tomorrow": 2}.get(said)
    if ahead is not None:
        return today + timedelta(days=ahead)
    try:
        return datetime.strptime(said, "%Y-%m-%d").date()
    except ValueError:
        return None


def today_in_india(now: datetime) -> str:
    """Today's date and the time in India, as a sentence an agent can work from.

    The voice platform gives the model no reliable date, so "tomorrow at 5" cannot become a
    calendar date without one; every answer that asks the agent to resolve a day carries it.
    """
    at = ist_wall_clock(now)
    return (
        f"Today is {at:%A} {at.day} {at:%B} {at.year} and it is {clock_words(at)} in India, so "
        f"today's date is {at:%Y-%m-%d}."
    )


def resolve_slot(
    date_text: str | None,
    time_text: str | None,
    *,
    now: datetime,
    window: tuple[time, time] = DEFAULT_WINDOW,
) -> Slot | SlotRefusal:
    """The one place a spoken callback time becomes an instant, or is refused.

    **IT REFUSES; IT NEVER GUESSES.** "Tuesday at 4" is ambiguous in two directions — which
    Tuesday, and which four — and both are resolved by the MODEL, in conversation with the
    caller, before this function is reached: the agent's function description requires a
    calendar date and a clock time, which is the established shape for
    handing a natural-language datetime to a machine (an absolute value with no relative
    words left in it). What arrives here is therefore already a decision, and this
    function's job is to refuse the decisions we may not act on rather than to repair them.

    **THE AM/PM FAILURE IS CLOSED STRUCTURALLY, NOT BY CARE.** The expensive mistake is
    "four" resolved as 04:00 — a phone ringing in a household before dawn. Every hour from
    00:00 to 08:59 is outside the calling window and is refused here, so the dangerous
    half of every am/pm ambiguity cannot be booked at all; the agent hears
    `outside_calling_hours`, is handed the next lawful time, and asks again. The harmless
    half (16:00 heard as 04:00 by a model) costs one more conversational turn. That
    asymmetry is the whole reason the window check lives at BOOKING time as well as at
    dial time.

    `now` is passed rather than read so this stays pure and testable — the same reason
    `client_address.client_ip` takes `app_env`.
    """
    if not date_text or not time_text:
        return SlotRefusal(
            code="unreadable_time",
            say=(
                "I did not catch the day and time. Ask the caller which day and what time "
                f"suits them, then try again with the full date. {today_in_india(now)}"
            ),
        )
    day, clock = parse_day(date_text, now), parse_clock(time_text)
    if day is None or clock is None:
        return SlotRefusal(
            code="unreadable_time",
            say=(
                "I could not read that day and time. Give the date as YYYY-MM-DD and the time "
                "like 4:10 PM. Ask the caller again if you are unsure, and be clear "
                f"whether they mean morning or evening. {today_in_india(now)}"
            ),
        )

    return _bookable(datetime.combine(day, clock, tzinfo=IST), now=now, window=window)


def _soonest(now: datetime, window: tuple[time, time], round_minutes: int) -> Slot:
    at = _rounded_up(now + MIN_LEAD + SAYING_IT, round_minutes)
    return _slot(next_window_opening(at, window))


def _rounded_up(moment: datetime, minutes: int) -> datetime:
    """`moment` in IST at the next whole `minutes` of the clock."""
    at = ist_wall_clock(moment)
    floor = at.replace(minute=at.minute - at.minute % minutes, second=0, microsecond=0)
    return floor if floor == at else floor + timedelta(minutes=minutes)


def _bookable(
    at_ist: datetime, *, now: datetime, window: tuple[time, time], round_minutes: int = 1
) -> Slot | SlotRefusal:
    at_utc = at_ist.astimezone(UTC)
    now_utc = now.astimezone(UTC)

    if now_utc < at_utc < now_utc + MIN_LEAD:
        soonest = _soonest(now, window, round_minutes)
        return SlotRefusal(
            code="too_soon",
            say=(
                f"That is too soon to set up. Offer the caller {soonest.spoken}, the soonest we "
                f"can call, or offer to keep talking now. {today_in_india(now)}"
            ),
            alternative=soonest,
        )
    if at_utc <= now_utc:
        return SlotRefusal(
            code="too_soon",
            say=(
                "That time has already gone by. Ask the caller for a later time, or offer "
                f"to keep talking now. {today_in_india(now)}"
            ),
        )
    if at_utc > now_utc + MAX_AHEAD:
        return SlotRefusal(
            code="too_far_ahead",
            say=(
                f"We only book callbacks up to {MAX_AHEAD.days} days ahead. Ask the caller "
                "for a nearer day."
            ),
        )
    if not within_window(at_ist, window):
        opens_ist = next_window_opening(at_ist, window)
        alternative = _slot(opens_ist)
        start, end = window
        return SlotRefusal(
            code="outside_calling_hours",
            say=(
                f"We are only allowed to ring people between {clock_words(start)} and "
                f"{clock_words(end)}. "
                f"Offer the caller {alternative.spoken} instead, or ask for another time "
                "inside those hours."
            ),
            alternative=alternative,
        )
    return _slot(at_ist)


def slot_after(
    minutes: float,
    *,
    now: datetime,
    round_minutes: int,
    window: tuple[time, time] = DEFAULT_WINDOW,
) -> Slot | SlotRefusal:
    """The time `minutes` from now, for a caller who said how long and not when ("in ten minutes").
    Ours to work out: a model with no clock turned ten minutes at 1:57 PM into 4:10 PM.

    Rounded up to `round_minutes`, as a person would say it, unless that passes the last minute we
    may ring; a wait too short to bear it, to the minute."""
    if not 0 < minutes <= MAX_AHEAD.total_seconds() / 60 + 1:
        return _bookable(
            ist_wall_clock(now) + (MAX_AHEAD + timedelta(days=1) if minutes > 0 else timedelta()),
            now=now,
            window=window,
        )
    exact = _rounded_up(now + timedelta(minutes=minutes), 1)
    at = _rounded_up(exact, round_minutes if minutes >= 2 * round_minutes else 1)
    if within_window(exact, window) and not within_window(at, window):
        at = exact
    if timedelta(minutes=minutes) >= MIN_LEAD:
        at = max(at, _rounded_up(now + MIN_LEAD + SAYING_IT, 1))
    return _bookable(at, now=now, window=window, round_minutes=round_minutes)


def parts_of_day(morning: int, afternoon: int, evening: int) -> Mapping[str, time]:
    """The usual time of each part of the day a caller names without an hour, from the console's
    hours (`Settings.callback_morning_hour` and its two fellows)."""
    return {"morning": time(morning), "afternoon": time(afternoon), "evening": time(evening)}


#: As the console ships them.
DEFAULT_PARTS_OF_DAY: Final = parts_of_day(10, 15, 18)


def next_day_at(clock: time, now: datetime) -> date:
    """The day of the next `clock`, for a time given with no day."""
    today = ist_wall_clock(now).date()
    gone = datetime.combine(today, clock, tzinfo=IST) <= now
    return today + timedelta(days=1) if gone else today


def offer_in_part(
    day: date | None,
    part: time,
    *,
    now: datetime,
    round_minutes: int,
    window: tuple[time, time] = DEFAULT_WINDOW,
    open_on: Callable[[date], bool] = lambda _day: True,
) -> Slot | SlotRefusal:
    """The time to offer for a part of a day (`parts_of_day`) inside the business's own calling
    hours: its usual hour, or the nearest one they allow, or on a day when that has gone the next
    round time from now. With no day, or one they do not call on, the next day that has it."""
    opens, closes = window
    step = timedelta(minutes=max(1, round_minutes))
    today = ist_wall_clock(now).date()
    day_asked = day or today
    last = (datetime.combine(day_asked, closes) - step).time()
    clock = min(max(part, opens), max(last, opens))
    at = datetime.combine(day_asked, clock, tzinfo=IST)
    soonest = _rounded_up(now + MIN_LEAD + SAYING_IT, max(1, round_minutes))
    if at < soonest and day_asked == today:
        still_today = day is not None and soonest.date() == today and soonest.time() < closes
        at = soonest if still_today else at + timedelta(days=1)
    for _ in range(MAX_AHEAD.days):
        if open_on(at.date()):
            break
        at = datetime.combine(at.date() + timedelta(days=1), clock, tzinfo=IST)
    return _bookable(at, now=now, window=window)


def offer_on_day(
    date_text: str,
    *,
    now: datetime,
    round_minutes: int,
    window: tuple[time, time] = DEFAULT_WINDOW,
) -> Slot | SlotRefusal:
    """The time to offer a caller who gave a day and no time (D-1088): this call's own time
    of day on that day, rounded up to `round_minutes`, or the window's next opening when that
    falls outside it.

    An offer, never a booking: the agent asks it once as a question and books only on a yes
    (`worker/in_call_tools.callback_before_booking`), so `resolve_slot`'s rule that nothing
    is guessed still holds. Asking "what time?" again was the alternative, and on the call of
    1 Dec 2026 it was asked three times after the caller had named the day.
    """
    at = ist_wall_clock(now).replace(second=0, microsecond=0)
    step = max(1, round_minutes)
    minutes = -(-(at.hour * 60 + at.minute) // step) * step
    if minutes >= 24 * 60:
        minutes = 24 * 60 - step
    clock = f"{minutes // 60:02d}:{minutes % 60:02d}"
    slot = resolve_slot(date_text, clock, now=now, window=window)
    if isinstance(slot, SlotRefusal) and slot.alternative is not None:
        return slot.alternative
    if isinstance(slot, SlotRefusal) and parse_day(date_text, now) == at.date():
        # Today, in the first minute of a step: that minute is this one, already gone by.
        return _soonest(now, window, step)
    return slot


__all__ = [
    "CALLING_HOURS_RULE",
    "DEFAULT_PARTS_OF_DAY",
    "DEFAULT_WINDOW",
    "IST",
    "MAX_AHEAD",
    "MIN_LEAD",
    "SAYING_IT",
    "SLOT_REFUSALS",
    "Slot",
    "SlotRefusal",
    "clock_words",
    "day_words",
    "ist_wall_clock",
    "moment_words",
    "next_day_at",
    "next_window_opening",
    "offer_in_part",
    "offer_on_day",
    "parse_clock",
    "parse_day",
    "parts_of_day",
    "resolve_slot",
    "slot_after",
    "today_in_india",
    "within_window",
]
