"""Every call mistake of every agent, and who is repairing it (D-1156).

A CASE is one mistake of one agent that its calls on the engine in use showed. It has one state,
worked out here from the same rows and the same rules the repair loop works by
(`speech_heal.standing`), so the operator's page, the one healer item a mistake may have, and what
the loop does next never disagree. `agent_state` is the same answer for the owner's page.

A person is asked about a mistake, never about a call or an agent: one item per kind, when
- an agent's tries are used up and the rule put in on trial after them came back, or
- several agents make it, which is a fault of the platform's own rules. No client is changed for
  that by itself: the item proposes the rule that worked, with what the replays measured.

Both end the same way: the person accepts the proposed rule, or dismisses the item, and then the
healer begins again if callers hear the mistake after that.
"""

from __future__ import annotations

import json
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents import mistake_fixes, speech_heal
from apps.api.agents.live_apply import queue_live_apply
from apps.api.agents.mistake_states import live_handles
from apps.api.agents.repair_map import ready_rules
from apps.api.agents.speech_heal import PLAYBOOK, FleetHeal, PlatformRule, Rule, Tally
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import enter_tenant
from apps.api.engine.hosted_platform import runs_our_call_rules
from apps.api.healer.playbooks import in_shadow, may_run

#: Where the repair of a case stands:
#: - `script`: Pip is rewriting the script line that causes it, or just has.
#: - `testing`: the next rule is being proved on a replay.
#: - `unseen`: the replay could not make it happen again; the next calls decide.
#: - `waiting`: the campaign or line whose calls showed it has ended, so nothing can be replayed;
#:   the next call that shows it begins the repair.
#: - `watching`: a proved rule is in, and its calls are being counted.
#: - `fixed`: a rule of the healer's held, or enough calls went by without it.
#: - `pip_off`: Pip is not on for the account, and a repair is proved on a model.
#: - `person`: the tries are used up, or only the opening causes it.
#: - `off`: repairs are switched off in the console.
CaseState = Literal[
    "script", "testing", "unseen", "waiting", "watching", "fixed", "pip_off", "person", "off"
]
#: What a person is shown together: the healer is at work on these.
AT_WORK: Final[frozenset[CaseState]] = frozenset(
    {"script", "testing", "unseen", "waiting", "watching"}
)

#: Tries and script fixes read for the cases; each scan returns one row per try in the window.
ROWS_READ: Final = 2000
#: Rules in force read to find one by its id: every client's.
IN_FORCE_READ: Final = 100_000


def repairs_on() -> bool:
    """Whether the healer may repair an agent's rules now: its switches, its dry run, an engine
    that runs our rules, and money to prove one with."""
    settings = get_settings()
    return (
        runs_our_call_rules(settings.engine)
        and may_run(PLAYBOOK)
        and not in_shadow(PLAYBOOK)
        and settings.speech_heal_client_daily_inr > 0
        and settings.speech_heal_platform_daily_inr > 0
    )


@dataclass(frozen=True, slots=True)
class CaseCall:
    call_id: UUID
    at: datetime
    turn_idx: int


@dataclass(frozen=True, slots=True)
class Case:
    kind: str
    tenant_id: UUID
    client_slug: str
    agent_id: UUID
    agent_name: str
    state: CaseState
    #: Newest first.
    calls: tuple[CaseCall, ...]
    #: What was tried since a person last decided about it, newest first.
    tries: tuple[FleetHeal, ...]
    #: Only the opening or a notice causes it, which no repair changes.
    only_opening: bool = False
    #: The rules a person took out of this agent, which are not proposed for it again.
    taken_out: frozenset[str] = frozenset()

    @property
    def last_at(self) -> datetime:
        return self.calls[0].at


def healer_state(standing: speech_heal.Standing, *, pip_on: bool) -> CaseState:
    """The state of a mistake no script repair holds, from where its tries stand."""
    if standing == "held":
        return "fixed"
    if standing == "spent":
        return "person"
    if standing == "watching" or standing == "unseen" or standing == "waiting":
        return standing
    if not repairs_on():
        return "off"
    return "testing" if pip_on else "pip_off"


async def _consents(session: AsyncSession, tenant_ids: Iterable[UUID]) -> dict[UUID, bool]:
    """Whether Pip is on for each client. One short tenant session each, because the consent
    is the client's row and no scan of it exists."""
    from apps.api.copilot.consent import account_content_may_reach_models
    from apps.api.db.session import tenant_session

    found: dict[UUID, bool] = {}
    for tenant_id in sorted(set(tenant_ids), key=str):
        async with tenant_session(tenant_id) as own:
            found[tenant_id] = await account_content_may_reach_models(own, tenant_id=tenant_id)
    return found


