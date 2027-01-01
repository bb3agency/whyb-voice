"""`/v1/follow-ups/people` and `/v1/follow-ups/situations` (D-1418, docs/FOLLOW-UPS.md "People
first"): who is next, one person's plan and the changes made to it by hand, the six situations, and
what one Follow-up would do to one person.

Reads are `leads:read` and writes `leads:dispatch`, as the rest of Follow-ups. The two cards that
are parts of Appointments are switched under its own `org:manage`, on paths of their own. Mounted
before `routes.py`, so these literal segments are matched before a Follow-up's id.
"""

from __future__ import annotations

from dataclasses import asdict
from datetime import UTC, datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.compliance.inquiry_window import inquiry_window_days
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.rbac import permission_meta
from apps.api.follow_ups import definition as d
from apps.api.follow_ups import people, plan, service, situations
from apps.api.follow_ups import people_schemas as s
from apps.api.follow_ups.endings import HOWS, How
from apps.api.follow_ups.schemas import ProblemOut
from apps.api.reliability.service import require_idempotency_key

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Writer = Annotated[Principal, Depends(requires("leads:dispatch"))]
Owner = Annotated[Principal, Depends(requires("org:manage"))]

router = APIRouter(prefix="/v1/follow-ups", tags=["follow-ups"])


def _tenant(principal: Principal) -> UUID:
    assert principal.tenant_id is not None
    return principal.tenant_id


async def _audit(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    action: str,
    *,
    object_type: str,
    object_id: str,
    summary: dict[str, object] | None = None,
) -> None:
    await write_audit(
        session,
        action=action,
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type=object_type,
        object_id=object_id,
        ip=client_request_ip(request),
        summary=summary,
    )


# --- shaping ------------------------------------------------------------------------------------


def _ref(ref: people.FollowUpRef | None) -> s.FollowUpRefOut | None:
    return None if ref is None else s.FollowUpRefOut(id=ref.id, name=ref.name)


def _next(thing: people.Thing | None) -> s.NextOut | None:
    if thing is None:
        return None
    changes = plan.may_take_a_time(thing)
    return s.NextOut(
        source=thing.source,
        by=thing.by,
        purpose=thing.purpose,
        at=thing.at,
        moved=thing.moved,
        agent_name=thing.agent_name,
        message=thing.message,
        follow_up=_ref(thing.follow_up),
        situation=thing.situation,
        appointment_id=thing.appointment_id,
        can=s.NextCanOut(time=changes, call_instead=changes and thing.by == "whatsapp"),
        token=thing.token,
    )


def _person(row: people.Row) -> s.FollowUpPersonOut | None:
    view = row.view
    if view is None:
        return None
    return s.FollowUpPersonOut(
        lead_id=row.lead_id,
        name=row.name,
        phone_e164=row.phone_e164,
        view=view,
        next=_next(row.next),
        needs=None
        if row.need is None or view != "needs_you"
        else s.SituationNeedOut(
            kind=row.need.kind,
            at=row.need.at,
            words=row.need.words,
            call_id=row.need.call_id,
            appointment_id=row.need.appointment_id,
        ),
        waits=None
        if row.waits is None or view != "waiting"
        else s.WaitsOut(
            kind=row.waits.kind,
            at=row.waits.at,
            by_name=row.waits.by_name,
            follow_up=_ref(row.waits.follow_up),
        ),
        ended=None
        if row.ended is None or view != "finished"
        else s.EndedOut(
            how=row.ended.how,
            at=row.ended.at,
            follow_up=_ref(row.ended.follow_up),
            situation=row.ended.situation,
        ),
        words=row.words,
        talked_at=row.talked_at,
        booking_at=row.booking_at,
        first_call_from=_campaign(row.first_call_from),
    )


def _campaign(ref: people.CampaignRef | None) -> s.CampaignRefOut | None:
    return None if ref is None else s.CampaignRefOut(id=ref.id, name=ref.name)


def _first(rows: list[people.Row]) -> s.FirstOut | None:
    thing = rows[0].next if rows else None
    return None if thing is None else s.FirstOut(at=thing.at, by=thing.by, name=rows[0].name)


