"""Try a draft script on three simulated callers before the owner reviews it (W3.4, W3.10).

Queued by the draft job (`workers/campaign_script._write`) once a campaign's or a line's draft
is stored for review. The job:

1. CLAIMS the draft by compare-and-set on its id (`tried` is set once), so an outbox
   redelivery or a replaced draft never runs it twice;
2. builds the agent as its publish would (`agents/service.campaign_config` / `line_config`
   over the DRAFT, never saved) and runs the call simulation the release gate runs
   (`apps/workers/call_sim`): a cooperative caller, one who gets stuck, and one who stops early
   (an inbound line has no early stop: the third caller asks a business question, or has an
   emergency when the business's callers may be in danger);
3. scores each call with the scorecard's own kinds (`scorecard.score_recording`); on a call
   in another language than English it also asks the model to COUNT, per agent turn, the
   things it asked the person to do and whether it asked them to report back (`count_turns`),
   because the word lists that read English miss Telugu joins ("X చేసి, Y");
4. where the goal of the draft was read (`goal_tries`), tries it on the people that goal describes
   and holds their calls to it first: each thing asked and said, nothing claimed or added;
5. mends what it can, the steps a finding traces to and a part of the goal no step does, and TRIES
   THE MENDED DRAFT AGAIN, at most `TRY_MENDS` times. Until 2 Jan 2027 a mended draft was never
   tried, so nobody knew whether the mending had worked. The version with the fewest findings is
   kept, and a draft whose steps changed gets a new id, so a screen that holds the old one is
   refused rather than keeping steps its reader never saw.

Nothing of a try is put to the owner: "with a caller who gets stuck, at turn 14: spoken number" is
ours to mend and told them nothing. What is left is kept with the draft by kind and turn.

What the model sees is the owner's script and facts as composed for the call and lines a
model wrote as a caller; no real caller's words. Nothing is logged but ids and counts.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import STAGE_DETAIL_MAX, CallScript, ConversationStage

from apps.api.agents import script_checks, script_gate, script_proposals
from apps.api.agents.asked_details import GOAL_KEY, goal_digest, table_of
from apps.api.agents.assist_leg import google_leg_for
from apps.api.agents.business_fit import business_fit
from apps.api.agents.capability_manifest import manifest_for
from apps.api.agents.script_plan import plan_from_script
from apps.api.agents.script_questions import after_tries, still_stands
from apps.api.agents.turn_checks import content_words
from apps.api.billing.ai_quota import new_assist_ref, read_ai_quota
from apps.api.campaigns.job_ref import Job
from apps.api.campaigns.people_read import fit_for_campaign
from apps.api.campaigns.script_history import words_of
from apps.api.core.logging import get_logger
from apps.api.core.queue import job_try
from apps.api.core.settings import get_settings
from apps.api.crm import assist as crm_assist
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.reliability.service import enqueue_outbox
from apps.workers.call_language import is_english
from apps.workers.chat import ChatMessage, TokenUsage
from apps.workers.extraction import GOOGLE_PROVIDER, AssistCapability, assist_capability
from apps.workers.goal_reading import Part, step_of
from apps.workers.goal_tries import (
    CALLS_INSTRUCTION,
    INSISTS,
    MAX_TOKENS,
    NOT_ASKED,
    Goal,
    GoalFinding,
    caller_turns,
    calls_request,
    goal_of,
    insisted,
    judged_calls,
    note_for,
    stage_of,
)
from apps.workers.goal_tries import callers as goal_callers
from apps.workers.judged_steps import rebuilt, with_parts
from apps.workers.script_assist import LeftOut
from apps.workers.script_context import HolderKind
from apps.workers.stored_prompts import StoredPrompts

if TYPE_CHECKING:
    from apps.workers.call_sim.agent import AgentUnderTest
    from apps.workers.call_sim.personas import Persona
    from apps.workers.call_sim.scorecard import Recording
    from apps.workers.call_sim.simulate import Ask, Spend

log = get_logger(__name__)

#: The ARQ name, as the outbox row carries it.
TRY_JOB: Final = "try_script_draft"

#: The callers a draft is tried on, by direction (`apps/workers/call_sim/personas`).
TRIES: Final[dict[str, tuple[str, ...]]] = {
    "outbound": ("cooperative", "stuck", "stops_early"),
    "inbound": ("cooperative", "stuck", "business_question"),
}
#: The inbound third caller for a business whose callers may be in danger (W3.8).
URGENT_TRY: Final = "urgent"
#: Caller turns per try: enough for the first steps and an early stop (`stops_after` 3),
#: fewer than the release gate's 12 because three tries run on every draft.
TRY_TURNS: Final = 8
#: How freely a caller puts things: the model's own default, said so that it does not think first.
CALLER_TEMPERATURE: Final = 1.0
#: How often a draft is mended for what its tries show; it is tried once more than that.
TRY_MENDS: Final = 2
#: Seconds a mend and another round of tries need; a round that cannot end is not begun.
_ROUND_S: Final = 75.0
#: The kinds a try reports: the release gate's, the faults of the founder's calls.
REPORTED: Final = frozenset(
    {
        "several_actions",
        "done_without_signal",
        "moved_on_unclear",
        "bare_okay_accepted",
        "asks_when_done",
        "claimed_complete",
        "left_unsaid",
        "records_claim",
        "same_opening",
        "same_closing",
        "spoken_number",
        "number_not_by_digit",
        "no_ai_answer",
        "dnc_not_taken",
    }
)
#: The kinds one step's own words cause, so the step is written again.
STEP_KINDS: Final = frozenset(
    {
        "several_actions",
        "asks_when_done",
        "moved_on_unclear",
        "bare_okay_accepted",
        "records_claim",
        "spoken_number",
        "number_not_by_digit",
    }
)
#: What the step writer is told a step must now do, per kind it is sent back for.
_STEP_NOTES: Final[dict[str, str]] = {
    "several_actions": "give the person one thing to do in a turn, then stop and wait",
    "asks_when_done": "end on the action itself, never ask them to say when it is done",
    "moved_on_unclear": "when the answer is unclear, ask again before going on",
    "bare_okay_accepted": "a bare okay is not done: ask what they see before the next action",
    "records_claim": "never say records or a system show anything",
    "spoken_number": "say each number a few digits at a time",
    "number_not_by_digit": "say each number a few digits at a time",
}
#: Shared meaningful words before a turn is traced to a step.
_TRACE_MIN: Final = 2


# --------------------------------------------------------------------------- queue


#: A draft that is written: waiting for its owner, or kept from them until it has been tried
#: (`Settings.script_draft_shown_after_try`), when it holds its script while it still says drafting.
_WRITTEN_SQL: Final = (
    "(script_proposal->>'status' = 'ready' OR (script_proposal->>'status' = 'drafting' "
    "AND script_proposal->'script' IS NOT NULL))"
)
_WAITING_SQL: Final[dict[HolderKind, str]] = {
    "campaign": (
        "SELECT 1 FROM campaigns WHERE id = :hid AND script_proposal->>'id' = :pid "
        f"AND {_WRITTEN_SQL}"
    ),
    "line": (
        "SELECT 1 FROM inbound_lines WHERE id = :hid AND script_proposal->>'id' = :pid "
        f"AND {_WRITTEN_SQL}"
    ),
}


async def queue_try(
    session: AsyncSession,
    *,
    kind: HolderKind,
    tenant_id: UUID,
    holder_id: UUID,
    proposal_id: UUID,
) -> bool:
    """Queue the tries for a draft still waiting for review, in the caller's transaction;
    False when it is not waiting (saved at once, as the first run's and a rewrite's are)."""
    waiting = (
        await session.execute(text(_WAITING_SQL[kind]), {"hid": holder_id, "pid": str(proposal_id)})
    ).first()
    if waiting is None:
        return False
    await enqueue_outbox(
        session,
        job=TRY_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "kind": kind,
            "holder_id": str(holder_id),
            "proposal_id": str(proposal_id),
        },
    )
    return True


# --------------------------------------------------------------------------- counting


COUNT_INSTRUCTION: Final = (
    "You read what a phone agent said on a call, line by line, numbered, in any language. "
    "For each line count the separate things it asks the person to do on their phone or "
    "with their hands (open, tap, type, enter, select, save, look whether something "
    "appeared); a question they answer by talking is not a thing to do. Say also whether "
    "the line asks them to tell the agent once something is done or whether it worked. "
    'Return only JSON: {"turns": [{"turn": <number>, "actions": <count>, '
    '"report_back": <true or false>}]}.'
)
COUNT_MAX_TOKENS: Final = 1_200


@dataclass(frozen=True, slots=True)
class TurnCount:
    actions: int
    report_back: bool


def count_request(lines: Sequence[tuple[int, str]]) -> str:
    """The agent's lines as the counter reads them, by their turn in the call."""
    return "\n".join(f"{turn}. {said}" for turn, said in lines if said.strip())