async def read_cases(session: AsyncSession, *, now: datetime | None = None) -> list[Case]:
    """Every case of the window, the ones a person has first, then the most heard. Called from an
    `admin_session()`: the scans enter each client under its own tenant id."""
    from apps.api.agents.call_mistakes import LESSONS, WINDOW_DAYS

    now = now or datetime.now(UTC)
    since = now - timedelta(days=WINDOW_DAYS)
    settings = get_settings()
    rows = (
        await session.execute(
            text(
                "SELECT s.scanned_tenant_id, o.slug, s.agent_id, s.call_id, s.call_started_at, "
                "s.seq, s.kinds, s.turn_idxs FROM checked_call_scan(:since, :handles, true) s "
                "JOIN organizations o ON o.id = s.scanned_tenant_id ORDER BY s.call_started_at DESC"
            ),
            {"since": since, "handles": live_handles()},
        )
    ).all()
    total: dict[UUID, int] = defaultdict(int)
    newest_seq: dict[tuple[UUID, str], int] = {}
    calls: dict[tuple[UUID, str, UUID, str], list[CaseCall]] = defaultdict(list)
    for tenant_id, slug, agent_id, call_id, at, seq, kinds, turns in rows:
        total[tenant_id] = max(total[tenant_id], int(seq))
        for kind, turn in zip(kinds, turns, strict=True):
            if kind not in LESSONS:
                continue
            newest_seq.setdefault((agent_id, kind), int(seq))
            calls[tenant_id, str(slug), agent_id, kind].append(CaseCall(call_id, at, int(turn)))
    if not calls:
        return []
    heals: dict[UUID, list[FleetHeal]] = defaultdict(list)
    every = await speech_heal.fleet_heals(session, since=since, limit=ROWS_READ, decisions=True)
    for heal in sorted(every, key=lambda h: (h.applied_at, str(h.id)), reverse=True):
        heals[heal.agent_id].append(heal)
    fixes: dict[tuple[UUID, str], mistake_fixes.FleetFix] = {}
    for fix in await mistake_fixes.fleet_fixes(session, since=since, limit=ROWS_READ):
        kept = fixes.get((fix.agent_id, fix.kind))
        if kept is None or fix.created_at > kept.created_at:
            fixes[fix.agent_id, fix.kind] = fix
    names = await _agent_names(session, [(t, a) for t, _s, a, _k in calls])
    shared = await speech_heal.platform_rules(session)
    pip_on = await _consents(session, [t for t, _s, _a, _k in calls])
    found: list[Case] = []
    for (tenant_id, slug, agent_id, kind), seen in calls.items():
        name = names.get(agent_id)
        if name is None:
            continue
        own = heals.get(agent_id, [])
        decided = speech_heal.decided_at(own, kind, shared)
        case = Case(
            kind=kind,
            tenant_id=tenant_id,
            client_slug=slug,
            agent_id=agent_id,
            agent_name=name,
            state="testing",
            calls=tuple(seen),
            tries=tuple(speech_heal.counted(own, kind, since=decided)),
            taken_out=frozenset(h.rule for h in speech_heal.taken_out(own, kind) if h.rule),
        )
        standing = speech_heal.standing(
            kind,
            own,
            last_seen=case.last_at,
            max_tries=settings.speech_heal_max_tries,
            since=decided,
        )
        case = replace(case, state=healer_state(standing, pip_on=pip_on[tenant_id]))
        found.append(
            _with_script(
                case,
                fixes.get((agent_id, kind)),
                gone=total[tenant_id] - newest_seq[agent_id, kind]
                >= settings.call_mistake_enough_calls,
            )
        )
    return sorted(
        found,
        key=lambda c: (
            c.state != "person",
            c.state == "fixed",
            -len(c.calls),
            c.kind,
            str(c.agent_id),
        ),
    )


def _with_script(case: Case, fix: mistake_fixes.FleetFix | None, *, gone: bool) -> Case:
    if gone:
        return replace(case, state="fixed")
    if fix is None or case.state in ("watching", "fixed"):
        return case
    if fix.with_team:
        return replace(case, state="person", only_opening=fix.ended_because == "no_script_cause")
    if fix.state in ("fixing", "proposed"):
        return replace(case, state="script")
    if fix.state in ("live", "fixed") and fix.live_at is not None and case.last_at <= fix.live_at:
        return replace(case, state="script")
    return case