def _plan(found: plan.Plan) -> s.FollowUpPlanOut:
    row = found.row
    return s.FollowUpPlanOut(
        person=_person(row),
        lead_id=found.lead_id,
        name=row.name,
        phone_e164=row.phone_e164,
        next=_next(row.next),
        held=[one for thing in found.held if (one := _next(thing)) is not None],
        said=None
        if found.said is None
        else s.SaidOut(words=found.said.words, call_id=found.said.call_id, at_ms=found.said.at_ms),
        happened=[
            s.HappenedOut(
                kind=one.kind,
                at=one.at,
                call_id=one.call_id,
                by_name=one.by_name,
                reached=one.reached,
                seconds=one.seconds,
                words=one.words,
                message=one.message,
                for_at=one.for_at,
                what=one.what,
                follow_up=one.follow_up,
            )
            for one in found.happened
        ],
        after=[
            s.AfterOut(
                when=one.when,
                does=[
                    s.AfterLineOut(
                        does=line.does,
                        by=line.by,
                        at=line.at,
                        minutes=line.minutes,
                        days=line.days,
                        message=line.message,
                        address=line.address,
                    )
                    for line in one.does
                ],
            )
            for one in found.after
        ],
        first_call_from=_campaign(row.first_call_from),
    )


def _situation(card: situations.Card) -> s.SituationOut:
    choices = card.choices
    return s.SituationOut(
        key=card.key,
        state=card.state,
        on=card.on,
        can_switch=card.can_switch,
        managed_in=card.managed_in,
        steps=[
            s.SituationStepOut(
                when=step.when,
                by=step.by,
                minutes=step.minutes,
                days=step.days,
                if_no_answer=step.if_no_answer,
                template_id=step.template_id,
                message=step.message,
                address=step.address,
            )
            for step in card.steps
        ],
        needs=list(card.needs),
        problems=[
            ProblemOut(step_id=p.step_id, code=p.code, message=p.message) for p in card.problems
        ],
        follow_up=_ref(card.follow_up),
        updated_at=card.updated_at,
        choices=s.SituationChoicesOut(
            tries=choices.tries,
            retry_minutes=choices.retry_minutes,
            wait_minutes=choices.wait_minutes,
            messages=[
                s.SituationMessageOut(after_days=day, template_id=template)
                for day, template in choices.messages
            ],
            offered=[
                s.OfferedMessageOut(
                    template_id=one.template_id,
                    name=one.name,
                    language=one.language,
                    body=one.body,
                    replies=list(one.replies),
                    fills_itself=one.fills_itself,
                )
                for one in choices.offered
            ],
        ),
        people=card.people,
    )


# --- people ---------------------------------------------------------------------------------------


@router.get(
    "/people",
    response_model=s.FollowUpPeopleOut,
    openapi_extra=permission_meta("leads:read"),
    summary="Who needs the owner, who is next and when, who is waited for, and who is done",
)
async def list_people(
    session: Session,
    principal: Reader,
    view: people.View = "next",
    when: people.When | None = None,
    situation: people.Situation | None = None,
    follow_up_id: UUID | None = None,
    how: How | None = None,
    cursor: str | None = Query(None, max_length=120),
    limit: int = Query(50, ge=1, le=people.PAGE_MAX),
) -> s.FollowUpPeopleOut:
    found = await people.read(session, tenant_id=_tenant(principal))
    counts = people.counted(found)
    rows = people.chosen(
        found, view, when=when, situation=situation, follow_up_id=follow_up_id, how=how
    )
    shown, following = people.page(rows, cursor=cursor, limit=limit)
    await people.with_last_talk(session, shown)
    return s.FollowUpPeopleOut(
        counts=s.FollowUpPeopleCountsOut(
            needs_you=counts.needs_you,
            today=counts.today,
            today_calls=counts.today_calls,
            today_messages=counts.today_messages,
            later=counts.later,
            waiting=counts.waiting,
            finished=counts.finished,
            finished_booked=counts.finished_booked,
        ),
        first_today=_first(people.chosen(found, "next", when="today")),
        first_later=_first(people.chosen(found, "next", when="later")),
        total=len(rows),
        items=[one for row in shown if (one := _person(row)) is not None],
        next_cursor=following,
    )


@router.get(
    "/people/{lead_id}",
    response_model=s.FollowUpPlanOut,
    openapi_extra=permission_meta("leads:read"),
    summary="One person's plan: what is next and why, what has happened, what follows",
)
async def read_person(lead_id: UUID, session: Session, principal: Reader) -> s.FollowUpPlanOut:
    return _plan(await plan.read(session, tenant_id=_tenant(principal), lead_id=lead_id))


