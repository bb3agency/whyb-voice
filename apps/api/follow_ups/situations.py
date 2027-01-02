"""The six situations any business has, each read from what runs it and switched there (D-1418).

Three are Follow-ups of the account, two are parts of Appointments and one is the call backs people
ask for. This module holds no setting and no engine of its own: a card says what is in force, and a
change goes to the Follow-up (a new published version) or to the booking settings. Every other
Follow-up is listed beside them, so none is out of sight.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.appointments import change as booking_change
from apps.api.appointments import messages as booking_messages
from apps.api.appointments import settings as booking_settings
from apps.api.compliance.call_backs import call_backs_off
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.follow_ups import deciding, people, runner, service, starters
from apps.api.follow_ups import definition as d
from apps.api.follow_ups.models import DECIDING_STARTER, MISSED_CALL_STARTER
from apps.api.follow_ups.people import SITUATIONS, FollowUpRef, People, Situation
from apps.api.follow_ups.upcoming import By

State = Literal["on", "off", "paused", "needs", "not_offered"]
NeedCode = Literal["outbound_agent", "whatsapp", "whatsapp_message", "fix", "account"]
ManagedIn = Literal["follow_ups", "appointments", "calls"]
StepWhen = Literal["now", "after", "their_time", "before_visit", "after_visit", "told"]


@dataclass(frozen=True, slots=True)
class CardStep:
    """One mark on the card's line. `minutes` and `days` count from the start, or from the visit."""

    when: StepWhen
    by: By | None = None
    minutes: int | None = None
    days: int | None = None
    #: Only when the one before it was not picked up.
    if_no_answer: bool = False
    template_id: UUID | None = None
    message: str | None = None
    address: bool = False


@dataclass(frozen=True, slots=True)
class Choices:
    """What the owner may set on the card, as it stands now."""

    tries: int | None = None
    retry_minutes: int | None = None
    wait_minutes: int | None = None
    messages: tuple[tuple[int, UUID], ...] = ()
    offered: tuple[deciding.Choice, ...] = ()


@dataclass(frozen=True, slots=True)
class Card:
    key: Situation
    state: State
    on: bool
    can_switch: bool
    managed_in: ManagedIn
    steps: tuple[CardStep, ...] = ()
    needs: tuple[NeedCode, ...] = ()
    problems: tuple[d.Problem, ...] = ()
    follow_up: FollowUpRef | None = None
    updated_at: datetime | None = None
    choices: Choices = field(default_factory=Choices)
    people: int = 0


@dataclass(frozen=True, slots=True)
class Board:
    cards: list[Card]
    others: list[service.Row]


# --- reading -------------------------------------------------------------------------------------


async def board(session: AsyncSession, *, tenant_id: UUID, who: People) -> Board:
    rows = await service.list_all(session)
    mine = _main_ones(rows)
    counts = people.people_in(who, SITUATIONS)
    cards = [
        await _new(session, mine.get("new")),
        await _asked(session, tenant_id=tenant_id),
        await _missed(session, mine.get("missed"), rows),
        *await _of_bookings(session, tenant_id=tenant_id),
        await _deciding(session, mine.get("deciding")),
    ]
    taken = {row.id for row in mine.values()}
    return Board(
        [replace(card, people=counts[card.key]) for card in cards],
        [row for row in rows if row.id not in taken],
    )


def _main_ones(rows: Sequence[service.Row]) -> dict[Situation, service.Row]:
    """The Follow-up each card speaks for: one that is on before one that is not, the account's
    before one line's, and the oldest of those. The rest are listed beside the cards."""
    found: dict[Situation, service.Row] = {}
    for row in sorted(rows, key=_first_choice):
        key = people.situation_of(row.starter, row.trigger)
        if key is not None and row.starter != "campaign_whatsapp":
            found.setdefault(key, row)
    return found


def _first_choice(row: service.Row) -> tuple[bool, bool]:
    of_a_line = getattr(row.trigger, "inbound_line_ids", None) is not None
    return row.status != "live", of_a_line


def _state(row: service.Row | None, problems: Sequence[d.Problem]) -> tuple[State, bool]:
    if row is None or row.status in ("draft", "off"):
        return "off", False
    if row.status == "paused":
        return "paused", False
    return ("needs" if problems else "on"), True


async def _problems(session: AsyncSession, row: service.Row | None) -> list[d.Problem]:
    """What stops the version that runs, not a draft beside it."""
    if row is None or row.live_version_id is None:
        return []
    live = await runner.version(session, row.live_version_id)
    return await service.problems_of(session, live.trigger, live.steps, live.settings)


