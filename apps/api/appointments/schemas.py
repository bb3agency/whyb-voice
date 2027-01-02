"""Request and response shapes of `/v1/appointments` (docs/APPOINTMENTS.md §5)."""

from __future__ import annotations

from datetime import date, datetime, time
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, Field, StringConstraints

from apps.api.appointments.lists import LeftOut
from apps.api.appointments.models import (
    By,
    CallKind,
    MessageAnswer,
    MessageKind,
    ReachBy,
    ReminderBy,
    Source,
    State,
)
from apps.api.appointments.rules import NoCall
from apps.api.core.schemas import Strict
from apps.api.whatsapp import caller_messages

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Phone = Annotated[str, StringConstraints(strip_whitespace=True, min_length=6, max_length=32)]
Minutes = Annotated[int, Field(ge=5, le=1440)]


class NextCallOut(Strict):
    kind: CallKind
    at: datetime
    #: A reminder may go as a WhatsApp first.
    by: ReachBy


class BookingMessageSentOut(Strict):
    """The latest WhatsApp about the time they hold."""

    kind: MessageKind
    at: datetime
    sent: bool
    #: Our code for why it did not go.
    reason: str | None
    answer: MessageAnswer | None


class LastCallOut(Strict):
    kind: CallKind
    at: datetime
    reached: bool


class AppointmentOut(Strict):
    id: UUID
    starts_at: datetime
    ends_at: datetime
    name: str | None
    phone_e164: str | None
    lead_id: UUID | None
    with_whom: str | None
    state: State
    #: The owner has something to decide: another time asked for, or nobody answered.
    needs_you: bool
    #: Its time has passed and nobody marked them as arrived.
    late: bool
    wanted_at: datetime | None
    wanted_words: str | None
    next_call: NextCallOut | None
    #: Why no call is planned, when none is.
    no_call_reason: NoCall | None
    last_call: LastCallOut | None
    last_message: BookingMessageSentOut | None
    calls_made: int
    #: When they last told the agent something about it.
    answered_at: datetime | None
    arrived_at: datetime | None
    source: Source
    #: `in_step`: Google holds it as it is here. None: no calendar is connected.
    calendar: Literal["in_step", "waiting", "problem"] | None
    updated_at: datetime


class StepOut(Strict):
    kind: str
    at: datetime
    by: By
    by_name: str | None
    call_id: UUID | None
    from_at: datetime | None
    to_at: datetime | None


class AppointmentDetailOut(AppointmentOut):
    steps: list[StepOut]


class BookingCountsOut(Strict):
    total: int
    arrived: int
    coming: int
    needs_you: int
    not_asked: int
    cancelled: int


class NextOut(Strict):
    id: UUID
    name: str | None
    phone_e164: str | None
    starts_at: datetime


class DayOut(Strict):
    day: date
    today: date
    counts: BookingCountsOut
    next: NextOut | None
    items: list[AppointmentOut]


class DayCountOut(Strict):
    day: date
    total: int
    needs_you: int


class DaysOut(Strict):
    days: list[DayCountOut]


class SittingOut(Strict):
    """One opening of a day, in minutes after midnight, India time."""

    opens: int
    closes: int


class SpanDayOut(Strict):
    day: date
    #: Those standing; `cancelled` are counted apart.
    total: int
    needs_you: int
    cancelled: int
    #: The business is shut all day, by its week or a holiday.
    closed: bool
    sittings: list[SittingOut]


class SpanOut(Strict):
    today: date
    #: False while the business has given no opening hours: `sittings` are then our usual ones.
    hours_given: bool
    days: list[SpanDayOut]
    #: Everybody a booking of these days is with.
    with_whom: list[str]
    #: In time order. A day may hold more than are here: its `total` and `cancelled` say how many.
    items: list[AppointmentOut]


class AppointmentIn(Strict):
    name: Name | None = None
    phone: Phone
    starts_at: AwareDatetime
    duration_minutes: Minutes | None = None
    with_whom: Name | None = None
    #: They were given this time just now, so a reminder soon after is not wanted.
    just_booked: bool = False


class AppointmentEditIn(Strict):
    """Only what is sent changes; an empty name or `with_whom` clears it."""

    expected_updated_at: AwareDatetime
    name: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = None
    phone: Phone | None = None
    starts_at: AwareDatetime | None = None
    duration_minutes: Minutes | None = None
    with_whom: Annotated[str, StringConstraints(strip_whitespace=True, max_length=120)] | None = (
        None
    )


class ArrivedIn(Strict):
    arrived: bool


class NextCallPreviewOut(Strict):
    kind: CallKind | None
    at: datetime | None
    by: ReachBy | None
    agent_name: str | None
    reason: NoCall | None


class ListRowIn(Strict):
    name: Name | None = None
    phone: Phone
    starts_at: AwareDatetime
    with_whom: Name | None = None


class ListRowOut(Strict):
    row: int
    name: str | None
    phone: str
    starts_at: datetime
    with_whom: str | None


