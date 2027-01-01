"""The HTTP shapes of the people and situations of `/v1/follow-ups` (docs/FOLLOW-UPS.md, "People
first"). Codes, times and names: the page writes the sentences. `words` and `said` are redacted."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, Field

from apps.api.core.schemas import Strict as _Strict
from apps.api.follow_ups import definition as d
from apps.api.follow_ups import people, plan, situations, upcoming
from apps.api.follow_ups.deciding import MAX_MESSAGES
from apps.api.follow_ups.endings import How
from apps.api.follow_ups.schemas import FollowUpStatus, MadeFrom, ProblemOut


class FollowUpRefOut(_Strict):
    id: UUID
    name: str


class NextCanOut(_Strict):
    #: Takes another time here. A booking's word is moved with its booking.
    time: bool
    #: Is a message that can be a call instead.
    call_instead: bool


class NextOut(_Strict):
    source: people.Source
    by: upcoming.By
    purpose: people.Purpose
    at: datetime
    #: What moved it from its own minute, if anything did.
    moved: upcoming.Moved | None
    agent_name: str | None
    #: The name of the approved message it sends.
    message: str | None
    follow_up: FollowUpRefOut | None
    situation: people.Situation | None
    appointment_id: UUID | None
    can: NextCanOut
    #: Sent back with a change, which is refused once this is no longer what is next.
    token: str


class SituationNeedOut(_Strict):
    kind: people.NeedKind
    at: datetime
    words: str | None
    call_id: UUID | None
    appointment_id: UUID | None


class WaitsOut(_Strict):
    kind: people.WaitKind
    at: datetime | None
    by_name: str | None
    follow_up: FollowUpRefOut | None


class EndedOut(_Strict):
    how: How
    at: datetime
    follow_up: FollowUpRefOut | None
    situation: people.Situation | None


class CampaignRefOut(_Strict):
    id: UUID
    name: str


class FollowUpPersonOut(_Strict):
    #: Null for somebody who rang and is not saved yet: there is no plan to open.
    lead_id: UUID | None
    name: str | None
    phone_e164: str
    view: people.View
    next: NextOut | None
    needs: SituationNeedOut | None
    waits: WaitsOut | None
    ended: EndedOut | None
    #: What was noted of their last talk or their request, and when they last talked.
    words: str | None
    talked_at: datetime | None
    booking_at: datetime | None
    first_call_from: CampaignRefOut | None = Field(
        description="A running campaign whose first call to them has still to come. It may come "
        "before `next`; its time is its turn on that campaign's list, so none is given."
    )


class FollowUpPeopleCountsOut(_Strict):
    needs_you: int
    today: int
    today_calls: int
    today_messages: int
    later: int
    waiting: int
    finished: int
    finished_booked: int


class FirstOut(_Strict):
    at: datetime
    by: upcoming.By
    name: str | None


class FollowUpPeopleOut(_Strict):
    counts: FollowUpPeopleCountsOut
    first_today: FirstOut | None
    first_later: FirstOut | None
    #: How many the filters leave in this view.
    total: int
    items: list[FollowUpPersonOut]
    next_cursor: str | None


class SaidOut(_Strict):
    words: str
    call_id: UUID
    at_ms: int | None


class HappenedOut(_Strict):
    kind: plan.HappenedKind
    at: datetime
    call_id: UUID | None
    by_name: str | None
    reached: bool | None
    seconds: int | None
    words: str | None
    message: str | None
    for_at: datetime | None
    what: str | None
    follow_up: str | None


class AfterLineOut(_Strict):
    does: plan.AfterDoes
    by: upcoming.By | None
    at: datetime | None
    minutes: int | None
    days: int | None
    message: str | None
    address: bool


class AfterOut(_Strict):
    when: plan.AfterWhen
    does: list[AfterLineOut]


class FollowUpPlanOut(_Strict):
    #: `view` is null for somebody nothing is planned for and nothing has been.
    person: FollowUpPersonOut | None
    lead_id: UUID
    name: str | None
    phone_e164: str
    next: NextOut | None
    #: Planned as well, and behind what is next.
    held: list[NextOut]
    said: SaidOut | None
    happened: list[HappenedOut]
    after: list[AfterOut]
    #: `person.first_call_from`, also for somebody in none of the page's lists.
    first_call_from: CampaignRefOut | None


class NextChangeIn(_Strict):
    token: str = Field(min_length=1, max_length=64)
    at: AwareDatetime | None = None
    #: A call in place of a message.
    by: Literal["call"] | None = None


class CallNowIn(_Strict):
    token: str | None = Field(default=None, max_length=64)


class CallNowOut(_Strict):
    #: `moved`: the call they were waiting for is made now, within a minute.
    status: Literal["moved", "queued", "blocked"]
    reason: str | None
    call_id: UUID | None


class StopOut(_Strict):
    follow_ups: int
    calls: int
    bookings: int = Field(
        description="Bookings nothing more is called or sent about. The bookings themselves stand."
    )
    campaigns: int = Field(
        description="Campaigns they were left out of. Each campaign's page can put them back."
    )


class SituationStepOut(_Strict):
    when: situations.StepWhen
    by: upcoming.By | None
    minutes: int | None
    days: int | None
    if_no_answer: bool
    template_id: UUID | None
    message: str | None
    address: bool


class SituationMessageOut(_Strict):
    after_days: int
    template_id: UUID


class OfferedMessageOut(_Strict):
    template_id: UUID
    name: str
    language: str
    body: str
    #: The words on its two reply buttons: call me, and not now. Empty without.
    replies: list[str]
    #: False when a blank of it has to be filled by the owner first.
    fills_itself: bool


class SituationChoicesOut(_Strict):
    tries: int | None
    retry_minutes: int | None
    wait_minutes: int | None
    messages: list[SituationMessageOut]
    offered: list[OfferedMessageOut]


class SituationOut(_Strict):
    key: people.Situation
    state: situations.State
    on: bool
    can_switch: bool
    managed_in: situations.ManagedIn
    steps: list[SituationStepOut]
    needs: list[situations.NeedCode]
    problems: list[ProblemOut]
    follow_up: FollowUpRefOut | None
    updated_at: datetime | None
    choices: SituationChoicesOut
    #: The length of `people?situation=<key>` over `next` and `waiting`.
    people: int


class OtherFollowUpOut(_Strict):
    id: UUID
    name: str
    status: FollowUpStatus
    starter: MadeFrom | None
    starts_when: str
    #: One of the six as well, and not the one its card speaks for.
    situation: people.Situation | None


class SituationsOut(_Strict):
    items: list[SituationOut]
    others: list[OtherFollowUpOut]
    #: How many days somebody may be called about what they asked (`compliance/inquiry_window`).
    enquiry_call_days: int


class SituationMessageIn(_Strict):
    after_days: int = Field(ge=1, le=d.DAYS_CEILING)
    template_id: UUID
    #: What fills its blanks, one each; left out, they are filled by themselves.
    values: list[d.TemplateValue] | None = Field(default=None, max_length=d.MAX_VALUES)


class SituationIn(_Strict):
    on: bool | None = None
    tries: int | None = Field(default=None, ge=0, le=d.CALL_RETRIES_MAX)
    retry_minutes: int | None = Field(default=None, ge=d.RETRY_MINUTES_MIN, le=d.RETRY_MINUTES_MAX)
    wait_minutes: int | None = Field(default=None, ge=1, le=d.CALL_WAIT_MAX_MINUTES)
    messages: Annotated[
        list[SituationMessageIn] | None, Field(min_length=1, max_length=MAX_MESSAGES)
    ] = None


class BookingSituationIn(_Strict):
    on: bool


class TryStepOut(_Strict):
    step_id: str
    kind: str
    at: datetime
    by: upcoming.By | None
    #: Why it would not go; null when it would.
    why_not: upcoming.WhyNot | None
    moved: upcoming.Moved | None
    tries: list[datetime]
    #: It comes only when that step ends this way.
    after_step: str | None
    after_exit: str | None
    message: str | None
    #: The message as they would read it.
    words: str | None
    #: The step as its own page says it.
    line: str


class FollowUpTryOut(_Strict):
    lead_id: UUID
    name: str | None
    #: Why it would not start for them now; null when it would.
    starts_not: plan.StartsNot | None
    steps: list[TryStepOut]


class StepPeopleOut(_Strict):
    step_id: str
    people: int


class FollowUpEndedOut(_Strict):
    booked: int
    said_no: int
    asked_for_person: int
    goal: int
    no_answer: int
    stopped: int
    with_colleague: int
    other: int


class FollowUpNowOut(_Strict):
    in_it: int
    here: list[StepPeopleOut]
    #: How those who left it in the last `days` India days did.
    ended: FollowUpEndedOut
    days: int


__all__ = [
    "AfterOut",
    "BookingSituationIn",
    "CallNowIn",
    "CallNowOut",
    "FollowUpNowOut",
    "FollowUpPeopleOut",
    "FollowUpPersonOut",
    "FollowUpPlanOut",
    "FollowUpTryOut",
    "NextChangeIn",
    "NextOut",
    "SituationIn",
    "SituationOut",
    "SituationsOut",
    "StopOut",
]
