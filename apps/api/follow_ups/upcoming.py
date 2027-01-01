"""What will happen to one person and when, worked out from the real steps and rules (D-1418).

`walk` follows a Follow-up's steps from where somebody stands and says when each call and message
would go: moved by a time they named, by quiet time, by the account's hours and by the night, and
left out where it would be refused. Nothing here reads or writes: `World` is the account and
`Person` the one it is asked for, both read by the caller, so the page, one person's plan and "Try
it" cannot disagree with each other.
"""

from __future__ import annotations

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from apps.api.appointments.rules import next_open
from apps.api.follow_ups import definition as d
from apps.api.follow_ups.runner import at_ist
from apps.api.follow_ups.standing import AFTER_THEIR_TIME
from apps.api.ingest import lead_policy

By = Literal["call", "whatsapp"]
Moved = Literal["their_time", "quiet", "hours"]
WhyNot = Literal[
    "do_not_call",
    "no_permission",
    "permission_over",
    "not_agreed",
    "not_connected",
    "not_approved",
    "already_had",
    "never_open",
    "too_late",
    "no_date",
    "off_for_now",
]


@dataclass(frozen=True, slots=True)
class World:
    """The account, for every person asked about in one read."""

    now: datetime
    hours: lead_policy.LeadCallPlan
    quiet: timedelta
    #: The client's own WhatsApp can send.
    connected: bool
    #: Its approved messages, by id.
    messages: Mapping[UUID, str]
    #: The console lets a new person be called again (D-1403).
    new_people_again: bool


@dataclass(frozen=True, slots=True)
class Person:
    phone_e164: str
    data: Mapping[str, Any] = field(default_factory=dict)
    never: bool = False
    #: A no to calls, and the end of a permission that has one (`compliance.service`).
    call_refused: bool = False
    call_until: datetime | None = None
    agreed_to_whatsapp: bool = False
    asked_at: datetime | None = None
    heard_at: datetime | None = None
    #: Messages "Still deciding" has sent them before, by name.
    had: frozenset[str] = frozenset()


@dataclass(frozen=True, slots=True)
class Branch:
    """What has to happen first for this to come: one way out of an earlier step."""

    step_id: str
    exit: str


@dataclass(frozen=True, slots=True)
class Moment:
    step: d.AnyStep
    at: datetime
    by: By | None
    why_not: WhyNot | None = None
    moved: Moved | None = None
    #: When a call nobody picks up is tried again.
    tries: tuple[datetime, ...] = ()
    after: Branch | None = None

    @property
    def goes(self) -> bool:
        return self.why_not is None


@dataclass(frozen=True, slots=True)
class Journey:
    """One way through a Follow-up: whose it is and where it stands."""

    steps: Sequence[d.AnyStep]
    trigger: d.AnyTrigger
    settings: d.Settings
    started_at: datetime
    step_id: str
    at: datetime
    #: The step has been waiting already: a wait ends at `at`, a call is due at it.
    under_way: bool = False
    attempt: int = 0
    #: What the last call came to, in the order `runner._decide` tries them; empty when it is not
    #: known yet.
    outcomes: tuple[str, ...] = ()
    #: The message after the run's own call is about that talk, so quiet time does not hold it.
    follows_call: bool = False
    #: Nobody has been reached by it yet, and the person turned to the business.
    they_came: bool = False
    once_only: bool = False


def call_time(
    world: World, person: Person, at: datetime, *, quiet: bool
) -> tuple[datetime, Moved | None] | None:
    """When a call due at `at` is made, and what moved it; None when the account never calls."""
    when, moved = _after_what_comes_first(world, person, at, quiet=quiet)
    opens = lead_policy.align(world.hours, when)
    if opens is None:
        return None
    return opens, ("hours" if opens > when else moved)


def message_time(
    world: World, person: Person, at: datetime, *, quiet: bool
) -> tuple[datetime, Moved | None]:
    when, moved = _after_what_comes_first(world, person, at, quiet=quiet)
    opens = next_open(when)
    return opens, ("hours" if opens > when else moved)


def _after_what_comes_first(
    world: World, person: Person, at: datetime, *, quiet: bool
) -> tuple[datetime, Moved | None]:
    when: datetime = max(at, world.now)
    moved: Moved | None = None
    if person.asked_at is not None and when < person.asked_at + AFTER_THEIR_TIME:
        when, moved = person.asked_at + AFTER_THEIR_TIME, "their_time"
    if quiet and person.heard_at is not None and when < person.heard_at + world.quiet:
        when, moved = person.heard_at + world.quiet, "quiet"
    return when, moved


def call_refused(person: Person, at: datetime) -> WhyNot | None:
    if person.never:
        return "do_not_call"
    if person.call_refused:
        return "no_permission"
    if person.call_until is not None and person.call_until <= at:
        return "permission_over"
    return None


def message_refused(
    world: World, person: Person, step: d.WhatsAppStep, *, once: bool
) -> WhyNot | None:
    if person.never:
        return "do_not_call"
    if not world.connected:
        return "not_connected"
    name = world.messages.get(step.template_id)
    if name is None:
        return "not_approved"
    if not person.agreed_to_whatsapp:
        return "not_agreed"
    return "already_had" if once and name in person.had else None


def date_of(person: Person, key: str) -> date | None:
    value = person.data.get(key)
    try:
        return date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