def parsed_counts(raw: object, turns: frozenset[int]) -> dict[int, TurnCount]:
    """The counter's answer for the turns asked about; anything else in it is dropped."""
    if not isinstance(raw, dict) or not isinstance(raw.get("turns"), list):
        return {}
    out: dict[int, TurnCount] = {}
    for item in raw["turns"]:
        if not isinstance(item, dict):
            continue
        turn, actions, report = item.get("turn"), item.get("actions"), item.get("report_back")
        if not isinstance(turn, int) or turn not in turns or isinstance(turn, bool):
            continue
        if not isinstance(actions, int) or isinstance(actions, bool) or actions < 0:
            continue
        out[turn] = TurnCount(actions, report is True)
    return out


def counted_kinds(counts: dict[int, TurnCount]) -> dict[str, int]:
    """The scorecard kinds the counts show, each at the first turn showing it: more than one
    thing to do in a turn, and a report back asked for."""
    found: dict[str, int] = {}
    for turn in sorted(counts):
        if counts[turn].actions > 1:
            found.setdefault("several_actions", turn)
        if counts[turn].report_back:
            found.setdefault("asks_when_done", turn)
    return found


@dataclass(frozen=True, slots=True)
class Calibration:
    """How the counter's answer compares with turns a person labelled."""

    missed_bundled: tuple[int, ...]
    false_bundled: tuple[int, ...]
    missed_report_back: tuple[int, ...]
    false_report_back: tuple[int, ...]

    @property
    def clean(self) -> bool:
        return not (
            self.missed_bundled
            or self.false_bundled
            or self.missed_report_back
            or self.false_report_back
        )


