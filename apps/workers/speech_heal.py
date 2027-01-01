"""The healer playbook `speech_habit_fix` (D-1089, D-1156): an agent's call mistakes, repaired in
its own call rules.

Two jobs:

`heal_speech_habits` (hourly cron, run as the playbook's sweep so the kill switches reach it)
lists, in one directory session, the agents with a rule in force and the agents whose calls on the
engine in use showed any mistake, and queues one `heal_agent_speech` per agent through the outbox,
keyed per agent and IST hour, so two workers on one tick queue it once and a failed one lands in
the outbox's dead letters (replayed by the `outbox_replay` playbook).

`heal_agent_speech` does one agent's work, alone (`_alone`) and one agent at a time across every
client (`background_turn`), so repairs never take more than one of the main worker's slots:

RETIRE   A block from before D-1156, written against several mistakes at once and judged on an
         engine that is gone, comes out, and every mistake in it is looked at afresh. A rule made
         on another engine than the one in use is watched again from now.
WATCH    Each rule in force is judged by itself on the calls after it went in
         (`speech_heal.verdict`). One waiting for calls holds up nothing else. A rule whose mistake
         came back comes out at once; where the agent's other mistakes rose, the newest rule does.
         One whose publish has not reached the agent's lines is not judged; one whose publish gave
         up is published again.
QUESTION Where the agent said what its facts do not hold because a caller asked, the question is
         put on the owner's unanswered questions.
REPAIR   Each mistake still heard, with no rule in force, no script repair under way and tries
         left (`speech_heal.standing`) is replayed (`workers/repair_replay`): the present rules
         first, then one rule after another until one clearly wins, which goes in, or the tries are
         spent. Nothing is paid for where the
         agent's rules are full and all still being watched, or where the line or campaign whose
         calls showed it has ended: the next call that shows it begins the repair.
TRIAL    A mistake whose tries are spent gets the best rule there is, once
         (`speech_heal.rule_on_trial`), and its next calls judge it like any other. Only when that
         fails too, or no rule helps, a person has it (`workers/call_mistake_watch`).

Every write is a CAS or behind the one-rule-per-mistake index, so a redelivery finds nothing to do.
Ids, kinds and counts are logged and ledgered, never a phrase (hard rule 6), and a step that
changed nothing is ledgered only when its outcome is not the agent's last one.

Rules reach calls only where they run on our call rules
(`engine/hosted_platform.runs_our_call_rules`); anywhere else the sweep does nothing.
"""

from __future__ import annotations

import secrets
import time
from collections import Counter
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import jittered_delay_s
from whyb_shared.calling_window import IST

from apps.api.agents import mistake_fixes, repair_cases, speech_habits, speech_heal
from apps.api.agents.call_mistakes import LESSONS, WINDOW_DAYS
from apps.api.agents.mistake_states import CheckedCalls, Sighting, agent_calls, live_handles
from apps.api.agents.models import SpeechHealEnding
from apps.api.agents.own_stack_chat import chat_engine
from apps.api.agents.repair_map import REPAIRS, RULE_MAX_CHARS, SUPERSEDED
from apps.api.agents.speech_heal import IN_FORCE, PLAYBOOK, Heal, PlatformRule, Rule, Tally
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import (
    WORKER_JOB_TIMEOUT_S,
    WORKER_MAX_TRIES,
    enqueue,
    job_id_for,
    job_try,
)
from apps.api.core.redis import get_redis, release_lease
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine.hosted_platform import runs_our_call_rules
from apps.api.healer import ledger
from apps.api.healer.playbooks import in_shadow, may_run
from apps.api.insights import service as gap_service
from apps.api.reliability.service import enqueue_outbox_once
from apps.workers import repair_replay
from apps.workers.background_turn import ask_again, background_turn
from apps.workers.fleet_walk import WalkCursor, rotating_page
from apps.workers.repair_replay import Bench, CallsGoneError, CannotReplayError, Purse

log = get_logger(__name__)

AGENT_JOB: Final = "heal_agent_speech"
#: Agents queued per sweep. An agent stays due while its calls show a mistake, so the next hour
#: starts after the last one queued (`fleet_walk.rotating_page`), or the rest would never be.
AGENTS_PER_TICK: Final = 200
SWEEP_WALK: Final = "speech_heal"
#: How long before the next try after a database error.
RETRY_AFTER_S: Final = 60
#: How long one agent's step may take: inside arq's job timeout, which would kill a try half made
#: and have the next hour pay for it again.
STEP_S: Final = WORKER_JOB_TIMEOUT_S - 30
#: Questions for the owner looked into in one step, newest calls first; the next hour goes on.
QUESTIONS_PER_STEP: Final = 200
#: How long one agent's step may hold the agent: past arq's job timeout, so a killed one frees it.
ALONE_S: Final = 360
ABANDONED: Final = "speech_habit_sweep_abandoned"


