"""What a judged draft's plan and script become, in code (`workers/draft_judge`).

A part of the goal no step does gets its step, in the goal's order and before the close; of two
steps with one job the later goes, and what it did goes to the one that stays; and the script keeps
every other step word for word.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import replace

from whyb_shared.call_script import MAX_SCRIPT_STAGES, SPECIAL_TARGETS, CallScript

from apps.api.agents.script_plan import PlanStep, ScriptPlan, skeleton, step_key
from apps.workers.goal_reading import Part, step_of


def _numbered(steps: Iterable[PlanStep]) -> tuple[PlanStep, ...]:
    """`steps` with their numbers in call order, a side step sharing its home's."""
    out: list[PlanStep] = []
    number, was = 0, None
    for step in steps:
        if not step.side or number == 0 or (was is not None and step.number != was):
            number += 0 if step.side and number else 1
        was = step.number
        out.append(replace(step, number=max(number, 1)))
    return tuple(out)


def _place(goal: str, words: str) -> int:
    return " ".join(goal.split()).casefold().find(" ".join(words.split()).casefold())


def with_parts(
    plan: ScriptPlan, missing: Sequence[Part], goal: str
) -> tuple[ScriptPlan, tuple[str, ...]]:
    """`plan` with a step for each of `missing`, where the goal has it, and the keys of the steps
    put in. A part with no plain words, or with no room left for a step, is left out."""
    parts = list(plan.parts)
    steps = list(plan.steps)
    taken = set(plan.keys)
    added: list[str] = []
    for part in missing:
        if len(steps) >= MAX_SCRIPT_STAGES:
            break
        at = parts.index(part) if part in parts else len(parts)
        made = step_of(part)
        if made is None:
            continue
        if at == len(parts):
            parts.append(part)
        mine = _place(goal, part.words)
        close = len(steps) - 1
        before = [
            i + 1
            for i, s in enumerate(steps[: max(close, 0)])
            if s.parts and _place(goal, parts[s.parts[0]].words) < mine
        ]
        where = max(before, default=0)
        # A scenario of the step before it stays with that step.
        while where < close and steps[where].side:
            where += 1
        key = step_key(made.name, taken)
        ways = () if where else steps[0].ways_out if steps else ()
        if not where and steps:
            steps[0] = replace(steps[0], ways_out=())
        steps.insert(
            where,
            PlanStep(
                key=key,
                name=made.name,
                intent=made.does,
                number=1,
                outcome=made.outcome,
                ways_out=ways,
                parts=(at,),
            ),
        )
        added.append(key)
    out = replace(plan, steps=_numbered(steps), parts=tuple(parts))
    return out, tuple(added)


def without_same(
    plan: ScriptPlan, pairs: Sequence[tuple[str, str]]
) -> tuple[ScriptPlan, tuple[str, ...]]:
    """`plan` with one step for each of `pairs` (keys, the earlier first), and the keys of the
    steps that now do both. The close stays whatever it repeats: it is where the call ends."""
    steps = {s.key: s for s in plan.steps}
    close = plan.close
    changed: list[str] = []
    goes: dict[str, str] = {}
    for first, second in pairs:
        keep, drop = (
            (second, first) if close is not None and second == close.key else (first, second)
        )
        if keep not in steps or drop not in steps or steps[drop].side or steps[keep].side:
            continue
        # Two steps left are the fewest a call has.
        if sum(not s.side for s in steps.values()) <= 2:
            break
        kept, gone = steps[keep], steps.pop(drop)
        goes[drop] = keep
        theirs = tuple(p for p in gone.parts if p not in kept.parts)
        intent = " ".join((kept.intent, gone.intent)) if theirs else kept.intent
        steps[keep] = replace(
            kept,
            intent=intent,
            outcome=gone.outcome if theirs and not (close and keep == close.key) else kept.outcome,
            parts=(*kept.parts, *theirs),
            finds=tuple(dict.fromkeys((*kept.finds, *gone.finds))),
            collect=tuple(dict.fromkeys((*kept.collect, *gone.collect))),
            ways_out=tuple(dict.fromkeys((*kept.ways_out, *gone.ways_out))),
        )
        if theirs:
            changed.append(keep)
    if not goes:
        return plan, ()

    def now(key: str) -> str:
        while key in goes:
            key = goes[key]
        return key

    kept_steps = [
        replace(
            s,
            ways_out=tuple(
                w
                for w in dict.fromkeys(replace(w, to=now(w.to)) for w in s.ways_out)
                if w.to != s.key
            ),
            otherwise=now(s.otherwise) if s.otherwise else "",
        )
        for s in plan.steps
        if s.key in steps
        for s in [steps[s.key]]
    ]
    return replace(plan, steps=_numbered(kept_steps)), tuple(
        k for k in dict.fromkeys(changed) if k in steps
    )


def rebuilt(script: CallScript, plan: ScriptPlan, instructions: Mapping[str, str]) -> CallScript:
    """`script` laid out as `plan` is: each step it has word for word, each new one with its
    intent to stand until it is written. `instructions`: what a step that took over another's job
    does now."""
    laid = skeleton(plan, script)
    have = {s.id: s for s in script.stages}
    keys = {s.id for s in laid.stages}
    stages = []
    for stage in laid.stages:
        old = have.get(stage.id)
        if old is None:
            stages.append(stage)
            continue
        stages.append(
            old.model_copy(
                update={
                    "step": stage.step,
                    "instruction": instructions.get(stage.id, old.instruction),
                    "collect": list(dict.fromkeys((*old.collect, *stage.collect))),
                    "branches": [
                        b for b in old.branches if b.target in SPECIAL_TARGETS or b.target in keys
                    ]
                    or stage.branches,
                    "otherwise": old.otherwise
                    if old.otherwise in keys or old.otherwise in SPECIAL_TARGETS
                    else stage.otherwise,
                }
            )
        )
    return CallScript.model_validate(laid.model_copy(update={"stages": stages}).model_dump())


__all__ = ["rebuilt", "with_parts", "without_same"]