_NEED_BY_PROBLEM: Final[Mapping[str, NeedCode]] = {
    "template_unknown": "whatsapp_message",
    "agent_unknown": "outbound_agent",
    "agent_cannot_call": "outbound_agent",
    "agent_not_published": "outbound_agent",
}


def _need_of(problems: Sequence[d.Problem]) -> tuple[NeedCode, ...]:
    """What the owner has to put right; `fix` where its own page says it best."""
    return tuple(dict.fromkeys(_NEED_BY_PROBLEM.get(p.code, "fix") for p in problems))


def _ref(row: service.Row | None) -> FollowUpRef | None:
    return None if row is None else FollowUpRef(row.id, row.name)


async def _running_steps(session: AsyncSession, row: service.Row) -> list[d.AnyStep]:
    if row.live_version_id is None:
        return row.steps
    return (await runner.version(session, row.live_version_id)).steps


def line_of(
    steps: Sequence[d.AnyStep], names: Mapping[UUID, str], *, tries_off: bool = False
) -> tuple[CardStep, ...]:
    """The card's line of a Follow-up: its calls, tries and messages down the way most people go,
    counted from the start. Who picks up goes one way and who does not another, so a step that only
    follows a call nobody took says so."""
    out: list[CardStep] = []
    at, step, missed = 0, d.first_step(list(steps)), False
    while step is not None:
        following: str | None = None
        if isinstance(step, d.WaitStep):
            at += (step.minutes or 0) + (step.hours or 0) * 60 + (step.days or 0) * 1440
            following = step.next
        elif isinstance(step, d.CallStep):
            at += step.wait_s // 60
            out.append(CardStep("after" if at else "now", "call", at, if_no_answer=missed))
            for n in range(0 if tries_off else step.retries):
                out.append(
                    CardStep("after", "call", at + (n + 1) * step.retry_minutes, if_no_answer=True)
                )
            following, missed = step.next.not_reached, True
        elif isinstance(step, d.WhatsAppStep):
            out.append(
                CardStep(
                    "after" if at else "now",
                    "whatsapp",
                    at,
                    days=at // 1440 if at and at % 1440 == 0 else None,
                    if_no_answer=missed,
                    template_id=step.template_id,
                    message=names.get(step.template_id),
                )
            )
            following = step.next.sent
        elif isinstance(step, d.TellTeamStep):
            out.append(CardStep("told"))
            following = step.next
        elif isinstance(step, d.AssignStep | d.SetStatusStep):
            following = step.next
        step = None if following is None else d.step_by_id(list(steps), following)
    return tuple(out)


def _first_call(steps: Sequence[d.AnyStep]) -> d.CallStep | None:
    return next((step for step in steps if isinstance(step, d.CallStep)), None)


async def _new(session: AsyncSession, row: service.Row | None) -> Card:
    problems = await _problems(session, row)
    state, on = _state(row, problems)
    steps = [] if row is None else await _running_steps(session, row)
    call = _first_call(steps)
    again = get_settings().client_new_lead_retry_on
    names = (await service.names(session)).templates
    return Card(
        key="new",
        state=state,
        on=on,
        can_switch=True,
        managed_in="follow_ups",
        steps=line_of(steps, names, tries_off=not again),
        needs=_need_of(problems),
        problems=tuple(problems),
        follow_up=_ref(row),
        updated_at=None if row is None else row.updated_at,
        choices=Choices(
            tries=call.retries if call is not None and again else None,
            retry_minutes=call.retry_minutes if call is not None and again else None,
        ),
    )


async def _asked(session: AsyncSession, *, tenant_id: UUID) -> Card:
    """The call backs people ask for. There is no switch: what an agent promised is done."""
    off = await call_backs_off(session, tenant_id=tenant_id)
    platform = get_settings()
    sends = await session.scalar(
        text("SELECT EXISTS (SELECT 1 FROM action_tools WHERE kind = 'whatsapp' AND enabled)")
    )
    tries = tuple(
        CardStep(
            "their_time",
            "call",
            (n + 1) * platform.asked_call_retry_minutes,
            if_no_answer=True,
        )
        for n in range(platform.asked_call_retries)
    )
    line = (CardStep("now", "whatsapp"),) if sends else ()
    return Card(
        key="asked",
        state="on" if off is None else "needs",
        on=off is None,
        can_switch=False,
        managed_in="calls",
        steps=(*line, CardStep("their_time", "call"), *tries) if off is None else line,
        needs=() if off is None else ("account",),
    )