def _since(now: datetime) -> datetime:
    return now - timedelta(days=WINDOW_DAYS)


# --- the sweep -----------------------------------------------------------------------------

_DUE: Final = (
    "SELECT tenant_id, agent_id FROM ("
    "SELECT s.scanned_tenant_id AS tenant_id, s.agent_id "
    "FROM checked_call_scan(:since, :handles, true) s WHERE cardinality(s.kinds) > 0 "
    "UNION SELECT h.scanned_tenant_id, h.agent_id FROM agent_speech_heal_scan(:since) h "
    "WHERE h.state IN ('watching', 'fixed')) due "
    "WHERE CAST(:after AS text) IS NULL OR "
    "(tenant_id, agent_id) > (CAST(split_part(CAST(:after AS text), ':', 1) AS uuid), "
    "CAST(split_part(CAST(:after AS text), ':', 2) AS uuid)) "
    "GROUP BY tenant_id, agent_id ORDER BY tenant_id, agent_id LIMIT :limit"
)


def _walk_key(due: tuple[UUID, UUID]) -> str:
    return f"{due[0]}:{due[1]}"


async def _sweep(now: datetime) -> str:
    if not runs_our_call_rules(get_settings().engine):
        return "skipped:call_rules_off"

    async def page(after: str | None, limit: int) -> list[tuple[UUID, UUID]]:
        async with admin_session() as directory:
            rows = await directory.execute(
                text(_DUE),
                {
                    "since": _since(now),
                    "handles": live_handles(),
                    "after": after,
                    "limit": limit,
                },
            )
            return [(UUID(str(row[0])), UUID(str(row[1]))) for row in rows]

    due = await rotating_page(SWEEP_WALK, page, limit=AGENTS_PER_TICK, key=_walk_key)
    cursor = WalkCursor(SWEEP_WALK)
    hour = now.astimezone(IST).strftime("%Y%m%d%H")
    queued = 0
    for tenant_id, agent_id in due:
        async with tenant_session(tenant_id) as session:
            message = await enqueue_outbox_once(
                session,
                job=AGENT_JOB,
                payload={"tenant_id": str(tenant_id), "agent_id": str(agent_id)},
                dedupe_key=f"speech-heal:{agent_id}:{hour}",
            )
        queued += message is not None
        await cursor.reached_key(_walk_key((tenant_id, agent_id)))
    log.info("speech_heal_sweep", extra={"due": len(due), "queued": queued})
    return f"due={len(due)} queued={queued}"


async def heal_speech_habits(ctx: dict[str, Any]) -> str:
    """THE CRON. Keyed by the cron's own arq id per tick; the queued steps by agent and hour.

    arq retries only `Retry`, so a sweep that could not run at all asks for it, three times
    climbing, and the last try raises `speech_habit_sweep_abandoned` instead: an exhausted
    arq job is dropped where nothing reads it, so the alert is the dead letter here."""
    try:
        return await _sweep(datetime.now(UTC))
    except Exception as exc:
        attempt = job_try(ctx)
        log.warning(
            "speech_heal_sweep_failed", extra={"error": type(exc).__name__, "attempt": attempt}
        )
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=jittered_delay_s(30 * attempt)) from exc
        alert(
            "WORKER_TERMINAL",
            ABANDONED,
            detail=f"{type(exc).__name__} after {attempt} attempt(s); repairs wait an hour",
        )
        raise


# --- one agent -----------------------------------------------------------------------------


class _Clock:
    """The time one agent's step has left. Work is begun only where the longest of its kind so far
    would still fit, so a slow model ends a step early instead of having it killed."""

    def __init__(self) -> None:
        self._began = time.monotonic()
        self._longest: dict[str, float] = {}

    def fits(self, work: str) -> bool:
        return time.monotonic() - self._began + self._longest.get(work, 0.0) <= STEP_S

    @contextmanager
    def timing(self, work: str) -> Iterator[None]:
        began = time.monotonic()
        yield
        self._longest[work] = max(self._longest.get(work, 0.0), time.monotonic() - began)


