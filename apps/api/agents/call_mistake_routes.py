"""Mistakes on real calls (D-949): the owner's list per agent, and the operator's board.

    GET  /v1/agents/{agent_id}/call-mistakes     what this agent got wrong on real calls
    POST /v1/agents/{agent_id}/call-mistakes/{kind}/undo   put back the script from before
                                                 our fix of that mistake (D-985)
    GET  /v1/ops/call-mistakes                   every kind across every client
    POST /v1/ops/call-mistakes/{kind}/fixed      a note of what was changed; moves no state
    GET  /v1/ops/call-mistakes/fixes             script fixes, one row per agent and kind (D-985)
    GET  /v1/ops/call-mistakes/speech-heals      every rule tried against a mistake (D-1156)
    GET  /v1/ops/call-mistakes/repairs           the healer's results, and what a person decides
    GET  /v1/ops/call-mistakes/waiting           only what waits for a person, for the bell
    POST /v1/ops/call-mistakes/{kind}/repair/accept    put the proposed rule in
    POST /v1/ops/call-mistakes/{kind}/repair/dismiss   leave it; begin again if it is heard again
    POST /v1/ops/call-mistakes/{kind}/repair/take-back take a rule every agent carries out again
    POST /v1/ops/call-mistakes/speech-heals/{heal_id}/take-back take one rule out of one agent

The words a caller said never leave the database here: a mistake is a kind, a count, a time
and a call id (hard rule 6). The reasoning is in `agents/call_mistakes.py`, and the board's
states are worked out in `agents/mistake_board.py`.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Any, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Request
from pydantic import Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.config import EngineName

from apps.api.agents import (
    call_mistakes,
    mistake_board,
    mistake_fixes,
    mistake_states,
    mistakes_waiting,
    repair_cases,
    speech_heal,
)
from apps.api.agents.models import (
    MistakeFixFoundBy,
    SpeechHealEnding,
    SpeechHealSource,
    SpeechHealState,
)
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import admin_db, db, global_db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings
from apps.api.core.stepup import StepUpGate
from apps.api.db.session import enter_tenant, tenant_session, untenanted_session
from apps.api.healer import incidents, ledger

router = APIRouter(tags=["agents"])
ops_router = APIRouter(prefix="/v1/ops/call-mistakes", tags=["ops"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
GlobalSession = Annotated[AsyncSession, Depends(global_db, scope="function")]
#: The tenant-directory session: `call_mistake_scan` enters each client in turn.
AdminSession = Annotated[AsyncSession, Depends(admin_db, scope="function")]
AgentReader = Annotated[Principal, Depends(requires("agents:read"))]
Operator = Annotated[Principal, Depends(requires("ops:manage", realm="admin"))]

FixState = Literal["fixing", "live", "fixed", "rolled_back", "needs_person", "proposed"]
ScriptWriter = Annotated[Principal, Depends(requires("org:manage"))]

#: How far back the operator's list of script fixes looks, and how many it shows.
FLEET_FIXES_DAYS: Final = call_mistakes.WINDOW_DAYS
FLEET_FIXES_MAX: Final = 200


class FixHolderOut(Strict):
    """Where a fix's draft waits: an Inbound line or a campaign, by id and name."""

    kind: Literal["inbound_line", "campaign"]
    id: UUID
    name: str


class AgentMistakeOut(Strict):
    kind: str
    label: str
    #: What a good telecaller does instead, in one line.
    instead: str
    calls: int
    calls_since_fix: int
    #: The last call that showed it; null when none did (`found_in_script`).
    last_seen_at: datetime | None
    last_call_id: UUID | None
    #: When the repair the state is about went in: the script fix (D-985) or the rule in the
    #: agent's call rules (D-1156); null where none did.
    fixed_at: datetime | None
    #: Who has it now, in the words of `call_mistakes.AgentState`. Never "nobody".
    state: call_mistakes.AgentState
    #: Checked calls since the fix went in, or since it was last seen, that did not show it.
    clean_calls: int
    #: The owner may undo the script fix: it is live or held and the script is still it.
    can_undo: bool
    #: No call showed it: the script check found its cause in the live script and it was
    #: fixed before any call (D-989).
    found_in_script: bool
    #: The Inbound line or campaign the fix's draft was written on (D-1005).
    fix_holder: FixHolderOut | None
    #: That draft still waits there for the owner to keep or discard.
    fix_waiting: bool