async def _agent_names(
    session: AsyncSession, agents: Iterable[tuple[UUID, UUID]]
) -> dict[UUID, str]:
    """The live agents' names; one archived or deleted is left out, because it takes no calls."""
    from apps.api.db.session import tenant_session

    by_tenant: dict[UUID, set[UUID]] = defaultdict(set)
    for tenant_id, agent_id in agents:
        by_tenant[tenant_id].add(agent_id)
    names: dict[UUID, str] = {}
    for tenant_id, ids in by_tenant.items():
        async with tenant_session(tenant_id) as own:
            rows = await own.execute(
                text(
                    "SELECT id, name FROM agents WHERE id = ANY(CAST(:ids AS uuid[])) "
                    "AND deleted_at IS NULL AND status <> 'archived'"
                ),
                {"ids": [str(i) for i in ids]},
            )
            names.update({i: str(n or "") for i, n in rows})
    return names


# --- what a person is asked ------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Counts:
    """Replies that made the mistake, of those replayed."""

    made: int = 0
    replies: int = 0

    def plus(self, raw: Mapping[str, Any]) -> Counts:
        return Counts(
            self.made + int(raw.get("made") or 0), self.replies + int(raw.get("replies") or 0)
        )

    @property
    def share(self) -> float:
        return self.made / self.replies if self.replies else 1.0


def measured(heals: Iterable[FleetHeal]) -> tuple[Counts, Counts]:
    """What replays of these tries showed, before and after, added up."""
    before, after = Counts(), Counts()
    for heal in heals:
        proof = heal.proof or {}
        before, after = before.plus(proof.get("before") or {}), after.plus(proof.get("after") or {})
    return before, after


@dataclass(frozen=True, slots=True)
class Proposal:
    """The rule a person is asked to accept."""

    #: `everyone`: into every client's agents. `agents`: into the agents that need a person.
    scope: Literal["everyone", "agents"]
    #: None where each agent's best try names its own words, which stay on its account.
    rule: str | None
    rule_key: str
    #: It won its replays. False: the best of what was tried, or the first rule we have where no
    #: replay could be made.
    proven: bool
    before: Counts
    after: Counts


@dataclass(frozen=True, slots=True)
class Ask:
    """One mistake a person has to decide about."""

    kind: str
    #: The agents whose tries are used up; for `everyone`, every agent that makes the mistake.
    cases: tuple[Case, ...]
    everyone: bool
    proposal: Proposal | None


def _won_by_rule(cases: Sequence[Case], heals: Sequence[FleetHeal]) -> Proposal | None:
    """The ready rule that won its replays on the most agents, where several agents make the
    mistake. Only a rule shipped with the product may go to every client: one built from an agent's
    own words, or written by the model from its call, could carry a client's details."""
    agents = {c.agent_id for c in cases}
    if len(agents) < get_settings().speech_heal_platform_agents:
        return None
    kind = cases[0].kind
    won: dict[str, list[FleetHeal]] = defaultdict(list)
    for heal in heals:
        if (
            kind in heal.kinds
            and heal.source == "ready"
            and heal.rule
            and heal.state in speech_heal.IN_FORCE
            and heal.agent_id in agents
        ):
            won[heal.rule].append(heal)
    if not won:
        return None
    rule, tries = max(won.items(), key=lambda item: (len(item[1]), item[0]))
    before, after = measured(tries)
    return Proposal("everyone", rule, tries[0].rule_key or "", True, before, after)


def _not_offered(case: Case) -> frozenset[str]:
    """The rules a person is not offered for a case: taken out before, or tried and no better."""
    no_better = {h.rule for h in case.tries if h.rule and _replayed(h) and not _helped(h)}
    return case.taken_out | speech_heal.failed_rules(case.tries) | no_better


def _replayed(heal: FleetHeal) -> bool:
    return measured([heal])[1].replies > 0


def _helped(heal: FleetHeal) -> bool:
    before, after = measured([heal])
    return after.share < before.share