@dataclass(slots=True)
class _Agent:
    tenant_id: UUID
    id: UUID
    language: str
    now: datetime
    heals: list[Heal]
    #: The calls on the engine in use that showed each mistake, oldest first.
    seen: dict[str, list[Sighting]]
    #: Every checked call on that engine, which says whether a mistake has stopped since.
    calls: CheckedCalls
    #: The rules every client's agents carry.
    platform: dict[str, PlatformRule]
    #: What the engine should hold of its rules, before this step changes any: as they are written
    #: now, or as the block from before D-1156 was.
    published: tuple[str, ...] = ()

    @property
    def since(self) -> datetime:
        return _since(self.now)

    @property
    def shared(self) -> list[str]:
        return [rule.text for rule in self.platform.values()]

    @property
    def present(self) -> str:
        own = [h.rule for h in speech_heal.rules_in_force(self.heals)]
        return speech_heal.compose([*self.shared, *own])

    def decided_at(self, kind: str) -> datetime | None:
        return speech_heal.decided_at(self.heals, kind, self.platform)

    def tries(self, kind: str) -> list[Heal]:
        return speech_heal.counted(self.heals, kind, since=self.decided_at(kind))


async def _record(agent: _Agent, *, step: str, outcome: str, detail: str) -> None:
    async with untenanted_session() as session:
        await ledger.record(
            session,
            playbook=PLAYBOOK,
            step=step,  # type: ignore[arg-type]
            outcome=outcome,  # type: ignore[arg-type]
            tenant_id=agent.tenant_id,
            agent_id=agent.id,
            detail=detail,
        )


async def read_agent(tenant_id: UUID, agent_id: UUID, now: datetime) -> _Agent | None:
    """The agent and its mistakes; None once it is archived or deleted."""
    async with tenant_session(tenant_id) as session:
        language = (
            await session.execute(
                text(
                    "SELECT COALESCE(language_primary, '') FROM agents WHERE id = :a "
                    "AND deleted_at IS NULL AND status <> 'archived'"
                ),
                {"a": agent_id},
            )
        ).scalar_one_or_none()
        if language is None:
            return None
        calls = await agent_calls(session, agent_id, since=_since(now))
        agent = _Agent(
            tenant_id=tenant_id,
            id=agent_id,
            language=str(language),
            now=now,
            heals=await speech_heal.heals_of(session, agent_id, since=_since(now)),
            seen={k: s for k, s in calls.seen.items() if k in LESSONS},
            calls=calls,
            platform=await speech_heal.platform_rules(session),
        )
        old = next((h for h in agent.heals if h.engine is None and h.state in IN_FORCE), None)
        block = await speech_heal.live_block(session, agent_id=agent_id)
        agent.published = (block, old.block) if old is not None else (block,)
        return agent


async def _again(agent: _Agent) -> None:
    async with tenant_session(agent.tenant_id) as session:
        agent.heals = await speech_heal.heals_of(session, agent.id, since=agent.since)


# --- retire ----------------------------------------------------------------------------------


async def _retire(agent: _Agent) -> int:
    """Take out what was decided on an engine no longer in use, and the rules we no longer stand by
    (`repair_map.SUPERSEDED`), so each mistake gets a new try. Returns how many rows moved."""
    engine = get_settings().engine
    old = [h for h in agent.heals if h.state in IN_FORCE and h.engine is None]
    ours = speech_heal.rules_in_force(agent.heals)
    stale = [h for h in ours if h.rule in SUPERSEDED]
    moved = [h for h in ours if h.engine != engine and h not in stale]
    if not old and not moved and not stale:
        return 0
    if in_shadow(PLAYBOOK):
        await _record(
            agent,
            step="undo",
            outcome="shadow",
            detail=f"would retire {len(old) + len(stale)} old rule(s) and watch "
            f"{len(moved)} rule(s) again",
        )
        return 0
    done = 0
    async with tenant_session(agent.tenant_id) as session:
        for heal in old:
            done += await speech_heal.take_out(
                session, heal, state="retired", because="engine_changed"
            )
        for heal in stale:
            done += await speech_heal.take_out(session, heal, state="retired", because="made_room")
        for heal in moved:
            await speech_heal.watch_again(session, heal, engine=engine)
        if done:
            await speech_heal.republish(session, tenant_id=agent.tenant_id, agent_id=agent.id)
    if done:
        await _record(
            agent,
            step="undo",
            outcome="ok",
            detail=f"retired {done} old rule(s): judged on an engine no longer in use, or "
            "replaced by a newer wording",
        )
    await _again(agent)
    return done


# --- watch -----------------------------------------------------------------------------------