class AgentMistakesOut(Strict):
    items: list[AgentMistakeOut]
    window_days: int
    #: How many the list shows before "Show all" (`call_mistakes_shown`).
    shown: int


class MistakeExampleOut(Strict):
    """A call that showed the mistake, to open as its client."""

    call_id: UUID
    client_slug: str
    started_at: datetime
    #: The line of the transcript it showed on, from 0; null for an earlier call.
    turn_idx: int | None


class PlatformMistakeOut(Strict):
    kind: str
    label: str
    #: What a good telecaller does instead, in one line.
    instead: str
    #: Worked out from the calls on the engine in use, never from a note:
    #: `reaching` (callers hear it), `back` (the same, after it was gone), `stopped` (the call
    #: loop stops it before it is spoken), `quiet` (enough calls since did not show it),
    #: `no_calls` (seen before; too few calls on this engine to judge), `never_seen`.
    state: mistake_board.BoardState
    #: Calls on the engine in use that showed it, per 100 checked calls, and the clients.
    calls: int
    per_100_calls: float | None
    accounts: int
    #: Times the call loop stopped it before the caller heard it.
    stopped: int
    #: Checked calls since it was last heard.
    clean_calls: int
    last_seen_at: datetime | None
    example: MistakeExampleOut | None
    #: Calls of another engine, or older than the window, that showed it: history.
    earlier_calls: int
    earlier_example: MistakeExampleOut | None
    #: Where its repair begins: `script` (Pip rewrites the line that causes it) or `agent` (the
    #: healer proves a rule on a replay and puts it into the agent's call rules).
    fixed_in: mistake_board.FixedIn
    #: How many agents' cases of it stand in each state (`repair_cases.CaseState`).
    cases: dict[repair_cases.CaseState, int]
    drafts: int
    drafts_waiting: int
    agent_rules: int
    agent_rules_out: int
    agent_rules_refused: int
    #: When its open healer item was opened; null with none open.
    item_opened_at: datetime | None
    #: Where in the platform prompt its rule is; empty where no rule is known yet.
    rule: str
    #: The last change an operator noted. It decides nothing.
    note: str | None
    noted_at: datetime | None
    noted_by: str | None


class PlatformMistakesOut(Strict):
    items: list[PlatformMistakeOut]
    window_days: int
    #: The engine in use, whose calls are the ones judged.
    engine: EngineName
    engine_label: str
    #: Its checked calls in the window, and the first of them.
    checked_calls: int
    first_call_at: datetime | None
    #: The last checked call on any engine.
    last_call_at: datetime | None
    #: Checked calls without a mistake before it counts as gone (`call_mistake_enough_calls`).
    enough_calls: int


class MistakeFixIn(Strict):
    note: str = Field(min_length=1, max_length=call_mistakes.NOTE_MAX_CHARS)


class MistakeFixOut(Strict):
    kind: str
    fixed_at: datetime


@router.get(
    "/v1/agents/{agent_id}/call-mistakes",
    response_model=AgentMistakesOut,
    openapi_extra=permission_meta("agents:read"),
    summary="What this agent got wrong on real calls, and whether it is fixed",
)
async def list_agent_mistakes(agent_id: UUID, session: Session, _: AgentReader) -> AgentMistakesOut:
    exists = (
        await session.execute(
            text("SELECT 1 FROM agents WHERE id = :a AND deleted_at IS NULL"), {"a": agent_id}
        )
    ).first()
    if exists is None:
        raise ProblemError.not_found("Agent")
    found = await call_mistakes.agent_mistakes(session, agent_id)
    return AgentMistakesOut(
        items=[
            AgentMistakeOut(
                kind=m.kind,
                label=m.label,
                instead=m.instead,
                calls=m.calls,
                calls_since_fix=m.calls_since_fix,
                last_seen_at=m.last_seen_at,
                last_call_id=m.last_call_id,
                fixed_at=m.fixed_at,
                state=m.state,
                clean_calls=m.clean_calls,
                can_undo=m.can_undo,
                found_in_script=m.found_in_script,
                fix_holder=None
                if m.fix_holder is None
                else FixHolderOut(
                    kind=m.fix_holder.kind, id=m.fix_holder.id, name=m.fix_holder_name or ""
                ),
                fix_waiting=m.fix_waiting,
            )
            for m in found
        ],
        window_days=call_mistakes.WINDOW_DAYS,
        shown=get_settings().call_mistakes_shown,
    )