async def _missed(
    session: AsyncSession, row: service.Row | None, rows: Sequence[service.Row]
) -> Card:
    problems = await _problems(session, row)
    state, on = _state(row, problems)
    steps = (
        await _running_steps(session, row)
        if row is not None
        else next(
            (s.steps for s in await starters.for_account(session) if s.key == MISSED_CALL_STARTER),
            [],
        )
    )
    wait = next((step for step in steps if isinstance(step, d.WaitStep)), None)
    call = _first_call(steps)
    names = (await service.names(session)).templates
    return Card(
        key="missed",
        state=state,
        on=on,
        can_switch=True,
        managed_in="follow_ups",
        steps=line_of(steps, names),
        needs=_need_of(problems),
        problems=tuple(problems),
        follow_up=_ref(row),
        updated_at=None if row is None else row.updated_at,
        choices=Choices(
            tries=None if call is None else call.retries,
            retry_minutes=None if call is None else call.retry_minutes,
            wait_minutes=None if wait is None else _minutes(wait),
        ),
    )


def _minutes(step: d.WaitStep) -> int:
    return (step.minutes or 0) + (step.hours or 0) * 60 + (step.days or 0) * 1440


async def _of_bookings(session: AsyncSession, *, tenant_id: UUID) -> list[Card]:
    resolved = await booking_settings.resolve(session, tenant_id=tenant_id)
    figures, offered = resolved.figures, resolved.offered
    connected = (await booking_messages.connection(session))["state"] not in (
        "not_connected",
        "provider_setup",
    )

    def card(
        key: Situation, parts: bool, on: bool, steps: tuple[CardStep, ...], *, turns_on: bool
    ) -> Card:
        by = {step.by for step in steps}
        missing: list[NeedCode] = []
        if "call" in by and resolved.agent_id is None:
            missing.append("outbound_agent")
        if "whatsapp" in by and not connected:
            missing.append("whatsapp")
        shown = resolved.shown and parts
        state: State = (
            "not_offered" if not shown else "off" if not on else "needs" if missing else "on"
        )
        return Card(
            key=key,
            state=state,
            on=on and shown,
            # Off, it can be switched only where its switch has something to turn on.
            can_switch=shown and (on or turns_on),
            managed_in="appointments",
            steps=steps,
            needs=tuple(missing) if on else (),
        )

    first: By = "call" if figures.reminder_by == "call" else "whatsapp"
    booked = [
        *(
            [CardStep("now", "whatsapp", address=resolved.booked_message_address)]
            if resolved.booked_message_on
            else []
        ),
        *(
            [CardStep("before_visit", first, figures.reminder_minutes)]
            if figures.reminder_on
            else []
        ),
        *(
            [
                CardStep(
                    "before_visit",
                    "call",
                    figures.reminder_minutes - figures.reply_wait_minutes,
                    if_no_answer=True,
                )
            ]
            if figures.reminder_on and figures.reminder_by == "both"
            else []
        ),
    ]
    after = [
        *(
            [CardStep("after_visit", figures.late_by, figures.late_minutes, if_no_answer=True)]
            if figures.late_on
            else []
        ),
        *(
            [CardStep("after_visit", figures.after_by, days=figures.after_days)]
            if figures.after_on
            else []
        ),
    ]
    return [
        card(
            "booked",
            offered.booked or offered.reminder,
            resolved.booked_message_on or figures.reminder_on,
            tuple(booked),
            turns_on=offered.reminder,
        ),
        card(
            "after",
            offered.late or offered.after,
            figures.late_on or figures.after_on,
            tuple(after),
            turns_on=True,
        ),
    ]


async def _deciding(session: AsyncSession, row: service.Row | None) -> Card:
    from apps.api.crm.swipe import connected_account

    problems = await _problems(session, row)
    state, on = _state(row, problems)
    connected = await connected_account(session) is not None
    offered = tuple(await deciding.choices(session)) if connected else ()
    needs: tuple[NeedCode, ...] = ()
    if not connected:
        needs = ("whatsapp",)
    elif problems:
        needs = _need_of(problems)
    elif row is None and not deciding.start_with(offered):
        needs = ("whatsapp_message",)
    if on and needs:
        state = "needs"
    names = (await service.names(session)).templates
    if row is not None:
        steps = await _running_steps(session, row)
    else:
        begins = deciding.start_with(offered)
        steps = deciding.definition_for(begins)[1] if begins else []
    return Card(
        key="deciding",
        state=state,
        on=on,
        can_switch=True,
        managed_in="follow_ups",
        steps=line_of(steps, names)
        or tuple(
            CardStep("after", "whatsapp", day * 1440, days=day)
            for day in deciding.days_to_start_with()
        ),
        needs=needs,
        problems=tuple(problems),
        follow_up=_ref(row),
        updated_at=None if row is None else row.updated_at,
        choices=Choices(
            messages=tuple((day, step.template_id) for day, step in deciding.messages_of(steps)),
            offered=offered,
        ),
    )