async def _calls_since(session: AsyncSession, agent: _Agent, heal: Heal) -> datetime | None:
    """When the calls that judge the rule begin: once it reached the agent's lines, not when it was
    written. None while it has not; a publish that gave up is asked for again."""
    if heal.state == "fixed":
        return heal.last_at
    published = await speech_heal.published(session, heal)
    if published.refused and not in_shadow(PLAYBOOK):
        await speech_heal.republish(
            session, tenant_id=agent.tenant_id, agent_id=agent.id, heal_id=heal.id
        )
    return published.at


async def _judge(
    agent: _Agent, heal: Heal, kinds_ruled: set[str]
) -> tuple[speech_heal.Verdict | None, Tally]:
    settings = get_settings()
    (kind,) = heal.kinds
    async with tenant_session(agent.tenant_id) as session:
        start = await _calls_since(session, agent, heal)
        if start is None:
            return None, Tally()
        calls = await speech_habits.call_kinds(
            session,
            agent.id,
            after=start,
            limit=settings.speech_heal_watch_calls,
            # A rule that held is judged on its newest calls: a mistake returns long after.
            newest_first=heal.state == "fixed",
        )
    after = speech_heal.tally(calls, [kind], beside=kinds_ruled)
    found = speech_heal.verdict(
        kind,
        heal.baseline,
        after,
        enough_calls=settings.speech_heal_watch_calls,
        fixed_max_calls=settings.speech_heal_fixed_max_calls,
        worse_per_100_calls=settings.speech_heal_worse_per_100_calls,
        chance_percent=settings.speech_heal_chance_percent,
    )
    if heal.state == "fixed" and found != "came_back":
        return None, after
    return found, after


async def _watch(agent: _Agent) -> Counter[str]:
    """Judge every rule in force, each by its own mistake. Where the agent's other mistakes rose,
    several rules may be in, and only the newest comes out: the others were in before the rise."""
    done: Counter[str] = Counter()
    rules = speech_heal.rules_in_force(agent.heals)
    ruled = {k for h in rules for k in h.kinds}
    newest = rules[-1].id if rules else None
    for heal in rules:
        found, after = await _judge(agent, heal, ruled)
        if found == "worse" and heal.id != newest:
            found = "fixed"
        if found is None:
            continue
        (kind,) = heal.kinds
        detail = (
            f"{found} kind={kind} rule={heal.rule_key} calls={after.calls} "
            f"showed={after.kinds.get(kind, 0)}"
        )
        if in_shadow(PLAYBOOK):
            await _record(agent, step="verify", outcome="shadow", detail=detail)
            continue
        async with tenant_session(agent.tenant_id) as session:
            if found == "fixed":
                settled = await speech_heal.keep(session, heal, after=after)
            else:
                settled = await speech_heal.take_out(
                    session, heal, state="rolled_back", because=found, after=after
                )
                if settled:
                    await speech_heal.republish(
                        session, tenant_id=agent.tenant_id, agent_id=agent.id
                    )
        if settled:
            done[found] += 1
            await _record(
                agent, step="verify" if found == "fixed" else "undo", outcome="ok", detail=detail
            )
    if done:
        await _again(agent)
    return done


# --- a question only the owner can answer --------------------------------------------------


async def _ask_owner(agent: _Agent) -> int:
    """Put on the owner's unanswered questions what a caller asked and the agent answered from
    nowhere. One per call, once: a call that has the question already is left alone. Every call
    is looked into, because each is another caller's question."""
    if in_shadow(PLAYBOOK):
        return 0
    guessed = [
        seen
        for kind, repair in REPAIRS.items()
        if "owner" in repair.places
        for seen in agent.seen.get(kind, [])
    ]
    if not guessed:
        return 0
    async with tenant_session(agent.tenant_id) as session:
        done = await gap_service.calls_asked_about(session, {seen.call_id for seen in guessed})
    asked = 0
    left = sorted(
        (seen for seen in guessed if seen.call_id not in done),
        key=lambda seen: seen.started_at,
        reverse=True,
    )
    for seen in left[:QUESTIONS_PER_STEP]:
        asked += await gap_service.ask_what_was_guessed(
            tenant_id=agent.tenant_id,
            agent_id=agent.id,
            call_id=seen.call_id,
            at=seen.turn_idx,
        )
    return asked


# --- repair ----------------------------------------------------------------------------------