def best_try(case: Case) -> FleetHeal | None:
    """The try of a case that left the mistake least often on its replay, less the rules callers
    heard it after and the ones whose replay showed the mistake as often with them: a person is
    not offered one that already failed. The second is read from the replay itself, because a rule
    built from the agent's own words comes here without its text."""
    failed = _not_offered(case)
    tried = [h for h in case.tries if _replayed(h) and h.rule not in failed and _helped(h)]
    if not tried:
        return None
    return min(tried, key=lambda h: measured([h])[1].share)


def _for_agents(cases: Sequence[Case]) -> Proposal | None:
    kind = cases[0].kind
    best = [h for h in map(best_try, cases) if h is not None]
    if best:
        before, after = measured(best)
        rules = {h.rule for h in best}
        return Proposal(
            "agents",
            best[0].rule if len(rules) == 1 else None,
            best[0].rule_key or "",
            False,
            before,
            after,
        )
    first = _first_ready(kind, {rule for case in cases for rule in _not_offered(case)})
    if first is None:
        return None
    return Proposal("agents", first.text, first.key, False, Counts(), Counts())


def _first_ready(kind: str, not_offered: Collection[str]) -> Rule | None:
    """The first rule we have against `kind`, less the ones not to offer."""
    return next(
        (
            Rule(rule, "ready", f"ready:{n}")
            for n, rule in enumerate(ready_rules(kind), 1)
            if rule not in not_offered
        ),
        None,
    )


def asks(
    cases: Sequence[Case], heals: Sequence[FleetHeal], shared: Mapping[str, PlatformRule]
) -> list[Ask]:
    """What a person is asked now, one per mistake: the ones several agents make first."""
    by_kind: dict[str, list[Case]] = defaultdict(list)
    for case in cases:
        by_kind[case.kind].append(case)
    found: list[Ask] = []
    for kind, all_cases in by_kind.items():
        open_cases = [c for c in all_cases if c.state != "off"]
        # One only the opening causes is on the healer's page already, with its script to open.
        stuck = [c for c in open_cases if c.state == "person" and not c.only_opening]
        everyone = _won_by_rule(all_cases, heals) if kind not in shared and open_cases else None
        if everyone is not None:
            found.append(Ask(kind, tuple(all_cases), True, everyone))
        elif stuck:
            found.append(Ask(kind, tuple(stuck), False, _for_agents(stuck)))
    return sorted(
        found, key=lambda a: (not a.everyone, -sum(len(c.calls) for c in a.cases), a.kind)
    )


async def read_asks(
    session: AsyncSession, *, now: datetime | None = None
) -> tuple[list[Case], list[Ask]]:
    from apps.api.agents.call_mistakes import WINDOW_DAYS

    cases = await read_cases(session, now=now)
    since = (now or datetime.now(UTC)) - timedelta(days=WINDOW_DAYS)
    heals = await speech_heal.fleet_heals(session, since=since, limit=ROWS_READ)
    return cases, asks(cases, heals, await speech_heal.platform_rules(session))


# --- what a person decides -------------------------------------------------------------------


def _nothing_to_decide() -> ProblemError:
    return ProblemError.conflict(
        "mistake_repair_changed",
        "What was proposed for this mistake has changed since you opened the page.",
        remediation="Read it again, then decide.",
    )


def ask_for(found: Sequence[Ask], kind: str) -> Ask:
    ask = next((a for a in found if a.kind == kind), None)
    if ask is None:
        raise _nothing_to_decide()
    return ask


def check_unchanged(ask: Ask, *, scope: str, rule_key: str) -> Proposal:
    """The proposal of `ask`, refused when it is not the one the person read."""
    proposal = ask.proposal
    if proposal is None or (proposal.scope, proposal.rule_key) != (scope, rule_key):
        raise _nothing_to_decide()
    return proposal


async def accept_for_every_agent(
    session: AsyncSession, *, kind: str, proposal: Proposal, admin_id: UUID
) -> None:
    """Put a rule into every client's agents, and republish them all. The rule is one shipped with
    the product (`_won_by_rule`)."""
    assert proposal.rule is not None
    proof = {
        "before": {"made": proposal.before.made, "replies": proposal.before.replies},
        "after": {"made": proposal.after.made, "replies": proposal.after.replies},
    }
    added = (
        await session.execute(
            text(
                "INSERT INTO platform_call_rules (id, kind, rule, proof, accepted_by) "
                "VALUES (:id, :k, :r, CAST(:p AS jsonb), :by) "
                "ON CONFLICT (kind) WHERE retired_at IS NULL DO NOTHING RETURNING id"
            ),
            {
                "id": uuid7(),
                "k": kind,
                "r": proposal.rule,
                "p": json.dumps(proof),
                "by": admin_id,
            },
        )
    ).scalar_one_or_none()
    if added is None:
        raise _nothing_to_decide()
    await queue_live_apply(
        session, scope="platform", reason=speech_heal.LIVE_APPLY_REASON, requested_by=admin_id
    )


