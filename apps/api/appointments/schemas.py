"""Request and response shapes of `/v1/appointments` (docs/APPOINTMENTS.md §5)."""

from __future__ import annotations

from datetime import date, datetime, time
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, Field, StringConstraints

from apps.api.appointments.lists import LeftOut
from apps.api.appointments.models import By, CallKind, Source, State
from apps.api.appointments.rules import NoCall
from apps.api.core.schemas import Strict

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Phone = Annotated[str, StringConstraints(strip_whitespace=True, min_length=6, max_length=32)]
Minutes = Annotated[int, Field(ge=5, le=1440)]


class NextCallOut(Strict):
    kind: CallKind
    at: datetime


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


class AppointmentIn(Strict):
    name: Name | None = None
    phone: Phone
    starts_at: AwareDatetime
    duration_minutes: Minutes | None = None
    with_whom: Name | None = None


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


class AppointmentSettingsOut(Strict):
    shown: bool
    reminder_on: bool
    reminder_minutes: int
    evening_at: time
    tries: int
    retry_minutes: int
    late_on: bool
    late_minutes: int
    duration_minutes: int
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
    calendar: CalendarIn | None = None
    take_new_events: bool | None = None