async def _in_script(agent: _Agent, kinds: list[str]) -> set[str]:
    """The kinds a script repair still has: one under way or waiting, or one that went in with no
    call since showing the mistake."""
    async with tenant_session(agent.tenant_id) as session:
        fixes = await mistake_fixes.latest_fixes(session, agent.id, kinds)
    held: set[str] = set()
    for kind, fix in fixes.items():
        under_way = fix.state in ("fixing", "proposed")
        went_in = fix.live_at if fix.state in ("live", "fixed") else None
        if under_way or (went_in is not None and agent.seen[kind][-1].started_at <= went_in):
            held.add(kind)
    return held


async def _due(agent: _Agent) -> list[str]:
    """The mistakes to repair now, on the most calls first."""
    settings = get_settings()
    kinds: list[str] = []
    for kind, sightings in agent.seen.items():
        told = agent.decided_at(kind)
        calls = [s for s in sightings if told is None or s.started_at > told]
        if len(calls) < settings.speech_heal_min_calls:
            continue
        stands = speech_heal.standing(
            kind,
            agent.heals,
            last_seen=calls[-1].started_at,
            max_tries=settings.speech_heal_max_tries,
            since=told,
        )
        if stands == "testing":
            kinds.append(kind)
    in_script = await _in_script(agent, kinds) if kinds else set()
    return sorted((k for k in kinds if k not in in_script), key=lambda k: (-len(agent.seen[k]), k))


#: The rule kept on a try that never came to one.
_NO_RULE: Final = Rule("none tried", "ready", "none")


async def _keep(
    agent: _Agent, kind: str, rule: Rule, because: SpeechHealEnding, proof: dict[str, Any] | None
) -> None:
    async with tenant_session(agent.tenant_id) as session:
        await speech_heal.keep_unproven(
            session,
            tenant_id=agent.tenant_id,
            agent_id=agent.id,
            kind=kind,
            rule=rule,
            engine=get_settings().engine,
            because=because,
            proof=proof,
        )
    await _record(
        agent, step="act", outcome="refused", detail=f"{because} kind={kind} rule={rule.key}"
    )


async def _ready_rule(agent: _Agent, kind: str) -> Rule | None:
    """The next rule to replay that no model has to write: the agent's own words, or a ready one."""
    settings = get_settings()
    words = None
    if kind in speech_heal.HABIT_KINDS:
        async with tenant_session(agent.tenant_id) as session:
            calls = await speech_habits.recent_calls(
                session, agent.id, since=agent.since, limit=settings.speech_heal_calls_read
            )
        words = speech_habits.habits_in(calls, language=agent.language, kinds={kind})
    ready = speech_heal.rules_to_try(
        kind,
        agent.tries(kind),
        words=words,
        in_force=agent.present,
        refused=speech_heal.taken_out(agent.heals, kind),
    )
    return ready[0] if ready else None


async def _next_rule(agent: _Agent, bench: Bench, kind: str) -> Rule | None:
    """The next rule to replay: `_ready_rule`, then one the model writes."""
    ready = await _ready_rule(agent, kind)
    if ready is not None:
        return ready
    tries = agent.tries(kind)
    written = await repair_replay.write_rule(
        bench.purse, bench.wrong[0], kind, tries, speech_heal.taken_out(agent.heals, kind)
    )
    return None if written is None else Rule(written, "written", f"written:{len(tries) + 1}")


async def _has_room(agent: _Agent, kind: str) -> bool:
    """Whether the next rule could go in if it won. Asked before anything is paid for: with every
    rule still being watched the answer is the same each hour, until their calls decide. One the
    model has yet to write is taken at its longest."""
    ready = await _ready_rule(agent, kind)
    rule = ready.text if ready is not None else "x" * RULE_MAX_CHARS
    try:
        speech_heal.room_for(
            rule, agent.heals, agent.shared, get_settings().speech_heal_block_max_chars
        )
    except ValueError:
        return False
    return True


async def _put_in(
    agent: _Agent, kind: str, rule: Rule, making_room: list[Heal], proof: dict[str, Any]
) -> bool:
    settings = get_settings()
    async with tenant_session(agent.tenant_id) as session:
        before = await speech_habits.call_kinds(
            session,
            agent.id,
            after=agent.since,
            before=agent.now,
            limit=settings.speech_heal_watch_calls,
            newest_first=True,
        )
        ruled = {k for h in speech_heal.rules_in_force(agent.heals) for k in h.kinds}
        heal_id = await speech_heal.put_in(
            session,
            tenant_id=agent.tenant_id,
            agent_id=agent.id,
            kind=kind,
            rule=rule,
            engine=settings.engine,
            baseline=speech_heal.tally(before, [kind], beside=ruled),
            proof=proof,
            making_room=making_room,
        )
    return heal_id is not None


