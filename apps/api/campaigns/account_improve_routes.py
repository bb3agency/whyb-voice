"""The account-wide Improve page: what waits for the owner (`campaigns/improve_needs.py`), what Pip
repaired and putting it back (`campaigns/improve_fixes.py`), everything the page says beside them
(`campaigns/account_improve.py`), and the weekly summaries (`campaigns/weekly_summary.py`).
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.call_mistakes import LESSONS
from apps.api.agents.mistake_titles import TITLES
from apps.api.agents.script_proposals import LineOp
from apps.api.campaigns import account_improve as acct
from apps.api.campaigns import diagnose, improve_fixes, improve_needs, weekly_summary
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import Permission, permission_meta, role_has
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session

router = APIRouter(prefix="/v1/improve", tags=["improve"])
Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Dispatcher = Annotated[Principal, Depends(requires("leads:dispatch"))]

HolderKind = Literal["campaign", "inbound_line"]


class _Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NumberWeekOut(_Out):
    #: The Monday the IST week began.
    week_start: date
    placed: int
    answered: int


class NumberHealthOut(_Out):
    #: The account's own calling number.
    e164: str
    weeks: list[NumberWeekOut]
    recent_placed: int
    recent_answered: int
    baseline_placed: int
    baseline_answered: int
    #: Enough calls in both stretches to compare them.
    judged: bool
    #: The last week's rate clearly fell against its own four weeks before: carriers may be
    #: labelling the number as spam.
    dropped: bool


class NumbersOut(_Out):
    numbers: list[NumberHealthOut]
    min_recent_placed: int
    min_baseline_placed: int


class HolderRowOut(_Out):
    kind: HolderKind
    id: UUID
    name: str
    #: Every share of the page is said as the count it is made of, next to what it is out of.
    placed: int
    picked_up: int
    answered: int
    goals: int
    hung_up_early: int
    #: Calls read step by step, and of them the ones that ended with steps still to come.
    judged: int
    stopped_early: int
    #: Enough answered calls to be compared with the others.
    measured: bool
    #: Null when the reader's role may not see money.
    spend_inr: Decimal | None
    cost_per_goal_inr: Decimal | None


class DifferenceOut(_Out):
    kind: acct.DifferenceKind
    best: str
    others: str
    #: What "Use its opening line" asks Pip to write; null for a setting the owner changes on the
    #: campaign itself.
    instruction: str | None


class CompareOut(_Out):
    holders: list[HolderRowOut]
    #: Null until two or more holders have `min_answered` answered calls and one's goal rate
    #: stands out (`best_state`).
    best_id: UUID | None
    #: `too_few` (fewer than two measured), `too_close` (measured, none clearly ahead) or
    #: `named`.
    best_state: acct.BestState
    differences: list[DifferenceOut]
    min_answered: int
    early_seconds: int
    total_spend_inr: Decimal | None
    total_goals: int
    total_cost_per_goal_inr: Decimal | None


class MistakeAgentOut(_Out):
    id: UUID
    name: str


class OpenMistakeOut(_Out):
    kind: str
    label: str
    #: Real calls that showed it and that no repair has been made for since.
    calls: int
    #: Campaigns and lines it showed on.
    holders: int
    agents: list[MistakeAgentOut]
    turn: acct.Turn


class MistakesOut(_Out):
    #: Whether any call was read for mistakes in the window: without one, none found says nothing.
    checked: bool
    items: list[OpenMistakeOut]


class ContactsOut(_Out):
    on_lists: int
    on_dnc: int
    unreachable: int
    called_too_often: int
    too_often_days: int


class CountOut(_Out):
    shown: int
    of: int


class FixOut(_Out):
    """One mistake Pip repaired, however many writes and places it took."""

    kind: str
    title: str
    label: str
    state: improve_fixes.FixState
    #: Calls that showed it, out of the calls that could have.
    before: CountOut
    #: The same, of the calls that ran on the repaired script or rule.
    since: CountOut
    at: datetime
    #: `back`: whose turn it is now.
    turn: acct.Turn | None


class ChangeOut(_Out):
    """Something Pip changed with no mistake behind it, once per place."""

    kind: improve_fixes.ChangeKind
    holder_kind: HolderKind
    holder_id: UUID
    holder_name: str
    at: datetime
    detail: str | None


class AccountImproveOut(_Out):
    window_days: int
    numbers: NumbersOut
    compare: CompareOut
    mistakes: MistakesOut
    contacts: ContactsOut
    fixes: list[FixOut]
    changes: list[ChangeOut]


def _holder(h: acct.HolderFigures) -> HolderRowOut:
    return HolderRowOut(
        kind=h.kind,
        id=h.id,
        name=h.name,
        placed=h.placed,
        picked_up=h.picked_up,
        answered=h.answered,
        goals=h.goals,
        hung_up_early=h.early,
        judged=h.judged,
        stopped_early=h.dropped,
        measured=h.goal_rate is not None,
        spend_inr=h.spend_inr,
        cost_per_goal_inr=h.cost_per_goal_inr,
    )


def _number(n: acct.NumberHealth) -> NumberHealthOut:
    return NumberHealthOut(
        e164=n.e164,
        weeks=[
            NumberWeekOut(week_start=w.week_start, placed=w.placed, answered=w.answered)
            for w in n.weeks
        ],
        recent_placed=n.recent_placed,
        recent_answered=n.recent_answered,
        baseline_placed=n.baseline_placed,
        baseline_answered=n.baseline_answered,
        judged=n.recent_rate is not None and n.baseline_rate is not None,
        dropped=n.dropped,
    )


def _fix(fix: improve_fixes.FixedMistake, turn: acct.Turn | None) -> FixOut:
    return FixOut(
        kind=fix.kind,
        title=fix.title,
        label=fix.label,
        state=fix.state,
        before=CountOut(shown=fix.before.shown, of=fix.before.of),
        since=CountOut(shown=fix.since.shown, of=fix.since.of),
        at=fix.at,
        turn=turn,
    )


def _back_turn(
    fix: improve_fixes.FixedMistake, mistakes: Sequence[acct.AccountMistake]
) -> acct.Turn | None:
    """Whose turn a mistake heard again since its repair is; None for one that was not."""
    if fix.state != "back":
        return None
    return acct.turn_of_kind(mistakes, fix.kind, {r.agent_id for r in fix.repairs})


async def account_improve(session: AsyncSession, *, include_spend: bool) -> AccountImproveOut:
    now = datetime.now(UTC)
    numbers = await acct.number_health(session, now=now)
    comparison = await acct.compare_holders(session, include_spend=include_spend, now=now)
    mistakes = await acct.account_mistakes(session, now=now)
    fixed = await improve_fixes.fixed_mistakes(session, now=now)
    repairs = [r for f in fixed for r in f.repairs]
    changes = await improve_fixes.other_changes(
        session, repairs, since=acct.window_start(now), until=now
    )
    contacts = await acct.contact_health(session, now=now)
    turns = {f.kind: _back_turn(f, mistakes) for f in fixed}
    # One that came back and that only the owner can settle is a card of theirs, not a repair.
    shown = [f for f in fixed if turns[f.kind] != "owner"]
    back = {f.kind for f in shown if f.state == "back"}
    return AccountImproveOut(
        window_days=acct.WINDOW_DAYS,
        numbers=NumbersOut(
            numbers=[_number(n) for n in numbers],
            min_recent_placed=acct.MIN_RECENT_PLACED,
            min_baseline_placed=acct.MIN_BASELINE_PLACED,
        ),
        compare=CompareOut(
            holders=[_holder(h) for h in comparison.holders],
            best_id=comparison.best.id if comparison.best else None,
            best_state=comparison.verdict.state,
            differences=[
                DifferenceOut(kind=d.kind, best=d.best, others=d.others, instruction=d.instruction)
                for d in comparison.differences
            ],
            min_answered=diagnose.MIN_ANSWERED_CALLS,
            early_seconds=diagnose.EARLY_HANG_UP_S,
            total_spend_inr=comparison.total_spend_inr,
            total_goals=comparison.total_goals,
            total_cost_per_goal_inr=comparison.total_cost_per_goal_inr,
        ),
        mistakes=MistakesOut(
            checked=await acct.calls_were_checked(session, now=now),
            items=[
                OpenMistakeOut(
                    kind=m.kind,
                    label=m.label,
                    calls=m.calls,
                    holders=m.holders,
                    agents=[MistakeAgentOut(id=a.id, name=a.name) for a in m.agents],
                    turn=m.turn,
                )
                for m in await acct.open_mistakes(session, mistakes, repairs, now=now)
                if m.kind not in back
            ],
        ),
        contacts=ContactsOut(
            on_lists=contacts.on_lists,
            on_dnc=contacts.on_dnc,
            unreachable=contacts.unreachable,
            called_too_often=contacts.called_too_often,
            too_often_days=contacts.too_often_days,
        ),
        fixes=[_fix(f, turns[f.kind]) for f in shown],
        changes=[
            ChangeOut(
                kind=c.kind,
                holder_kind=c.holder_kind,
                holder_id=c.holder_id,
                holder_name=c.holder_name,
                at=c.at,
                detail=c.detail,
            )
            for c in changes
        ],
    )


@router.get(
    "",
    response_model=AccountImproveOut,
    openapi_extra=permission_meta("leads:read"),
    summary="What Pip fixed, what works best and what was checked, across every campaign and line",
    description=(
        "Each mistake Pip repaired with the calls that showed it before and since, what else it "
        "changed, the mistakes still being worked on, the campaigns and lines compared, the calls "
        "picked up per calling number, and contact list health. Spend and cost per goal are null "
        "for a role without `billing:read`."
    ),
)
async def get_account_improve(session: Session, principal: Reader) -> AccountImproveOut:
    return await account_improve(session, include_spend=_may(principal)("billing:read"))


def _may(principal: Principal) -> improve_needs.May:
    role = principal.role
    return lambda permission: role is not None and role_has(role, permission)


# --- what waits for the owner ----------------------------------------------------------------


class NeedQuestionOut(_Out):
    #: The question's key on Knowledge, where the same answer box stands.
    key: str
    question: str


class NeedHolderOut(_Out):
    kind: HolderKind
    id: UUID
    name: str


class NeedNumberOut(_Out):
    e164: str
    recent_answered: int
    recent_placed: int
    baseline_answered: int
    baseline_placed: int


class NeedOut(_Out):
    """One thing that waits for the owner; only what its `kind` has is not null."""

    kind: improve_needs.CardKind
    people: int
    #: Somebody is waiting already, or it is late.
    now: bool
    #: `ready`: the newest of them by first name, and the business's own name for their stage.
    names: list[str]
    stage: str | None
    #: `callbacks`: when the next one is due.
    next_at: datetime | None
    question: NeedQuestionOut | None
    #: `draft`, `pip_off`: the mistake it is about, in the owner's words.
    mistake: str | None
    mistakes: int
    holder: NeedHolderOut | None
    number: NeedNumberOut | None


class NeedsYouOut(_Out):
    #: Every one of them, the most pressing first: its length is the count on the Improve tab.
    cards: list[NeedOut]
    #: How many the page shows before "more" (`improve_needs_you_shown`).
    shown: int


def _need(card: improve_needs.Card) -> NeedOut:
    n = card.number
    return NeedOut(
        kind=card.kind,
        people=card.people,
        now=card.now,
        names=list(card.names),
        stage=card.stage,
        next_at=card.next_at,
        question=(
            None
            if card.question is None
            else NeedQuestionOut(key=card.question.key, question=card.question.question)
        ),
        mistake=None if card.mistake is None else LESSONS[card.mistake].label,
        mistakes=card.mistakes,
        holder=(
            None
            if card.holder is None
            else NeedHolderOut(
                kind=card.holder.kind, id=card.holder.id, name=card.holder_name or ""
            )
        ),
        number=(
            None
            if n is None
            else NeedNumberOut(
                e164=n.e164,
                recent_answered=n.recent_answered,
                recent_placed=n.recent_placed,
                baseline_answered=n.baseline_answered,
                baseline_placed=n.baseline_placed,
            )
        ),
    )


@router.get(
    "/needs-you",
    response_model=NeedsYouOut,
    openapi_extra=permission_meta("leads:read"),
    summary="What waits for the owner, each with one thing to do",
    description=(
        "People ready and waiting, call-backs due, a question callers asked that nobody has "
        "answered, a mistake only the owner can settle, and a calling number fewer people pick "
        "up, each only while it is true now and only when the reader's role may act on it."
    ),
)
async def get_needs_you(session: Session, principal: Reader) -> NeedsYouOut:
    assert principal.tenant_id is not None
    cards = await improve_needs.needs_you(
        session, tenant_id=principal.tenant_id, may=_may(principal)
    )
    return NeedsYouOut(
        cards=[_need(c) for c in cards], shown=get_settings().improve_needs_you_shown
    )


# --- one of Pip's fixes, opened and put back ---------------------------------------------------


class FixLineOut(_Out):
    #: Where the line is: "Step 2 · Sign in".
    where: str
    op: LineOp
    before: str | None
    after: str | None


class FixPutBackOut(_Out):
    #: What the put-back sends, so that a later change refuses it instead of being lost.
    expects: UUID
    #: The other fixes that go back with this one, because they changed the same lines.
    also: list[str]


class FixPlaceOut(_Out):
    kind: improve_fixes.PlaceKind
    id: UUID
    name: str
    at: datetime
    #: The lines changed for this mistake. Empty when older versions are gone.
    lines: list[FixLineOut]
    #: The rule the agent follows since, for a fix that changed no script.
    rule: str | None
    #: Null when it cannot be put back on its own.
    put_back: FixPutBackOut | None
    #: Whether this reader may.
    may_put_back: bool


class FixCallOut(_Out):
    id: UUID
    at: datetime
    name: str | None
    #: It ran on the repaired script or rule and showed the mistake all the same.
    since_fix: bool


class FixDetailOut(_Out):
    fix: FixOut
    places: list[FixPlaceOut]
    #: The calls that showed it, newest first.
    calls: list[FixCallOut]


#: What each place's own put-back asks for (`workspace_routes`, `inbound/routes`, and the agent's
#: mistakes).
_PUTS_BACK: dict[improve_fixes.PlaceKind, Permission] = {
    "campaign": "leads:dispatch",
    "inbound_line": "org:manage",
    "agent": "org:manage",
}


async def _detail(session: AsyncSession, kind: str, principal: Principal) -> FixDetailOut:
    if kind not in LESSONS:
        raise ProblemError.not_found("Fix")
    found = await improve_fixes.fix_detail(session, kind)
    turn: acct.Turn | None = None
    if found.fix.state == "back":
        turn = _back_turn(found.fix, await acct.account_mistakes(session, kinds=[kind]))
    may = _may(principal)
    return FixDetailOut(
        fix=_fix(found.fix, turn),
        places=[
            FixPlaceOut(
                kind=p.repair.place,
                id=p.repair.place_id,
                name=p.repair.name,
                at=p.repair.at,
                lines=[
                    FixLineOut(where=c.label, op=c.op, before=c.before, after=c.after)
                    for c in p.lines
                ],
                rule=p.repair.rule,
                put_back=(
                    None
                    if p.put_back is None or p.put_back.expects is None
                    else FixPutBackOut(
                        expects=p.put_back.expects, also=[TITLES[k] for k in p.put_back.also]
                    )
                ),
                may_put_back=may(_PUTS_BACK[p.repair.place]),
            )
            for p in found.places
        ],
        calls=[
            FixCallOut(id=c.id, at=c.at, name=c.name, since_fix=c.since_repair) for c in found.calls
        ],
    )


@router.get(
    "/fixes/{kind}",
    response_model=FixDetailOut,
    openapi_extra=permission_meta("leads:read"),
    summary="One mistake Pip repaired: where, what changed there, and the calls that showed it",
)
async def get_fix(kind: str, session: Session, principal: Reader) -> FixDetailOut:
    return await _detail(session, kind, principal)


class PutBackIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    place: improve_fixes.PlaceKind
    place_id: UUID
    #: `put_back.expects` as the page read it.
    expects: UUID


class PutBackDoneOut(_Out):
    place: improve_fixes.PlaceKind
    place_id: UUID


@router.post(
    "/fixes/{kind}/put-back",
    response_model=PutBackDoneOut,
    responses={409: {"description": "It changed since, or cannot be put back on its own"}},
    openapi_extra=permission_meta("leads:dispatch"),
    summary="Put back what one of Pip's fixes changed in one place, and nothing else",
    description=(
        "Only the lines changed for this mistake go back; every later change to the script stays. "
        "For a fix that gave the agent a rule, the rule is taken out. An Inbound line's script and "
        "an agent's rule need `org:manage`."
    ),
)
async def put_fix_back(
    kind: str, payload: PutBackIn, request: Request, principal: Dispatcher
) -> PutBackDoneOut:
    if kind not in LESSONS:
        raise ProblemError.not_found("Fix")
    if not _may(principal)(_PUTS_BACK[payload.place]):
        raise ProblemError.forbidden("Only the account's owner can put this back.")
    assert principal.tenant_id is not None
    async with tenant_session(principal.tenant_id) as session:
        repair = await improve_fixes.put_back(
            session,
            tenant_id=principal.tenant_id,
            kind=kind,
            place=payload.place,
            place_id=payload.place_id,
            expects=payload.expects,
            by=principal.user_id,
        )
        await write_audit(
            session,
            action="improve.fix_put_back",
            actor=principal,
            tenant_id=principal.tenant_id,
            object_type=repair.place,
            object_id=str(repair.place_id),
            ip=client_request_ip(request),
            summary={"mistake": kind},
        )
    return PutBackDoneOut(place=repair.place, place_id=repair.place_id)


class WeekFiguresOut(_Out):
    """The counts a paragraph was written from (`weekly_summary.WeekFigures`); a field a
    row stored before it existed reads as null, and a stored key this model no longer names
    is dropped where the row is read (`_week_figures`), so the model itself still forbids
    unknown fields."""

    calls: int | None = None
    answered: int | None = None
    answer_rate: float | None = None
    #: The whole percentage the paragraph quotes, and the outgoing calls it is out of.
    answer_rate_pct: int | None = None
    outgoing_placed: int | None = None
    drop_off_step: str | None = None
    goals: int | None = None
    fixes: int | None = None
    cut_short: int | None = None
    best_name: str | None = None
    best_goal_rate: float | None = None


class WeeklySummaryOut(_Out):
    id: UUID
    week_start: date
    #: Pip's paragraph, written from `figures` alone, never from a call's words. Named for
    #: what it is rather than `summary`, which in this API means a call's own summary.
    paragraph: str
    figures: WeekFiguresOut
    created_at: datetime
    #: It is about the week that closed last. An older one is a past week, whatever stands first.
    last_week: bool


def _week_figures(stored: dict[str, object]) -> WeekFiguresOut:
    """A stored row's figures, with only the keys the model names."""
    return WeekFiguresOut.model_validate(
        {k: v for k, v in stored.items() if k in WeekFiguresOut.model_fields}
    )


@router.get(
    "/weekly-summaries",
    response_model=list[WeeklySummaryOut],
    openapi_extra=permission_meta("leads:read"),
    summary="Pip's weekly summaries of the account, newest week first",
)
async def list_weekly_summaries(
    session: Session,
    _: Reader,
    limit: int = Query(default=1, ge=1, le=weekly_summary.MAX_LISTED),
) -> list[WeeklySummaryOut]:
    closed = weekly_summary.closed_week(datetime.now(UTC))[0]
    return [
        WeeklySummaryOut(
            id=s.id,
            week_start=s.week_start,
            paragraph=s.summary,
            figures=_week_figures(s.figures),
            created_at=s.created_at,
            last_week=s.week_start == closed,
        )
        for s in await weekly_summary.list_summaries(session, limit=limit)
    ]


__all__ = ["account_improve", "router"]