class MistakeUndoOut(Strict):
    kind: str
    #: The new version, a copy of the script from before the fix, now live.
    version: int


@router.post(
    "/v1/agents/{agent_id}/call-mistakes/{kind}/undo",
    response_model=MistakeUndoOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Put back the script from before our fix of this mistake",
)
async def undo_mistake_fix(
    agent_id: UUID, kind: str, session: Session, request: Request, principal: ScriptWriter
) -> MistakeUndoOut:
    """The owner's Undo (D-985): the script from before the fix becomes a new live version
    (`prompts.rollback_prompt`, copy-forward) and the healer does not make that fix again.
    Refused once the script changed after the fix, which putting back would throw away.
    Audited with version numbers only, in this request's transaction."""
    assert principal.tenant_id is not None
    tenant_id = principal.tenant_id
    fix, version = await mistake_fixes.undo_by_owner(
        session,
        tenant_id=tenant_id,
        agent_id=agent_id,
        kind=kind,
        by=principal.client_user_id,
    )
    await ledger.record(
        session,
        playbook=mistake_fixes.PLAYBOOK,
        step="undo",
        outcome="ok",
        incident_id=fix.incident_id,
        tenant_id=tenant_id,
        agent_id=agent_id,
        detail=f"owner put back version {fix.version_before} as version {version}",
        actor_type="admin" if principal.is_admin else "user",
        actor_id=principal.user_id,
    )
    await write_audit(
        session,
        action="agent.mistake_fix_undone",
        actor=principal,
        tenant_id=tenant_id,
        object_type="agent",
        object_id=str(agent_id),
        ip=client_request_ip(request),
        summary={
            "kind": kind,
            "from_version": fix.version_after,
            "to_version": fix.version_before,
            "version": version,
        },
    )
    return MistakeUndoOut(kind=kind, version=version)


class FleetFixOut(Strict):
    id: UUID
    client_slug: str
    agent_id: UUID
    agent_name: str
    kind: str
    label: str
    state: FixState
    #: Why it stopped short of `fixed`: `came_back`, `worse`, `owner`, `no_script_cause`,
    #: `waited_too_long`, `attempts_spent`, `script_changed`, `agent_gone`, `no_job`.
    ended_because: str | None
    attempts: int
    version_before: int | None
    version_after: int | None
    live_at: datetime | None
    settled_at: datetime | None
    created_at: datetime
    #: `call` (a real call showed it) or `script_check` (found in the live script before
    #: any call, D-989).
    found_by: MistakeFixFoundBy
    #: Fixes opened for this agent and kind in the window, this one included, and the first.
    times: int
    first_opened_at: datetime
    #: A call on the engine in use showed the kind on this agent. False is history: nothing
    #: says callers hear it now.
    still_heard: bool
    #: It waits for our team: handed over, with its healer item still open.
    with_team: bool


class FleetFixesOut(Strict):
    items: list[FleetFixOut]
    window_days: int


@ops_router.get(
    "/fixes",
    response_model=FleetFixesOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Every agent's script fixes of mistakes on real calls (D-985)",
)
async def list_fleet_fixes(
    session: AdminSession,
    _: Operator,
    limit: int = Query(100, ge=1, le=FLEET_FIXES_MAX, description="How many to return."),
) -> FleetFixesOut:
    """A read, so no step-up: ids, kinds, versions and times only. One row per agent and kind:
    a fix opened again is the same work, so its newest try speaks for it."""
    found = await mistake_fixes.fleet_fixes(
        session,
        since=datetime.now(UTC) - timedelta(days=FLEET_FIXES_DAYS),
        limit=mistake_board.FIXES_READ,
    )
    tries: dict[tuple[UUID, str], list[mistake_fixes.FleetFix]] = {}
    for fix in found:
        tries.setdefault((fix.agent_id, fix.kind), []).append(fix)
    live = await mistake_board.live_agent_kinds(session)
    return FleetFixesOut(
        items=[
            FleetFixOut(
                id=f.id,
                client_slug=f.client_slug,
                agent_id=f.agent_id,
                agent_name=f.agent_name,
                kind=f.kind,
                label=call_mistakes.LESSONS[f.kind].label
                if f.kind in call_mistakes.LESSONS
                else f.kind,
                state=f.state,
                ended_because=f.ended_because,
                attempts=f.attempts,
                version_before=f.version_before,
                version_after=f.version_after,
                live_at=f.live_at,
                settled_at=f.settled_at,
                created_at=f.created_at,
                found_by=f.found_by,
                times=len(tries[f.agent_id, f.kind]),
                first_opened_at=min(t.created_at for t in tries[f.agent_id, f.kind]),
                still_heard=(f.agent_id, f.kind) in live,
                with_team=f.with_team,
            )
            for f in [group[0] for group in tries.values()][:limit]
        ],
        window_days=FLEET_FIXES_DAYS,
    )