async def _open_bench(agent: _Agent, kind: str, purse: Purse) -> Bench:
    settings = get_settings()
    chat = chat_engine(searches_paid_by=purse.pay_search)
    if chat is None:
        raise CannotReplayError("no_engine")
    wrong, right = await repair_replay.load_moments(
        agent.tenant_id, agent.id, kind, limit=settings.speech_heal_replay_moments
    )
    bench = Bench(
        chat=chat,
        purse=purse,
        kind=kind,
        published=agent.published,
        present=agent.present,
        wrong=wrong,
        right=right,
        replays=settings.speech_heal_replays,
    )
    await bench.open()
    return bench


async def _repair(agent: _Agent, kind: str, purse: Purse, clock: _Clock) -> str:
    """Replay one mistake and put in the first rule that clearly wins. Returns what came of it."""
    settings = get_settings()
    shadow = in_shadow(PLAYBOOK)
    if not await _has_room(agent, kind):
        return "no_room"
    paid = purse.spent
    try:
        bench = await _open_bench(agent, kind, purse)
    except CallsGoneError:
        if not shadow:
            await _keep(agent, kind, _NO_RULE, "not_judged", dict(speech_heal.CALLS_GONE))
        return "calls_gone"
    if not bench.wrong:
        if not shadow:
            await _keep(agent, kind, _NO_RULE, "not_judged", None)
        return "not_judged"
    if not await bench.measure_present():
        if not shadow:
            proof = repair_replay.present_proof(bench)
            await _keep(agent, kind, _NO_RULE, "not_reproduced", proof)
        return "not_reproduced"
    while len(agent.tries(kind)) < settings.speech_heal_max_tries:
        if not clock.fits("try"):
            return "next_hour"
        rule = await _next_rule(agent, bench, kind)
        if rule is None:
            if shadow:
                await _record(
                    agent, step="act", outcome="shadow", detail=f"no rule left to try kind={kind} "
                )
                return "shadow"
            await _keep(agent, kind, _NO_RULE, "no_wording", repair_replay.present_proof(bench))
            await _again(agent)
            continue
        try:
            making_room = speech_heal.room_for(
                rule.text, agent.heals, agent.shared, settings.speech_heal_block_max_chars
            )
        except ValueError:
            return "no_room"
        out = {h.id for h in making_room}
        kept = [h.rule for h in speech_heal.rules_in_force(agent.heals) if h.id not in out]
        with clock.timing("try"):
            shown = await bench.try_rules(speech_heal.compose([*agent.shared, *kept, rule.text]))
        proof = {**shown.as_json(), "cost_inr": str(purse.spent - paid)}
        paid = purse.spent
        detail = (
            f"kind={kind} rule={rule.key} before={shown.before.made}/{shown.before.replies} "
            f"after={shown.after.made}/{shown.after.replies}"
        )
        if shadow:
            await _record(agent, step="act", outcome="shadow", detail=f"won={shown.won} {detail}")
            return "shadow"
        if not shown.won:
            await _keep(agent, kind, rule, "worse" if shown.worse else "no_win", proof)
            await _again(agent)
            continue
        if not await _put_in(agent, kind, rule, making_room, proof):
            return "in_force_elsewhere"
        await _record(agent, step="act", outcome="ok", detail=detail)
        await _again(agent)
        return "applied"
    return "spent"


def _still_heard(agent: _Agent, kind: str) -> bool:
    enough = get_settings().call_mistake_enough_calls
    run = agent.calls.run(kind, seen_before=False, enough=enough)
    return run is not None and run.clean < enough


async def _trials(agent: _Agent) -> int:
    """Put the best rule in, once, against each mistake whose replays are spent. Costs nothing: its
    calls judge it. Not one whose caller asked what the owner has still to answer: no rule knows
    the answer."""
    settings = get_settings()
    spent = [
        kind
        for kind, sightings in agent.seen.items()
        if not speech_heal.was_on_trial(agent.tries(kind))
        and _still_heard(agent, kind)
        and speech_heal.standing(
            kind,
            agent.heals,
            last_seen=sightings[-1].started_at,
            max_tries=settings.speech_heal_max_tries,
            since=agent.decided_at(kind),
        )
        == "spent"
    ]
    if not spent:
        return 0
    held = await _in_script(agent, spent)
    async with tenant_session(agent.tenant_id) as session:
        asked = await repair_cases.asked_questions(
            session,
            {
                kind: [(s.call_id, s.turn_idx) for s in agent.seen[kind]]
                for kind in spent
                if "owner" in REPAIRS[kind].places
            },
        )
        held |= set(asked)
    begun = 0
    for kind in sorted((k for k in spent if k not in held), key=lambda k: -len(agent.seen[k])):
        rule = speech_heal.rule_on_trial(
            kind,
            agent.tries(kind),
            speech_heal.taken_out(agent.heals, kind),
            in_force=agent.present,
        )
        if rule is None:
            continue
        try:
            making_room = speech_heal.room_for(
                rule.text, agent.heals, agent.shared, settings.speech_heal_block_max_chars
            )
        except ValueError:
            continue
        tried = next((h.proof for h in agent.tries(kind) if h.rule == rule.text), None)
        if in_shadow(PLAYBOOK) or not await _put_in(
            agent, kind, rule, making_room, dict(tried or {})
        ):
            continue
        begun += 1
        await _record(agent, step="act", outcome="ok", detail=f"kind={kind} rule={rule.key}")
        await _again(agent)
    return begun