@router.post(
    "/people/{lead_id}/next",
    response_model=s.FollowUpPlanOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Give what is next another time, or make a call of a message",
)
async def change_next(
    lead_id: UUID, payload: s.NextChangeIn, session: Session, request: Request, principal: Writer
) -> s.FollowUpPlanOut:
    tenant_id = _tenant(principal)
    await plan.change_next(
        session,
        tenant_id=tenant_id,
        lead_id=lead_id,
        token=payload.token,
        at=payload.at,
        call_instead=payload.by == "call",
    )
    await _audit(
        session,
        request,
        principal,
        "follow_up.next_changed",
        object_type="lead",
        object_id=str(lead_id),
        summary={"moved": payload.at is not None, "call_instead": payload.by == "call"},
    )
    return _plan(await plan.read(session, tenant_id=tenant_id, lead_id=lead_id))


@router.post(
    "/people/{lead_id}/call-now",
    response_model=s.CallNowOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Have them called at once",
)
async def call_now(
    lead_id: UUID, payload: s.CallNowIn, session: Session, request: Request, principal: Writer
) -> s.CallNowOut:
    key = require_idempotency_key(
        request.headers.get("Idempotency-Key"),
        title="Making a call needs an Idempotency-Key header",
        detail=(
            "A call rings a real phone, so every attempt names itself and a repeat of the "
            "same attempt is answered rather than dialled again."
        ),
    )
    done = await plan.call_now(
        session,
        principal=principal,
        lead_id=lead_id,
        token=payload.token,
        idempotency_key=key,
        ip=client_request_ip(request),
    )
    if done.status == "moved":
        # One placed at once is audited by the dial itself (`lead_dial`).
        await _audit(
            session,
            request,
            principal,
            "follow_up.called_now",
            object_type="lead",
            object_id=str(lead_id),
        )
    return s.CallNowOut(status=done.status, reason=done.reason, call_id=done.call_id)


@router.post(
    "/people/{lead_id}/stop",
    response_model=s.StopOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Stop everything that goes out to this person by itself",
)
async def stop_person(
    lead_id: UUID, session: Session, request: Request, principal: Writer
) -> s.StopOut:
    done = await plan.stop_all(
        session,
        tenant_id=_tenant(principal),
        lead_id=lead_id,
        user_id=principal.client_user_id,
    )
    await _audit(
        session,
        request,
        principal,
        "follow_up.person_stopped",
        object_type="lead",
        object_id=str(lead_id),
        summary=asdict(done),
    )
    return s.StopOut(**asdict(done))


@router.post(
    "/people/{lead_id}/handled",
    response_model=s.FollowUpPlanOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Somebody has seen to them: off Needs you",
)
async def person_handled(
    lead_id: UUID, session: Session, request: Request, principal: Writer
) -> s.FollowUpPlanOut:
    await plan.handled(session, lead_id=lead_id, user_id=principal.client_user_id)
    await _audit(
        session,
        request,
        principal,
        "follow_up.person_handled",
        object_type="lead",
        object_id=str(lead_id),
    )
    return _plan(await plan.read(session, tenant_id=_tenant(principal), lead_id=lead_id))


# --- situations -----------------------------------------------------------------------------------


async def _board(session: AsyncSession, principal: Principal) -> situations.Board:
    tenant_id = _tenant(principal)
    found = await people.read(session, tenant_id=tenant_id)
    return await situations.board(session, tenant_id=tenant_id, who=found)


async def _one_situation(
    session: AsyncSession, principal: Principal, key: people.Situation
) -> s.SituationOut:
    board = await _board(session, principal)
    return _situation(next(card for card in board.cards if card.key == key))


@router.get(
    "/situations",
    response_model=s.SituationsOut,
    openapi_extra=permission_meta("leads:read"),
    summary="The six situations that run by themselves, and every other Follow-up",
)
async def list_situations(session: Session, principal: Reader) -> s.SituationsOut:
    board = await _board(session, principal)
    return s.SituationsOut(
        enquiry_call_days=inquiry_window_days(),
        items=[_situation(card) for card in board.cards],
        others=[
            s.OtherFollowUpOut(
                id=row.id,
                name=row.name,
                status=row.status,  # type: ignore[arg-type]
                starter=row.starter,  # type: ignore[arg-type]
                starts_when=d.starts_when(row.trigger),
                situation=people.situation_of(row.starter, row.trigger),
            )
            for row in board.others
        ],
    )