class ReplayCountsOut(Strict):
    """Of `replies` replayed, how many made the mistake."""

    made: int
    replies: int


def _replayed(counts: repair_cases.Counts) -> ReplayCountsOut | None:
    return ReplayCountsOut(made=counts.made, replies=counts.replies) if counts.replies else None


class FleetSpeechHealOut(Strict):
    """One try at one mistake of one agent (D-1156): the rule, what its replay showed and what
    came of it."""

    id: UUID
    client_slug: str
    agent_id: UUID
    agent_name: str
    kinds: list[str]
    #: The owner's words for each kind, in `kinds` order.
    labels: list[str]
    #: `watching`, `fixed`, `rolled_back` (calls showed it did not help), `unproven` (its replay
    #: did, so no caller heard it) or `retired` (taken out for a reason that says nothing of it).
    state: SpeechHealState
    ended_because: SpeechHealEnding | None
    #: The rule; null where it names the agent's own words, which stay on its account, and on a
    #: try that never came to a rule.
    rule: str | None
    source: SpeechHealSource | None
    #: The replay with the rules as they were, and with this one.
    replay_before: ReplayCountsOut | None
    replay_after: ReplayCountsOut | None
    block_chars: int
    #: Calls the verdict was read on; while it is still watched, the calls so far.
    calls_watched: int
    #: Calls the verdict needs (`speech_heal_watch_calls`).
    calls_needed: int
    applied_at: datetime
    settled_at: datetime | None


class FleetSpeechHealsOut(Strict):
    items: list[FleetSpeechHealOut]
    window_days: int


async def _calls_so_far(
    session: AsyncSession, watched: list[speech_heal.FleetHeal]
) -> dict[UUID, int]:
    """The agent's checked calls since each watched rule went in: at most one rule is watched
    per agent, so this is one short read per agent being watched."""
    if not watched:
        return {}
    tenants = {
        str(slug): tenant_id
        for tenant_id, slug in await session.execute(
            text("SELECT id, slug FROM organizations WHERE slug = ANY(:s)"),
            {"s": [h.client_slug for h in watched]},
        )
    }
    out: dict[UUID, int] = {}
    for heal in watched:
        async with tenant_session(tenants[heal.client_slug]) as own:
            calls = await mistake_states.agent_calls(own, heal.agent_id, since=heal.applied_at)
        out[heal.id] = calls.total
    return out


@ops_router.get(
    "/speech-heals",
    response_model=FleetSpeechHealsOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Every agent's speech-habit fixes in its call rules (D-1089)",
)
async def list_fleet_speech_heals(
    session: AdminSession,
    _: Operator,
    limit: int = Query(100, ge=1, le=FLEET_FIXES_MAX, description="How many to return."),
) -> FleetSpeechHealsOut:
    """A read, so no step-up: rules of ours, kinds, states and counts, never an agent's words."""
    found = await speech_heal.fleet_heals(
        session, since=datetime.now(UTC) - timedelta(days=FLEET_FIXES_DAYS), limit=limit
    )
    so_far = await _calls_so_far(session, [h for h in found if h.state == "watching"])
    return FleetSpeechHealsOut(
        items=[
            FleetSpeechHealOut(
                id=h.id,
                client_slug=h.client_slug,
                agent_id=h.agent_id,
                agent_name=h.agent_name,
                kinds=list(h.kinds),
                labels=[
                    call_mistakes.LESSONS[k].label if k in call_mistakes.LESSONS else k
                    for k in h.kinds
                ],
                state=h.state,
                ended_because=h.ended_because,
                rule=None if h.rule_key == "none" else h.rule,
                source=h.source,
                replay_before=_replayed(repair_cases.measured([h])[0]),
                replay_after=_replayed(repair_cases.measured([h])[1]),
                block_chars=h.block_chars,
                calls_watched=so_far.get(h.id, h.calls_watched),
                calls_needed=get_settings().speech_heal_watch_calls,
                applied_at=h.applied_at,
                settled_at=h.settled_at,
            )
            for h in found
        ],
        window_days=FLEET_FIXES_DAYS,
    )