async def show_repair(agent: _Agent, kind: str, purse: Purse) -> str:
    """Replay one mistake on the agent's present rules and on the next one against it, changing
    nothing (`scripts/replay_repairs`). In numbers and codes, never a word of a call."""
    try:
        bench = await _open_bench(agent, kind, purse)
    except CallsGoneError:
        return "its campaign or line has ended, so there is nothing to replay it on"
    if not bench.wrong:
        return "nothing to judge it by on its calls"
    proved = await bench.measure_present()
    before = f"{bench.before.made} of {bench.before.replies} replies make it with today's rules"
    if not proved:
        return f"{before}, too few to prove a repair on"
    rule = await _next_rule(agent, bench, kind)
    if rule is None:
        return f"{before}; no rule is left to try"
    own = [h.rule for h in speech_heal.rules_in_force(agent.heals)]
    shown = await bench.try_rules(speech_heal.compose([*agent.shared, *own, rule.text]))
    after = f"{shown.after.made} of {shown.after.replies} with rule {rule.key}"
    verdict = "a clear win" if shown.won else "worse elsewhere" if shown.worse else "no clear win"
    return f"{before}, {after}: {verdict}"


async def _not_shown_yet(agent: _Agent, due: list[str]) -> list[str]:
    """In dry run nothing is kept of a try, so what the ledger holds of one is why the same call is
    not replayed, and paid for, again every hour."""
    left: list[str] = []
    async with untenanted_session() as session:
        for kind in due:
            shown = await session.execute(
                text(
                    "SELECT 1 FROM heal_actions WHERE playbook = :p AND agent_id = :a "
                    "AND step = 'act' AND outcome = 'shadow' AND at > :seen "
                    "AND detail LIKE '%kind=' || :k || ' %' LIMIT 1"
                ),
                {
                    "p": PLAYBOOK,
                    "a": agent.id,
                    "k": kind,
                    "seen": agent.seen[kind][-1].started_at,
                },
            )
            if shown.first() is None:
                left.append(kind)
    return left


async def _repairs(agent: _Agent, purse: Purse) -> Counter[str]:
    done: Counter[str] = Counter()
    due = await _due(agent)
    if in_shadow(PLAYBOOK):
        due = await _not_shown_yet(agent, due)
    if not due:
        return done
    async with tenant_session(agent.tenant_id) as session:
        allowed = await account_content_may_reach_models(session, tenant_id=agent.tenant_id)
    if not allowed:
        done["pip_off"] = len(due)
        return done
    clock = _Clock()
    for kind in due:
        if not clock.fits("mistake"):
            done["next_hour"] += 1
            continue
        try:
            with clock.timing("mistake"):
                done[await _repair(agent, kind, purse, clock)] += 1
        except CannotReplayError as stopped:
            done[stopped.reason] += 1
            # Money, the model or the engine stop every mistake of the agent alike. What could not
            # be read, or still holds other rules, is only what this mistake's calls ran on.
            if stopped.reason not in ("agent_unread", "not_published_yet"):
                break
    return done


async def heal_agent(tenant_id: UUID, agent_id: UUID, *, now: datetime | None = None) -> str:
    """One agent's step (the module docstring). Returns what it did, in codes and counts."""
    agent = await read_agent(tenant_id, agent_id, now or datetime.now(UTC))
    if agent is None:
        return "agent_gone"
    done: Counter[str] = Counter()
    if retired := await _retire(agent):
        done["retired"] = retired
    done += await _watch(agent)
    if questions := await _ask_owner(agent):
        done["questions"] = questions
    done += await _repairs(agent, Purse(tenant_id))
    await _again(agent)
    if on_trial := await _trials(agent):
        done["on_trial"] = on_trial
    waiting = sum(h.state == "watching" for h in speech_heal.rules_in_force(agent.heals))
    if not done:
        return "watching" if waiting else "nothing_due"
    return " ".join(f"{what}={n}" for what, n in sorted(done.items()))