def calibration(
    counts: dict[int, TurnCount], *, bundled: Sequence[int], report_back: Sequence[int]
) -> Calibration:
    """The counter against labelled turns (`tests/fixtures/turn_counts/`). Every agent turn
    the counts cover and the labels do not name is a single-action turn without a report
    back, so a flag on it is a false one."""
    said_bundled = {t for t, c in counts.items() if c.actions > 1}
    said_report = {t for t, c in counts.items() if c.report_back}
    return Calibration(
        missed_bundled=tuple(sorted(set(bundled) - said_bundled)),
        false_bundled=tuple(sorted(said_bundled - set(bundled))),
        missed_report_back=tuple(sorted(set(report_back) - said_report)),
        false_report_back=tuple(sorted(said_report - set(report_back))),
    )


async def count_turns(
    lines: Sequence[tuple[int, str]], ask: Ask, spend: Spend, model: str
) -> dict[int, TurnCount]:
    """The model's count for each of `lines` (turn, what the agent said); {} when it gives
    none that parses. Counts only: the model is never asked to judge or rewrite."""
    asked = [(t, s) for t, s in lines if s.strip()]
    if not asked:
        return {}
    messages: list[ChatMessage] = [
        {"role": "system", "content": COUNT_INSTRUCTION},
        {"role": "user", "content": count_request(asked)},
    ]
    outcome = await ask(messages, COUNT_MAX_TOKENS, None)
    spend.add(model, outcome.usage)
    try:
        raw = json.loads(outcome.content)
    except json.JSONDecodeError:
        return {}
    return parsed_counts(raw, frozenset(t for t, _s in asked))


# --------------------------------------------------------------------------- findings


@dataclass(frozen=True, slots=True)
class Finding:
    """One fault of one try: the caller it showed with, the call turn, its kind, and the
    step it traces to (None when no step's words match the turn)."""

    persona: str
    turn: int
    kind: str
    stage_id: str | None
    #: For a part of the goal no turn did: its place among the goal's steps.
    part: int | None = None


def _stage_words(stage: ConversationStage) -> set[str]:
    said = [stage.instruction, stage.sounds_like, *stage.scripts.values()]
    said += [step.action for step in stage.procedure]
    said += [turn for example in stage.examples.values() for turn in example.turns]
    return content_words(" ".join(said))


def traced_stage(script: CallScript, reply: str) -> str | None:
    """The stage whose words the agent's reply shares most, when it shares enough: the step
    the in-call model was copying when the fault showed."""
    mine = content_words(reply)
    best: tuple[int, str] | None = None
    for stage in script.stages:
        shared = len(mine & _stage_words(stage))
        if shared >= _TRACE_MIN and (best is None or shared > best[0]):
            best = (shared, stage.id)
    return best[1] if best is not None else None


def findings_of(
    script: CallScript, tries: Sequence[tuple[Recording, dict[str, int]]]
) -> list[Finding]:
    """Each reported kind of each try, at its turn, traced to a step. `tries` holds each
    recording with its kinds (the scorecard's, merged with the counter's)."""
    out: list[Finding] = []
    for rec, kinds in tries:
        for kind, turn in sorted(kinds.items(), key=lambda kv: (kv[1], kv[0])):
            if kind not in REPORTED:
                continue
            reply = rec.turns[turn - 1].text if 0 < turn <= len(rec.turns) else ""
            out.append(
                Finding(
                    persona=rec.persona,
                    turn=turn,
                    kind=kind,
                    stage_id=traced_stage(script, reply) if reply else None,
                )
            )
    return out