def _board_row_out(
    row: mistake_board.BoardRow, checked_calls: int, cases: dict[repair_cases.CaseState, int]
) -> PlatformMistakeOut:
    lesson = call_mistakes.LESSONS[row.kind]
    newest = row.examples[0] if row.examples else None
    return PlatformMistakeOut(
        kind=row.kind,
        label=lesson.label,
        instead=lesson.instead,
        state=row.state,
        calls=row.calls,
        per_100_calls=round(100 * row.calls / checked_calls, 1) if checked_calls else None,
        accounts=row.accounts,
        stopped=row.stopped,
        clean_calls=row.clean_calls,
        last_seen_at=row.last_seen_at,
        example=None
        if newest is None
        else MistakeExampleOut(
            call_id=newest.call_id,
            client_slug=newest.client_slug,
            started_at=newest.started_at,
            turn_idx=newest.turn_idx,
        ),
        earlier_calls=row.earlier.calls if row.earlier else 0,
        earlier_example=None
        if row.earlier is None
        else MistakeExampleOut(
            call_id=row.earlier.call_id,
            client_slug=row.earlier.client_slug,
            started_at=row.earlier.last_seen_at,
            turn_idx=None,
        ),
        fixed_in=mistake_board.fixed_in(row.kind),
        drafts=row.tried.drafts,
        drafts_waiting=row.tried.drafts_waiting,
        agent_rules=row.tried.agent_rules,
        agent_rules_out=row.tried.agent_rules_out,
        agent_rules_refused=row.tried.agent_rules_refused,
        cases=cases,
        item_opened_at=row.item_opened_at,
        rule=lesson.rule,
        note=row.note,
        noted_at=row.noted_at,
        noted_by=row.noted_by,
    )


@ops_router.get(
    "",
    response_model=PlatformMistakesOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Mistakes agents made on real calls, across every client (D-949)",
)
async def list_platform_mistakes(session: AdminSession, _: Operator) -> PlatformMistakesOut:
    """A read, so no step-up: it writes nothing and shows counts, never words."""
    # Local: the engine switch reads the agents' modules, a cycle at import.
    from apps.api.ops.engine_switch import ENGINE_LABELS

    board = await mistake_board.read_board(session)
    settings = get_settings()
    standing: dict[str, Counter[repair_cases.CaseState]] = defaultdict(Counter)
    for case in await repair_cases.read_cases(session):
        standing[case.kind][case.state] += 1
    return PlatformMistakesOut(
        items=[
            _board_row_out(row, board.checked_calls, dict(standing[row.kind])) for row in board.rows
        ],
        window_days=call_mistakes.WINDOW_DAYS,
        engine=settings.engine,
        engine_label=ENGINE_LABELS.get(settings.engine, settings.engine),
        checked_calls=board.checked_calls,
        first_call_at=board.first_call_at,
        last_call_at=board.last_call_at,
        enough_calls=settings.call_mistake_enough_calls,
    )


class RepairTryOut(Strict):
    """One thing the healer tried, and what came of it."""

    state: SpeechHealState
    ended_because: SpeechHealEnding | None
    rule: str | None
    source: SpeechHealSource | None
    replay_before: ReplayCountsOut | None
    replay_after: ReplayCountsOut | None
    #: Calls it was watched on.
    calls_watched: int
    at: datetime


class RepairCaseOut(Strict):
    """One agent that makes the mistake."""

    client_slug: str
    agent_id: UUID
    agent_name: str
    state: repair_cases.CaseState
    calls: int
    #: Its newest calls that showed it.
    examples: list[MistakeExampleOut]
    tries: list[RepairTryOut]


class RepairProposalOut(Strict):
    #: `everyone`: every client's agents get the rule. `agents`: the agents listed do.
    scope: Literal["everyone", "agents"]
    #: Null where each agent's best try names its own words.
    rule: str | None
    rule_key: str
    #: It clearly won its replays. False: the best of what was tried.
    proven: bool
    replay_before: ReplayCountsOut | None
    replay_after: ReplayCountsOut | None


