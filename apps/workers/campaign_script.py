"""Pip writes a campaign's script (D-992) and an inbound line's (D-997): one job for both
holders, so a line and a campaign are written and checked alike.

Queued by `campaigns/workspace.request_proposal` and `inbound/lines.request_proposal`. The
job reads the holder's context once (`workers/script_context.holder_context`: main task,
sources, settings, details, language, direction, the owner's request) and hands one request
to THE script writer (`workers/script_writer.write_script`), which plans the steps in code
and writes each step by its own small request. Which request:

- a first script, a request that lays out the steps itself (`owner_plan`), and the rewrite
  under the current rules (`workers/script_heal._ask_rewrite`) are written `whole`;
- "Write it again" with nothing typed is `whole` from the saved script: its shape is kept
  unless the ask changes it, which a checked outline does, or what the work is for was changed
  since, when a script Pip still owns is written afresh and the owner's gets a new outline;
- an owner's free-form ask on an existing script (typed on the page, sent by Pip, or a
  rehearsal's "Fix this in the script") is `edit`: only the places it names are written
  again, and a change that reshapes the call goes `whole` from there;
- the flow ask ("Let Pip map the scenarios") is `whole` from a fresh outline;
- a one-part ask is `steps` for a step, `opening` for the opening, `lines` for any other part.

Every write back is a compare-and-set on the proposal id, so a draft the owner stopped or
replaced is never resurrected; every request is metered, refusals included (hard rule 7).
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import (
    MAX_SCRIPT_STAGES,
    CallScript,
    StepExamples,
)

from apps.api.agents import caller_help, script_proposals
from apps.api.agents.asked_details import (
    GOAL_KEY,
    UNNEEDED_KEY,
    goal_digest,
    keep_reading,
)
from apps.api.agents.business_fit_rails import without_unfitting_rails
from apps.api.agents.prompt_size import SCRIPT_TARGET_CHARS, PromptSize
from apps.api.agents.script_lint import OPENING_FIELDS
from apps.api.agents.script_plan import EXAMPLE_LIMITS
from apps.api.agents.script_questions import still_stands
from apps.api.campaigns import script_history, workspace
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import job_try
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.retrieval.query_terms import words
from apps.workers.call_language import is_english
from apps.workers.campaign_script_ask import task_steps_note
from apps.workers.goal_tries import kept_parts
from apps.workers.script_assist import ANSWER_UNUSABLE_CODE, LeftOut
from apps.workers.script_context import HolderKind, ScriptContext, holder_context, measured
from apps.workers.script_sim_gate import queue_try
from apps.workers.script_writer import (
    WriteRefusedError,
    WriteRequest,
    WriteResult,
    meter,
    metered_if_stopped,
    write_script,
)

log = get_logger(__name__)

#: The stage fields an examples-only ask takes from the step writer's answer.
EXAMPLES_ONLY: Final = frozenset({"examples"})

UNUSABLE_NOTE: Final = (
    "Pip could not write a clean script this time. Your script is unchanged. "
    "Try again, or add a note saying what the calls should say."
)


@dataclass(frozen=True)
class _Holder:
    """Where a draft lives: the table whose `script_proposal` it is written into, and the
    row. `table` is one of our two constants, never input."""

    table: str
    holder_id: UUID
    tenant_id: UUID
    proposal_id: UUID
    log_key: str


def _table_of(holder: _Holder) -> str:
    """The holder's table as a literal, so the SQL it is spliced into is built only from text
    written here (`scripts/check_raw_sql.py`)."""
    return "inbound_lines" if holder.table == "inbound_lines" else "campaigns"


def _campaign(tenant_id: UUID, campaign_id: UUID, proposal_id: UUID) -> _Holder:
    return _Holder("campaigns", campaign_id, tenant_id, proposal_id, "campaign_id")


def _line(tenant_id: UUID, line_id: UUID, proposal_id: UUID) -> _Holder:
    return _Holder("inbound_lines", line_id, tenant_id, proposal_id, "line_id")


async def _claim(holder: _Holder, ctx: Mapping[str, Any]) -> bool:
    """Take the request once: the outbox delivers at least once. arq's own retry takes back a
    draft the last attempt held: it runs one attempt of a job at a time, so that attempt was
    cut off (a deploy, a timeout) and nobody else will finish it."""
    async with tenant_session(holder.tenant_id) as session:
        claimed = (
            await session.execute(
                text(
                    f"UPDATE {_table_of(holder)} SET script_proposal = script_proposal || "
                    "jsonb_build_object('claimed', true, 'phase', 'reading') WHERE id = :hid "
                    "AND script_proposal->>'id' = :pid "
                    "AND script_proposal->>'status' = 'drafting' "
                    "AND (script_proposal->>'claimed' IS NULL OR CAST(:retry AS boolean)) "
                    "RETURNING id"
                ),
                {
                    "hid": holder.holder_id,
                    "pid": str(holder.proposal_id),
                    "retry": job_try(ctx) > 1,
                },
            )
        ).first()
    return claimed is not None


async def _hold(session: AsyncSession, holder: _Holder) -> None:
    """Before anything of a finished draft locks the work itself: the first run, whose saves go on
    to its agent and its work, then the agent (`caller_help.hold_agent`). In another order an owner
    who changes a name or the description as the draft lands and the draft wait for each other,
    and a script that was paid for is lost."""
    await session.execute(text("SELECT 1 FROM first_runs FOR UPDATE"))
    await caller_help.hold_agent(
        session, "line" if holder.table == "inbound_lines" else "campaign", holder.holder_id
    )


async def _store(session: AsyncSession, holder: _Holder, update: dict[str, Any]) -> bool:
    """Write into the draft by compare-and-set on its id: a stopped draft stays stopped."""
    stored = (
        await session.execute(
            text(
                f"UPDATE {_table_of(holder)} SET script_proposal = script_proposal || "
                "CAST(:u AS jsonb) WHERE id = :hid AND script_proposal->>'id' = :pid "
                "RETURNING id"
            ),
            {"hid": holder.holder_id, "pid": str(holder.proposal_id), "u": json.dumps(update)},
        )
    ).first()
    return stored is not None


class _DraftStoppedError(Exception):
    """The draft was stopped or replaced while this job wrote it (`script_draft.cancel_draft`,
    the page's Stop): the job ends at the next phase instead of spending on further passes."""


async def _phase(holder: _Holder, phase: str) -> None:
    """Tell the draft stream where the writer is, and stop if the draft is gone.

    The cancel is cooperative, checked here between the writer's passes, rather than an arq
    `Job.abort()`: an abort raises `CancelledError` inside a model request whose answer is
    then never metered (hard rule 7), and the worker runs with `allow_abort_jobs` off. A pass
    already under way finishes and is metered; nothing after it runs or is stored."""
    async with tenant_session(holder.tenant_id) as session:
        if not await _store(session, holder, {"phase": phase}):
            raise _DraftStoppedError


async def _save_if_asked(session: AsyncSession, holder: _Holder, script: CallScript) -> None:
    """A draft asked for with `auto_save` (the first run's, Phase 3b) becomes the holder's
    script at once, with no review, while the holder still has none: a script the owner
    saved meanwhile is never replaced. Saved through the holder's own save, so its length is
    held to the agent's limits; a draft refused there stays for the owner to review."""
    from apps.api.inbound import lines

    await caller_help.hold_agent(
        session, "line" if holder.table == "inbound_lines" else "campaign", holder.holder_id
    )
    row = (
        await session.execute(
            text(
                f"SELECT script IS NULL AS empty, script_proposal->>'auto_save' AS auto "
                # Locked, so an owner's save in flight is waited for and then seen.
                f"FROM {_table_of(holder)} WHERE id = :hid AND script_proposal->>'id' = :pid "
                "FOR NO KEY UPDATE"
            ),
            {"hid": holder.holder_id, "pid": str(holder.proposal_id)},
        )
    ).first()
    if row is None or row.auto != "true" or not row.empty:
        return
    try:
        async with session.begin_nested():
            if holder.table == "inbound_lines":
                await lines.save_script(
                    session,
                    holder.holder_id,
                    script,
                    author="pip_draft",
                    reason=script_history.FIRST_RUN_REASON,
                )
            else:
                await workspace.save_script(
                    session,
                    holder.holder_id,
                    script,
                    author="pip_draft",
                    reason=script_history.FIRST_RUN_REASON,
                )
            await session.execute(
                text(f"UPDATE {_table_of(holder)} SET script_proposal = NULL WHERE id = :hid"),
                {"hid": holder.holder_id},
            )
    except ProblemError as refused:
        log.info("holder_script_kept_for_review", extra={"reason": refused.code})
        # The draft waits for the owner's review; the first run still needs something to
        # ring, so the ready-made script stands in until they keep the draft.
        await _ready_made(session, holder)


async def _dropped_if_rewrite(session: AsyncSession, holder: _Holder) -> bool:
    """Clear a rewrite's draft (`workers/script_heal._ask_rewrite`), by compare-and-set on its
    id: nobody asked for it, so a rewrite that cannot be saved leaves no draft or failure on
    the owner's page. True when the draft was a rewrite and is gone."""
    return (
        await session.execute(
            text(
                f"UPDATE {_table_of(holder)} SET script_proposal = NULL WHERE id = :hid "
                "AND script_proposal->>'id' = :pid "
                "AND script_proposal->'ask'->>'rewrite' IS NOT NULL RETURNING id"
            ),
            {"hid": holder.holder_id, "pid": str(holder.proposal_id)},
        )
    ).first() is not None


async def _rails_put_right(session: AsyncSession, holder: _Holder) -> None:
    """A rewrite that cannot be saved leaves the script as it was, but for the rails code put in it
    that its calls do not carry (`business_fit_rails.without_unfitting_rails`): an agent ringing
    other businesses kept its step for the ill after every rewrite that ended in a warning."""
    from apps.api.agents.business_fit import business_fit
    from apps.api.campaigns.notes_live import queue_put_live
    from apps.api.campaigns.people_read import fit_for_campaign
    from apps.api.inbound import lines

    on_line = holder.table == "inbound_lines"
    kind: script_history.HolderKind = "line" if on_line else "campaign"
    await caller_help.hold_agent(session, kind, holder.holder_id)
    script = (
        await session.execute(
            text(
                f"SELECT script FROM {_table_of(holder)} WHERE id = :hid AND script IS NOT NULL "
                "AND script_proposal->>'id' = :pid "
                "AND script_proposal->'ask'->>'rewrite' IS NOT NULL FOR NO KEY UPDATE"
            ),
            {"hid": holder.holder_id, "pid": str(holder.proposal_id)},
        )
    ).scalar()
    if script is None or not await script_history.pip_owns(session, kind, holder.holder_id):
        return
    kept = CallScript.model_validate(script)
    fit = await business_fit(session, holder.tenant_id)
    if not on_line:
        fit = await fit_for_campaign(session, fit, holder.holder_id)
    fit = fit.on_calls(placed=not on_line)
    mended = without_unfitting_rails(kept, fit)
    if mended == kept:
        return
    try:
        async with session.begin_nested():
            save = lines.save_script if on_line else workspace.save_script
            await save(
                session,
                holder.holder_id,
                mended,
                author="pip_draft",
                reason=script_history.REWRITE_REASON,
            )
            await queue_put_live(
                session, tenant_id=holder.tenant_id, jobs=[(kind, holder.holder_id)]
            )
    except ProblemError as refused:
        log.info("holder_script_rails_kept", extra={"reason": refused.code})


async def _save_if_rewrite(
    session: AsyncSession, holder: _Holder, script: CallScript, *, clean: bool
) -> None:
    """A rewrite under the current rules (founder, 25 Nov 2026) becomes the holder's script
    at once, through the holder's own Save, which keeps it as a `pip_draft` version (so the
    Versions list and Put back reach the script before it), and is then put on the calls of a
    holder that takes them (`notes_live.queue_put_live`, as the heal pass's repairs are).
    Nobody reviews it (founder, 26 Nov 2026: a non-technical owner should not have to), so
    only a CLEAN draft is saved: one the writer left warnings on (`clean` False) is dropped
    and the script keeps its line repairs, rather than saved with its warnings thrown away.
    Only while the script is still the one the rewrite was written from and still Pip's
    (`script_history.pip_owns`): an owner's save meanwhile wins, and the draft is dropped.
    A save refused for its length drops it too."""
    from apps.api.campaigns.notes_live import queue_put_live
    from apps.api.inbound import lines

    if not clean:
        await _rails_put_right(session, holder)
        if await _dropped_if_rewrite(session, holder):
            log.info("holder_script_rewrite_dropped", extra={"reason": "warnings"})
        return

    kind: script_history.HolderKind = "line" if holder.table == "inbound_lines" else "campaign"
    await caller_help.hold_agent(session, kind, holder.holder_id)
    row = (
        await session.execute(
            text(
                f"SELECT script, script_proposal->'base_script' AS base, "
                f"script_proposal->'ask'->>'rewrite' AS rewrite FROM {_table_of(holder)} "
                # Locked, so an owner's save in flight is waited for and then seen.
                "WHERE id = :hid AND script_proposal->>'id' = :pid FOR NO KEY UPDATE"
            ),
            {"hid": holder.holder_id, "pid": str(holder.proposal_id)},
        )
    ).first()
    if row is None or row.rewrite is None:
        return
    if row.script != row.base or not await script_history.pip_owns(session, kind, holder.holder_id):
        log.info("holder_script_rewrite_dropped", extra={"reason": "changed"})
        await _dropped_if_rewrite(session, holder)
        return
    try:
        async with session.begin_nested():
            if kind == "line":
                await lines.save_script(
                    session,
                    holder.holder_id,
                    script,
                    author="pip_draft",
                    reason=script_history.REWRITE_REASON,
                )
            else:
                await workspace.save_script(
                    session,
                    holder.holder_id,
                    script,
                    author="pip_draft",
                    reason=script_history.REWRITE_REASON,
                )
            await _dropped_if_rewrite(session, holder)
            await queue_put_live(
                session,
                tenant_id=holder.tenant_id,
                jobs=[("line" if kind == "line" else "campaign", holder.holder_id)],
            )
    except ProblemError as refused:
        log.info("holder_script_rewrite_dropped", extra={"reason": refused.code})
        await _dropped_if_rewrite(session, holder)


async def _ready_made(session: AsyncSession, holder: _Holder) -> None:
    """The first run's work (`auto_save`) gets the ready-made script when Pip's own cannot
    be saved, so the owner still reaches the test call (`first_run.work.save_ready_made`).
    A refusal leaves the holder as it was: the screen then offers to write it by hand."""
    from apps.api.first_run.work import save_ready_made

    on_line = holder.table == "inbound_lines"
    try:
        async with session.begin_nested():
            await save_ready_made(
                session,
                tenant_id=holder.tenant_id,
                line_id=holder.holder_id if on_line else None,
                campaign_id=None if on_line else holder.holder_id,
            )
    except ProblemError as refused:
        log.info("holder_ready_made_refused", extra={"reason": refused.code})


async def _ready_made_if_asked(holder: _Holder) -> None:
    """After a failed draft: the ready-made script for a first-run holder still without one.
    The failed draft is cleared with it, since the holder now has a script to change."""
    async with tenant_session(holder.tenant_id) as session:
        await _hold(session, holder)
        auto = (
            await session.execute(
                text(
                    f"SELECT script_proposal->>'auto_save' FROM {_table_of(holder)} "
                    "WHERE id = :hid AND script_proposal->>'id' = :pid AND script IS NULL "
                    "FOR NO KEY UPDATE"
                ),
                {"hid": holder.holder_id, "pid": str(holder.proposal_id)},
            )
        ).scalar_one_or_none()
        if auto != "true":
            return
        await _ready_made(session, holder)
        await session.execute(
            text(
                f"UPDATE {_table_of(holder)} SET script_proposal = NULL WHERE id = :hid "
                "AND script_proposal->>'id' = :pid AND script IS NOT NULL"
            ),
            {"hid": holder.holder_id, "pid": str(holder.proposal_id)},
        )


async def _fail(
    holder: _Holder,
    note: str,
    left_out: list[LeftOut] | None = None,
    *,
    reason: str,
) -> None:
    update = {
        "status": "failed",
        "note": note[:400],
        "reason": reason,
        "left_out": script_proposals.left_out_record(left_out or []),
    }
    async with tenant_session(holder.tenant_id) as session:
        await _rails_put_right(session, holder)
        if not await _dropped_if_rewrite(session, holder):
            await _store(session, holder, update)


async def draft_campaign_script(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """A campaign's script, from its main task and the sources it picked."""
    tenant_id = UUID(str(payload["tenant_id"]))
    holder = _campaign(
        tenant_id, UUID(str(payload["campaign_id"])), UUID(str(payload["proposal_id"]))
    )
    return await _written(holder, "campaign", ctx)


async def draft_line_script(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """An inbound line's script (D-997), from its main task and the sources it picked."""
    tenant_id = UUID(str(payload["tenant_id"]))
    holder = _line(tenant_id, UUID(str(payload["line_id"])), UUID(str(payload["proposal_id"])))
    return await _written(holder, "line", ctx)


async def _written(holder: _Holder, kind: HolderKind, ctx: Mapping[str, Any]) -> str:
    """The draft written, once, then the first run's script again if knowledge landed while it was
    being written. Looked at on a delivery with nothing left to write too: the attempt that wrote
    it may have been cut off before this."""
    from apps.api.first_run.later_knowledge import rewrite_if_owed

    outcome = "not_pending"
    if await _claim(holder, ctx):
        outcome = await _write(holder, kind, time.monotonic())
    await rewrite_if_owed(holder.tenant_id)
    return outcome


#: The parts the agent reads as its instructions and never says, in plain English whatever the
#: call's language (`script_lint.instruction_fields`).
_GUIDING: Final = re.compile(
    r"^(?:business_line|identity|goal|outbound_purpose|ending|style\.(?:tone|address_form)|"
    r"step_outcomes\.\d+\.outcome)$"
)


def _rewrite_rule(path: str, context: ScriptContext) -> str:
    """What is asked of one line of a one-part rewrite."""
    rule = (
        "say it again in plain, simple English; the agent follows it and never says it"
        if _GUIDING.match(path)
        else f"rewrite it in {context.part_language or context.language}, as said on the call"
    )
    asked = " ".join(context.request.split())
    return f"{rule}; the owner asks: {asked}" if asked else rule


def _part_request(context: ScriptContext, base: CallScript, started: float) -> WriteRequest:
    """A one-part ask (`focus.part`) as a request for that part alone: a step, an opening, the
    lines of any other part, the business's facts, or a part that has no words yet; the flow ask
    is a whole script from a fresh outline. A part the script does not have is refused
    (`script_proposals.require_part`), as the ask itself is when it is made."""
    part = script_proposals.require_part(base, (context.part or "").strip())
    if part == script_proposals.FLOW_PART:
        return WriteRequest("whole", context, started, base=base, outline=True)
    if part.startswith(script_proposals.STEP_KEY):
        # "Let Pip write examples" takes only the example turns, the instruction and actions kept.
        fields = EXAMPLES_ONLY if context.want == "examples" else None
        step = part.removeprefix(script_proposals.STEP_KEY)
        return WriteRequest("steps", context, started, base=base, step_ids=(step,), fields=fields)
    if part in OPENING_FIELDS:
        return WriteRequest("opening", context, started, base=base, parts=(part,))
    problems = tuple(
        f"{path}: {_rewrite_rule(path, context)}"
        for path in script_proposals.part_paths(base, part)
    )
    if part == "faqs" or not problems:
        return WriteRequest("part", context, started, base=base, parts=(part,), problems=problems)
    return WriteRequest("lines", context, started, base=base, problems=problems)


def write_request(context: ScriptContext, started: float) -> WriteRequest:
    """The request a holder's draft is: see the module."""
    base = context.asked_from
    if context.part is not None and base is not None:
        return _part_request(context, base, started)
    if context.rewrite or base is None:
        return WriteRequest("whole", context, started)
    if context.request.strip() and not context.replans:
        return WriteRequest("edit", context, started, base=base)
    if context.task_changed and context.pip_owned:
        return WriteRequest("whole", replace(context, asked_from=None), started)
    if context.task_changed:
        return WriteRequest("whole", context, started, base=base, outline=True)
    return WriteRequest("whole", context, started, base=base)


#: Rounds of trim-then-measure before the script is left over its target as it is.
_FIT_ROUNDS: Final = 6


def _said_chars(said: StepExamples) -> int:
    return (
        sum(len(t) + 4 for t in said.turns) + len(said.confused) + len(said.stuck) + len(said.busy)
    )


def trimmed_examples(script: CallScript, cut: int, main: str) -> CallScript | None:
    """`script` with about `cut` characters of example lines taken off, the step with the
    most first; None when nothing is left to take. In order: English examples whole in a call
    whose main language is not English, the other languages' turns down to
    `EXAMPLE_LIMITS.turns_min`, then the other languages' examples whole, then `main`'s turns
    down to the minimum. `main`'s examples are never dropped.

    Why this order (26 Nov 2026: a Telugu campaign with English as its extra language came
    back 19,162 characters, every step's examples written twice, and no list to trim): the
    in-call model speaks English unprompted, so English examples in such a call are no longer
    written (`ScriptContext.languages`) and an older script's go first; the main language's
    examples are what it copies to sound like a local caller, and fewer than `turns_min`
    turns stop being a pattern it can vary. The writer writes `turns_min` turns, so the
    turn passes trim only a script written before that or by the owner."""
    least = EXAMPLE_LIMITS.turns_min
    stages = list(script.stages)
    taken = 0
    drops_english = not is_english(main)

    def picks(tag: str, which: str) -> bool:
        if which == "main":
            return tag == main
        if which == "english":
            return drops_english and is_english(tag)
        return tag != main

    passes: tuple[tuple[str, int | None], ...] = (
        ("english", None),
        ("other", least),
        ("other", None),
        ("main", least),
    )
    for which, keep in passes:
        order = sorted(
            range(len(stages)),
            key=lambda i: (
                -sum(_said_chars(s) for t, s in stages[i].examples.items() if picks(t, which))
            ),
        )
        for index in order:
            if taken >= cut:
                break
            examples = dict(stages[index].examples)
            for tag, said in list(examples.items()):
                if not picks(tag, which):
                    continue
                if keep is None:
                    taken += _said_chars(said)
                    del examples[tag]
                elif len(said.turns) > keep:
                    taken += sum(len(t) + 4 for t in said.turns[keep:])
                    examples[tag] = said.model_copy(update={"turns": said.turns[:keep]})
            stages[index] = stages[index].model_copy(update={"examples": examples})
        if taken >= cut:
            break
    if taken == 0:
        return None
    return CallScript.model_validate(script.model_copy(update={"stages": stages}).model_dump())


#: Two lines this alike (shared words over all words) say the same thing.
_SAME_LINE: Final = 0.6
#: The fewest turns a step keeps when one of its turns only repeats another.
_DISTINCT_TURNS: Final = 2


def _alike(one: str, other: str) -> bool:
    # A reader's words: `\w` leaves out the vowel signs, and without them two different Telugu
    # lines share most of their letters.
    a = {w for w in words(one) if len(w) > 1}
    b = {w for w in words(other) if len(w) > 1}
    return bool(a and b) and len(a & b) / len(a | b) >= _SAME_LINE


def trimmed_repetition(script: CallScript, cut: int) -> CallScript | None:
    """`script` without the writer's own repetition, up to about `cut` characters, before any
    example the call needs is taken (`trimmed_examples`); None when it repeats nothing. In
    order: a step's answer to a question a push-back answer or an earlier step already
    answers; a "stuck" line on a step with no actions to be stuck on; a "confused" line that
    only says a turn again; a turn that only says another turn again, down to
    `_DISTINCT_TURNS`. The owner's own words are never among these: a repeated line is the
    model's, and the first saying of it stays.

    Why: on 28 Nov 2026 a script at the writer's minimum of three turns a step was 11,484
    characters against 8,000, and the fitter had nothing it was allowed to take, since its
    only lists were turns past the minimum and other languages."""
    taken = 0
    asked = [o.objection for o in script.objections]
    stages = []
    for stage in script.stages:
        update: dict[str, Any] = {}
        if taken < cut:
            kept_qa = []
            for qa in stage.qa:
                if taken < cut and any(_alike(qa.question, q) for q in asked):
                    taken += len(qa.question) + len(qa.answer) + 16
                    continue
                kept_qa.append(qa)
                asked.append(qa.question)
            if len(kept_qa) != len(stage.qa):
                update["qa"] = kept_qa
            examples = dict(stage.examples)
            for tag, said in stage.examples.items():
                if taken >= cut:
                    break
                fields: dict[str, Any] = {}
                if said.stuck and not stage.procedure:
                    taken += len(said.stuck) + 16
                    fields["stuck"] = ""
                if said.confused and any(_alike(said.confused, t) for t in said.turns):
                    taken += len(said.confused) + 16
                    fields["confused"] = ""
                turns: list[str] = []
                for n, turn in enumerate(said.turns):
                    left = len(turns) + len(said.turns) - n - 1
                    if (
                        taken < cut
                        and left >= _DISTINCT_TURNS
                        and any(_alike(turn, t) for t in turns)
                    ):
                        taken += len(turn) + 4
                        continue
                    turns.append(turn)
                if len(turns) != len(said.turns):
                    fields["turns"] = turns
                if fields:
                    examples[tag] = said.model_copy(update=fields)
            if examples != stage.examples:
                update["examples"] = examples
        stages.append(stage.model_copy(update=update) if update else stage)
    if taken == 0:
        return None
    return CallScript.model_validate(script.model_copy(update={"stages": stages}).model_dump())


async def fitted_to_target(
    context: ScriptContext, script: CallScript
) -> tuple[CallScript, PromptSize | None]:
    """The written script trimmed toward the script's target (`prompt_size.
    SCRIPT_TARGET_CHARS`), with its last measure (`measured`, `script_builder.job_size`).

    Only repetition and example lines are taken (`trimmed_examples`, which never takes the
    call language's own turns below the minimum): a step's actions are the call's task, and
    the target is a length the calls are faster and steadier under, not a refusal (28 Nov
    2026: 11,472 characters against 8,000)."""
    size = await measured(context, script)
    for _ in range(_FIT_ROUNDS):
        if size is None or not size.over_target:
            break
        cut = size.script_chars - SCRIPT_TARGET_CHARS + 50
        shorter = trimmed_repetition(script, cut) or trimmed_examples(script, cut, context.language)
        if shorter is None:
            break
        script = shorter
        size = await measured(context, script)
    return script, size


def over_plan_left(context: ScriptContext) -> list[LeftOut]:
    """Each of the owner's steps the step limit could not hold."""
    plan = context.owner_plan
    return [
        LeftOut(
            "stages",
            "",
            f'Only {MAX_SCRIPT_STAGES} steps fit a script, so "{step.name}" is not in it; '
            "merge two steps or take one out to make room.",
            unfixed=True,
        )
        for step in (plan.over if plan is not None else ())
    ]


def _failed_note(refused: ProblemError) -> str:
    if refused.code == ANSWER_UNUSABLE_CODE:
        return UNUSABLE_NOTE
    note = " ".join(p for p in (refused.detail, refused.remediation) if p)
    return note or script_proposals.FAILED_NOTE


def _disclosure(result: WriteResult) -> str | None:
    """A request the standby answered is disclosed with the draft (D-127 G-6)."""
    return next(
        (
            spent.capability.disclosure
            for spent in result.spends
            if not isinstance(spent, ProblemError) and spent.capability.disclosure
        ),
        None,
    )


async def _write(holder: _Holder, kind: HolderKind, started: float) -> str:
    """Write, check, store and meter one holder's draft. Whatever stops it, before the first
    request or after the last, ends the draft: the job is claimed once, so a draft left
    "writing" would hold the page until it went stale and leave a first run with no script."""
    unmetered: list[Any] = []
    try:
        return await _write_draft(holder, kind, started, unmetered)
    except Exception:
        log.exception("holder_script_crashed", extra={holder.log_key: str(holder.holder_id)})
        if unmetered:
            async with tenant_session(holder.tenant_id) as session:
                await meter(session, holder.tenant_id, unmetered)
        await _fail(holder, workspace.FAILED_NOTE, reason="crashed")
        await _ready_made_if_asked(holder)
        return "failed"


async def _notes_offered(
    session: AsyncSession,
    holder: _Holder,
    kind: HolderKind,
    context: ScriptContext,
    unneeded: Sequence[str],
) -> None:
    """The details the calls note that no part of the goal needs, kept with the goal they were
    read from and offered to be dropped, which only the owner does. A list that came with the
    trade had the owner asked where to fit a place and a size their goal already settles."""
    from apps.workers.field_suggestions import offer_request_details

    held = {"of": goal_digest(context.main_task), "labels": list(unneeded)}
    await keep_reading(session, kind, holder.holder_id, UNNEEDED_KEY, held)
    await offer_request_details(session, kind, holder.holder_id)


async def _write_draft(
    holder: _Holder, kind: HolderKind, started: float, unmetered: list[Any]
) -> str:
    """`unmetered` holds what was paid for and not yet recorded, for `_write` to record when
    this raises."""
    tenant_id = holder.tenant_id
    log_ids = {holder.log_key: str(holder.holder_id)}
    context = await holder_context(tenant_id, kind, holder.holder_id)
    try:
        await _phase(holder, "writing")
    except _DraftStoppedError:
        log.info("holder_script_cancelled", extra={**log_ids, "spends": 0})
        return "cancelled"
    try:
        request = write_request(context, started)
    except ProblemError as refused:
        # The part was there when it was asked for and the script has changed since.
        log.info("holder_script_part_refused", extra={**log_ids, "reason": refused.code})
        await _fail(holder, _failed_note(refused), reason=refused.code)
        return "refused"
    try:
        async with metered_if_stopped(tenant_id):
            result = await write_script(request)
    except WriteRefusedError as refused:
        log.info("holder_script_refused", extra={**log_ids, "reason": refused.refused.code})
        async with tenant_session(tenant_id) as session:
            await meter(session, tenant_id, refused.spends)
        await _fail(holder, _failed_note(refused.refused), reason=refused.refused.code)
        await _ready_made_if_asked(holder)
        return "refused"
    unmetered.extend(result.spends)
    try:
        await _phase(holder, "checking")
    except _DraftStoppedError:
        async with tenant_session(tenant_id) as session:
            await meter(session, tenant_id, result.spends)
        unmetered.clear()
        log.info("holder_script_cancelled", extra={**log_ids, "spends": len(result.spends)})
        return "cancelled"
    result.script, _size = await fitted_to_target(context, result.script)
    # Cut to its length, a script may have lost the very line its owner would be asked about.
    words = script_history.words_of(result.script.model_dump(mode="json"))
    asked = [one for one in result.left_out if not one.unfixed or still_stands(one.rule, words)]
    left_out = [*asked, *over_plan_left(context)]
    why = {"step_outcomes": task_steps_note(result.task_plan)} if result.task_plan else {}
    why.update(result.changed)
    # Until it has been tried a draft may still change, so where that is asked for its owner goes
    # on reading "checking" and the try says when it is ready (`script_sim_gate`).
    waits = get_settings().script_draft_shown_after_try and bool(result.script.stages)
    update = {
        "status": "drafting" if waits else "ready",
        "script": result.script.model_dump(mode="json"),
        "disclosure": _disclosure(result),
        "left_out": script_proposals.left_out_record(left_out),
        "why": why,
    }
    # A completed run is money spent: metered in the same transaction that stores the draft.
    async with tenant_session(tenant_id) as session:
        await _hold(session, holder)
        stored = await _store(session, holder, update)
        if stored and result.plan is not None and result.plan.traced:
            await _notes_offered(session, holder, kind, context, result.plan.unneeded)
            read = {"of": goal_digest(context.main_task), "parts": kept_parts(result.plan.parts)}
            await keep_reading(session, kind, holder.holder_id, GOAL_KEY, read)
        if stored:
            await _save_if_asked(session, holder, result.script)
            await _save_if_rewrite(session, holder, result.script, clean=not left_out)
            # A draft left for the owner's review is tried on simulated callers first (W3.4);
            # one saved at once (the first run's, a rewrite's) has nobody waiting to review it.
            queued = await queue_try(
                session,
                kind=kind,
                tenant_id=tenant_id,
                holder_id=holder.holder_id,
                proposal_id=holder.proposal_id,
            )
            if waits and not queued:
                await _store(session, holder, {"status": "ready"})
        await meter(session, tenant_id, result.spends)
    unmetered.clear()
    log.info(
        "holder_script_written",
        extra={
            **log_ids,
            "stored": stored,
            "mode": request.mode,
            "requests": len(result.spends),
            "left": len(left_out),
            "seconds": round(time.monotonic() - started, 1),
        },
    )
    return "ready" if stored else "not_pending"


__all__ = [
    "UNUSABLE_NOTE",
    "draft_campaign_script",
    "draft_line_script",
    "over_plan_left",
    "write_request",
]