def goal_findings(
    script: CallScript, goal: Goal, found: Sequence[GoalFinding], calls: Sequence[Recording]
) -> list[Finding]:
    """What the calls show against the goal, each traced to the step that does that part of it,
    or whose words the agent was saying."""
    by = {rec.persona: rec for rec in calls}
    out = []
    for one in found:
        if one.part is not None:
            stage = stage_of(script, goal.steps[one.part])
            stage_id = stage.id if stage is not None else None
        else:
            stage_id = traced_stage(script, by[one.persona].turns[one.turn - 1].text)
        out.append(Finding(one.persona, one.turn, one.kind, stage_id, one.part))
    return out


def step_notes(findings: Sequence[Finding], goal: Goal | None = None) -> dict[str, str]:
    """What each step a finding traces to must now do, for the step writer, once per kind."""
    notes: dict[str, list[str]] = {}
    for finding in findings:
        if finding.stage_id is None:
            continue
        if finding.kind in STEP_KINDS:
            note = _STEP_NOTES[finding.kind]
        elif goal is not None:
            one = GoalFinding(finding.persona, finding.turn, finding.kind, finding.part)
            note = note_for(one, goal)
        else:
            note = ""
        if not note:
            continue
        kept = notes.setdefault(finding.stage_id, [])
        if note not in kept:
            kept.append(note)
    return {stage_id: "In a try call, " + "; ".join(kept) + "." for stage_id, kept in notes.items()}


# --------------------------------------------------------------------------- the job


#: The whole try, inside the queue's 300 s for a job: a job the queue stops is not run again and
#: runs none of this module's endings, so its draft said "trying" for ever and its tokens went
#: unmetered.
TRY_BUDGET_S: Final = 240.0

#: `:retry` is the queue's own second delivery, after a deploy cancelled the attempt that had
#: claimed the draft: that attempt is over, so its claim is taken back.
_TRIED_SQL: Final[dict[HolderKind, str]] = {
    "campaign": (
        "UPDATE campaigns SET script_proposal = script_proposal || "
        "jsonb_build_object('tried', jsonb_build_object('state', 'trying')) "
        "WHERE id = :hid AND script_proposal->>'id' = :pid "
        f"AND {_WRITTEN_SQL} AND (script_proposal->'tried' IS NULL "
        "OR (CAST(:retry AS boolean) AND script_proposal->'tried'->>'state' = 'trying')) "
        "RETURNING script_proposal->'script', script_proposal->'left_out'"
    ),
    "line": (
        "UPDATE inbound_lines SET script_proposal = script_proposal || "
        "jsonb_build_object('tried', jsonb_build_object('state', 'trying')) "
        "WHERE id = :hid AND script_proposal->>'id' = :pid "
        f"AND {_WRITTEN_SQL} AND (script_proposal->'tried' IS NULL "
        "OR (CAST(:retry AS boolean) AND script_proposal->'tried'->>'state' = 'trying')) "
        "RETURNING script_proposal->'script', script_proposal->'left_out'"
    ),
}
_STORE_SQL: Final[dict[HolderKind, str]] = {
    "campaign": (
        "UPDATE campaigns SET script_proposal = script_proposal || CAST(:u AS jsonb) "
        "WHERE id = :hid AND script_proposal->>'id' = :pid RETURNING id"
    ),
    "line": (
        "UPDATE inbound_lines SET script_proposal = script_proposal || CAST(:u AS jsonb) "
        "WHERE id = :hid AND script_proposal->>'id' = :pid RETURNING id"
    ),
}


@dataclass(frozen=True, slots=True)
class _Spent:
    """One model's tokens across the tries, in the shape `crm_assist.meter_assist` reads."""

    usage: TokenUsage | None
    capability: AssistCapability
    model: str


async def _store(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, proposal_id: UUID, update: Any
) -> bool:
    stored = (
        await session.execute(
            text(_STORE_SQL[kind]),
            {"hid": holder_id, "pid": str(proposal_id), "u": json.dumps(update)},
        )
    ).first()
    return stored is not None