class RepairAskOut(Strict):
    """One mistake a person decides about."""

    kind: str
    label: str
    instead: str
    #: Where in the platform prompt its rule is.
    platform_rule: str
    #: Several agents make it, so its cause is our own rules.
    everyone: bool
    cases: list[RepairCaseOut]
    proposal: RepairProposalOut | None


class RepairTotalsOut(Strict):
    """Every mistake of every agent in the window, by who has it."""

    found: int
    #: Gone by the healer's work or on its own.
    fixed: int
    proving: int
    waiting: int
    #: Waits for the client's owner to turn Pip on.
    pip_off: int


class SharedRuleOut(Strict):
    """A rule every client's agents carry, because a person accepted it."""

    kind: str
    label: str
    rule: str
    accepted_at: datetime
    accepted_by: str | None


class RepairsOut(Strict):
    #: The healer may repair agents' rules now (its switches, engine and daily budget).
    on: bool
    window_days: int
    totals: RepairTotalsOut
    asks: list[RepairAskOut]
    shared_rules: list[SharedRuleOut]
    #: What replays cost us today for every client, and the most they may.
    spent_today_inr: Decimal
    daily_limit_inr: Decimal


#: Calls and tries of one agent an item lists, newest first.
CASE_EXAMPLES: Final = 3
CASE_TRIES: Final = 10


def _case_out(case: repair_cases.Case) -> RepairCaseOut:
    return RepairCaseOut(
        client_slug=case.client_slug,
        agent_id=case.agent_id,
        agent_name=case.agent_name,
        state=case.state,
        calls=len(case.calls),
        examples=[
            MistakeExampleOut(
                call_id=c.call_id,
                client_slug=case.client_slug,
                started_at=c.at,
                turn_idx=c.turn_idx,
            )
            for c in case.calls[:CASE_EXAMPLES]
        ],
        tries=[
            RepairTryOut(
                state=h.state,
                ended_because=h.ended_because,
                rule=None if h.rule_key == "none" else h.rule,
                source=h.source,
                replay_before=_replayed(repair_cases.measured([h])[0]),
                replay_after=_replayed(repair_cases.measured([h])[1]),
                calls_watched=h.calls_watched,
                at=h.last_at,
            )
            for h in case.tries[:CASE_TRIES]
        ],
    )


def _ask_out(ask: repair_cases.Ask) -> RepairAskOut:
    lesson = call_mistakes.LESSONS[ask.kind]
    proposal = ask.proposal
    return RepairAskOut(
        kind=ask.kind,
        label=lesson.label,
        instead=lesson.instead,
        platform_rule=lesson.rule,
        everyone=ask.everyone,
        cases=[_case_out(c) for c in ask.cases],
        proposal=None
        if proposal is None
        else RepairProposalOut(
            scope=proposal.scope,
            rule=proposal.rule,
            rule_key=proposal.rule_key,
            proven=proposal.proven,
            replay_before=_replayed(proposal.before),
            replay_after=_replayed(proposal.after),
        ),
    )


@ops_router.get(
    "/repairs",
    response_model=RepairsOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="What the healer found, fixed and is proving, and what a person decides (D-1156)",
)
async def list_repairs(session: AdminSession, _: Operator) -> RepairsOut:
    """A read, so no step-up: rules of ours, counts and call ids, never an agent's words."""
    # Local: the workers' replay reads this package.
    from apps.workers.repair_replay import spent_today

    cases, asks = await repair_cases.read_asks(session)
    states = Counter(c.state for c in cases)
    async with untenanted_session() as platform:
        spent, _one = await spent_today(platform)
        shared = await repair_cases.shared_rules(platform)
    return RepairsOut(
        on=repair_cases.repairs_on(),
        window_days=call_mistakes.WINDOW_DAYS,
        totals=RepairTotalsOut(
            found=len(cases),
            fixed=states["fixed"],
            proving=sum(states[s] for s in repair_cases.AT_WORK),
            waiting=states["person"] + states["off"],
            pip_off=states["pip_off"],
        ),
        asks=[_ask_out(a) for a in asks],
        shared_rules=[
            SharedRuleOut(
                kind=rule.kind,
                label=call_mistakes.LESSONS[rule.kind].label,
                rule=rule.rule,
                accepted_at=rule.accepted_at,
                accepted_by=rule.accepted_by,
            )
            for rule in shared
            if rule.kind in call_mistakes.LESSONS
        ],
        spent_today_inr=spent,
        daily_limit_inr=get_settings().speech_heal_platform_daily_inr,
    )