async def _switch_bookings(
    key: Literal["booked", "after"],
    payload: s.BookingSituationIn,
    session: AsyncSession,
    request: Request,
    principal: Principal,
) -> s.SituationOut:
    await situations.switch_bookings(session, key, on=payload.on, tenant_id=_tenant(principal))
    await _audit(
        session,
        request,
        principal,
        "follow_up.situation_changed",
        object_type="appointment_settings",
        object_id=key,
        summary={"situation": key, "on": payload.on},
    )
    return await _one_situation(session, principal, key)


@router.put(
    "/situations/booked",
    response_model=s.SituationOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Switch what a booking sends before its time, in the booking settings",
)
async def switch_booked(
    payload: s.BookingSituationIn, session: Session, request: Request, principal: Owner
) -> s.SituationOut:
    return await _switch_bookings("booked", payload, session, request, principal)


@router.put(
    "/situations/after",
    response_model=s.SituationOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Switch what follows a booking's time, in the booking settings",
)
async def switch_after(
    payload: s.BookingSituationIn, session: Session, request: Request, principal: Owner
) -> s.SituationOut:
    return await _switch_bookings("after", payload, session, request, principal)


@router.put(
    "/situations/{key}",
    response_model=s.SituationOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Switch one of the situations that are Follow-ups, or set its choices",
)
async def change_situation(
    key: Literal["new", "asked", "missed", "deciding"],
    payload: s.SituationIn,
    session: Session,
    request: Request,
    principal: Writer,
) -> s.SituationOut:
    await situations.change_follow_up(
        session,
        key,
        situations.Change(
            on=payload.on,
            tries=payload.tries,
            retry_minutes=payload.retry_minutes,
            wait_minutes=payload.wait_minutes,
            messages=None
            if payload.messages is None
            else [(one.after_days, one.template_id, one.values) for one in payload.messages],
        ),
        tenant_id=_tenant(principal),
        user_id=principal.client_user_id,
    )
    await _audit(
        session,
        request,
        principal,
        "follow_up.situation_changed",
        object_type="follow_up",
        object_id=key,
        summary={
            "situation": key,
            "on": payload.on,
            "changed": sorted(payload.model_fields_set - {"on"}),
        },
    )
    return await _one_situation(session, principal, key)


# --- one Follow-up --------------------------------------------------------------------------------


@router.get(
    "/{follow_up_id}/try",
    response_model=s.FollowUpTryOut,
    openapi_extra=permission_meta("leads:read"),
    summary="What this Follow-up would do to one person: dates and words. Sends nothing",
)
async def try_follow_up(
    follow_up_id: UUID, lead_id: UUID, session: Session, principal: Reader
) -> s.FollowUpTryOut:
    found = await plan.try_it(
        session,
        tenant_id=_tenant(principal),
        follow_up_id=follow_up_id,
        lead_id=lead_id,
        now=datetime.now(UTC),
    )
    names = await service.names(session)
    return s.FollowUpTryOut(
        lead_id=lead_id,
        name=found.row.name,
        starts_not=found.starts_not,
        steps=[
            s.TryStepOut(
                step_id=one.step.id,
                kind=one.step.kind,
                at=one.at,
                by=one.by,
                why_not=one.why_not,
                moved=one.moved,
                tries=list(one.tries),
                after_step=None if one.after is None else one.after.step_id,
                after_exit=None if one.after is None else one.after.exit,
                message=names.templates.get(one.step.template_id)
                if isinstance(one.step, d.WhatsAppStep)
                else None,
                words=found.words.get(one.step.id),
                line=d.summary(one.step, names),
            )
            for one in found.moments
        ],
    )


@router.get(
    "/{follow_up_id}/now",
    response_model=s.FollowUpNowOut,
    openapi_extra=permission_meta("leads:read"),
    summary="How many are at each step now, and how those who left it lately did",
)
async def follow_up_now(follow_up_id: UUID, session: Session, _: Reader) -> s.FollowUpNowOut:
    found = await service.standing_now(session, follow_up_id)
    return s.FollowUpNowOut(
        in_it=sum(found.here.values()),
        here=[s.StepPeopleOut(step_id=step, people=n) for step, n in sorted(found.here.items())],
        ended=s.FollowUpEndedOut(**{how: found.ended.get(how, 0) for how in HOWS}),
        days=service.RESULT_DAYS,
    )


__all__ = ["router"]