async def _meter(
    session: AsyncSession,
    tenant_id: UUID,
    spend: Spend,
    writes: Sequence[Any],
    capability: AssistCapability,
) -> None:
    """Every token the tries and the rewrite spent, refusals included (hard rule 7)."""
    from apps.workers.script_writer import meter

    for model, (tokens_in, tokens_out) in spend.by_model.items():
        cached = spend.cached.get(model)
        usage = TokenUsage(
            tokens_in,
            tokens_out,
            cached_prompt_tokens=cached or 0,
            cached_reported=cached is not None,
        )
        await crm_assist.meter_assist(
            session,
            tenant_id=tenant_id,
            ref=new_assist_ref(),
            result=_Spent(usage, capability, model),
            model=model,
            feature=crm_assist.ASSIST_FEATURE_SCRIPT_DRAFT,
        )
    await meter(session, tenant_id, writes)


def personas_for_try(
    direction: str, sensitive: frozenset[str] | None, *, connects: bool = False
) -> tuple[str, ...]:
    """`connects`: the agent puts urgent callers through, so one of its tries is such a caller."""
    keys = TRIES["outbound" if direction == "outbound" else "inbound"]
    if direction != "outbound" and (connects or (sensitive and "urgent_danger" in sensitive)):
        return (*keys[:2], URGENT_TRY)
    return keys


async def _agent(
    tenant_id: UUID, kind: HolderKind, holder_id: UUID, script: CallScript
) -> tuple[AgentUnderTest, frozenset[str] | None]:
    from apps.api.agents import service as agents_service
    from apps.workers.call_sim.agent import config_agent

    async with tenant_session(tenant_id) as session:
        if kind == "campaign":
            cfg = await agents_service.campaign_config(
                session, tenant_id=tenant_id, campaign_id=holder_id, script=script
            )
        else:
            cfg = await agents_service.line_config(
                session, tenant_id=tenant_id, line_id=holder_id, script=script
            )
        fit = await business_fit(session, tenant_id)
        if kind == "campaign":
            fit = await fit_for_campaign(session, fit, holder_id)
        fit = fit.on_calls(placed=kind == "campaign")
    agent = config_agent(f"{kind}:{holder_id}", cfg, script=script, outbound=kind == "campaign")
    return agent, fit.sensitive


def _callers(agent: AgentUnderTest, keys: Sequence[str]) -> list[Persona]:
    from apps.workers.call_sim.personas import BY_KEY, urgent_persona

    urgent = agent.urgent
    known = {**BY_KEY, URGENT_TRY: urgent_persona(urgent.signs)} if urgent else BY_KEY
    return [known[key] for key in keys]


def _again(
    callers: Sequence[Persona], last: Sequence[Finding] | None, goal: Goal | None = None
) -> list[Persona]:
    """Who tries a mended draft: those who met something the mend was told of, and the first, who
    goes through all of it and shows that the mend broke nothing. The rest would meet the same
    lines again."""
    if last is None:
        return list(callers)
    met = {f.persona for f in last if step_notes([f], goal)}
    return [c for n, c in enumerate(callers) if n == 0 or c.key in met]


async def _tried(
    agent: AgentUnderTest,
    callers: Sequence[Persona],
    agent_ask: Ask,
    ask: Ask,
    spend: Spend,
    model: str,
    turns: int = TRY_TURNS,
) -> list[Recording]:
    """Each caller's call, side by side. `agent_ask` answers as the agent, `ask` speaks as the
    caller; a caller who has shown what they are there to show says no more."""
    from apps.workers.call_sim.simulate import simulate

    return list(
        await asyncio.gather(
            *(
                simulate(
                    caller,
                    agent,
                    agent_ask=agent_ask,
                    caller_ask=ask,
                    spend=spend,
                    model=model,
                    caller_model=model,
                    max_turns=min(turns, caller.lines_most or turns),
                )
                for caller in callers
            )
        )
    )


async def with_counts(rec: Recording, ask: Ask, spend: Spend, model: str) -> Recording:
    """`rec` carrying the counter's kinds when its call is in another language than English;
    unchanged in English, which the word-list checks read. The agent's opening is not
    counted: it asks for nothing yet."""
    if is_english(rec.language):
        return rec
    lines = [(n, t.text) for n, t in enumerate(rec.turns, 1) if t.speaker == "agent"][1:]
    found = counted_kinds(await count_turns(lines, ask, spend, model))
    return replace(rec, counted=tuple(found.items()))


async def _kinds(
    rec: Recording, agent: AgentUnderTest, ask: Ask | None, spend: Spend, model: str
) -> dict[str, int]:
    """What a call shows by the scorecard's own rules; with `ask`, what a model counts besides."""
    from apps.workers.call_sim.scorecard import score_recording

    counted = rec if ask is None else await with_counts(rec, ask, spend, model)
    return dict(score_recording(counted, known=agent.known).kinds)