class BookingLeftOutOut(Strict):
    row: int
    why: LeftOut
    said: str


class ListColumnsOut(Strict):
    """Which column each part was read from; null where the list has none."""

    name: int | None
    phone: int | None
    day: int | None
    time: int | None
    with_whom: int | None


class ListReadOut(Strict):
    headers: list[str]
    columns: ListColumnsOut
    rows: list[ListRowOut]
    left_out: list[BookingLeftOutOut]


class ListIn(Strict):
    rows: Annotated[list[ListRowIn], Field(min_length=1, max_length=1000)]


class BookingListAddedOut(Strict):
    added: int
    already_there: int
    left_out: int


class PeopleOut(Strict):
    with_whom: list[str]


class AgentChoiceOut(Strict):
    id: UUID
    name: str


class CalendarChoiceOut(Strict):
    credential_id: UUID
    calendar_id: str
    label: str


class CalendarStateOut(Strict):
    """The calendar bookings are kept in. `state` is null while none is connected."""

    credential_id: UUID | None
    calendar_id: str | None
    state: Literal["in_step", "checking", "problem"] | None
    problem: str | None
    last_checked_at: datetime | None
    take_new_events: bool


class SaysOut(Strict):
    """What the agent says on each call, in its own language; null while no line is approved."""

    reminder: str | None
    late: str | None


class ChoicesOut(Strict):
    reminder_minutes: list[int]
    evening_at: list[time]
    tries: list[int]
    retry_minutes: list[int]
    late_minutes: list[int]
    duration_minutes: list[int]
    reply_wait_minutes: list[int]
    after_days: list[int]
    after_at: list[time]


class BookingMessageOut(Strict):
    """One WhatsApp as its reader sees it, with this business's own name, number and address in it
    and a time of the coming days. A word between asterisks is bold there, a line is a line."""

    kind: MessageKind
    title: str
    body: str
    buttons: list[str]
    #: Whether anybody gets it now, and what stops it when nobody does.
    state: caller_messages.State


class BookingWhatsAppOut(Strict):
    """The WhatsApp these go out from: the client's own."""

    state: caller_messages.State
    number: str | None


class OfferedPartsOut(Strict):
    """The parts WHYB Voice has on. One it has off is not shown and cannot be switched on; what this
    business chose for it is kept."""

    page: bool
    booked: bool
    reminder: bool
    late: bool
    after: bool


class AppointmentSettingsOut(Strict):
    offered: OfferedPartsOut
    shown: bool
    reminder_on: bool
    reminder_minutes: int
    evening_at: time
    tries: int
    retry_minutes: int
    late_on: bool
    late_minutes: int
    duration_minutes: int
    booked_message_on: bool
    booked_message_address: bool
    #: The address that message gives; null when the business has none on its details.
    address: str | None
    reminder_by: ReminderBy
    reply_wait_minutes: int
    late_by: ReachBy
    after_on: bool
    after_by: ReachBy
    after_days: int
    after_at: time
    #: How long after booking on a call nobody is reminded of it.
    after_talk_minutes: int
    #: The share of `reminder_minutes` that must be left for a reminder, and so for the call after a
    #: WhatsApp nobody answered.
    least_notice_percent: int
    whatsapp: BookingWhatsAppOut
    messages: list[BookingMessageOut]
    #: The agent that calls: the one chosen, else the account's own. Null when none can.
    agent_id: UUID | None
    agent_name: str | None
    #: Which of these the client chose; the rest follow WHYB Voice.
    own: list[str]
    choices: ChoicesOut
    agents: list[AgentChoiceOut]
    calendars: list[CalendarChoiceOut]
    calendar: CalendarStateOut
    says: SaysOut


class CalendarIn(Strict):
    credential_id: UUID
    calendar_id: Annotated[str, StringConstraints(min_length=1, max_length=256)]


class AppointmentSettingsIn(Strict):
    """Only what is sent changes; null follows WHYB Voice's own value again."""

    shown: bool | None = None
    agent_id: UUID | None = None
    reminder_on: bool | None = None
    reminder_minutes: Annotated[int, Field(ge=15, le=2880)] | None = None
    evening_at: time | None = None
    tries: Annotated[int, Field(ge=0, le=3)] | None = None
    retry_minutes: Annotated[int, Field(ge=10, le=240)] | None = None
    late_on: bool | None = None
    late_minutes: Annotated[int, Field(ge=5, le=120)] | None = None
    duration_minutes: Minutes | None = None
    booked_message_on: bool | None = None
    booked_message_address: bool | None = None
    reminder_by: ReminderBy | None = None
    reply_wait_minutes: Annotated[int, Field(ge=10, le=240)] | None = None
    late_by: ReachBy | None = None
    after_on: bool | None = None
    after_by: ReachBy | None = None
    after_days: Annotated[int, Field(ge=0, le=7)] | None = None
    after_at: time | None = None
    calendar: CalendarIn | None = None
    take_new_events: bool | None = None
