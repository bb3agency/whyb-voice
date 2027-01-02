"""A campaign's people after its calls: read them sorted, move one, share them, write down how a
member's own call went, and have the agent call some again (D-1413).

Who may do what follows the permissions each thing already has. Reading needs `leads:read`, as the
campaign's people page does. Sharing, moving and calling again are the owner's (`leads:dispatch`),
because each decides whom the business calls. Writing a result needs `leads:write`, which staff
hold, and then only for a person on their own list. No role gains a permission.
"""

from __future__ import annotations

from dataclasses import asdict
from datetime import date, datetime
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import Field, model_validator
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns import (
    again_aim,
    call_again,
    my_calls,
    people_moves,
    sorted_people,
)
from apps.api.campaigns.sorted_people import PeopleGroup
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.rbac import holds, permission_meta
from apps.api.core.schemas import MAX_OFFSET, Strict
from apps.api.crm import handing
from apps.api.crm import service as crm_service
from apps.api.crm.models import LEAD_NOTE_MAX_CHARS

router = APIRouter(prefix="/v1/campaigns/{campaign_id}", tags=["campaigns"])
lead_router = APIRouter(prefix="/v1/leads", tags=["crm"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Writer = Annotated[Principal, Depends(requires("leads:write"))]
Dispatcher = Annotated[Principal, Depends(requires("leads:dispatch"))]

#: The people one page holds.
PAGE: Final = 50
#: The most members one press shares among.
MAX_SHARERS: Final = 50

MovedTo = Literal["interested", "undecided", "not_interested"]


class ReasonOut(Strict):
    key: str
    label: str
    count: int
    #: Whom an action on this reason alone takes.
    to_call: int


class LeftOut(Strict):
    label: str
    count: int


class SortedDaysOut(Strict):
    """The first and last day of calling them, each on the day they asked for; null for nobody."""

    first: date | None
    last: date | None
    #: How many named a day; the rest are called on the first.
    named: int


class GroupOut(Strict):
    #: The undecided count leaves out the not clear, who are its last reason.
    count: int
    reasons: list[ReasonOut]
    #: Whom an action on the whole group takes: not done, not with somebody, not on the
    #: do-not-call list, and never the not clear.
    to_call: int
    #: With somebody of the business, to be called by them.
    given: int
    #: To be called by the agent already, from the campaign's list or booked again from here.
    waiting: int
    #: On the do-not-call list, and switched off in this campaign.
    never: int
    off: int
    #: Those who already did what the campaign is for, in the business's own word.
    left_out: LeftOut | None
    days: SortedDaysOut


class SortedAgentOut(Strict):
    id: UUID
    name: str


class SortedMemberOut(Strict):
    id: UUID
    name: str
    #: How many they have to call now, from any campaign.
    doing: int
    you: bool


class ResultOut(Strict):
    key: str
    label: str
    does: Literal["done", "again", "no_reply", "stop"]


class SortedOut(Strict):
    #: Everybody on the list: the four groups and the not clear together.
    called: int
    groups: dict[PeopleGroup, GroupOut]
    agent: SortedAgentOut
    #: Who is on the account, the reader first; one means there is nobody to share with.
    team: list[SortedMemberOut]
    results: list[ResultOut]
    #: How many of these people wait on the reader's own list (`my-calls`).
    mine: int


class SaidOut(Strict):
    words: str
    at_ms: int | None


class SortedPersonOut(Strict):
    id: UUID
    lead_id: UUID | None
    name: str | None
    phone_e164: str
    why: str
    reason: str
    #: Put in this group by hand.
    moved: bool
    tries: int
    call_on: date | None
    with_id: UUID | None
    with_name: str | None
    result: str | None
    #: The mark of that result, to undo it by.
    result_id: UUID | None
    call_id: UUID | None
    called_at: datetime | None
    said: list[SaidOut]
    #: They alone may be called again or given to somebody now.
    to_call: bool


class SortedGroupOut(Strict):
    items: list[SortedPersonOut]
    total: int


class MyPersonOut(Strict):
    id: UUID
    lead_id: UUID | None
    name: str | None
    phone_e164: str
    #: Why they stand here: `asked` for today, `overdue`, `interested`, a `question` nobody
    #: answered, the `rest`, `not_reached`, whom no call reached, or `later`, on a day to come.
    place: my_calls.Place
    call_on: date | None
    call_at: datetime | None
    question: str | None
    points: list[str]
    call_id: UUID | None
    called_at: datetime | None


class MyCallsOut(Strict):
    done: int
    waiting: int
    #: Left out now: on the do-not-call list, booked since, or on a call this minute.
    left_out: int
    people: list[MyPersonOut]


class Chosen(Strict):
    """Whom an action takes: people ticked by hand, or what is left to call of a group or of one
    reason in it. The not clear are only ever ticked."""

    group: PeopleGroup | None = None
    reason: str | None = Field(default=None, max_length=80)
    contact_ids: list[UUID] | None = Field(
        default=None, min_length=1, max_length=call_again.MAX_AT_ONCE
    )

    @model_validator(mode="after")
    def _one_way(self) -> Chosen:
        if (self.group is None) == (self.contact_ids is None):
            raise ValueError("name a group or the people, not both")
        if self.reason is not None and self.group is None:
            raise ValueError("a reason belongs to a group")
        if self.reason == sorted_people.NOT_CLEAR or self.group == "not_interested":
            raise ValueError("these people can only be ticked one by one")
        return self


class AgainIn(Chosen):
    #: What the agent should do this time. Only the not reached may be called without one: nobody
    #: has spoken with them, so the campaign's own goal is the whole of it.
    aim: str | None = Field(default=None, max_length=call_again.AIM_MAX)
    when: call_again.When
    day: date | None = None


class AgainOut(Strict):
    people: int
    left_out: int
    first_day: date
    last_day: date


class ShareIn(Chosen):
    user_ids: list[UUID] = Field(min_length=1, max_length=MAX_SHARERS)


class ShareOut(Strict):
    people: int
    left_out: int
    each: dict[UUID, int]


class MoveIn(Strict):
    to: MovedTo


class MarkOut(Strict):
    mark_id: UUID


class ResultIn(Strict):
    key: str = Field(min_length=1, max_length=80)
    #: The day to call them again, in India.
    call_on: date | None = None
    note: str | None = Field(default=None, max_length=LEAD_NOTE_MAX_CHARS)


class WrittenOut(Strict):
    mark_id: UUID
    does: Literal["done", "again", "no_reply", "stop"]
    call_on: date | None


class ExampleOut(Strict):
    contact_id: UUID
    name: str | None
    said: str
    said_on: datetime | None
    opens: str


class AimIn(Strict):
    #: Each group has a suggestion of its own. Nobody spoke with the not reached, so they have none.
    group: again_aim.AimedGroup


class AimOut(Strict):
    #: `making`: ask again in a few seconds. `none`: nothing to suggest, so the box is empty.
    state: again_aim.State
    aim: str | None
    examples: list[ExampleOut]


class WithIn(Strict):
    #: The member who calls them now; null gives them back to the business.
    user_id: UUID | None


class WithOut(Strict):
    lead_id: UUID
    with_id: UUID | None


def _tenant(principal: Principal) -> UUID:
    assert principal.tenant_id is not None
    return principal.tenant_id


async def _audit(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    action: str,
    object_id: UUID,
    summary: dict[str, Any],
    *,
    object_type: str = "campaign",
) -> None:
    await write_audit(
        session,
        action=action,
        actor=principal,
        tenant_id=_tenant(principal),
        object_type=object_type,
        object_id=str(object_id),
        ip=client_request_ip(request),
        summary=summary,
    )


@router.get(
    "/sorted",
    response_model=SortedOut,
    openapi_extra=permission_meta("leads:read"),
    summary="Everybody on the campaign's list in the group their answer puts them in, and why",
)
async def sorted_overview(campaign_id: UUID, session: Session, principal: Reader) -> SortedOut:
    campaign = await sorted_people.campaign_of(session, campaign_id)
    seen = await sorted_people.overview(session, campaign, me=principal.client_user_id)
    team = await people_moves.members(session, me=principal.client_user_id)
    results = await people_moves.results_of(session, campaign_id)
    return SortedOut(
        called=seen.called,
        groups={
            name: GroupOut(
                count=group.count,
                reasons=[
                    ReasonOut(key=r.key, label=r.label, count=r.count, to_call=r.to_call)
                    for r in group.reasons
                ],
                to_call=group.to_call,
                given=group.given,
                waiting=group.waiting,
                never=group.never,
                off=group.off,
                left_out=(
                    LeftOut(label=group.left_out[0], count=group.left_out[1])
                    if group.left_out
                    else None
                ),
                days=SortedDaysOut(
                    first=group.first_day, last=group.last_day, named=group.named_a_day
                ),
            )
            for name, group in seen.groups.items()
        },
        agent=SortedAgentOut(id=campaign.agent_id, name=campaign.agent_name),
        team=[SortedMemberOut(**asdict(m)) for m in team],
        results=[ResultOut(key=r.key, label=r.label, does=r.does) for r in results],
        mine=seen.mine,
    )


@router.get(
    "/sorted/{group}",
    response_model=SortedGroupOut,
    openapi_extra=permission_meta("leads:read"),
    summary="The people of one group, or of one reason in it, with the words they were placed by",
)
async def sorted_group(
    campaign_id: UUID,
    group: PeopleGroup,
    session: Session,
    principal: Reader,
    reason: str | None = Query(None, max_length=80),
    limit: int = Query(PAGE, ge=1, le=100),
    offset: int = Query(0, ge=0, le=MAX_OFFSET),
) -> SortedGroupOut:
    campaign = await sorted_people.campaign_of(session, campaign_id)
    people, total = await sorted_people.page(
        session, campaign, group=group, reason=reason, limit=limit, offset=offset
    )
    names = {m.id: m.name for m in await people_moves.members(session, me=principal.client_user_id)}
    return SortedGroupOut(
        items=[
            SortedPersonOut(
                id=p.id,
                lead_id=p.lead_id,
                name=p.name,
                phone_e164=p.phone_e164,
                why=p.why,
                reason=p.reason,
                moved=p.moved,
                tries=p.tries,
                call_on=p.call_on,
                with_id=p.with_id,
                with_name=names.get(p.with_id) if p.with_id else None,
                result=p.result,
                result_id=p.result_id,
                call_id=p.call_id,
                called_at=p.called_at,
                said=[SaidOut(words=line.words, at_ms=line.at_ms) for line in p.said],
                to_call=p.to_call,
            )
            for p in people
        ],
        total=total,
    )


@router.get(
    "/my-calls",
    response_model=MyCallsOut,
    openapi_extra=permission_meta("leads:read"),
    summary="The reader's own people to call from this campaign, in the order to call them",
)
async def read_my_calls(
    campaign_id: UUID,
    session: Session,
    principal: Reader,
    limit: int = Query(PAGE, ge=1, le=100),
) -> MyCallsOut:
    campaign = await sorted_people.campaign_of(session, campaign_id)
    if principal.client_user_id is None:
        return MyCallsOut(done=0, waiting=0, left_out=0, people=[])
    mine = await my_calls.read(session, campaign, me=principal.client_user_id, limit=limit)
    return MyCallsOut(
        done=mine.done,
        waiting=mine.waiting,
        left_out=mine.left_out,
        people=[MyPersonOut(**asdict(p)) for p in mine.people],
    )


@router.post(
    "/sorted/aim",
    response_model=AimOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="One suggested aim for calling a group again, made anew when its calls changed",
)
async def suggested_aim(
    campaign_id: UUID, payload: AimIn, session: Session, principal: Dispatcher
) -> AimOut:
    campaign = await sorted_people.campaign_of(session, campaign_id)
    found = await again_aim.ask(
        session, tenant_id=_tenant(principal), campaign=campaign, group=payload.group
    )
    return AimOut(
        state=found.state,
        aim=found.aim,
        examples=[
            ExampleOut(
                contact_id=e.person.id,
                name=e.person.name,
                said=e.person.said[0].words,
                said_on=e.person.called_at,
                opens=e.opens,
            )
            for e in found.examples
        ],
    )


@router.post(
    "/sorted/again",
    response_model=AgainOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Have the agent call some of these people once more, with something to do this time",
)
async def call_them_again(
    campaign_id: UUID, payload: AgainIn, session: Session, request: Request, principal: Dispatcher
) -> AgainOut:
    booked = await call_again.book(
        session,
        tenant_id=_tenant(principal),
        campaign_id=campaign_id,
        group=payload.group,
        reason=payload.reason,
        contact_ids=payload.contact_ids,
        aim=payload.aim,
        when=payload.when,
        day=payload.day,
    )
    await _audit(
        session,
        request,
        principal,
        "campaign.people_called_again",
        campaign_id,
        {"people": booked.people, "left_out": booked.left_out, "when": payload.when},
    )
    return AgainOut(**asdict(booked))


@router.post(
    "/sorted/share",
    response_model=ShareOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Share these people evenly among members of the business, each of whom is told",
)
async def share_people(
    campaign_id: UUID, payload: ShareIn, session: Session, request: Request, principal: Dispatcher
) -> ShareOut:
    shared = await people_moves.share(
        session,
        tenant_id=_tenant(principal),
        campaign_id=campaign_id,
        group=payload.group,
        reason=payload.reason,
        contact_ids=payload.contact_ids,
        user_ids=payload.user_ids,
        by_user_id=principal.client_user_id,
        actor=str(principal.user_id),
    )
    await _audit(
        session,
        request,
        principal,
        "campaign.people_shared",
        campaign_id,
        {"people": shared.people, "each": {str(u): n for u, n in shared.each.items()}},
    )
    return ShareOut(**asdict(shared))


@router.post(
    "/sorted/people/{contact_id}/move",
    response_model=MarkOut,
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Put one person in another group; it stands until a newer answered call",
)
async def move_person(
    campaign_id: UUID,
    contact_id: UUID,
    payload: MoveIn,
    session: Session,
    request: Request,
    principal: Dispatcher,
) -> MarkOut:
    mark_id = await people_moves.move(
        session,
        tenant_id=_tenant(principal),
        campaign_id=campaign_id,
        contact_id=contact_id,
        to=payload.to,
        by_user_id=principal.client_user_id,
    )
    await _audit(
        session,
        request,
        principal,
        "campaign.person_moved",
        campaign_id,
        {"contact_id": str(contact_id), "to": payload.to, "mark_id": str(mark_id)},
    )
    return MarkOut(mark_id=mark_id)


@router.post(
    "/sorted/people/{contact_id}/result",
    response_model=WrittenOut,
    openapi_extra=permission_meta("leads:write"),
    summary="Write down how your own call with one person went",
)
async def write_result(
    campaign_id: UUID,
    contact_id: UUID,
    payload: ResultIn,
    session: Session,
    request: Request,
    principal: Writer,
) -> WrittenOut:
    written = await people_moves.add_result(
        session,
        tenant_id=_tenant(principal),
        campaign_id=campaign_id,
        contact_id=contact_id,
        key=payload.key,
        call_on=payload.call_on,
        note=payload.note,
        by_user_id=principal.client_user_id,
        actor=str(principal.user_id),
        anybodys=holds(principal, "leads:dispatch"),
    )
    await _audit(
        session,
        request,
        principal,
        "campaign.person_result",
        campaign_id,
        {
            "contact_id": str(contact_id),
            "result": payload.key,
            "does": written.does,
            "mark_id": str(written.mark_id),
        },
    )
    return WrittenOut(**asdict(written))


@router.post(
    "/sorted/marks/{mark_id}/undo",
    status_code=204,
    openapi_extra=permission_meta("leads:write"),
    summary="Take back a move or a result: your own, or anybody's for the owner",
)
async def undo_mark(
    campaign_id: UUID, mark_id: UUID, session: Session, request: Request, principal: Writer
) -> None:
    await people_moves.undo(
        session,
        campaign_id=campaign_id,
        mark_id=mark_id,
        by_user_id=principal.client_user_id,
        actor=str(principal.user_id),
        anybodys=holds(principal, "leads:dispatch"),
    )
    await _audit(
        session,
        request,
        principal,
        "campaign.person_mark_undone",
        campaign_id,
        {"mark_id": str(mark_id)},
    )


@lead_router.put(
    "/{lead_id}/with",
    response_model=WithOut,
    openapi_extra=permission_meta("leads:write"),
    summary="Give one person to another member to call, or back to the business",
    description=(
        "The new member is told by bell and email, the one before no longer has them, and no agent "
        "calls them while somebody has them. `assigned_to` on the person is the same fact."
    ),
)
async def reassign_person(
    lead_id: UUID, payload: WithIn, session: Session, request: Request, principal: Writer
) -> WithOut:
    before = await crm_service.get_lead(session, lead_id)
    await handing.give(
        session,
        tenant_id=_tenant(principal),
        shares={payload.user_id: [lead_id]},
        by_user_id=principal.client_user_id,
        actor=str(principal.user_id),
        href=f"/leads/{lead_id}",
    )
    await _audit(
        session,
        request,
        principal,
        "lead.reassigned",
        lead_id,
        {
            "from": None if before.assigned_to is None else str(before.assigned_to),
            "to": None if payload.user_id is None else str(payload.user_id),
        },
        object_type="lead",
    )
    return WithOut(lead_id=lead_id, with_id=payload.user_id)


__all__ = ["lead_router", "router"]