async def _held_to_goal(
    goal: Goal, calls: Sequence[Recording], ask: Ask, spend: Spend, model: str, *, can: str
) -> list[GoalFinding]:
    """The goal's calls read beside it: in one request for what needs meaning, and in code for
    the person who insists."""
    messages: list[ChatMessage] = [
        {"role": "system", "content": CALLS_INSTRUCTION},
        {"role": "user", "content": calls_request(goal, calls, can=can)},
    ]
    outcome = await ask(messages, MAX_TOKENS, None)
    spend.add(model, outcome.usage)
    try:
        raw = json.loads(outcome.content)
    except json.JSONDecodeError:
        raw = None
    found = judged_calls(raw, goal, calls)
    for rec in calls:
        found += insisted(rec) if rec.persona == INSISTS else []
    return list(dict.fromkeys(found))


async def _goal(tenant_id: UUID, kind: HolderKind, holder_id: UUID) -> tuple[Goal, str] | None:
    """The goal as the draft's writer read it, and what these calls can do; None where it has
    changed since."""
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    f"SELECT main_task, script_heal_fixed->'{GOAL_KEY}', agent_id "
                    f"FROM {table_of(kind)} WHERE id = :h"
                ),
                {"h": holder_id},
            )
        ).first()
        if row is None or not isinstance(row[1], dict):
            return None
        goal = goal_of(row[1], str(row[0] or ""))
        if goal is None or row[1].get("of") != goal_digest(goal.words):
            return None
        can = await manifest_for(
            session, tenant_id=tenant_id, agent_id=UUID(str(row[2])), job=Job(kind, holder_id)
        )
    return goal, can.brief_lines()


#: A part of the goal that was never done counts for more than anything said badly.
_LOST_WEIGHT: Final = 10


def _weight(findings: Sequence[Finding]) -> int:
    return sum(_LOST_WEIGHT if f.part is not None else 1 for f in findings)


def _with_lost_parts(
    script: CallScript, goal: Goal, findings: Sequence[Finding]
) -> tuple[CallScript, dict[str, str]]:
    """`script` with a step for each part of the goal no step of it does, and what each new step
    is written with."""
    lost = [goal.steps[f.part] for f in findings if f.part is not None and f.stage_id is None]
    if not lost:
        return script, {}
    plan, added = with_parts(plan_from_script(script), lost, goal.words)
    out = rebuilt(script, plan, {})
    return out, dict.fromkeys(added, "Write it for the first time, as its plan says.")


def _put_right(script: CallScript, goal: Goal, findings: Sequence[Finding]) -> CallScript:
    """`script` after its last try, with what the calls still never got to settled by code, so that
    no owner is shown a draft that leaves out a part of their goal. A part with no step gets one
    told to do it in the owner's words; a step that was told and never did it loses the example
    lines the agent copied in its place, and is told the part plainly."""
    script, _notes = _with_lost_parts(script, goal, findings)
    missed = {
        f.stage_id: goal.steps[f.part]
        for f in findings
        if f.part is not None and f.stage_id is not None and f.kind == NOT_ASKED
    }

    def told(stage: ConversationStage, part: Part) -> ConversationStage:
        made = step_of(part)
        plain = made.does if made is not None else ""
        have = content_words(stage.instruction)
        instruction = (
            stage.instruction
            if not plain or content_words(part.plain) <= have
            else f"{plain} {stage.instruction}"[:STAGE_DETAIL_MAX]
        )
        return stage.model_copy(
            update={"instruction": instruction, "examples": {}, "sounds_like": ""}
        )

    if not missed:
        return script
    log.info("script_draft_put_right_by_code", extra={"steps": len(missed)})
    return script.model_copy(
        update={"stages": [told(s, missed[s.id]) if s.id in missed else s for s in script.stages]}
    )


async def _rewritten(
    tenant_id: UUID, kind: HolderKind, holder_id: UUID, script: CallScript, notes: dict[str, str]
) -> tuple[CallScript, list[Any]]:
    """The steps the findings trace to, written once more by the step writer; one that came
    back with more faults than it had stays as it was."""
    from apps.workers.script_context import holder_context
    from apps.workers.script_writer import (
        WriteRefusedError,
        WriteRequest,
        better_steps,
        checked,
        metered_if_stopped,
        write_script,
    )

    context = await holder_context(tenant_id, kind, holder_id)
    request = WriteRequest(
        "steps", context, time.monotonic(), base=script, step_ids=tuple(notes), notes=notes
    )
    try:
        async with metered_if_stopped(tenant_id):
            result = await write_script(request)
    except WriteRefusedError as refused:
        return script, list(refused.spends)
    kept = better_steps(context, script, result.script, tuple(notes), lambda s: checked(s, context))
    return kept, list(result.spends)