#: What a step that left the agent as it was is ledgered as. The rest write their own rows.
_LEFT_ALONE: Final[dict[str, str]] = {
    "nothing_due": "no mistake on its calls needs a rule now",
    "watching": "its rules are in; waiting for enough new calls to judge them",
    "agent_gone": "the agent was archived or deleted",
    "pip_off": "Pip is not on for the account, and a repair is proved on a model",
    "client_ceiling": "today's replay budget for this client is used up",
    "platform_ceiling": "today's replay budget for all clients is used up",
    "ai_paused": "AI spend is paused platform-wide",
    "model_unavailable": "the model did not answer",
    "model_not_priced": "nobody attested what the agent's model costs",
    "not_measured": "the model did not say what its answers cost",
    "not_published_yet": "its last rules are still being put on its lines",
    "agent_unread": "what the calls ran on could not be read from the engine",
    "calls_gone": "the campaign or line whose calls showed it has ended; the next call decides",
    "no_call_rules": "the engine holds no call rules of ours for it",
    "no_room": "its rules are full and all are being watched",
}


async def _record_left_alone(tenant_id: UUID, agent_id: UUID, outcome: str) -> None:
    code = next((c for c in _LEFT_ALONE if c in outcome), None)
    if code is None:
        return
    detail = f"{code}: {_LEFT_ALONE[code]}"
    async with untenanted_session() as session:
        if await ledger.last_detail(session, playbook=PLAYBOOK, agent_id=agent_id) == (
            "verify",
            "skipped",
            detail,
        ):
            return
        await ledger.record(
            session,
            playbook=PLAYBOOK,
            step="verify",
            outcome="skipped",
            tenant_id=tenant_id,
            agent_id=agent_id,
            detail=detail,
        )


@asynccontextmanager
async def _alone(agent_id: UUID) -> AsyncIterator[bool]:
    """One step at a time for one agent: two at once would each pay for the same replays. A lease,
    so a worker killed in the middle frees the agent by itself. Yields False when it is taken."""
    key, token = f"whyb:speech-heal:{agent_id}", secrets.token_hex(8)
    redis = get_redis()
    taken = bool(await redis.set(key, token, nx=True, ex=ALONE_S))
    try:
        yield taken
    finally:
        if taken:
            await release_lease(redis, key, token)


async def _wait_for_a_turn(agent_id: UUID, payload: dict[str, Any]) -> str:
    again = ask_again(payload)
    if again is None:
        return "skipped:next_hour"
    later, due = again
    await enqueue(
        AGENT_JOB,
        later,
        job_id=job_id_for(AGENT_JOB, "turn", str(agent_id), str(int(due.timestamp()))),
        _defer_until=due,
    )
    return "waiting_for_a_turn"


async def heal_agent_speech(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """THE OUTBOX JOB for one agent. A database error retries, climbing; the last try raises
    and the outbox keeps the message as a dead letter for `outbox_replay`."""
    tenant_id = UUID(str(payload["tenant_id"]))
    agent_id = UUID(str(payload["agent_id"]))
    if not may_run(PLAYBOOK) or not runs_our_call_rules(get_settings().engine):
        return "skipped:healer_paused"
    try:
        async with background_turn() as ours:
            if not ours:
                return await _wait_for_a_turn(agent_id, payload)
            async with _alone(agent_id) as alone:
                if not alone:
                    return "skipped:already_running"
                outcome = await heal_agent(tenant_id, agent_id)
    except (DBAPIError, OSError) as exc:
        log.warning(
            "speech_heal_agent_retry",
            extra={
                "tenant_id": str(tenant_id),
                "agent_id": str(agent_id),
                "error": type(exc).__name__,
            },
        )
        if job_try(ctx) < WORKER_MAX_TRIES:
            raise Retry(defer=jittered_delay_s(RETRY_AFTER_S * job_try(ctx))) from exc
        raise
    await _record_left_alone(tenant_id, agent_id, outcome)
    log.info(
        "speech_heal_agent",
        extra={"tenant_id": str(tenant_id), "agent_id": str(agent_id), "outcome": outcome},
    )
    return outcome


__all__ = [
    "AGENT_JOB",
    "heal_agent",
    "heal_agent_speech",
    "heal_speech_habits",
    "read_agent",
    "show_repair",
]