@dataclass(slots=True)
class _Walk:
    world: World
    journey: Journey
    seen: set[str] = field(default_factory=set)

    def go(
        self, step_id: str | None, at: datetime, person: Person, after: Branch | None, now: Journey
    ) -> Iterator[Moment]:
        """Every moment from `step_id` on. Each step is told of once, on the first way that leads to
        it; exits only point forward, so this ends."""
        step = None if step_id is None else d.step_by_id(list(self.journey.steps), step_id)
        if step is None or step.id in self.seen:
            return
        self.seen.add(step.id)
        over = self.journey.started_at + timedelta(days=self.journey.settings.max_days)
        if at >= over:
            yield Moment(step, at, _by(step), "too_late", after=after)
            return
        if isinstance(step, d.CallStep):
            yield from self._call(step, at, person, after, now)
        elif isinstance(step, d.WhatsAppStep):
            yield from self._message(step, at, person, after, now)
        elif isinstance(step, d.DecideStep):
            yield from self._decide(step, at, person, after, now)
        elif isinstance(step, d.WaitStep):
            yield from self._wait(step, at, person, after, now)
        elif isinstance(step, d.ActionStep):
            yield Moment(step, at, None, after=after)
            for exit_name in ("done", "failed"):
                yield from self.go(
                    d.exits_of(step)[exit_name], at, person, Branch(step.id, exit_name), _past(now)
                )
        else:
            yield Moment(step, at, None, after=after)
            if not isinstance(step, d.EndStep):
                yield from self.go(step.next, at, person, after, _past(now))

    def _call(
        self, step: d.CallStep, at: datetime, person: Person, after: Branch | None, now: Journey
    ) -> Iterator[Moment]:
        due = at if now.under_way else at + timedelta(seconds=step.wait_s)
        found = call_time(self.world, person, due, quiet=not now.they_came)
        if found is None:
            yield Moment(step, due, "call", "never_open", after=after)
            return
        when, moved = found
        why_not = call_refused(person, when)
        retries = step.retries - now.attempt
        if now.they_came and not self.world.new_people_again:
            retries = 0
        tries = tuple(self._tries(when, max(retries, 0), step.retry_minutes))
        yield Moment(step, when, "call", why_not, moved, () if why_not else tries, after)
        if why_not is not None:
            # The gate refuses it for good, and the run ends there.
            return
        talked = replace(person, heard_at=when)
        exits = d.exits_of(step)
        yield from self.go(
            exits["answered"],
            when,
            talked,
            Branch(step.id, "answered"),
            replace(_past(now), outcomes=(), follows_call=True, they_came=False),
        )
        yield from self.go(
            exits["not_reached"],
            tries[-1] if tries else when,
            person,
            Branch(step.id, "not_reached"),
            replace(_past(now), outcomes=("missed",)),
        )

    def _tries(self, first: datetime, retries: int, minutes: int) -> Iterator[datetime]:
        at = first
        for _ in range(retries):
            following = lead_policy.align(self.world.hours, at + timedelta(minutes=minutes))
            if following is None:
                return
            at = following
            yield at

    def _message(
        self, step: d.WhatsAppStep, at: datetime, person: Person, after: Branch | None, now: Journey
    ) -> Iterator[Moment]:
        when, moved = message_time(self.world, person, at, quiet=not now.follows_call)
        why_not = message_refused(self.world, person, step, once=now.once_only)
        yield Moment(
            step,
            at if why_not else when,
            "whatsapp",
            why_not,
            None if why_not else moved,
            (),
            after,
        )
        exits = d.exits_of(step)
        if why_not is not None:
            yield from self.go(exits["not_sent"], at, person, after, _past(now))
            return
        sent = replace(
            person, heard_at=when, had=person.had | {self.world.messages[step.template_id]}
        )
        yield from self.go(
            exits["sent"], when, sent, after, replace(_past(now), follows_call=False)
        )

    def _decide(
        self, step: d.DecideStep, at: datetime, person: Person, after: Branch | None, now: Journey
    ) -> Iterator[Moment]:
        if now.outcomes:
            key = next((k for k in now.outcomes if k in step.on), None)
            target = step.other if key is None else step.on[key]
            yield from self.go(target, at, person, after, _past(now))
            return
        for key, target in [*step.on.items(), ("other", step.other)]:
            yield from self.go(target, at, person, Branch(step.id, key), _past(now))

    def _wait(
        self, step: d.WaitStep, at: datetime, person: Person, after: Branch | None, now: Journey
    ) -> Iterator[Moment]:
        if step.until_field is not None:
            day = date_of(person, step.until_field)
            if day is None:
                yield Moment(step, at, None, "no_date", after=after)
                return
            until = max(at_ist(day + timedelta(days=step.offset_days), step.at or "10:00"), at)
        elif now.under_way:
            until = at
        else:
            until = at + timedelta(
                minutes=(step.minutes or 0) + (step.hours or 0) * 60 + (step.days or 0) * 1440
            )
        yield from self.go(step.next, until, person, after, _past(now))


def _past(now: Journey) -> Journey:
    return replace(now, under_way=False, attempt=0)


def _by(step: d.AnyStep) -> By | None:
    if isinstance(step, d.CallStep):
        return "call"
    return "whatsapp" if isinstance(step, d.WhatsAppStep) else None


def walk(world: World, person: Person, journey: Journey) -> Iterator[Moment]:
    """Everything this Follow-up does to this person from where they stand, soonest way first."""
    yield from _Walk(world, journey).go(journey.step_id, journey.at, person, None, journey)


def next_contact(world: World, person: Person, journey: Journey) -> Moment | None:
    """The next call or message that will really go to them; None when none will."""
    for moment in walk(world, person, journey):
        if moment.after is not None:
            # Past a call nobody has made yet: what follows depends on it.
            return None
        if moment.by is not None and moment.goes:
            return moment
    return None


__all__ = [
    "Branch",
    "By",
    "Journey",
    "Moment",
    "Moved",
    "Person",
    "WhyNot",
    "World",
    "call_refused",
    "call_time",
    "date_of",
    "message_refused",
    "message_time",
    "next_contact",
    "walk",
]