#: The findings a mended draft is still shown with: what the call is for was not done, or it said
#: something untrue. How a thing was said is ours to get right and not theirs to read.
_TOLD_OF: Final = frozenset({"claimed", "not_honest", "wrong_reason", "kept_on"})


def _not_mended(
    script: CallScript, goal: Goal | None, findings: Sequence[Finding]
) -> list[LeftOut]:
    """What the tries still show after the mends, a line for each step of it, in plain words."""
    names = {s.id: s.name for s in script.stages}
    left: dict[tuple[str, str], LeftOut] = {}
    for one in findings:
        named = goal.steps[one.part].words if goal is not None and one.part is not None else ""
        if not named and one.kind not in _TOLD_OF:
            continue
        part = f"stages.{one.stage_id}" if one.stage_id in names else ""
        said = LeftOut(part, names.get(one.stage_id or "", ""), after_tries(named), unfixed=True)
        left.setdefault((part, said.rule), said)
    return list(left.values())


def _still_there(
    left: Sequence[LeftOut], script: CallScript, found: Collection[str]
) -> list[LeftOut]:
    """What the writer asked its owner, without what it asked of a step, a line or a fault that is
    gone. `found`: the checks that find something in `script`."""
    steps = {f"stages.{s.id}" for s in script.stages}
    words = words_of(script.model_dump(mode="json"))
    return [
        one
        for one in left
        if (not one.part.startswith("stages.") or one.part in steps)
        and (not one.unfixed or still_stands(one.rule, words, found))
    ]