class WaitingMistakeOut(Strict):
    id: UUID
    kind: str
    label: str
    where: mistakes_waiting.WaitingKind
    since: datetime
    client_name: str | None


@ops_router.get(
    "/waiting",
    response_model=list[WaitingMistakeOut],
    openapi_extra=permission_meta("ops:manage"),
    summary="The mistakes the healer could not settle, oldest first (D-1224)",
)
async def list_waiting_mistakes(session: AdminSession, _: Operator) -> list[WaitingMistakeOut]:
    """Read on every admin page, so off the healer's open items alone, never the calls."""
    return [
        WaitingMistakeOut(
            id=w.incident_id,
            kind=w.kind,
            label=w.label,
            where=w.where,
            since=w.since,
            client_name=w.client_name,
        )
        for w in await mistakes_waiting.read_waiting(session)
    ]


class RepairDecisionIn(Strict):
    """The proposal as it was read, so nobody accepts one that changed under them."""

    scope: Literal["everyone", "agents"]
    rule_key: str = Field(min_length=1, max_length=80)


class RepairDecisionOut(Strict):
    kind: str
    #: Agents the rule went into; every live agent for `everyone`, which is republished at once.
    agents: int


def repair_confirmation(kind: str) -> str:
    return f"accept_mistake_repair:{kind}"


def take_back_confirmation(kind: str) -> str:
    return f"take_back_mistake_repair:{kind}"


async def _audit_decision(
    session: AsyncSession,
    request: Request,
    principal: Principal,
    *,
    action: str,
    kind: str,
    summary: dict[str, Any],
    tenant_id: UUID | None = None,
) -> None:
    """Written on the session that makes the change, as its last statement, so neither commits
    without the other. A rule for agents is one row per client, each in that client's own."""
    await write_audit(
        session,
        action=action,
        actor=principal,
        tenant_id=tenant_id,
        object_type="call_mistake_kind",
        object_id=kind,
        ip=client_request_ip(request),
        summary={"kind": kind, **summary},
    )


async def _decided(kind: str, *, why: str) -> None:
    """Close the mistake's healer item: a person decided."""
    async with untenanted_session() as session:
        incident = await incidents.open_for(session, mistake_board.item_key(kind))
        if incident is not None:
            await incidents.close(session, incident.id, reason="by_person", why=why)