@dataclass(frozen=True, slots=True)
class SharedRule:
    kind: str
    rule: str
    accepted_at: datetime
    accepted_by: str | None


async def shared_rules(session: AsyncSession) -> list[SharedRule]:
    """The rules every client's agents carry, newest first, and who accepted each."""
    rows = await session.execute(
        text(
            "SELECT r.kind, r.rule, r.accepted_at, a.name FROM platform_call_rules r "
            "LEFT JOIN admin_users a ON a.id = r.accepted_by WHERE r.retired_at IS NULL "
            "ORDER BY r.accepted_at DESC"
        )
    )
    return [SharedRule(str(k), str(r), at, by) for k, r, at, by in rows]


async def find_rule(session: AsyncSession, heal_id: UUID) -> FleetHeal:
    """One try by its id, whichever client's. Called from an `admin_session()`."""
    since = datetime.now(UTC)
    heals = await speech_heal.fleet_heals(session, since=since, limit=IN_FORCE_READ)
    found = next((h for h in heals if h.id == heal_id and h.engine is not None), None)
    if found is None:
        raise _not_in_force()
    return found


def _not_in_force() -> ProblemError:
    return ProblemError.conflict(
        "agent_rule_not_in_force",
        "This rule is not on the agent's calls any more.",
        remediation="Read the list again.",
    )


async def take_back_from_agent(session: AsyncSession, rule: FleetHeal) -> None:
    """Take one rule out of one agent and republish it, in the client's own session. The healer
    does not offer it this rule again (`speech_heal.taken_out`)."""
    heals = await speech_heal.heals_of(session, rule.agent_id, since=datetime.now(UTC))
    held = next((h for h in speech_heal.rules_in_force(heals) if h.id == rule.id), None)
    if held is None or not await speech_heal.take_out(
        session, held, state="retired", because="by_person"
    ):
        raise _not_in_force()
    await speech_heal.republish(session, tenant_id=rule.tenant_id, agent_id=rule.agent_id)


async def take_back_from_every_agent(session: AsyncSession, *, kind: str, admin_id: UUID) -> None:
    """Take a rule every agent carries out again, and republish them all."""
    gone = (
        await session.execute(
            text(
                "UPDATE platform_call_rules SET retired_at = now(), retired_by = :by "
                "WHERE kind = :k AND retired_at IS NULL RETURNING id"
            ),
            {"k": kind, "by": admin_id},
        )
    ).scalar_one_or_none()
    if gone is None:
        raise ProblemError.not_found("Rule")
    await queue_live_apply(
        session, scope="platform", reason=speech_heal.LIVE_APPLY_REASON, requested_by=admin_id
    )


async def _rule_for(
    session: AsyncSession, case: Case
) -> tuple[Rule, Mapping[str, Any] | None] | None:
    """The best rule of a stuck case, and its proof: the one that left the mistake least often, or
    the first we have where none could be replayed."""
    best = best_try(case)
    if best is not None:
        stored = (
            await session.execute(
                text("SELECT block, proof FROM agent_speech_heals WHERE id = :id"), {"id": best.id}
            )
        ).one()
        return Rule(str(stored[0]), "team", f"team:{best.rule_key}"), stored[1]
    first = _first_ready(case.kind, _not_offered(case))
    return None if first is None else (Rule(first.text, "team", f"team:{first.key}"), None)


async def _room(session: AsyncSession, case: Case, rule: Rule) -> list[speech_heal.Heal]:
    """The rules that make way for `rule` in the case's agent. Raises `ValueError` for none."""
    heals = await speech_heal.heals_of(
        session, case.agent_id, since=datetime.now(UTC) - timedelta(days=1)
    )
    shared = [r.text for r in (await speech_heal.platform_rules(session)).values()]
    return speech_heal.room_for(
        rule.text, heals, shared, get_settings().speech_heal_block_max_chars
    )


def _no_room(names: Sequence[str]) -> ProblemError:
    return ProblemError.conflict(
        "mistake_repair_no_room",
        f"Nothing was changed. The rules of {', '.join(names)} are full, and all of them are "
        "still being watched.",
        remediation="Try again in a few days, take a rule out under Rules tried, or raise the "
        "longest an agent's rules may be.",
    )