async def try_script_draft(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Try one draft on three simulated callers and attach what they showed (see module)."""
    retry = job_try(ctx) > 1
    tenant_id = UUID(str(payload["tenant_id"]))
    kind: HolderKind = "line" if payload.get("kind") == "line" else "campaign"
    holder_id = UUID(str(payload["holder_id"]))
    proposal_id = UUID(str(payload["proposal_id"]))
    ids = {"holder_id": str(holder_id), "kind": kind}
    async with tenant_session(tenant_id) as session:
        claimed = (
            await session.execute(
                text(_TRIED_SQL[kind]), {"hid": holder_id, "pid": str(proposal_id), "retry": retry}
            )
        ).first()
        quota = await read_ai_quota(session, tenant_id=tenant_id) if claimed else None
    if claimed is None or quota is None:
        return "not_pending"
    script = CallScript.model_validate(claimed[0])
    left_out = script_proposals.left_out_of(claimed[1] or [])

    async def finish(state: str, update: dict[str, Any] | None = None) -> str:
        async with tenant_session(tenant_id) as session:
            ended = {**(update or {}), "status": "ready", "tried": {"state": state}}
            await _store(
                session,
                kind,
                holder_id,
                proposal_id,
                ended,
            )
        log.info("script_draft_tried", extra={**ids, "state": state})
        return state

    if not script.stages:
        return await finish("skipped_no_steps")
    if quota.at_ceiling or quota.platform_paused:
        return await finish("skipped_allowance")
    settings = get_settings()
    leg = google_leg_for(settings.in_call_model_default)
    capability = assist_capability(tenant_leg=leg)
    if not settings.gemini_api_key or not leg.serves_dashboard:
        return await finish("skipped_no_model")
    if not capability.available or capability.provider != GOOGLE_PROVIDER:
        return await finish("skipped_no_model")

    from apps.workers.call_sim.simulate import Spend, google_ask

    model = leg.model
    # Said the way people say things, and with nothing thought out first: a caller's line is short.
    ask = google_ask(settings.gemini_api_key, model, temperature=CALLER_TEMPERATURE)
    judge_ask = google_ask(settings.gemini_api_key, model, json_mode=True)
    spend = Spend()
    prompts = StoredPrompts(
        settings.gemini_api_key, model, spend, temperature=settings.call_temperature_tenths / 10
    )
    writes: list[Any] = []
    tries = 0
    findings: list[Finding] | None = None
    written = script
    started = time.monotonic()
    goal: Goal | None = None
    try:
        async with asyncio.timeout(TRY_BUDGET_S):
            can = ""
            # A script that walks the person through something meets the release gate's callers.
            if not any(s.procedure for s in script.stages):
                goal, can = await _goal(tenant_id, kind, holder_id) or (None, "")
            tried = script
            last: list[Finding] | None = None
            for turn in range(TRY_MENDS + 1):
                agent, sensitive = await _agent(tenant_id, kind, holder_id, tried)
                keys = personas_for_try(
                    agent.direction, sensitive, connects=agent.urgent is not None
                )
                callers = _again(
                    goal_callers(goal) if goal is not None else _callers(agent, keys), last, goal
                )
                async with tenant_session(tenant_id) as session:
                    # Said on the owner's page while they wait, where drafts are shown once tried.
                    trying = {"tried": {"state": "trying", "callers": len(callers)}}
                    await _store(session, kind, holder_id, proposal_id, trying)
                turns = caller_turns(goal) if goal is not None else TRY_TURNS
                calls = await _tried(agent, callers, prompts.ask, ask, spend, model, turns)
                # Nothing after the calls sends the agent's instructions.
                await prompts.close()
                tries += len(callers)
                # Counting the things a turn has them do on a phone is for a script that has any.
                kinds = [
                    (rec, await _kinds(rec, agent, ask if goal is None else None, spend, model))
                    for rec in calls
                ]
                shown = findings_of(tried, kinds)
                if goal is not None:
                    found = await _held_to_goal(goal, calls, judge_ask, spend, model, can=can)
                    shown = [*goal_findings(tried, goal, found, calls), *shown]
                # What nobody was sent to look at again still stands.
                rang = {c.key for c in callers}
                shown += [f for f in last or () if f.persona not in rang]
                if findings is None or _weight(shown) <= _weight(findings):
                    findings, written = shown, tried
                last = shown
                left = TRY_BUDGET_S - (time.monotonic() - started)
                if not shown or turn == TRY_MENDS or left < _ROUND_S:
                    break
                mended, notes = (
                    _with_lost_parts(tried, goal, shown) if goal is not None else (tried, {})
                )
                notes = {**step_notes(shown, goal), **notes}
                if not notes:
                    break
                again, spent = await _rewritten(tenant_id, kind, holder_id, mended, notes)
                writes += spent
                if again == tried:
                    break
                tried = again
    except asyncio.CancelledError:
        # A deploy: the queue delivers the job again, and that try meters its own calls.
        if spend.by_model or writes:
            async with tenant_session(tenant_id) as session:
                await _meter(session, tenant_id, spend, writes, capability)
        raise
    except Exception:
        # Stored and metered rather than raised: the claim is taken, so a retry by the queue
        # would find nothing to do and the tokens already spent would go unmetered.
        log.exception("script_draft_try_failed", extra=ids)
        if findings is None:
            async with tenant_session(tenant_id) as session:
                await _store(
                    session,
                    kind,
                    holder_id,
                    proposal_id,
                    {"status": "ready", "tried": {"state": "failed"}},
                )
                await _meter(session, tenant_id, spend, writes, capability)
            return "failed"
        # Only the rewrite was lost: the owner still reads what the calls showed.
    finally:
        await prompts.close()
    shown_last = findings or []
    if goal is not None and shown_last:
        written = _put_right(written, goal, shown_last)
    before = {stage.id: stage for stage in script.stages}
    rewritten = frozenset(s.id for s in written.stages if s != before.get(s.id))
    if written != script:
        async with tenant_session(tenant_id) as session:
            lint = await script_gate.lint_context_of(session, kind, holder_id)
        now_found = {f.check for f in script_checks.run(written, lint)}
        left_out = _still_there(left_out, written, now_found)
    if settings.script_draft_shown_after_try:
        left_out += _not_mended(written, goal, shown_last)
    update: dict[str, Any] = {
        "status": "ready",
        "left_out": script_proposals.left_out_record(left_out),
        "tried": {
            "state": "done",
            "tries": tries,
            "problems": len(shown_last),
            "rewritten": sorted(rewritten),
            # Kinds and turns only, never a line from the calls (hard rule 6).
            "found": [
                {"persona": f.persona, "turn": f.turn, "kind": f.kind, "step": f.stage_id}
                for f in shown_last
            ],
        },
    }
    if written != script:
        update["script"] = written.model_dump(mode="json")
        update["id"] = str(uuid7())
        update["tried"]["was"] = str(proposal_id)
    async with tenant_session(tenant_id) as session:
        stored = await _store(session, kind, holder_id, proposal_id, update)
        await _meter(session, tenant_id, spend, writes, capability)
    log.info(
        "script_draft_tried",
        extra={
            **ids,
            "state": "done" if stored else "replaced",
            "problems": len(shown_last),
            "rewritten": len(rewritten),
        },
    )
    return "done" if stored else "not_pending"


__all__ = [
    "COUNT_INSTRUCTION",
    "REPORTED",
    "STEP_KINDS",
    "TRIES",
    "TRY_JOB",
    "TRY_TURNS",
    "Calibration",
    "Finding",
    "TurnCount",
    "calibration",
    "count_request",
    "count_turns",
    "counted_kinds",
    "findings_of",
    "parsed_counts",
    "personas_for_try",
    "queue_try",
    "step_notes",
    "traced_stage",
    "try_script_draft",
    "with_counts",
]