# --- switching and choosing ----------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Change:
    on: bool | None = None
    tries: int | None = None
    retry_minutes: int | None = None
    wait_minutes: int | None = None
    #: The day of each message, counted from the call, and what fills its blanks where the owner
    #: says so.
    messages: Sequence[tuple[int, UUID, list[d.TemplateValue] | None]] | None = None

    @property
    def of_steps(self) -> bool:
        return (self.tries, self.retry_minutes, self.wait_minutes) != (None, None, None)


def _not_for(detail: str) -> ProblemError:
    return ProblemError(
        kind="validation",
        code="situation_choice_invalid",
        title="That cannot be set here",
        detail=detail,
    )


async def change_follow_up(
    session: AsyncSession,
    key: Situation,
    wanted: Change,
    *,
    tenant_id: UUID,
    user_id: UUID | None,
) -> None:
    """Set the choices of one of the three that are Follow-ups, then switch it. What changes is a
    new published version; whoever is in it already finishes the one they began."""
    if key == "asked":
        raise ProblemError(
            kind="validation",
            code="situation_no_switch",
            title="This one is always on",
            detail="A call somebody asked for is always made.",
        )
    if wanted.messages is not None and key != "deciding":
        raise _not_for("Only Still deciding sends messages on days you choose.")
    if wanted.of_steps and key == "deciding":
        raise _not_for("Still deciding sends messages. It places no calls.")
    if key == "deciding":
        await _change_deciding(session, wanted, tenant_id=tenant_id, user_id=user_id)
        return
    row = _main_ones(await service.list_all(session)).get(key)
    if row is None:
        row = await _make(session, key, tenant_id=tenant_id, user_id=user_id)
    if wanted.of_steps:
        row = await _set_call(session, row, wanted, tenant_id=tenant_id, user_id=user_id)
    if wanted.on is True:
        await _turn_on(session, row, tenant_id=tenant_id, user_id=user_id)
    elif wanted.on is False:
        await _turn_off(session, key)


async def _make(
    session: AsyncSession, key: Situation, *, tenant_id: UUID, user_id: UUID | None
) -> service.Row:
    """The ready-made one of this situation, as a draft: nothing runs before it is switched on."""
    if key == "new":
        await runner.ensure_call_new_leads(session, tenant_id=tenant_id)
        return _main_ones(await service.list_all(session))["new"]
    starter = next(s for s in await starters.for_account(session) if s.key == MISSED_CALL_STARTER)
    return await service.create(
        session,
        tenant_id=tenant_id,
        name=starter.name,
        trigger=starter.trigger,
        steps=starter.steps,
        settings=starter.settings,
        starter=starter.key,
        user_id=user_id,
    )


async def _set_call(
    session: AsyncSession,
    row: service.Row,
    wanted: Change,
    *,
    tenant_id: UUID,
    user_id: UUID | None,
) -> service.Row:
    if row.live_version_id is not None and row.has_unpublished_changes:
        # Publishing these would publish those too, which somebody left unfinished.
        raise ProblemError.conflict(
            "situation_has_draft",
            "This follow-up has changes that are not published yet.",
            remediation="Open it and publish them, then change this.",
        )
    call = _first_call(row.steps)
    if call is None:
        raise _not_for("This follow-up places no calls. Ask Pip to change it.")
    changed: list[d.AnyStep] = []
    waited = False
    for step in row.steps:
        if step.id == call.id:
            raw = step.model_dump(mode="json")
            raw["retries"] = raw["retries"] if wanted.tries is None else wanted.tries
            if wanted.retry_minutes is not None:
                raw["retry_minutes"] = wanted.retry_minutes
            step = d.load_steps([raw])[0]
        elif wanted.wait_minutes is not None and isinstance(step, d.WaitStep) and not waited:
            waited = True
            step = step.model_copy(
                update={"minutes": wanted.wait_minutes, "hours": None, "days": None}
            )
        changed.append(step)
    if wanted.wait_minutes is not None and not waited:
        raise _not_for("This follow-up does not wait before it calls.")
    saved = await service.save_draft(
        session, row.id, trigger=row.trigger, steps=changed, settings=row.settings
    )
    if row.status not in ("live", "paused"):
        # Kept as the draft of one that is off, and published when it is switched on.
        return saved
    return await service.publish(
        session,
        row.id,
        tenant_id=tenant_id,
        expected_updated_at=saved.updated_at,
        user_id=user_id,
    )