async def accept_for_agents(session: AsyncSession, cases: Sequence[Case]) -> dict[UUID, bool]:
    """Put each case's best rule into its agent, every agent or none, in one transaction of the
    caller's `untenanted_session`, which it turns to each client in turn. Whether each went in,
    by agent: False where a rule against the mistake is in already. Refused, naming every agent
    without room, before any is changed."""
    full: list[str] = []
    for case in cases:
        await enter_tenant(session, case.tenant_id)
        chosen = await _rule_for(session, case)
        if chosen is None:
            continue
        try:
            await _room(session, case, chosen[0])
        except ValueError:
            full.append(f"{case.agent_name or 'an agent'} ({case.client_slug})")
    if full:
        raise _no_room(full)
    went_in: dict[UUID, bool] = {}
    for case in cases:
        await enter_tenant(session, case.tenant_id)
        went_in[case.agent_id] = await accept_for_agent(session, case)
    return went_in


async def accept_for_agent(session: AsyncSession, case: Case) -> bool:
    """Put the best rule of a stuck case into its agent, in the client's own session. It is watched
    as any other, and its proof says what it did on the replay."""
    chosen = await _rule_for(session, case)
    if chosen is None:
        return False
    rule, proof = chosen
    try:
        making_room = await _room(session, case, rule)
    except ValueError:
        raise _no_room([case.agent_name or "this agent"]) from None
    heal_id = await speech_heal.put_in(
        session,
        tenant_id=case.tenant_id,
        agent_id=case.agent_id,
        kind=case.kind,
        rule=rule,
        engine=get_settings().engine,
        baseline=Tally(calls=len(case.calls), kinds={case.kind: len(case.calls)}),
        proof=proof,
        making_room=making_room,
    )
    return heal_id is not None


# --- the owner's page --------------------------------------------------------------------------


async def asked_questions(
    session: AsyncSession, calls: Mapping[str, Sequence[tuple[UUID, int]]]
) -> dict[str, str]:
    """Of these mistakes, each with the calls and lines that showed it, the ones whose caller asked
    something that is still an open question of the owner's, and that question's key
    (`teach/questions`): any line of the caller's turn, because the transcript splits one at a
    breath (`insights.service.ask_what_was_guessed`)."""
    found: dict[str, str] = {}
    for kind, seen in calls.items():
        if not seen:
            continue
        row = (
            await session.execute(
                text(
                    "SELECT g.topic_key "
                    "FROM unnest(CAST(:calls AS uuid[]), CAST(:turns AS integer[])) "
                    "AS m(call_id, turn_idx) JOIN knowledge_gap_occurrences o "
                    "ON o.call_id = m.call_id JOIN knowledge_gaps g ON g.agent_id = o.agent_id "
                    "AND g.topic_key = o.topic_key AND g.status = 'open' "
                    "JOIN LATERAL (SELECT max(t.idx) AS idx FROM transcript_turns t "
                    "WHERE t.call_id = m.call_id AND t.speaker = 'caller' AND t.idx < m.turn_idx) "
                    "said ON true "
                    "WHERE o.question_redacted IN (SELECT btrim(t.text_redacted) "
                    "FROM transcript_turns t WHERE t.call_id = m.call_id AND t.speaker = 'caller' "
                    "AND t.idx <= said.idx AND t.idx > COALESCE((SELECT max(a.idx) "
                    "FROM transcript_turns a WHERE a.call_id = m.call_id AND a.speaker = 'agent' "
                    "AND a.idx < said.idx), -1)) ORDER BY g.call_count DESC, g.topic_key LIMIT 1"
                ),
                {"calls": [str(c) for c, _ in seen], "turns": [i for _, i in seen]},
            )
        ).first()
        if row is not None:
            found[kind] = str(row[0])
    return found


__all__ = [
    "AT_WORK",
    "Ask",
    "Case",
    "CaseCall",
    "CaseState",
    "Counts",
    "Proposal",
    "accept_for_agent",
    "accept_for_agents",
    "accept_for_every_agent",
    "ask_for",
    "asked_questions",
    "asks",
    "best_try",
    "check_unchanged",
    "find_rule",
    "healer_state",
    "measured",
    "read_asks",
    "read_cases",
    "repairs_on",
    "shared_rules",
    "take_back_from_agent",
    "take_back_from_every_agent",
]