@ops_router.post(
    "/{kind}/repair/accept",
    response_model=RepairDecisionOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Put the proposed rule against a mistake into the agents it is for (D-1156)",
)
async def accept_repair(
    kind: str,
    payload: RepairDecisionIn,
    session: AdminSession,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> RepairDecisionOut:
    """A step-up: it changes what agents say on calls, every client's for `everyone`."""
    step_up.require(x_confirm_action, repair_confirmation(kind))
    assert principal.user_id is not None
    _cases, asks = await repair_cases.read_asks(session)
    ask = repair_cases.ask_for(asks, kind)
    proposal = repair_cases.check_unchanged(ask, scope=payload.scope, rule_key=payload.rule_key)
    changed = 0
    accepted = {"scope": proposal.scope, "rule": proposal.rule_key}
    action = "ops.mistake_repair_accepted"
    if proposal.scope == "everyone":
        async with untenanted_session() as platform:
            await repair_cases.accept_for_every_agent(
                platform, kind=kind, proposal=proposal, admin_id=principal.user_id
            )
            changed = len(ask.cases)
            await _audit_decision(
                platform,
                request,
                principal,
                action=action,
                kind=kind,
                summary={**accepted, "agents": changed},
            )
    else:
        # Every agent or none, each with its audit row.
        async with untenanted_session() as each:
            went_in = await repair_cases.accept_for_agents(each, ask.cases)
            for case in ask.cases:
                await enter_tenant(each, case.tenant_id)
                changed += went_in[case.agent_id]
                await _audit_decision(
                    each,
                    request,
                    principal,
                    action=action,
                    kind=kind,
                    tenant_id=case.tenant_id,
                    summary={
                        **accepted,
                        "agent_id": str(case.agent_id),
                        "agents": int(went_in[case.agent_id]),
                    },
                )
    await _decided(kind, why=f"a person accepted the proposed rule ({proposal.scope})")
    return RepairDecisionOut(kind=kind, agents=changed)


@ops_router.post(
    "/{kind}/repair/take-back",
    response_model=RepairDecisionOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Take a rule every client's agents carry out again (D-1156)",
)
async def take_back_repair(
    kind: str,
    session: GlobalSession,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> RepairDecisionOut:
    """A step-up: every client's agents are published again without it."""
    step_up.require(x_confirm_action, take_back_confirmation(kind))
    assert principal.user_id is not None
    await repair_cases.take_back_from_every_agent(session, kind=kind, admin_id=principal.user_id)
    await write_audit(
        session,
        action="ops.mistake_repair_taken_back",
        actor=principal,
        object_type="call_mistake_kind",
        object_id=kind,
        ip=client_request_ip(request),
        summary={"kind": kind},
    )
    return RepairDecisionOut(kind=kind, agents=0)


def agent_take_back_confirmation(heal_id: UUID) -> str:
    return f"take_back_agent_rule:{heal_id}"


@ops_router.post(
    "/speech-heals/{heal_id}/take-back",
    response_model=RepairDecisionOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Take one rule out of one agent (D-1156)",
)
async def take_back_agent_rule(
    heal_id: UUID,
    session: AdminSession,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> RepairDecisionOut:
    """A step-up: the agent is published again without it, and the healer does not put this rule
    back. If callers hear the mistake again it tries another."""
    step_up.require(x_confirm_action, agent_take_back_confirmation(heal_id))
    rule = await repair_cases.find_rule(session, heal_id)
    (kind,) = rule.kinds
    async with tenant_session(rule.tenant_id) as own:
        await repair_cases.take_back_from_agent(own, rule)
        await _audit_decision(
            own,
            request,
            principal,
            action="ops.mistake_repair_taken_back",
            kind=kind,
            tenant_id=rule.tenant_id,
            summary={"agent_id": str(rule.agent_id), "rule": rule.rule_key, "agents": 1},
        )
    return RepairDecisionOut(kind=kind, agents=1)


@ops_router.post(
    "/{kind}/repair/dismiss",
    response_model=RepairDecisionOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Leave a mistake as it is; the healer begins again if callers hear it again (D-1156)",
)
async def dismiss_repair(
    kind: str, session: AdminSession, request: Request, principal: Operator
) -> RepairDecisionOut:
    """No step-up: no agent changes. The tries so far are closed, so the next call that shows the
    mistake starts them afresh."""
    _cases, asks = await repair_cases.read_asks(session)
    ask = repair_cases.ask_for(asks, kind)
    engine = get_settings().engine
    for case in ask.cases:
        async with tenant_session(case.tenant_id) as own:
            await speech_heal.close_tries(
                own, tenant_id=case.tenant_id, agent_id=case.agent_id, kind=kind, engine=engine
            )
            await _audit_decision(
                own,
                request,
                principal,
                action="ops.mistake_repair_dismissed",
                kind=kind,
                tenant_id=case.tenant_id,
                summary={"agent_id": str(case.agent_id)},
            )
    await _decided(kind, why="a person dismissed it; calls after this begin it again")
    return RepairDecisionOut(kind=kind, agents=len(ask.cases))


@ops_router.post(
    "/{kind}/fixed",
    response_model=MistakeFixOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Note what was changed for a mistake; calls alone decide its state",
)
async def mark_mistake_fixed(
    kind: str,
    payload: MistakeFixIn,
    session: GlobalSession,
    request: Request,
    principal: Operator,
) -> MistakeFixOut:
    """No step-up: it changes no client's agent, no money and no state. Audited."""
    assert principal.user_id is not None
    fixed_at = await call_mistakes.note_change(
        session, kind=kind, note=payload.note, admin_id=principal.user_id
    )
    await write_audit(
        session,
        action="ops.call_mistake_fixed",
        actor=principal,
        object_type="call_mistake_kind",
        object_id=kind,
        ip=client_request_ip(request),
        summary={"kind": kind},
    )
    return MistakeFixOut(kind=kind, fixed_at=fixed_at)


__all__ = ["ops_router", "router"]