async def _turn_on(
    session: AsyncSession, row: service.Row, *, tenant_id: UUID, user_id: UUID | None
) -> None:
    if row.status == "live" and row.live_version_id is not None:
        return
    if row.has_unpublished_changes:
        row = await service.publish(
            session,
            row.id,
            tenant_id=tenant_id,
            expected_updated_at=row.updated_at,
            user_id=user_id,
        )
    if row.status in ("paused", "off"):
        await service.resume(session, row.id, tenant_id=tenant_id)


async def _turn_off(session: AsyncSession, key: Situation) -> None:
    """Off is off: every one of this situation, a line's own among them."""
    for row in await service.list_all(session):
        if (
            people.situation_of(row.starter, row.trigger) == key
            and row.status in ("live", "paused")
            and row.starter != "campaign_whatsapp"
        ):
            await service.turn_off(session, row.id)


async def _change_deciding(
    session: AsyncSession, wanted: Change, *, tenant_id: UUID, user_id: UUID | None
) -> None:
    from apps.api.crm.swipe import connected_account

    row = await deciding.find(session)
    if wanted.on is False and wanted.messages is None:
        if row is not None and row.status in ("live", "paused"):
            await service.turn_off(session, row.id)
        return
    if await connected_account(session) is None:
        raise ProblemError.business_rule(
            "whatsapp_not_connected",
            "Connect your WhatsApp first. These messages go from your own number.",
            remediation="Open Integrations and connect WhatsApp.",
        )
    messages = None
    if wanted.messages is not None:
        offered = {choice.template_id: choice for choice in await deciding.choices(session)}
        messages = [
            deciding.Message(
                day,
                template,
                values
                if values is not None
                else offered[template].values
                if template in offered
                else [],
            )
            for day, template, values in wanted.messages
        ]
    elif row is None:
        messages = deciding.start_with(await deciding.choices(session))
        if not messages:
            raise ProblemError.business_rule(
                "situation_needs_message",
                "There is no approved WhatsApp message to send yet.",
                remediation="Make one, and turn this on when WhatsApp approves it.",
            )
    was_live = row is not None and row.status == "live"
    if messages is not None:
        row = await deciding.save(session, tenant_id=tenant_id, messages=messages, user_id=user_id)
    assert row is not None
    if wanted.on or (was_live and wanted.on is None and row.has_unpublished_changes):
        if row.has_unpublished_changes:
            row = await service.publish(
                session,
                row.id,
                tenant_id=tenant_id,
                expected_updated_at=row.updated_at,
                user_id=user_id,
            )
        if row.status in ("paused", "off"):
            await service.resume(session, row.id, tenant_id=tenant_id)
    elif wanted.on is False and row.status in ("live", "paused"):
        await service.turn_off(session, row.id)


#: What a switch turns in the booking settings. On brings back the reminder, which costs nothing of
#: its own: the message as they book is a choice of Appointments, paid for by the business.
_BOOKING_SWITCH: Final[Mapping[tuple[str, bool], Mapping[str, bool]]] = {
    ("booked", True): {"reminder_on": True},
    ("booked", False): {"reminder_on": False, "booked_message_on": False},
    ("after", True): {"late_on": True, "after_on": True},
    ("after", False): {"late_on": False, "after_on": False},
}


async def switch_bookings(
    session: AsyncSession, key: Literal["booked", "after"], *, on: bool, tenant_id: UUID
) -> None:
    """Turn the part of Appointments this card speaks of, through its own settings."""
    resolved = await booking_settings.resolve(session, tenant_id=tenant_id)
    offered = resolved.offered
    parts = {"late_on": offered.late, "after_on": offered.after, "reminder_on": offered.reminder}
    changes: dict[str, Any] = {
        name: value
        for name, value in _BOOKING_SWITCH[key, on].items()
        if not value or parts.get(name, True)
    }
    if on and key == "after" and resolved.figures.after_by == "whatsapp":
        connected = (await booking_messages.connection(session))["state"]
        if connected in ("not_connected", "provider_setup"):
            # Without a WhatsApp the word after the visit is a call.
            changes["after_by"] = "call"
    await booking_change.apply(session, changes, tenant_id=tenant_id)


__all__ = [
    "DECIDING_STARTER",
    "Board",
    "Card",
    "CardStep",
    "Change",
    "Choices",
    "board",
    "change_follow_up",
    "line_of",
    "switch_bookings",
]
