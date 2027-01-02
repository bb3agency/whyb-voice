"""THE way a holder's call script is written or changed: `write_script(request)` (DESIGN §3.3).

Every path that writes a script's words comes through here, with its context from the one
loader (`workers/script_context`): the campaign and line writer's first script, "Generate
again", Pip's asks, one-part asks and flow asks (`workers/campaign_script`), the rewrite under
the current rules and the first run's draft that rides on it, the repair of a saved script's
faulted lines (`workers/script_heal`), the step outcomes (`workers/step_outcomes`) and the
practice-test fixes (`agents/test_fixes`).

The modes:

- `whole`: build the plan (`agents/script_plan`), then write every step, the frame and the
  opening;
- `steps`: write the named steps again, keeping the rest of the script exactly as it is;
- `lines`: targeted repair of the lines at named paths, still through the step writer, only
  those fields taken from its answer;
- `outcomes`: the step outcomes' own request, through the same ladder and budget;
- `part`: one part outside the steps that holds the business's facts or has no words yet: the
  facts of the owner's words (`workers/owner_facts`), or that field of the frame;
- `opening`: the opening line (`workers/opening_line.write_opening`);
- `edit`: an owner's free-form change to a saved script (W3.7). One small request maps the
  change to the places it touches (`edit_map`); only those steps and lines are written, and
  every other part of the script is the saved one, byte for byte (`_only_where_mapped`). A
  change that reshapes the call (a step added, removed or moved, the whole script rewritten)
  or that names no place is written `whole` instead.

Structure is code's, words are the model's: a step is written by its own small request
(`workers/step_writer`), the script is assembled by one applier (`laid`), checked by one
adapter (`checked`, the seam the check registry replaces), and only the steps a check names
are written again, at most the console's `campaign_script_repair_rounds` times, told exactly
what failed. What still fails
is a warning on that step, never thrown away. Every paid or refused request is returned for
the caller to meter (hard rule 7).
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from collections import Counter
from collections.abc import AsyncIterator, Callable, Collection, Mapping, Sequence
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass, field, replace
from typing import TYPE_CHECKING, Any, Final, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import (
    MAX_PROCEDURE_STEPS,
    MAX_SCENARIO_QA,
    MAX_SCRIPT_OBJECTIONS,
    MAX_SCRIPT_STAGES,
    MAX_STAGE_BRANCHES,
    PROCEDURE_STEP_MAX,
    STAGE_DETAIL_MAX,
    STAGE_TITLE_MAX,
    CallScript,
    ConversationStage,
    FaqEntry,
    Objection,
    ProcedureStep,
    ScenarioQa,
    ScriptPolicies,
    actions_in_step,
    check_wait,
    guides,
    is_example_led,
)
from whyb_shared.call_words import LivePattern, say
from whyb_shared.config import setting_default
from whyb_shared.device_paths import named_platforms
from whyb_shared.opening_notices import OpeningNotices
from whyb_shared.spoken_guard import (
    ENGLISH_RUN,
    OWN_SCRIPT_RULE,
    english_problem,
    has_indic_letters,
    own_script_problem,
    reads_as_romanised,
    said_as_read,
)
from whyb_shared.spoken_style import prompt_example_line

from apps.api.agents import script_checks, script_proposals
from apps.api.agents.asked_things import asked_in
from apps.api.agents.business_fit_rails import (
    with_sensitive_rails,
    with_sensitive_steps,
    without_unfitting_rails,
)
from apps.api.agents.call_rules import (
    ANSWERED_CALL_RULE,
    PLACED_FIRST_STAGE_RULE,
    task_first_problem,
)
from apps.api.agents.linked_details import (
    ASKED_FIRST,
    GIVEN_RULE,
    given_rule,
    unhurried,
)
from apps.api.agents.owner_plan import (
    OwnerPlan,
    name_key,
    numbered_items,
    opening_folded,
    owner_plan,
    unguided,
)
from apps.api.agents.owner_plan_shapes import (
    ADOPTION_REASON_FIELD,
    adoption_call,
    adoption_framed,
    adoption_in_place,
    device_grouped,
    device_scenarios,
    fitted_split,
    owner_reason_answers,
    owner_reasons,
    route_step,
    with_noted_details,
    with_owner_routes,
)
from apps.api.agents.owner_plan_text import (
    SECTION_BUDGET,
    action_parts,
    checkpoint_points,
    device_ways,
    every_step_rules,
    owner_answers,
    owner_cases,
    owner_head,
    owner_routes,
    owner_sections,
    owner_steps,
    part_for,
    routes_only,
    stuck_rules,
    with_points,
)
from apps.api.agents.owner_words import named_items, owner_tasks
from apps.api.agents.retired_lines import retired_line_problem
from apps.api.agents.screen_steps import on_screen
from apps.api.agents.script_lint import (
    LintContext,
    agent_lines,
    answered_opening_problem,
    instruction_fields,
    kept_step,
    line_language,
    offers_call_back,
    screen_labels,
    split_actions,
    unbacked_screen_problems,
    unbacked_thing_problems,
    unknown_figure,
    unsupported_answer_problems,
)
from apps.api.agents.script_plan import (
    PlanStep,
    ScriptPlan,
    outline_problems,
    owner_notes,
    plan_from_owner,
    plan_from_playbook,
    plan_from_script,
    skeleton,
    with_base_ids,
    with_required_ways,
)
from apps.api.agents.script_questions import named_language, owner_question
from apps.api.agents.script_shape import (
    coverage_problems,
    covers,
    finished_outcome,
    finished_outcomes,
    goal_unreached_problems,
    repeated_action_problems,
    structure_problems,
    unfinished_step_problems,
)
from apps.api.agents.script_structure import policies_for_job, settled
from apps.api.agents.talk_checks import settles_a_time, talk_problems
from apps.api.agents.turn_checks import asks_question, content_words
from apps.api.agents.typed_names import script_names_as_typed, typed_names
from apps.api.billing.ai_quota import new_assist_ref
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_JOB_TIMEOUT_S
from apps.api.core.settings import get_settings
from apps.api.crm import assist as crm_assist
from apps.api.db.session import tenant_session
from apps.api.tenancy.business_copy import provider_problem
from apps.workers.answered_lines import lines_to_read, read_placed
from apps.workers.answers_first import answered_or_out, in_their_language, without_promises
from apps.workers.asked_details import read_steps
from apps.workers.call_language import is_english
from apps.workers.campaign_script_ask import (
    OUTLINE_MAX_TOKENS,
    TASK_STEPS_FORMAT,
    TASK_STEPS_INSTRUCTION,
    TASK_STEPS_MAX_TOKENS,
    TONES,
    task_steps_request,
    task_steps_text,
)
from apps.workers.draft_judge import JudgeAsk, Shown, Verdict, judge
from apps.workers.draft_review import LINES_MAX, ReviewAsk, is_guiding, review
from apps.workers.extraction import ASSIST_LADDER_LEGS, PaidTurn
from apps.workers.generation import prompt_fingerprint
from apps.workers.goal_reading import (
    PARTS_READING,
    PARTS_SCHEMA,
    READING_INSTRUCTION,
    STEP_SCHEMA,
    Part,
    Reading,
    code_parts,
    is_remark,
    only_if_asked,
    parts_of,
    read_parts,
    reading_problems,
    settled_reading,
    unread,
)
from apps.workers.honest_answers import GAPS_MAX, HonestAsk, honest_answers
from apps.workers.judged_steps import rebuilt, without_same
from apps.workers.judged_steps import with_parts as with_goal_parts
from apps.workers.opening_line import WrittenOpening, opening_problems, write_opening
from apps.workers.owner_facts import find_facts, typed_words, with_owner_facts
from apps.workers.script_assist import (
    ANSWER_UNUSABLE_CODE,
    JsonAnswer,
    LeftOut,
    ScriptBrief,
    UnusableAnswerError,
    answers_into,
    ask_json,
    way_out_problems,
)
from apps.workers.script_context import ScriptContext
from apps.workers.step_writer import (
    CHECK_FIRST,
    STEP_INSTRUCTION,
    TAKE_ANY_TIME,
    Frame,
    StepAsk,
    StepWords,
    booking_notes,
    everyday,
    register_note,
    time_rule,
    write_frame,
    write_parts,
    write_step,
)

if TYPE_CHECKING:
    pass

log = get_logger(__name__)

Mode = Literal["whole", "steps", "lines", "part", "outcomes", "opening", "edit"]

#: Repairs of an outline that drops or bundles the owner's tasks. The structure is fixed here,
#: in one small request, before any step's words are written: a step written to a plan that
#: lacks a task is rewritten in vain, since only a new plan adds the step. The console's
#: `script_outline_repair_rounds`; this is its shipped default, read live at the request.
OUTLINE_REPAIR_ROUNDS: Final[int] = setting_default("script_outline_repair_rounds")
#: Steps written at once: parallel, without one account's model seeing a burst of twelve.
STEP_CONCURRENCY: Final = 6
#: One request's budget, at most: a step answer is short, so this is room, not a target.
REQUEST_TIMEOUT_S: Final = 50.0
#: A request starts only with this much left for it, so a job killed at the queue's
#: timeout never leaves a paid answer unmetered.
MIN_REQUEST_S: Final = 20.0
JOB_MARGIN_S: Final = 30.0

#: Anything a pass spent, paid or refused, for the caller's meter.
Spent = JsonAnswer[Any] | ProblemError


def request_timeout(started: float) -> float | None:
    """One request's budget starting now, or None when the job has too little left."""
    left = WORKER_JOB_TIMEOUT_S - JOB_MARGIN_S - (time.monotonic() - started)
    per = min(REQUEST_TIMEOUT_S, left / ASSIST_LADDER_LEGS)
    return per if per >= MIN_REQUEST_S else None


async def meter(session: AsyncSession, tenant_id: UUID, spends: Sequence[Spent]) -> None:
    """Meter every request a write spent, refusals included, under the script feature."""
    feature = crm_assist.ASSIST_FEATURE_SCRIPT_DRAFT
    for spent in spends:
        if isinstance(spent, ProblemError):
            await crm_assist.meter_refusal(
                session, tenant_id=tenant_id, refusal=spent, feature=feature
            )
            continue
        await crm_assist.meter_earlier(
            session, tenant_id=tenant_id, earlier=spent.earlier, feature=feature
        )
        await crm_assist.meter_assist(
            session,
            tenant_id=tenant_id,
            ref=new_assist_ref(),
            result=spent,
            model=spent.model,
            feature=feature,
        )


@asynccontextmanager
async def metered_if_stopped(tenant_id: UUID) -> AsyncIterator[None]:
    """Around a `write_script`: when it ends without a result (a crash, or the job's own time
    limit), the answers it had already paid for are metered here, as our cost, since the
    client got no script from them. A refusal carries its own spends (`WriteRefusedError`),
    so it passes untouched."""
    turns: list[PaidTurn] = []
    try:
        with answers_into(turns):
            yield
    except (WriteRefusedError, ProblemError):
        raise
    except (Exception, asyncio.CancelledError):
        if turns:
            log.warning("script_write_stopped", extra={"answers": len(turns)})
            async with tenant_session(tenant_id) as session:
                await crm_assist.meter_earlier(
                    session,
                    tenant_id=tenant_id,
                    earlier=turns,
                    feature=crm_assist.ASSIST_FEATURE_SCRIPT_DRAFT,
                )
        raise


@dataclass(frozen=True, slots=True)
class OutcomesAsk:
    """The step outcomes' own request (`workers/step_outcomes`): its text, instruction,
    strict format, and the parse and salvage that hold the answer to its code checks."""

    request: str
    instruction: str
    parse: Callable[[dict[str, Any]], Any]
    salvage: Callable[[dict[str, Any]], Any]
    json_format: dict[str, object]
    max_tokens: int
    task: str = "step_outcomes"


@dataclass(frozen=True, slots=True)
class WriteRequest:
    mode: Mode
    context: ScriptContext
    started: float = field(default_factory=time.monotonic)
    #: The script being changed; None writes from nothing (`whole` only).
    base: CallScript | None = None
    #: `steps`: the stage ids to write again.
    step_ids: tuple[str, ...] = ()
    #: `steps`: what each step must now do, by stage id (a practice test's good answer).
    notes: Mapping[str, str] = field(default_factory=dict)
    #: `lines`: the findings ("<path>: <rule>") to clear; only lines at their paths change.
    problems: tuple[str, ...] = ()
    #: `part`, `opening`: the parts written, by key (`script_proposals.PART_NAMES`); empty is
    #: every opening the holder speaks.
    parts: tuple[str, ...] = ()
    #: `lines`: the check the result is held to; default `checked` on the paths.
    check: Callable[[CallScript], list[str]] | None = None
    #: `whole`: plan from a model outline even when the script has a shape (the flow ask).
    outline: bool = False
    #: `steps`: only these stage fields are taken from the answer ("examples": the example
    #: turns alone, the instruction and actions kept word for word); None takes every one.
    fields: frozenset[str] | None = None
    outcomes: OutcomesAsk | None = None


@dataclass(slots=True)
class WriteResult:
    script: CallScript
    spends: list[Spent] = field(default_factory=list)
    left_out: list[LeftOut] = field(default_factory=list)
    plan: ScriptPlan | None = None
    #: How Pip read the main task's numbered list, when it did.
    task_plan: OwnerPlan | None = None
    #: `outcomes`: the answer's value.
    value: Any = None
    #: `edit`: what was changed where, by the review's row key (`stages.<id>` for a step,
    #: the part's name for any other), for its "What Pip changed" line.
    changed: dict[str, str] = field(default_factory=dict)


class WriteRefusedError(Exception):
    """No step could be written: the ladder's refusal, with what was spent before it."""

    def __init__(self, refused: ProblemError, spends: list[Spent]) -> None:
        super().__init__(refused.code)
        self.refused = refused
        self.spends = spends


# --- the one check adapter ---------------------------------------------------------------


def _example_lines(script: CallScript) -> list[tuple[int, str, str]]:
    out = []
    for i, stage in enumerate(script.stages):
        for tag, ex in stage.examples.items():
            base = f"stages.{i}.examples.{tag}"
            out += [(i, f"{base}.turns.{j}", t) for j, t in enumerate(ex.turns)]
            out += [
                (i, f"{base}.{name}", text)
                for name in ("confused", "stuck", "busy")
                if (text := getattr(ex, name))
            ]
    return out


#: How a person may reach the business, as an English line names it. A line in a call
#: language's own letters is not read here: its words belong in the registry's
#: `call_words.json` (`agents/script_checks`).
_CHANNELS: Final[dict[str, LivePattern]] = {
    "call": LivePattern(lambda: say("script_writer._CHANNELS.call"), re.I),
    "message": LivePattern(lambda: say("script_writer._CHANNELS.message"), re.I),
    "email": LivePattern(lambda: say("script_writer._CHANNELS.email"), re.I),
}


def _channel_problems(script: CallScript) -> list[str]:
    """An example turn that tells the person to reach the business by a way its step does not
    name: the Rytu Khata close of 26 Nov 2026 said "message us" where the owner wrote "call
    us with any doubt"."""
    found: list[str] = []
    for i, path, text in _example_lines(script):
        named = {
            c for c, pattern in _CHANNELS.items() if pattern.search(script.stages[i].instruction)
        }
        said = {c for c, pattern in _CHANNELS.items() if pattern.search(text)}
        if named and said - named:
            found.append(
                f"{path}: names a way to reach the business ({', '.join(sorted(said - named))}) "
                f"the step does not; say only {', '.join(sorted(named))}."
            )
    return found


def _help_call_back_problems(script: CallScript) -> list[str]:
    """A confused or stuck line that offers a call back. Those lines are the help the agent
    gives while it can still help; a call back is the step's last way out, after every way
    was tried (founder, 25 Nov 2026, `owner_plan.last_resort_condition`), and the Rytu Khata
    draft of 27 Nov 2026 offered one as the stuck hint."""
    found = []
    for i, stage in enumerate(script.stages):
        for tag, ex in stage.examples.items():
            for name in ("confused", "stuck"):
                if offers_call_back(getattr(ex, name)):
                    found.append(
                        f"stages.{i}.examples.{tag}.{name}: offers a call back; give one smaller "
                        "hint for the same action instead, since a call back comes only after "
                        "every way was tried."
                    )
    return found


#: A name of two or more capitalised Latin words ("Add Farm", "Home Screen"): how a screen
#: or button is written in a step's English instruction and actions. One word alone is too
#: often an ordinary sentence opener to be read as a name.
_NAME: Final = re.compile(r"\b[A-Z][\w'&-]*(?:\s+[A-Z][\w'&-]*)+")
_SENTENCE_START: Final = re.compile(r"(?:^|[.!?:;]\s+)$")


def _names(text: str) -> set[str]:
    """The screen and button names in `text`, a sentence's opening verb left off ("Tap Add
    Farm" names "Add Farm")."""
    out = set()
    for found in _NAME.finditer(text):
        name = found.group()
        if _SENTENCE_START.search(text[: found.start()]):
            name = name.partition(" ")[2]
        if " " in name.strip():
            out.add(name.strip().casefold())
    return out


def _stage_text(stage: ConversationStage) -> str:
    return " ".join(
        (stage.name, stage.instruction, *(f"{p.action}. {p.wait_for}" for p in stage.procedure))
    )


def _other_step_name_problems(script: CallScript, context: ScriptContext) -> list[str]:
    """An example line naming a screen or button that belongs to one other step: the Rytu
    Khata draft of 27 Nov 2026 had its expense step say "Please tap Add Farm.", the farm
    step's button. A name is a step's when exactly one step's instruction or actions name
    it; the business's and agent's names belong to every step."""
    texts = [_stage_text(s).casefold() for s in script.stages]
    shared = f"{context.brief.business_name} {context.brief.agent_name}".casefold()
    owner: dict[str, int] = {}
    for i, stage in enumerate(script.stages):
        for name in _names(f"{stage.instruction}. " + ". ".join(p.action for p in stage.procedure)):
            holders = [j for j, t in enumerate(texts) if re.search(rf"\b{re.escape(name)}\b", t)]
            if holders == [i] and name not in shared:
                owner[name] = i
    found = []
    for i, path, line in _example_lines(script):
        said = line.casefold()
        for name, j in owner.items():
            if j != i and re.search(rf"\b{re.escape(name)}\b", said):
                found.append(
                    f'{path}: names "{name}", which is step "{script.stages[j].name}"\'s; '
                    "keep each line to this step's own action."
                )
    return found


def example_problems(script: CallScript, context: ScriptContext) -> list[str]:
    """What the check registry does not read on the example turns: a provider's name (D-679)
    and a retired stock line, a way to reach the business or a call back the step does not
    give, another step's screen or button, and a guide step with no example turns in a call
    language."""
    owners = context.owners_words
    found = [
        p
        for _i, path, text in _example_lines(script)
        for p in (provider_problem(path, text, allowed=owners), retired_line_problem(path, text))
        if p
    ]
    found += _channel_problems(script)
    found += _help_call_back_problems(script)
    found += _other_step_name_problems(script, context)
    for i, stage in enumerate(script.stages):
        if stage.mode != "guide":
            continue
        missing = [
            tag
            for tag in context.languages
            if not (tag in stage.examples and stage.examples[tag].turns)
        ]
        if missing and not stage.sounds_like.strip():
            found.append(f"stages.{i}.examples: no example turns in {', '.join(missing)}.")
    return found


def writer_lint(context: ScriptContext) -> LintContext:
    """The holder's lint context with the owner's own words (`LintContext.owner_text`) and
    their current script (`LintContext.kept`), whose screens and buttons are the real ones."""
    return replace(
        context.lint(),
        owner_text=context.owners_words,
        kept=context.kept_text,
        kept_steps=context.kept_steps,
        kept_figures=context.kept_figures,
    )


def checked(
    script: CallScript, context: ScriptContext, *, before: CallScript | None = None
) -> list[str]:
    """What a written script's steps are rewritten for, as "<path>: <rule>" findings: the one
    check registry's repairable findings (`script_checks.writer_findings`, with the holder's
    lint context and the owner's plan), a step answer no fact or source ties to
    (`script_lint.unsupported_answer_problems`), a password, fee, branch or document no fact
    names (`script_lint.unbacked_thing_problems`), a screen, button or phone fix no source and
    no current script gives (`script_lint.unbacked_screen_problems`), an instruction written
    in a call language's letters, the ways out every placed call needs, the example turns' own
    (`example_problems`), and a step that does an earlier step again or stops before what it,
    or the call's goal, must reach (`script_shape`). Those last are read here rather than in
    the registry, which the healer of kept scripts also runs: they are fixed while Pip writes,
    never by rewriting a script the owner kept.
    With `before` (a change), a finding the script already had is the owner's, not the
    writer's. What no step rewrite can mend is warned by `_off_step_warnings`."""
    found = list(_found_by(script, context))
    if before is None:
        return found
    had = {_where(p, before) for p in checked(before, context)}
    return [p for p in found if _where(p, script) not in had]


def _found_by(script: CallScript, context: ScriptContext) -> dict[str, str]:
    """Every finding of `checked`, by its text, with the check that made it: a registry check's
    id, or the name here of one only the writer runs."""
    registry = script_checks.CheckContext(lint=writer_lint(context), plan=context.owner_plan)
    made = {f.text: f.check for f in script_checks.run(script, registry)}
    found = {p: made.get(p, "") for p in script_checks.writer_findings(script, registry)}
    english = [
        problem
        for path, text in instruction_fields(script)
        # A push-back answer is said in the call language, as the frame writer writes it
        # (`own_letters` reads it so): held to English here too, its repair could never
        # pass both, and the frame's invented answers stayed (28 Nov 2026).
        if not path.startswith("objections.") and (problem := english_problem(path, text))
    ]
    # Read here, not in the registry: a saved script is checked against the owner's facts
    # without the sources its answers, its things and its screens may rest on.
    by_writer: dict[str, Sequence[str]] = {
        "unsupported_answer": unsupported_answer_problems(script, registry.lint),
        "unbacked_thing": unbacked_thing_problems(script, registry.lint),
        "unbacked_screen": unbacked_screen_problems(script, registry.lint),
        "romanised_instruction": english,
        "way_out": way_out_problems(script) if context.placed else (),
        "example": example_problems(script, context),
        **talk_problems(script, registry.lint),
        "repeated_action": repeated_action_problems(script),
        "unfinished_step": unfinished_step_problems(script),
        "goal_unreached": goal_unreached_problems(script, context.goal or script.goal),
    }
    for check, problems in by_writer.items():
        for problem in problems:
            found.setdefault(problem, check)
    return found


def _where(problem: str, script: CallScript) -> tuple[str, str]:
    """A finding by its place (a step by id) and what it says, so the same finding on the
    same line is recognised across two versions of a script."""
    return script_proposals.finding_key(problem, script), problem.partition(": ")[2]


def _field_of(problem: str) -> str | None:
    """The stage field a finding's path names (`stages.3.procedure.1.action`: procedure)."""
    parts = problem.partition(": ")[0].split(".")
    return parts[2] if len(parts) > 2 else None


def by_step(problems: Sequence[str], script: CallScript) -> dict[str, list[str]]:
    """Findings by the stage id they are on; a finding on no stage is left out."""
    out: dict[str, list[str]] = {}
    for problem in problems:
        path = problem.partition(": ")[0].split(".")
        if path[0] == "stages" and len(path) > 1 and path[1].isdigit():
            index = int(path[1])
            if index < len(script.stages):
                out.setdefault(script.stages[index].id, []).append(problem)
    return out


# --- the one applier ---------------------------------------------------------------------

#: The fields of a stage the step writer's answer fills, by the path part that names them.
_WORD_FIELDS: Final[dict[str, tuple[str, ...]]] = {
    "instruction": ("instruction",),
    "procedure": ("procedure",),
    "examples": ("examples", "sounds_like", "scripts"),
    "sounds_like": ("examples", "sounds_like", "scripts"),
    "scripts": ("examples", "sounds_like", "scripts"),
    "qa": ("qa",),
}


def stage_with(
    stage: ConversationStage, words: StepWords, *, only: frozenset[str] | None = None
) -> ConversationStage:
    """`stage` with `words` laid on it: everything when `only` is None, else only the
    fields `only` names (`_WORD_FIELDS`). The legacy `sounds_like` and `scripts` lines go
    once examples replace them, so the in-call model is never shown both."""
    update: dict[str, Any] = {
        "instruction": words.instruction,
        "procedure": list(words.procedure),
        "examples": words.examples,
        "sounds_like": "",
        "scripts": {},
        "qa": list(words.qa),
    }
    if only is not None:
        allowed = {name for part in only for name in _WORD_FIELDS.get(part, ())}
        update = {k: v for k, v in update.items() if k in allowed}
    if "examples" in update and not words.examples:
        # An answer with no examples never wipes the lines a step already had.
        for name in ("examples", "sounds_like", "scripts"):
            update.pop(name, None)
    return _fitted({**stage.model_dump(), **update})


def _fitted(data: dict[str, Any]) -> ConversationStage:
    """The stage, its instruction cut at a word boundary when it and the pointers the
    compiler adds (`call_script.examples_pointer`, the scenario pointer) would not fit the
    engine's step detail (`STAGE_DETAIL_MAX`)."""
    instruction = str(data["instruction"])
    while True:
        try:
            return ConversationStage.model_validate({**data, "instruction": instruction})
        except ValueError:
            words = instruction.split()
            if len(words) <= 3:
                raise
            instruction = " ".join(words[: max(3, len(words) - 8)]).rstrip(",;:") + "."


def laid(
    script: CallScript,
    words: Mapping[str, StepWords],
    *,
    only: Mapping[str, frozenset[str]] | None = None,
) -> CallScript:
    """`script` with each stage whose id `words` holds rewritten by `stage_with`, nothing
    else changed. The one applier: whole scripts, rewritten steps and line repairs alike."""
    stages = [
        stage_with(stage, words[stage.id], only=(only or {}).get(stage.id))
        if stage.id in words
        else stage
        for stage in script.stages
    ]
    return CallScript.model_validate(script.model_copy(update={"stages": stages}).model_dump())


def _at_path(data: Any, path: str, value: str) -> bool:
    *parents, last = path.split(".")
    node = data
    for part in parents:
        if isinstance(node, list) and part.isdigit() and int(part) < len(node):
            node = node[int(part)]
        elif isinstance(node, dict) and part in node:
            node = node[part]
        else:
            return False
    key: Any = int(last) if last.isdigit() else last
    if isinstance(node, dict) and isinstance(node.get(key), str):
        node[key] = value
        return True
    if (
        isinstance(node, list)
        and isinstance(key, int)
        and key < len(node)
        and isinstance(node[key], str)
    ):
        node[key] = value
        return True
    return False


def with_parts(script: CallScript, parts: Mapping[str, str]) -> CallScript:
    """`script` with each string at a path in `parts` replaced; a path to anything but a
    string, or one that would not validate, is left as it was."""
    out = script
    for path, value in parts.items():
        data = out.model_dump(mode="json")
        if not _at_path(data, path, value):
            continue
        try:
            out = CallScript.model_validate(data)
        except ValueError:
            log.info("script_part_not_applied", extra={"path": path.split(".")[0]})
    return out


# --- plans -------------------------------------------------------------------------------

OUTLINE_INSTRUCTION: Final = (
    "You plan the steps of a phone call by an AI voice agent: the order the call goes in "
    "after its opening line. The opening line has already greeted the person, said who is "
    "calling and why, and asked whether now is a good time, so the first step starts from "
    "their answer. Return one entry per step, in call order, at most 10: `name` is 1 to 4 "
    "plain words; `does` says in one or two plain English sentences what the agent does in "
    "it; `outcome` is one sentence saying what is true once it is done, checkable from what "
    "the person says; `ways_out` only where the person may say something that sends the call "
    'elsewhere: `when` in a few words and `to` another step\'s name, "end" or "call_back" '
    "(a call back only for someone who still cannot after being guided step by step). A call "
    "back, an end or a transfer is never a step of its own. Each separate thing the call asks "
    "the person to do is its own step, in the order the call gives them, and no step does two "
    "of them, nor asks two questions: three things to find out are three steps. No two steps "
    "ask the same thing, and no step "
    "only announces what comes next. `name` is what an owner would call the step, never an id. "
    "A call that walks them through a phone, an app or a website "
    "has such a step before their first action, when there is room: what they want from it and "
    "how far they have got. `tasks` lists the number of the owner's task a step does, "
    "at most one, or [] "
    "for a step that does none. The last step closes the call on the one next thing: it "
    "never asks them to confirm that everything is done and never says that it is, since "
    "only what they said on the call shows that. "
    f"{READING_INSTRUCTION} Return ONLY JSON."
)

#: The outline's answer: the task-steps shape, each step also naming the owner's task it
#: does, so code can hold the outline to one step per task in the owner's order.
OUTLINE_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "call_outline",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                **PARTS_SCHEMA,
                "steps": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"},
                            "does": {"type": "string"},
                            "outcome": {"type": "string"},
                            "ways_out": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "when": {"type": "string"},
                                        "to": {"type": "string"},
                                    },
                                    "required": ["when", "to"],
                                    "additionalProperties": False,
                                },
                            },
                            "tasks": {"type": "array", "items": {"type": "integer"}},
                            **STEP_SCHEMA,
                        },
                        "required": ["name", "does", "outcome", "ways_out", "tasks", *STEP_SCHEMA],
                        "additionalProperties": False,
                    },
                },
            },
            "required": [*PARTS_SCHEMA, "steps"],
            "additionalProperties": False,
        },
    },
}

#: A close that has the agent declare or ask that the whole job is done: the 27 Nov 2026
#: founder call heard "all done" with steps left, and the 28 Nov first run planned "Confirm
#: all steps are done" as its last step.
_ALL_DONE: Final = LivePattern(lambda: say("script_writer._ALL_DONE"), re.IGNORECASE)


#: A step that has the person do something on a screen; at the close, after the owner's last
#: task, it is a task nobody asked for (the 29 Nov 2026 draft's "Show Dashboard", after the
#: goal step, ended the call).
_HAS_THEM_DO: Final = LivePattern(lambda: say("script_writer._HAS_THEM_DO"), re.IGNORECASE)


def outline_task_problems(raw: dict[str, Any], tasks: Sequence[str]) -> list[str]:
    """What an outline answer gets wrong of the owner's tasks (`outline_tasks`): a step doing
    two, a task with no step, one in two steps or out of order; a step with no outcome; and a
    close that declares or asks that everything is done, or has them do a task none of the
    owner's. Sent back as the repair's problems."""
    steps = raw.get("steps")
    if not isinstance(steps, list) or not steps:
        return []
    problems: list[str] = []
    placed: list[int] = []
    for index, step in enumerate(steps):
        if not isinstance(step, dict):
            continue
        done = [n for n in step.get("tasks") or [] if isinstance(n, int) and 1 <= n <= len(tasks)]
        if len(done) > 1:
            listed = " and ".join(f'{n} ("{tasks[n - 1]}")' for n in done)
            problems.append(f"steps.{index}: does tasks {listed}; give each its own step")
        if not str(step.get("outcome") or "").strip():
            problems.append(f"steps.{index}: has no outcome; say what is true once it is done")
        placed += done
    for number, task in enumerate(tasks, 1):
        count = placed.count(number)
        if count == 0:
            problems.append(f'task {number} ("{task}") has no step; add one in its place')
        elif count > 1:
            problems.append(f'task {number} ("{task}") is in {count} steps; keep it in one')
    if placed != sorted(placed):
        problems.append("the steps do the owner's tasks out of their order; keep the order")
    last = steps[-1]
    if isinstance(last, dict) and _ALL_DONE.search(
        f"{last.get('name', '')} {last.get('does', '')}"
    ):
        problems.append(
            f"steps.{len(steps) - 1}: has them confirm, or says, that everything is done; "
            "close by thanking them and saying the one next thing"
        )
    elif (
        isinstance(last, dict)
        and tasks
        and len(steps) > 1
        and not last.get("tasks")
        and _HAS_THEM_DO.search(str(last.get("name") or ""))
    ):
        problems.append(
            f'steps.{len(steps) - 1}: the close has them do "{last.get("name", "")}", which is '
            "none of the owner's tasks; close by thanking them, with no task after the last of "
            "the owner's"
        )
    return problems


#: What the outline is told when code lays the adoption steps before it (`shaped`).
ADOPTION_OUTLINE_NOTE: Final = (
    "This call checks whether the person has started using what the business offers. Code "
    "writes the steps that ask whether they use it already and why not yet, and the benefit "
    "that answers their reason; plan only what comes after: each set-up action, then their "
    "first real use, then the close. No step pitches it or checks their interest."
)


#: What the outline is told when the owner's request is laid out under headings: each step's
#: own part is found by its name (`owner_plan_text.part_for`).
OWNER_PARTS_OUTLINE_NOTE: Final = (
    "The owner's request is laid out in named parts, some with named sub-steps. Give each "
    "part or sub-step the call goes through its own step, named as the owner names it, in "
    "their order, with the ways out they write; where there is no room, join neighbouring "
    "sub-steps into one step named for both. A part of rules, answers or details to note is "
    "not a step."
)


#: The outline's room where code adds a step per phone to the owner's parts laid per phone.
#: Joining a part that has the person do nothing first keeps every action its own turn.
OUTLINE_ROOM_NOTE: Final = (
    "Code gives {parts} one more step for each phone, so plan at most {room} steps. Where "
    "the owner's parts are more, first join a part that only has them open it and sends the "
    "call on with the part after it, and only then two neighbouring sub-steps; name a joined "
    'step for both, "<first part> and <second part>", and keep each action its own turn.'
)


def outline_room(context: ScriptContext) -> str:
    """`OUTLINE_ROOM_NOTE` for a request that lays a part per phone and names two phones or
    more, "" otherwise: told nothing, the outline kept every part and left the split no room
    (`owner_plan_shapes.fitted_split` still makes it, by joining two parts in code)."""
    text = " ".join((context.main_task, context.request, *context.brief.facts))
    devices = named_platforms(text)
    per_phone = [
        s.name for s in owner_sections(context.owners_words) if len(device_ways(s.body)) > 1
    ]
    if len(devices) < 2 or not per_phone:
        return ""
    return OUTLINE_ROOM_NOTE.format(
        parts=", ".join(f'"{name}"' for name in per_phone),
        room=MAX_SCRIPT_STAGES - len(per_phone) * len(devices),
    )


def adopting(context: ScriptContext) -> bool:
    """Whether this call takes the adoption / check-in shape (`owner_plan_shapes`): a call
    the agent places whose job is getting people to start or keep using something."""
    asked = f"{context.main_task} {context.request}"
    return context.placed and adoption_call(asked, f"{context.situation} {context.said_at_sign_up}")


def shaped(context: ScriptContext, plan: ScriptPlan) -> ScriptPlan:
    """`plan` with the call shapes code lays (`owner_plan_shapes`): the adoption steps for
    an adoption call, and one path per device for a step whose actions depend on it. The
    adoption steps only on a plan Pip made (from the main task's list, an outline or the
    playbook); the device paths on a saved script's kept steps too, since a whole rewrite
    keeps those steps and one step for both phones was the defect (28 Nov 2026). The owner's
    reasons and answers come from their main task's list or their own "why" part of a laid-out
    request (`owner_reason_answers`), and each device's path from their request where it
    writes one. Every detail the job notes goes to the step that asks it
    (`with_noted_details`). The owner's own steps keep their words and order."""
    lint = context.lint()
    collect = tuple(c for c in details_to_find(context) if c not in plan.unneeded)
    noted = {label.casefold(): label for label in lint.collect}
    reason = noted.get(ADOPTION_REASON_FIELD.label.casefold())
    # A step that asks the device takes the one-device steps after it as its scenarios, the
    # owner's plan too: as numbered steps every caller walked the first device's path.
    plan = with_finished_plan_outcomes(
        device_scenarios(plan), acts=lambda step: done_by_them(context, step)
    )
    if plan.source == "owner":
        # Their words and order stay; the reason detail they accepted still needs a step.
        if adopting(context) and reason:
            plan = adoption_in_place(plan, reason_label=reason)
        return with_noted_details(plan, collect)
    if plan.source != "script" and adopting(context):
        answers = owner_reason_answers(context.request) or owner_reason_answers(context.main_task)
        reasons = owner_reasons(context.main_task) or owner_reasons(context.request)
        if answers:
            reasons = tuple(r for r, _a in answers)
        plan = with_required_ways(
            adoption_framed(
                plan,
                reason_label=reason,
                reasons=reasons,
                answers=answers,
                owners_parts=bool(owner_sections(context.owners_words)),
            )
        )
    text = " ".join((context.main_task, context.request, *context.brief.facts))
    if plan.source != "script":
        plan = with_owner_routes(plan, context.owners_words)
    plan = fitted_split(device_grouped(plan), text, owner_text=context.owners_words)
    return with_noted_details(plan, collect)


def done_by_them(context: ScriptContext, step: PlanStep) -> bool:
    """Whether the person does `step` themselves, on a screen or step by step, rather than talks
    about it."""
    said = f"{step.name}. {step.intent}"
    return guides(said) or on_screen(said, f"{context.main_task}\n{context.request}")


def _always(_step: PlanStep) -> bool:
    return True


def with_finished_plan_outcomes(
    plan: ScriptPlan, *, acts: Callable[[PlanStep], bool] = _always
) -> ScriptPlan:
    """`plan` with each numbered step's outcome that names a point on the way ("received the
    OTP" for "Sign in with mobile") set to the finished state its name sets out to reach
    (`script_shape.finished_outcome`), so the step is written to finish its task. An outcome
    the owner wrote in their laid-out steps stays theirs; `finished_outcomes` runs again on the
    script, after the owner's pins. Only a step the person does themselves (`acts`): "Book a
    visit" that is talked about is not done until the team has confirmed it, and was told to
    reach "It is booked" by an agent that books nothing (2 Jan 2027)."""

    def owners(step: PlanStep) -> bool:
        # An owner's plan is read only where they gave outcomes (`owner_plan.owner_plan`).
        return plan.source == "owner" and bool(step.outcome.strip())

    steps = tuple(
        replace(step, outcome=better)
        if not step.side
        and not owners(step)
        and acts(step)
        and (better := finished_outcome(step.name, step.outcome)) is not None
        else step
        for step in plan.steps
    )
    return plan if steps == plan.steps else replace(plan, steps=steps)


def _owners_outcomes(context: ScriptContext) -> frozenset[str]:
    """The outcomes the owner wrote in their laid-out steps, word for word."""
    plan = context.owner_plan
    if plan is None:
        return frozenset()
    return frozenset(step.outcome for step in plan.fitting if step.outcome.strip())


def outline_request(
    context: ScriptContext,
    base: CallScript | None,
    hint: ScriptPlan,
    tasks: Sequence[str] = (),
) -> str:
    lines = [f"What the call is for:\n{context.main_task.strip()}"]
    if context.placed:
        lines.append(f"{PLACED_FIRST_STAGE_RULE}.")
    else:
        lines.append(f"{ANSWERED_CALL_RULE}.")
    if adopting(context):
        lines.append(ADOPTION_OUTLINE_NOTE)
    if owner_sections(context.owners_words):
        lines.append(OWNER_PARTS_OUTLINE_NOTE)
        if room := outline_room(context):
            lines.append(room)
    if tasks:
        lines.append(
            "The owner's tasks for the person, in their order (each its own step):\n"
            + "\n".join(f"{n}. {task}" for n, task in enumerate(tasks, 1))
        )
    if context.request.strip():
        lines.append(f"The owner asks: {' '.join(context.request.split())}")
    if base is not None and base.stages:
        lines.append(
            "The steps the script has now:\n"
            + "\n".join(f"- {s.name}: {unhurried(_bare(s.instruction))}" for s in base.stages)
        )
    elif hint.steps:
        lines.append(
            "A usual plan for this kind of call, to adapt to what the call is for:\n"
            + "\n".join(f"- {s.name}: {s.intent}" for s in hint.steps)
        )
    if context.situation.strip():
        lines.append(context.situation.strip())
    lines += booking_notes(context.brief)
    if noted := details_to_find(context):
        lines.append("The details to note:\n" + "\n".join(f"- {d}" for d in noted))
    return "\n\n".join(lines)


def details_to_find(context: ScriptContext) -> tuple[str, ...]:
    """The details the owner has these calls note that a step could ask for: not one judged from
    the whole call, nor one a call back takes."""
    lint = context.lint()
    return tuple(c for c in lint.collect if c not in lint.judged and c not in lint.call_back)


async def _read_plan(
    context: ScriptContext,
    request: str,
    instruction: str,
    started: float,
    *,
    items: Sequence[str] = (),
    tasks: Sequence[str] | None = None,
    keeps_steps: bool = False,
) -> tuple[OwnerPlan | None, Spent | None, Reading]:
    """A plan the model laid out in the task-steps shape, read like an owner's own, with what
    the reading of the goal found besides; None when the answer does not hold one. `items`: the
    main task's numbered list, which the answer must keep one for one. `tasks`: an outline, held
    to the owner's tasks and a close that claims nothing (`outline_task_problems`) and to the
    goal's parts (`goal_reading`), repaired once and then put right by code. `keeps_steps`: as
    `goal_reading.settled_reading`."""
    nothing = Reading([])
    timeout_s = request_timeout(started)
    if timeout_s is None:
        return None, None, nothing
    try:
        answer = await _ask_steps(
            context,
            request,
            instruction,
            timeout_s,
            items=items,
            tasks=tasks,
            keeps_steps=keeps_steps,
        )
    except ProblemError as refused:
        log.warning("script_plan_refused", extra={"reason": refused.code})
        return None, refused, nothing
    except Exception:
        # The plan falls back to the next source; a failed reading never stops the script.
        log.exception("script_plan_crashed", extra={"kind": context.kind})
        return None, None, nothing
    reading = answer.value
    plan = owner_plan(task_steps_text({"steps": reading.steps})) if reading is not None else None
    if plan is None:
        log.warning("script_plan_unreadable", extra={"read": reading is not None})
        return None, answer, nothing
    return (opening_folded(plan) if context.placed else plan), answer, reading


def _books(context: ScriptContext) -> bool | None:
    can = context.brief.capabilities
    return None if can is None else can.booking_tool


def _items_read(
    context: ScriptContext, raw: dict[str, Any], items: Sequence[str]
) -> Reading | None:
    """The numbered list's steps, one an item, as the call takes them: an item said only if they
    ask is an answer, and one that asks several things is a step for each."""
    steps = raw.get("steps")
    if not isinstance(steps, list) or len(steps) != len(items) or task_steps_text(raw) is None:
        return None
    answered = [n for n, item in enumerate(items) if only_if_asked(item)]
    kept = [s for n, s in enumerate(steps) if n not in answered]
    if len(kept) < MIN_PLAN_STEPS:
        return Reading(steps)
    reading = settled_reading(
        {"steps": kept}, context.main_task, room=MAX_SCRIPT_STAGES, books=_books(context)
    )
    return replace(
        reading,
        answers=tuple((f"{str(steps[n].get('name')).strip()}?", items[n]) for n in answered),
    )


async def _ask_steps(
    context: ScriptContext,
    request: str,
    instruction: str,
    timeout_s: float,
    *,
    items: Sequence[str] = (),
    tasks: Sequence[str] | None = None,
    keeps_steps: bool = False,
) -> JsonAnswer[Reading]:
    if tasks is None:
        return await ask_json(
            request,
            instruction,
            parse=lambda raw: _items_read(context, raw, items),
            json_format=TASK_STEPS_FORMAT,
            tenant_leg=context.tenant_leg,
            quota_exhausted=context.quota_exhausted,
            max_tokens=TASK_STEPS_MAX_TOKENS,
            task="script_plan",
            timeout_s=timeout_s,
        )
    owners = tuple(tasks)

    notes = details_to_find(context)
    # What a request changes of a script, its words lay out as the goal does.
    goal = "\n".join(p for p in (context.main_task, context.request) if p.strip())

    # Read sentence by sentence only where the owner wrote a paragraph: a list, a laid-out request
    # or the adoption shape says by its own order what the steps are.
    plain = not (keeps_steps or owners or owner_sections(context.owners_words))

    def settled_outline(raw: dict[str, Any]) -> Reading | None:
        reading = settled_reading(
            raw,
            goal,
            notes,
            room=MAX_SCRIPT_STAGES,
            books=_books(context),
            keeps_steps=keeps_steps,
            fills=plain,
        )
        # Read after it was put right: one step that came without its outcome lost the whole plan.
        return reading if task_steps_text({"steps": reading.steps}) is not None else None

    def parse(raw: dict[str, Any]) -> Reading | None:
        problems = [*outline_task_problems(raw, owners), *reading_problems(raw, goal, plain=plain)]
        if problems:
            raise UnusableAnswerError("; ".join(problems))
        return settled_outline(raw)

    # The salvage takes an outline the repair could not fix as it came: a bundled step is
    # still a better plan for this business than the trade's playbook it would fall back to.
    return await ask_json(
        request,
        instruction,
        parse=parse,
        salvage=settled_outline,
        json_format=OUTLINE_FORMAT,
        tenant_leg=context.tenant_leg,
        quota_exhausted=context.quota_exhausted,
        max_tokens=OUTLINE_MAX_TOKENS,
        task="script_plan",
        timeout_s=timeout_s,
        repair_rounds=get_settings().script_outline_repair_rounds,
    )


def outline_tasks(context: ScriptContext) -> list[str]:
    """The owner's tasks an outline must give a step each, in order: the main task's
    (`owner_words.owner_tasks`), then each part the owner named in their request
    (`owner_words.named_items`) that none of those already carries. Past the step limit (with
    a first and a last step around them) they cannot each have a step: the parts the owner
    named are kept alone if they fit, else the outline plans as it judges."""
    tasks = owner_tasks(context.main_task)
    named = named_items(context.request)
    tasks += [item for item in named if not covers(tasks, item)]
    room = MAX_SCRIPT_STAGES - 2
    if len(tasks) <= room:
        return tasks
    return named if len(named) <= room else []


#: The fewest steps a list read as a plan has (`owner_plan.owner_plan`).
MIN_PLAN_STEPS: Final = 2


def with_reading(plan: ScriptPlan, reading: Reading) -> ScriptPlan:
    """`plan` with what the reading of the goal found: the details each step finds out, what is
    only an answer, and the details no part of the goal needs."""
    steps = tuple(
        replace(
            s,
            collect=tuple(dict.fromkeys((*s.collect, *reading.notes.get(name_key(s.name), ())))),
            finds=reading.finds.get(name_key(s.name), s.finds),
            parts=reading.does.get(name_key(s.name), ()),
        )
        for s in plan.steps
    )
    return replace(
        plan,
        steps=steps,
        answers=reading.answers,
        doubts=reading.doubts,
        unneeded=reading.unneeded,
        parts=reading.parts,
        why=reading.why,
        traced=reading.read,
    )


async def plan_for(
    context: ScriptContext, base: CallScript | None, started: float, *, outline: bool = False
) -> tuple[ScriptPlan, list[Spent], OwnerPlan | None]:
    """The plan a whole script is written to, the requests it spent, and how the main task's
    list was read when it was: the owner's steps (request, then main task), the main task's
    numbered list read as steps, the script's own shape, a checked model outline, the
    playbook."""
    placed = context.placed
    spends: list[Spent] = []
    brief = context.brief
    owners = context.owner_plan
    if owners is not None and not outline:
        return with_base_ids(plan_from_owner(owners, placed=placed), base), spends, None
    # A numbered list of why people do not start is the owner's reasons for the adoption
    # step (`owner_plan_shapes.owner_reasons`), never the call's steps.
    if (
        base is None
        and not outline
        and (items := numbered_items(context.main_task))
        and not owner_reasons(context.main_task)
    ):
        read, spent, reading = await _read_plan(
            context,
            task_steps_request(context.main_task, items),
            TASK_STEPS_INSTRUCTION,
            started,
            items=items,
        )
        spends += [spent] if spent is not None else []
        if read is not None:
            plan = plan_from_owner(read, source="task", placed=placed)
            return with_reading(plan, reading), spends, read
    if base is not None and base.stages and not outline and not context.request.strip():
        return plan_from_script(base), spends, None
    playbook = plan_from_playbook(
        brief.business_type, placed=placed, plans=dict(brief.step_plans), fit=brief.fit
    )
    if context.main_task.strip() or context.request.strip():
        tasks = outline_tasks(context)
        read, spent, reading = await _read_plan(
            context,
            outline_request(context, base, playbook, tasks),
            OUTLINE_INSTRUCTION,
            started,
            tasks=tasks,
            keeps_steps=(base is not None and bool(base.stages)) or adopting(context),
        )
        spends += [spent] if spent is not None else []
        if read is not None:
            outlined = plan_from_owner(read, source="outline", placed=placed)
            proposed = with_base_ids(with_reading(outlined, reading), base)
            problems = outline_problems(proposed)
            if not problems:
                return proposed, spends, None
            log.warning("script_outline_refused", extra={"problems": len(problems)})
    if base is not None and base.stages:
        return plan_from_script(base), spends, None
    laid_out = adopting(context) or outline_tasks(context) or owner_sections(context.owners_words)
    if not laid_out and (own := await _plan_from_goal(context, started, spends)):
        return with_base_ids(own, base), spends, None
    if _goal_words(context):
        log.warning("script_plan_not_from_the_goal", extra={"kind": context.kind})
    return playbook, spends, None


PARTS_INSTRUCTION_ALONE: Final = (
    f"You read what a phone call by an AI voice agent is for. {PARTS_READING}Leave step empty. "
    "Return ONLY JSON."
)
_PARTS_ALONE_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "goal_parts",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": PARTS_SCHEMA,
            "required": list(PARTS_SCHEMA),
            "additionalProperties": False,
        },
    },
}
_LAST_STEP: Final = {
    "name": "Close",
    "does": "Thank them and end the call.",
    "outcome": "They have been thanked.",
}


async def _parts_asked(
    context: ScriptContext, words: str, started: float, spends: list[Spent]
) -> list[Part]:
    """The parts of the goal, or of a piece of it, that code cannot read, in one small request."""
    timeout_s = request_timeout(started)
    if timeout_s is None:
        return []
    try:
        answer = await ask_json(
            f"What the call is for:\n{words}",
            PARTS_INSTRUCTION_ALONE,
            parse=lambda raw: parts_of(raw, words) or None,
            json_format=_PARTS_ALONE_FORMAT,
            tenant_leg=context.tenant_leg,
            quota_exhausted=context.quota_exhausted,
            max_tokens=TASK_STEPS_MAX_TOKENS,
            task="script_plan",
            timeout_s=timeout_s,
        )
    except ProblemError as refused:
        spends.append(refused)
        return []
    spends.append(answer)
    return answer.value


async def _plan_from_goal(
    context: ScriptContext, started: float, spends: list[Spent]
) -> ScriptPlan | None:
    """The plan the goal itself is, where no outline came back that could be used: a step for each
    part that is one, in the owner's order, and a close. Read by code where code can read every
    sentence of it, else by one small request; None where the goal gives no step. Until 2 Jan 2027
    the trade's ready-made call stood in its place and nobody was told."""
    goal = _goal_words(context)
    parts, by = code_parts(goal), "code"
    if unread(parts, goal) and (theirs := await _parts_asked(context, goal, started, spends)):
        parts, by = read_parts(theirs, goal), "model"
    log.warning(
        "script_plan_from_goal_parts",
        extra={"by": by, "parts": len(parts), "unread": len(unread(parts, goal))},
    )
    if not any(p.is_step for p in parts):
        return None
    rows = [asdict(replace(p, step="")) for p in parts]
    reading = settled_reading(
        {"parts": rows, "steps": [_LAST_STEP]}, goal, room=MAX_SCRIPT_STAGES, books=_books(context)
    )
    plan = owner_plan(task_steps_text({"steps": reading.steps}))
    if plan is None:
        return None
    plan = opening_folded(plan) if context.placed else plan
    return with_reading(plan_from_owner(plan, source="outline", placed=context.placed), reading)


# --- writing the steps -------------------------------------------------------------------


@dataclass(slots=True)
class _Steps:
    words: dict[str, StepWords] = field(default_factory=dict)
    spends: list[Spent] = field(default_factory=list)
    refused: ProblemError | None = None


def _ask(
    context: ScriptContext,
    plan: ScriptPlan,
    step: PlanStep,
    script: CallScript,
    *,
    problems: Sequence[str] = (),
    note: str = "",
) -> StepAsk:
    stage = next((s for s in script.stages if s.id == step.key), None)
    current = ""
    if stage is not None and (problems or note):
        current = json.dumps(
            stage.model_dump(
                mode="json",
                include={"instruction", "procedure", "examples", "sounds_like", "scripts", "qa"},
            ),
            ensure_ascii=False,
        )
    # A request that lays out the steps reaches each step as its plan entry; only what the
    # owner said around the steps (tone, "Rules: ...") is the owner's ask for every step.
    asked = owner_notes(context.instruction) if context.replans else context.request
    section = owner_section(context, step)
    sections = owner_sections(context.owners_words)
    if sections:
        # A request laid out under headings reaches each step as its own part of it, and
        # every step gets what binds them all: cut at a fixed length instead, every step saw
        # the first 1,200 characters and none of the cases written under the later headings.
        asked = " ".join(p for p in (owner_head(context.request), every_step_rules(sections)) if p)
    instruction = " ".join(p for p in (asked, note) if p.strip())
    return StepAsk(
        brief=context.written_brief(),
        plan=plan,
        step=step,
        languages=context.languages,
        opening=spoken_opening(context, script),
        main_task=context.main_task,
        sources=context.owner_sources,
        documents=context.document_words,
        instruction=instruction,
        tone=TONES.get(context.tone or "", ""),
        current=current,
        problems=tuple(problems),
        owner_words=section[:SECTION_BUDGET],
        owner_actions=with_points(
            step.name, owner_steps(section), checkpoint_points(context.owners_words)
        ).actions,
        kept=kept_step(step.name, context.kept_steps),
    )


def owner_section(context: ScriptContext, step: PlanStep) -> str:
    """The part of the owner's laid-out request about `step` (`owner_plan_text.part_for`: a
    "STEP n" heading for a numbered step, else the heading or named sub-step naming it; one
    device's side step gets that device's path alone), or ""."""
    sections = owner_sections(context.owners_words)
    if not sections:
        return ""
    device = named_platforms(step.name) if step.side else ()
    return part_for(
        sections,
        step.name,
        step.intent,
        number=None if step.side else step.number,
        device=device[0].id if device else None,
    )


#: Added to the instruction of a step whose owner lists cases with an answer each, when the
#: owner's own words for it do not already say so: on the 29 Nov 2026 call the person said
#: "I forgot", and the agent moved on without the reminder the owner wrote for it.
ANSWER_FIRST: Final = "Say the answer for what they say before moving on; never skip it."
_SAYS_ANSWER_FIRST: Final = re.compile(r"\bbefore\s+(?:moving|going)\s+on\b", re.IGNORECASE)
#: A stuck rule about finding something on the screen, which every step the person acts in
#: carries ("Can't find a button -> never guess where it is").
_FINDING: Final = LivePattern(lambda: say("script_writer._FINDING"), re.IGNORECASE)
_SENTENCE_END: Final = re.compile(r"(?<=[.!?])\s+")


@dataclass(frozen=True, slots=True)
class OwnersPart:
    """What code lays on a step from the owner's laid-out request: the part about it, the
    checkpoints the owner lists once for several sub-steps, and the stuck rules that bind
    every step the person acts in."""

    text: str
    points: tuple[str, ...] = ()
    stuck: tuple[tuple[str, str], ...] = ()


def owners_part(context: ScriptContext, step: PlanStep) -> OwnersPart:
    words = context.owners_words
    return OwnersPart(
        text=owner_section(context, step),
        points=checkpoint_points(words),
        stuck=tuple(c for c in stuck_rules(words) if _FINDING.search(c[0])),
    )


def _stage_of(step: PlanStep, words: StepWords) -> ConversationStage | None:
    """`words` on `step` as its stage, or None where they are past a step's room."""
    try:
        return ConversationStage(
            id=step.key,
            name=step.name[:STAGE_TITLE_MAX],
            instruction=words.instruction,
            procedure=list(words.procedure),
            examples=words.examples,
            qa=list(words.qa),
        )
    except ValueError:
        return None


def _fits_with_actions(step: PlanStep, words: StepWords) -> bool:
    """Whether `words` on `step` leave its engine step room for its own actions."""
    stage = _stage_of(step, words)
    return stage is not None and actions_in_step(stage)


def planned_words(
    context: ScriptContext, plan: ScriptPlan, step: PlanStep, words: StepWords
) -> StepWords:
    """`words` with the plan's own sentence as the instruction of a step that only talks, where
    the plan was held to the goal's parts: the writer's wording of "ask which day and time" had
    the agent suggest two slots, which the goal never asks for (2 Jan 2027)."""
    if not plan.traced or not step.intent.strip() or english_problem("instruction", step.intent):
        return words
    if done_by_them(context, step) or words.procedure:
        return words
    return replace(words, instruction=" ".join(step.intent.split()))


def given_rule_laid(
    context: ScriptContext, plan: ScriptPlan, step: PlanStep, words: StepWords
) -> StepWords:
    """`words` of a step whose details people give together, its instruction saying to take what
    they gave and ask only the rest (`agents/linked_details`). Laid by code: the instruction is
    what the agent on the call reads, and "only after they give a day, ask the time" had it ask a
    time it had just been told (2 Jan 2027). Not on a step the person does themselves, nor where
    the step has no room."""
    if words.procedure or done_by_them(context, step):
        return words
    before = plan.steps[: plan.index(step.key)]
    told = given_rule(
        unhurried(words.instruction),
        step.finds or step.collect,
        [d for s in before for d in (*s.finds, *s.collect)],
    )
    if plan.traced and ASKED_FIRST not in told and asked_in(told).things:
        told = f"{told.rstrip(' .')}. {ASKED_FIRST}"
    taken = replace(words, instruction=told)
    return taken if _stage_of(step, taken) is not None else words


def time_rule_laid(context: ScriptContext, step: PlanStep, words: StepWords) -> StepWords:
    """`words` of a step that settles a day or time, its instruction saying how: with no booking
    action, to take the one the person names (`step_writer.TAKE_ANY_TIME`); with one, to look
    before offering or refusing (`CHECK_FIRST`). Laid by code: the agent on the call reads the
    instruction, and two example times left in it alone were the only ones it took (2 Jan 2027).
    Not on a call back, whose time is the account's to keep, nor where the step has no room."""
    rule = time_rule(context.brief)
    about = f"{step.name}. {step.intent} {' '.join(step.collect)}"
    if (
        not rule
        or rule in words.instruction
        or not settles_a_time(about)
        or offers_call_back(step.intent)
    ):
        return words
    timed = replace(words, instruction=f"{words.instruction} {rule}")
    return timed if _stage_of(step, timed) is not None else words


def owner_actions_kept(step: PlanStep, part: OwnersPart, words: StepWords) -> StepWords:
    """`words` with the actions of a step the owner laid out (`owner_plan_text.owner_steps`)
    as its procedure, each its own entry in the owner's order and words, a checkpoint the
    owner set on one as its `wait_for` (`call_script.check_wait`), and the owner's other
    sentences for the step ("If they later want the other language, take them back ...")
    and their stuck rule in its instruction. Laid by code because the writer's own list
    dropped the owner's "type the OTP", two taps and "choose the farm", and chose "Telugu"
    for a person the owner said to ask (29 Nov 2026).

    The instruction is kept short enough for the engine step to hold the actions and their
    checkpoints, which is what the model reads while the person acts: where they do not all
    fit, the stuck rule is cut to its first sentence, then the writer's own aim goes, and
    last the rule moves to the step's answers. The owner's sentences always stay."""
    steps = with_points(step.name, owner_steps(part.text), part.points)
    if not steps.actions:
        return words
    theirs = {p.action.casefold(): p.wait_for for p in words.procedure}
    procedure = tuple(
        ProcedureStep(
            action=part[:PROCEDURE_STEP_MAX],
            wait_for=(check_wait(a.check) if a.check else theirs.get(a.action.casefold(), ""))
            if n == len(parts) - 1
            else "",
        )
        for a in steps.actions
        # One entry of the owner's that joins two taps ('Tap "Add to Home screen", then tap
        # "Add"') is split by code, in the owner's words, as the writer's own list is
        # (`step_writer.parsed_step`): kept joined, the agent gave both in one turn and the
        # "several actions" warning came back after every repair, which put it back. The
        # agent says each action, so it is said as read (`said_as_read`), words unchanged.
        for parts in [split_actions(said_as_read(a.action))]
        for n, part in enumerate(parts)
    )[:MAX_PROCEDURE_STEPS]
    laid_words = replace(words, procedure=procedure)
    notes = " ".join(steps.notes)
    aim = words.instruction
    asked = {q.question.casefold() for q in words.qa}
    as_answers = tuple(
        [
            *(
                ScenarioQa(question=when[:300], answer=said[:1000])
                for when, said in part.stuck
                if when.casefold() not in asked
            ),
            *words.qa,
        ][:MAX_SCENARIO_QA]
    )
    whole = " ".join(f"{when}: {said.rstrip('.')}." for when, said in part.stuck)
    # The rule's first sentence ("Can't find a button: never guess where it is."), when the
    # whole of it leaves the step no room for its actions; the rest is in its answers.
    short = " ".join(
        f"{when}: {_SENTENCE_END.split(said)[0].rstrip('.')}." for when, said in part.stuck
    )
    tries: list[tuple[str, tuple[ScenarioQa, ...]]] = [
        (" ".join(p for p in (aim, notes, whole) if p), words.qa),
        (" ".join(p for p in (aim, notes, short) if p), words.qa),
        (" ".join(p for p in (notes or aim, short) if p), words.qa),
        (" ".join(p for p in (aim, notes) if p), as_answers),
        (notes or aim, as_answers),
    ]
    chosen = next(
        (
            (text, qa)
            for text, qa in tries
            if text and _fits_with_actions(step, replace(laid_words, instruction=text, qa=qa))
        ),
        tries[3] if part.stuck else tries[0],
    )
    return replace(laid_words, instruction=chosen[0], qa=chosen[1])


def owner_lead_kept(part: str, words: StepWords) -> StepWords:
    """`words` with the instruction of a step whose owner lists cases with an answer each
    ("WHY NOT YET: Ask one open question only ... Do not suggest a reason. ... - They forgot
    -> remind them ...") as the owner's own sentences around those cases, with
    `ANSWER_FIRST` where they do not say it already. The cases are its answers
    (`owner_cases_kept`)."""
    if not any(not routes_only(said) for _when, said in owner_cases(part)):
        return words
    steps = owner_steps(part)
    if steps.actions or not steps.notes:
        return words
    lead = " ".join(steps.notes)
    if not _SAYS_ANSWER_FIRST.search(lead):
        lead = f"{lead} {ANSWER_FIRST}"
    return replace(words, instruction=lead[:STAGE_DETAIL_MAX])


def owner_cases_kept(section: str, words: StepWords) -> StepWords:
    """`words` with each case the owner wrote for the step (`owner_plan_text.owner_cases`)
    first among its answers, in the owner's own words: the case as what the person says,
    what the owner said to do as the answer. Laid by code, so the owner's "forgot -> remind
    them in one sentence what it does" can never be lost to a model that asks "why?" three
    ways (Rytu Khata, 28 Nov 2026). A case that routes the call ("go to", "end the call") is
    a way out, not an answer, and the model's answers to a question a case already holds go."""
    cases = [(when, said) for when, said in owner_cases(section) if not routes_only(said)]
    if not cases:
        return words
    owned = [ScenarioQa(question=when[:300], answer=said[:1000]) for when, said in cases]
    asked = {q.question.casefold() for q in owned}
    rest = [qa for qa in words.qa if qa.question.casefold() not in asked]
    return replace(words, qa=tuple([*owned, *rest][:MAX_SCENARIO_QA]))


def owners_words_kept(plan: ScriptPlan, key: str, words: StepWords) -> StepWords:
    """`words` with the instruction of a step the owner laid out kept as the owner wrote it
    (`script_plan.owners_text`): the model writes the actions and the example turns around
    it and never rewords it. A model asked to keep the owner's detail paraphrased it away
    (Rytu Khata, 26 Nov 2026: "open the website and add the app" for the owner's Android and
    iPhone paths). Cut to the step detail's room by `stage_with`."""
    step = plan.step(key)
    if plan.source != "owner" or step is None or not step.owners or not step.intent.strip():
        return words
    # Said as read: the in-call model copies an instruction's link or asterisks into speech.
    return replace(words, instruction=" ".join(said_as_read(step.intent).split()))


#: What the owner is told of their laid-out request where code could not lay all of it.
PART_LEFT_RULE: Final = (
    'Your request\'s part "{name}" has things for the person to do, but no step of the '
    "script does them."
)
ACTIONS_LEFT_RULE: Final = (
    "Only {limit} actions fit one step, so {count} of the actions your request gives this "
    'step are not in it, from "{first}".'
)
ACTION_CUT_RULE: Final = (
    'The action "{first}" from your request is longer than {limit} characters, so only its '
    "start is in this step."
)
CASES_LEFT_RULE: Final = (
    "Only {limit} answers fit one step, so {count} of the cases your request gives this step "
    'are not in it, from "{first}".'
)
ROUTE_LEFT_RULE: Final = (
    'Your request sends the call on to "{to}" when "{when}", but this step has no room for '
    "another way on ({limit} at most)."
)
PHONES_LEFT_RULE: Final = (
    "Your request gives this step one path per phone, but the script has no step per phone, "
    "so neither path is in it."
)


def _folded(text: str) -> str:
    return " ".join(text.split())


def owner_parts_left(context: ScriptContext, plan: ScriptPlan) -> list[LeftOut]:
    """What of the owner's laid-out request the plan's steps cannot hold, each as a warning
    the owner reads: a part with things to do that no step's own part holds, actions past
    `MAX_PROCEDURE_STEPS` or `PROCEDURE_STEP_MAX`, cases past `MAX_SCENARIO_QA`, a way on
    past `MAX_STAGE_BRANCHES`, and a part laid per phone with no side step per phone. Each
    limit cuts in code (`owner_actions_kept`, `owner_cases_kept`, `with_owner_routes`,
    `device_split`), so without this the owner's words were dropped without a word to them.
    The owner's own numbered steps are checked by `owner_plan.plan_problems` instead."""
    sections = owner_sections(context.owners_words)
    if not sections or plan.source == "owner":
        return []
    parts = {s.key: owner_section(context, s) for s in plan.steps}
    held = [_folded(text) for text in parts.values() if text]
    left = [
        LeftOut("stages", "", PART_LEFT_RULE.format(name=part.name), unfixed=True)
        for part in action_parts(sections)
        if not any(_folded(part.body) in text for text in held)
    ]
    close = plan.close
    for step in plan.steps:
        text = parts[step.key]
        if not text:
            continue

        def warn(rule: str, step: PlanStep = step) -> None:
            left.append(LeftOut(f"stages.{step.key}", step.name, rule, unfixed=True))

        actions = owner_steps(text).actions
        # Counted as `owner_actions_kept` lays them: a joined entry is two.
        laid_actions = [part for a in actions for part in split_actions(a.action)]
        if len(laid_actions) > MAX_PROCEDURE_STEPS:
            first = laid_actions[MAX_PROCEDURE_STEPS]
            count = len(laid_actions) - MAX_PROCEDURE_STEPS
            warn(ACTIONS_LEFT_RULE.format(limit=MAX_PROCEDURE_STEPS, count=count, first=first))
        long = next((a.action for a in actions if len(a.action) > PROCEDURE_STEP_MAX), "")
        if long:
            warn(ACTION_CUT_RULE.format(first=long[:60], limit=PROCEDURE_STEP_MAX))
        cases = [c for c in owner_cases(text) if not routes_only(c[1])]
        if len(cases) > MAX_SCENARIO_QA:
            count = len(cases) - MAX_SCENARIO_QA
            first = cases[MAX_SCENARIO_QA][0]
            warn(CASES_LEFT_RULE.format(limit=MAX_SCENARIO_QA, count=count, first=first))
        if step.side or (close is not None and step.key == close.key):
            continue
        if plan.source != "script":
            for when, name in owner_routes(text, sections):
                target = route_step(plan, name, step.key)
                if target is not None and not any(w.to == target.key for w in step.ways_out):
                    warn(ROUTE_LEFT_RULE.format(to=name, when=when, limit=MAX_STAGE_BRANCHES))
        phones = any(
            s.side and s.number == step.number and named_platforms(s.name) for s in plan.steps
        )
        if len(device_ways(text)) > 1 and not phones:
            warn(PHONES_LEFT_RULE)
    return left


async def _written(
    context: ScriptContext,
    plan: ScriptPlan,
    script: CallScript,
    keys: Sequence[str],
    started: float,
    *,
    problems: Mapping[str, Sequence[str]] | None = None,
    notes: Mapping[str, str] | None = None,
) -> _Steps:
    """The steps `keys` written in parallel, each by its own request."""
    out = _Steps()
    gate = asyncio.Semaphore(STEP_CONCURRENCY)

    async def one(step: PlanStep) -> tuple[str, JsonAnswer[StepWords] | ProblemError | None]:
        async with gate:
            timeout_s = request_timeout(started)
            if timeout_s is None:
                return step.key, None
            try:
                answer = await write_step(
                    _ask(
                        context,
                        plan,
                        step,
                        script,
                        problems=(problems or {}).get(step.key, ()),
                        note=(notes or {}).get(step.key, ""),
                    ),
                    tenant_leg=context.tenant_leg,
                    quota_exhausted=context.quota_exhausted,
                    timeout_s=timeout_s,
                    allowed=context.owners_words,
                )
            except ProblemError as refused:
                return step.key, refused
            return step.key, answer

    steps = [s for k in keys if (s := plan.step(k)) is not None]
    for key, result in await asyncio.gather(*(one(s) for s in steps)):
        if result is None:
            continue
        out.spends.append(result)
        if isinstance(result, ProblemError):
            log.info("script_step_refused", extra={"reason": result.code})
            out.refused = out.refused or result
            continue
        kept = owners_words_kept(plan, key, result.value)
        step = plan.step(key)
        if step is None:
            out.words[key] = kept
            continue
        kept = given_rule_laid(context, plan, step, planned_words(context, plan, step, kept))
        kept = time_rule_laid(context, step, kept)
        part = owners_part(context, step)
        kept = owner_lead_kept(part.text, owner_cases_kept(part.text, kept))
        out.words[key] = owner_actions_kept(step, part, kept)
    return out


def _owners_instruction(problem: str, plan: ScriptPlan, script: CallScript) -> bool:
    """Whether `problem` is on the instruction of a step the owner laid out, which the writer
    keeps word for word (`owners_words_kept`): rewriting it would only be undone, so the
    finding stays a warning for the owner."""
    path = problem.partition(": ")[0].split(".")
    if len(path) != 3 or path[0] != "stages" or path[2] != "instruction" or not path[1].isdigit():
        return False
    index = int(path[1])
    if index >= len(script.stages):
        return False
    step = plan.step(script.stages[index].id)
    return plan.source == "owner" and step is not None and step.owners


@dataclass(slots=True)
class _Checked:
    script: CallScript
    spends: list[Spent]
    left: list[str]


@dataclass(frozen=True, slots=True)
class _Faults:
    """One step's faults: those that stop the script going live, how many checks made them,
    and how many there are."""

    stops: int = 0
    kinds: int = 0
    total: int = 0

    def worse_than(self, was: _Faults) -> bool:
        """More that stop it, or more of both: one fault said on three lines where another
        was on two is as good a place to repair from."""
        if self.stops != was.stops:
            return self.stops > was.stops
        return self.kinds > was.kinds and self.total > was.total

    def fewer_than(self, was: _Faults) -> bool:
        return (self.stops, self.total) < (was.stops, was.total)


def _made(context: ScriptContext, script: CallScript) -> dict[str, script_checks.Finding]:
    """The registry's findings on `script`, by their text."""
    registry = script_checks.CheckContext(lint=writer_lint(context), plan=context.owner_plan)
    return {f.text: f for f in script_checks.run(script, registry)}


def _faults(
    context: ScriptContext, script: CallScript, problems: Sequence[str]
) -> dict[str, _Faults]:
    """Each step's faults among `problems`, by step id."""
    made = _made(context, script)
    return {
        key: _Faults(
            stops=sum(p in made and made[p].severity == "block" for p in found),
            kinds=len({made[p].check if p in made else p.partition(": ")[2] for p in found}),
            total=len(found),
        )
        for key, found in by_step(problems, script).items()
    }


def better_steps(
    context: ScriptContext,
    before: CallScript,
    after: CallScript,
    keys: Sequence[str],
    check: Callable[[CallScript], list[str]],
    *,
    asked: Sequence[str] | None = None,
) -> CallScript:
    """`after` with each step of `keys` that is worse than `before`'s put back (`_Faults`);
    with `asked`, the faults a saved script's step was to be cleared of, each that has not
    fewer than those. A repair that clears one fault and brings two is not kept: later rounds
    of self-repair drift worse as often as better, so the best version so far is what a round
    starts from."""
    was = _faults(context, before, check(before) if asked is None else asked)
    now = _faults(context, after, check(after))
    old = {s.id: s for s in before.stages}
    none = _Faults()

    def kept(key: str) -> bool:
        new, had = now.get(key, none), was.get(key, none)
        return new.fewer_than(had) if asked is not None else not new.worse_than(had)

    back = {k for k in keys if k in old and not kept(k)}
    if not back:
        return after
    log.info("script_repair_not_kept", extra={"steps": len(back)})
    return after.model_copy(
        update={"stages": [old[s.id] if s.id in back else s for s in after.stages]}
    )


def _by_check(context: ScriptContext, script: CallScript, problems: Sequence[str]) -> list[str]:
    """How many of `problems` each check made ("several_actions=2"), "writer" for those read
    here rather than in the registry: names and counts for the log, never a line."""
    made = _made(context, script)
    counts = Counter(made[p].check if p in made else "writer" for p in problems)
    return [f"{check}={n}" for check, n in sorted(counts.items())]


async def _rounds(
    context: ScriptContext,
    plan: ScriptPlan,
    script: CallScript,
    targets: Sequence[str],
    started: float,
    *,
    check: Callable[[CallScript], list[str]],
    only: Mapping[str, frozenset[str]] | None = None,
) -> _Checked:
    """Each target step checked, and a failing one written again alone with its exact
    problems, at most the console's `campaign_script_repair_rounds` times (DESIGN §3.2), each
    kept only where it is no worse (`better_steps`); the findings still there are returned."""
    spends: list[Spent] = []
    left = [p for p in check(script) if by_step([p], script).keys() & set(targets)]
    first = _by_check(context, script, left)
    for _round in range(get_settings().campaign_script_repair_rounds):
        failing = by_step([p for p in left if not _owners_instruction(p, plan, script)], script)
        keys = [k for k in targets if k in failing]
        if not keys or request_timeout(started) is None:
            break
        again = await _written(context, plan, script, keys, started, problems=failing)
        spends += again.spends
        if not again.words:
            break
        rewritten = laid(script, again.words, only=only)
        if rewritten == script:
            break
        rewritten = better_steps(context, script, rewritten, keys, check)
        script = rewritten
        left = [p for p in check(script) if by_step([p], script).keys() & set(targets)]
    # What the first answers got wrong and what the repairs left, beside the prompt that wrote
    # them, so a changed prompt or model is judged on every real draft, at no cost.
    log.info(
        "script_steps_checked",
        extra={
            "steps": len(targets),
            "left": len(left),
            "found_first": first,
            "found_last": _by_check(context, script, left),
            "prompt": prompt_fingerprint(STEP_INSTRUCTION),
        },
    )
    return _Checked(script, spends, left)


# --- the opening -------------------------------------------------------------------------

_OPENINGS: Final = (("opening_line", False), ("outbound_opening_line", True))


def openings_kept(
    script: CallScript, base: CallScript | None, *, fields: Sequence[str] | None = None
) -> CallScript:
    """`script` with any opening line it lacks put back from `base`: a blank opening is
    never a fix, the agent would open the call with nothing. `fields`: only these openings
    (the ones the holder speaks, `_opening_fields`); None is both."""
    if base is None:
        return script
    names = [name for name, _placed in _OPENINGS if fields is None or name in fields]
    restored = {
        name: kept
        for name in names
        if not str(getattr(script, name)).strip() and (kept := str(getattr(base, name)).strip())
    }
    return script.model_copy(update=restored) if restored else script


def spoken_opening(context: ScriptContext, script: CallScript) -> str:
    """The first words the holder's calls actually open with: a "both" agent's placed-call
    line on a campaign, else `opening_line`. An agent of one direction never speaks
    `outbound_opening_line` (`engine.compose_placed_call_first_words`), so a stale one must
    not reach the steps' context."""
    if context.brief.direction == "both" and context.placed:
        return script.outbound_opening_line or script.opening_line
    return script.opening_line


def with_opening(script: CallScript, written: WrittenOpening, *, placed: bool) -> CallScript:
    """`script` with `written` as its opening (`placed`: the one for calls it places) and
    the words in it that say each notice kept beside it (D-971)."""
    name, notices = (
        ("outbound_opening_line", "outbound_opening_notices")
        if placed
        else ("opening_line", "opening_notices")
    )
    return script.model_copy(update={name: written.line, notices: written.notices()})


def _opening_fields(context: ScriptContext) -> tuple[tuple[str, bool], ...]:
    """The openings this holder's script has: a "both" agent's line also opens the calls it
    places; every other script has one."""
    return _OPENINGS if context.brief.direction == "both" else (_OPENINGS[0],)


async def _opening(
    context: ScriptContext,
    script: CallScript,
    base: CallScript | None,
    started: float,
    *,
    force: bool = False,
    only: Sequence[str] = (),
    why_lost: bool = False,
) -> tuple[CallScript, list[Spent]]:
    """Each opening line written where it is empty (or `force`), and repaired where Pip's
    breaks the opening rule; a line the owner had or wrote word for word is theirs. `only`: these
    openings alone, the rest left as they are. `why_lost`: its judge heard no reason for the call
    in them (`workers/draft_judge`)."""
    script = openings_kept(script, base, fields=[name for name, _ in _opening_fields(context)])
    written_for = replace(context.written_brief(), description=context.main_task)
    dialled_all = written_for.direction == "outbound"
    spends: list[Spent] = []
    fields = [f for f in _OPENINGS if f[0] in only] if only else _opening_fields(context)
    asked = " ".join(context.request.split()) if force else ""
    for name, placed in fields:
        brief = _answering(written_for) if not placed else written_for
        line = str(getattr(script, name)).strip()
        # A line carried over from a script Pip still owns is Pip's own earlier draft, so it
        # is checked and repaired like a new one; kept unchecked, a broken opening survived
        # every regeneration (26 Nov 2026: romanised Telugu with an English sentence).
        carried = base is not None and line == str(getattr(base, name)).strip()
        owners = carried and not context.pip_owned
        if line and (owners or line in context.owners_words) and not force:
            continue
        dialled = placed or dialled_all
        problems = (
            opening_problems(
                line,
                brief.language,
                names=(brief.business_name, brief.agent_name),
                introduced=brief.introduced,
                woven=brief.woven,
                placed=dialled,
                agent_name=brief.agent_name,
                business_name=brief.business_name,
            )
            if line and not force
            else []
        )
        # The opening rule tells the writer to keep the task for the first step; a line that
        # names it anyway (28 Nov 2026: "...calling to help you install the app") is sent
        # back with the check's own words, the same finding that blocks it going live.
        if line and dialled and not force and (task := task_first_problem(name, line)):
            problems = [*problems, task]
        if line and why_lost:
            problems = [*problems, f"{name}: does not say why this person is called; {brief.why}"]
        if line and not problems and not force:
            continue
        written, spent = await _opening_written(
            context,
            brief,
            name,
            line,
            asked=(line, [f"the owner asks: {asked}"])
            if asked and line
            else ("" if force else line, problems),
            placed=placed,
            dialled=dialled,
            started=started,
        )
        spends += spent
        if written is not None:
            script = with_opening(script, written, placed=placed)
    return script, spends


def _answering(brief: ScriptBrief) -> ScriptBrief:
    """The brief of an Inbound line's `opening_line`, which a "both" voice's line says only on
    the calls it answers: told that the agent also places calls, the writer may open it as
    one."""
    return replace(brief, direction="inbound") if brief.answers_calls() else brief


async def _details_read(
    context: ScriptContext, script: CallScript, started: float
) -> tuple[ScriptContext, list[Spent]]:
    """`context` knowing by meaning whether `script` asks the details no step's words show, so the
    owner is asked where one fits only when no step asks it (`workers/asked_details`)."""
    timeout_s = request_timeout(started)
    if timeout_s is None:
        return context, []
    reading, spent = await read_steps(
        script,
        context.lint(),
        context.asked_read,
        tenant_leg=context.tenant_leg,
        quota_exhausted=context.quota_exhausted,
        timeout_s=timeout_s,
    )
    return replace(context, asked_read=reading), [spent] if spent is not None else []


async def _read_for_placed(
    context: ScriptContext, script: CallScript, started: float, *, fix_opening: bool
) -> tuple[ScriptContext, CallScript, list[Spent]]:
    """An Inbound line's draft read for lines that fit only a call the agent places
    (`answered_lines.read_placed`): the context that names them, for the repair rounds and the
    warnings, and the script with its opening written again where the opening is at fault and
    `fix_opening` says it is the writer's to change. A campaign's comes back as it was."""
    lines = lines_to_read(script)
    timeout_s = request_timeout(started)
    if context.placed or not lines or timeout_s is None:
        return context, script, []
    spends: list[Spent] = []
    try:
        answer = await read_placed(
            lines,
            tenant_leg=context.tenant_leg,
            quota_exhausted=context.quota_exhausted,
            timeout_s=timeout_s,
        )
    except ProblemError as refused:
        # The opening is still held to what code can read of it.
        log.info("script_answered_lines_unread", extra={"reason": refused.code})
        spends.append(refused)
    else:
        spends.append(answer)
        context = replace(context, reads_placed=answer.value)
    line = script.opening_line.strip()
    problem = answered_opening_problem("opening_line", line, context.lint())
    if problem is None or not fix_opening:
        return context, script, spends
    brief = _answering(replace(context.written_brief(), description=context.main_task))
    written, spent = await _opening_written(
        context,
        brief,
        "opening_line",
        line,
        asked=(line, [problem]),
        placed=False,
        dialled=False,
        started=started,
    )
    spends += spent
    if written is not None:
        script = with_opening(script, written, placed=False)
    return context, script, spends


#: Ladders the opening writer may run for an opening that would otherwise stay EMPTY. A
#: campaign call speaks only its opening line, so an empty one is a call that opens with
#: nothing (28 Nov 2026 first run: "No opening line yet"); a line already there is kept
#: instead, so it gets one.
EMPTY_OPENING_ATTEMPTS: Final = 2


async def _opening_written(
    context: ScriptContext,
    brief: ScriptBrief,
    name: str,
    line: str,
    *,
    asked: tuple[str, Sequence[str]],
    placed: bool,
    dialled: bool,
    started: float,
) -> tuple[WrittenOpening | None, list[Spent]]:
    """The opening `write_opening` writes for field `name`, or None to keep `line`. Where
    `line` is empty a refusal, or an answer that leaves the call's language, is asked once
    more while there is time: the second time with the refused line and its problem, so
    the repair is told what was wrong rather than sampled again."""
    names = (brief.business_name, brief.agent_name)
    ask_line, ask_problems = asked
    spends: list[Spent] = []
    for _attempt in range(1 if line else EMPTY_OPENING_ATTEMPTS):
        if request_timeout(started) is None:
            break
        try:
            answer = await write_opening(
                brief,
                line=ask_line,
                problems=ask_problems,
                tenant_leg=context.tenant_leg,
                quota_exhausted=context.quota_exhausted,
                placed=placed,
                placed_rules=dialled,
            )
        except ProblemError as refused:
            log.info("script_opening_unwritten", extra={"reason": refused.code, "field": name})
            spends.append(refused)
            continue
        spends.append(answer)
        if keeps_language(line, answer.value.line, brief.language, names=names):
            return answer.value, spends
        log.info("script_opening_kept", extra={"field": name, "reason": "language"})
        ask_line = answer.value.line
        ask_problems = [
            own_script_problem(name, ask_line, brief.language, names=names)
            or f"{name}: must be {OWN_SCRIPT_RULE}"
        ]
    return None, spends


def keeps_language(old: str, new: str, language: str, *, names: Sequence[str] = ()) -> bool:
    """Whether an opening rewritten for a call in `language` stays in it: in an Indian
    language it keeps the language's own letters where the old line had them, and holds no
    English sentence (production, 26 Nov 2026: a Telugu opening came back as romanised
    Telugu with "We are calling to help you install and start using the app.").

    `names` (the business's and the agent's) are taken out first, as `own_script_problem`
    takes them out: a placed call's opening must say both, and "Anjali, Rytu Khata app" is
    four English-letter words in a row that are no English sentence. Without this the line
    the writer's own check passed was thrown away here and the opening stayed empty."""
    if language.split("-")[0].lower() == "en":
        return True
    plain = re.sub(r"\{\{[^}]*\}\}", " ", new)
    for each in names:
        if each.strip():
            plain = plain.replace(each.strip(), " ")
    if ENGLISH_RUN.search(plain):
        return False
    return not (has_indic_letters(old) and not has_indic_letters(new))


# --- the modes ---------------------------------------------------------------------------


def _policies(context: ScriptContext, script: CallScript, base: CallScript | None) -> CallScript:
    """What the job cannot back switched off, while the policies are not the owner's."""
    if base is not None and base.policies != ScriptPolicies():
        return script
    policies = policies_for_job(
        script.policies,
        sources=" ".join((context.grounding, *context.brief.facts)),
        manifest=context.brief.capabilities,
    )
    return (
        script if policies == script.policies else script.model_copy(update={"policies": policies})
    )


def _warnings(context: ScriptContext, problems: Sequence[str], script: CallScript) -> list[LeftOut]:
    """What only the owner can settle, one plain question a place (`script_questions`), each
    asked once however many lines the fault is on."""
    by = {**_found_by(script, context), **_off_step_found(context, script)} if problems else {}
    left: dict[tuple[str, str], LeftOut] = {}
    for problem in problems:
        [part] = script_proposals.fix_left([problem], script)
        path, _, rest = problem.partition(": ")
        question = owner_question(
            by.get(problem), rest, line=_string_at(script, path) or "", step=part.name
        )
        question = named_language(question, line_language(path, context.language), context.language)
        left.setdefault((part.part, question), replace(part, rule=question))
    return list(left.values())


def _unspoken_cleared(context: ScriptContext, script: CallScript) -> CallScript:
    """A whole rewrite's starting point without what the call no longer says: the placed-call
    opening of an agent that never speaks it, and, while the script is still Pip's own, its
    old example call, which the steps' own examples replace (26 Nov 2026: a stale example
    and a WhatsApp ending outlived every regeneration; the frame is written again for the
    same reason)."""
    update: dict[str, Any] = {}
    if context.brief.direction != "both":
        update |= {"outbound_opening_line": "", "outbound_opening_notices": OpeningNotices()}
    if context.pip_owned:
        update["example_exchange"] = []
    return script.model_copy(update=update) if update else script


def _unread_cleared(script: CallScript) -> CallScript:
    """A rewritten script without the whole example call once its steps carry examples: the
    compiler then never reads it (`call_script.is_example_led`), so it would only sit in the
    editor as words the calls do not say, and in the text every check reads. Cleared whoever
    wrote it, unlike the frame: an owner's example call is not theirs to keep when no call
    hears it. The steps' legacy `sounds_like` and `scripts` lines go in `stage_with`."""
    if not script.example_exchange or not is_example_led(script):
        return script
    return script.model_copy(update={"example_exchange": []})


#: Words two questions share before they ask the same: most of the shorter one's.
_SAME_ASKED: Final = 0.6


def _same_question(one: str, other: str) -> bool:
    a, b = content_words(one), content_words(other)
    return bool(a) and bool(b) and len(a & b) >= _SAME_ASKED * min(len(a), len(b))


def with_goal_answers(script: CallScript, answers: Sequence[tuple[str, str]]) -> CallScript:
    """`script` with what its goal has the agent say only when asked as quick facts, in the
    owner's words and there alone: the price was also a push-back answer and an answer in three
    steps, each leading back to a visit, and a person who asked it heard the visit every time
    (2 Jan 2027)."""
    if not answers:
        return script

    def other(question: str) -> bool:
        return not any(_same_question(question, asked) for asked, _said in answers)

    once = script.model_copy(
        update={
            "faqs": [f for f in script.faqs if other(f.question)],
            "objections": [o for o in script.objections if other(o.objection)],
            "stages": [
                s.model_copy(update={"qa": [q for q in s.qa if other(q.question)]})
                for s in script.stages
            ],
        }
    )
    return with_owner_facts(once, [FaqEntry(question=q, answer=a) for q, a in answers])


def with_honest(script: CallScript, honest: Sequence[Objection]) -> CallScript:
    """`script` with the honest answers (`workers/honest_answers`) first among its push-back
    answers, and nowhere else an answer to the same question."""
    if not honest:
        return script
    asked = [o.objection for o in honest]

    def other(question: str) -> bool:
        return not any(_same_question(question, a) for a in asked)

    return script.model_copy(
        update={
            "objections": [*honest, *(o for o in script.objections if other(o.objection))][
                :MAX_SCRIPT_OBJECTIONS
            ],
            "faqs": [f for f in script.faqs if other(f.question)],
            "stages": [
                s.model_copy(update={"qa": [q for q in s.qa if other(q.question)]})
                for s in script.stages
            ],
        }
    )


async def _honest(
    context: ScriptContext, plan: ScriptPlan, started: float, asked: Sequence[str] = ()
) -> tuple[tuple[Objection, ...], list[Spent]]:
    """What the script says to a question nobody has answered for it, and what the reading cost.
    None where it was refused: a goal's own answer then stays a quick fact."""
    timeout_s = request_timeout(started)
    if not _goal_words(context) or timeout_s is None:
        return (), []
    ask = HonestAsk(
        business=context.brief.business_name or "not given",
        language=context.language,
        goal=_goal_words(context),
        facts=context.brief.facts,
        documents=context.documents,
        told_by=[
            (p.asked or p.plain, p.say or p.words)
            for p in plan.parts
            if p.kind == "answer" and not p.gives
        ],
        callers_asked=list(dict.fromkeys(asked))[:GAPS_MAX],
        can=context.brief.capabilities,
        allowed=context.owners_words,
    )
    try:
        answer = await honest_answers(
            ask,
            tenant_leg=context.tenant_leg,
            quota_exhausted=context.quota_exhausted,
            timeout_s=timeout_s,
        )
    except ProblemError as refused:
        log.info("script_honest_answers_unwritten", extra={"reason": refused.code})
        return (), [refused]
    return answer.value, [answer]


def without_screen_help(context: ScriptContext, plan: ScriptPlan, script: CallScript) -> CallScript:
    """`script` with each way out of a step nobody does on a screen said plainly: "Still cannot
    come after being guided step by step" is the last resort of a walk-through
    (`owner_plan.last_resort_condition`), and nothing on a sales call is guided. The owner's own
    laid-out steps keep their words."""
    if plan.source == "owner":
        return script
    steps = {s.key: s for s in plan.steps}
    stages = []
    for stage in script.stages:
        step = steps.get(stage.id)
        if step is None or done_by_them(context, step):
            stages.append(stage)
            continue
        ways = [b.model_copy(update={"when": unguided(b.when)}) for b in stage.branches]
        stages.append(stage.model_copy(update={"branches": ways}))
    return script.model_copy(update={"stages": stages})


async def _facts_found(
    context: ScriptContext, script: CallScript, started: float, *, owner_text: str
) -> tuple[tuple[FaqEntry, ...], list[Spent]]:
    """The facts of `owner_text` that neither `script`'s quick facts nor the business's own say
    (`workers/owner_facts`), and what the reading cost. None where it was refused: the script is
    written without them, as it was before they were read."""
    timeout_s = request_timeout(started)
    if not owner_text.strip() or timeout_s is None:
        return (), []
    known = (*(f"{f.question} {f.answer}" for f in script.faqs), *context.brief.facts)
    try:
        answer = await find_facts(
            owner_text,
            known=known,
            tenant_leg=context.tenant_leg,
            quota_exhausted=context.quota_exhausted,
            timeout_s=timeout_s,
        )
    except ProblemError as refused:
        log.info("script_owner_facts_unread", extra={"reason": refused.code})
        return (), [refused]
    return answer.value or (), [answer]


#: The most of a goal's reason for the call the writers are shown.
WHY_BUDGET: Final = 300
#: How often a draft is mended for what its judge finds; it is judged once more than that.
JUDGE_MENDS: Final = 2


def _judge_ask(
    context: ScriptContext, plan: ScriptPlan, script: CallScript, base: CallScript | None
) -> JudgeAsk:
    steps = re.compile(r"^stages\.(\d+)\.")
    parts = [p for p in plan.parts if p.is_step]
    can = context.brief.capabilities
    return JudgeAsk(
        goal=_goal_words(context),
        parts=parts,
        steps=[Shown(s.name, _bare(s.instruction)) for s in script.stages],
        lines=[
            (path, text, int(m[1]) + 1 if (m := steps.match(path)) is not None else 0)
            for path, text in _heard_lines(context, script, base, context.language)
            if not is_guiding(path)
        ],
        can=can.brief_lines() if can is not None else "",
        facts=context.brief.facts,
    )


def _goal_words(context: ScriptContext) -> str:
    return "\n".join(p for p in (context.main_task, context.request) if p.strip())


@dataclass(slots=True)
class _Judged:
    plan: ScriptPlan
    script: CallScript
    spends: list[Spent]


async def _judged(
    context: ScriptContext,
    plan: ScriptPlan,
    script: CallScript,
    started: float,
    *,
    base: CallScript | None,
    check: Callable[[CallScript], list[str]],
) -> _Judged:
    """`script` held to the goal by its judge (`workers/draft_judge`), mended for what it finds and
    judged again, at most `JUDGE_MENDS` times. What the last judging still finds missing is put
    in by code from the goal's own words, so a draft that misses a part of its goal is never
    shown. Nothing is judged where the owner laid the steps out themselves: those are checked
    against their own plan, and a refused judging leaves the draft as it was."""
    out = _Judged(plan, script, [])
    if plan.source == "owner" or not _goal_words(context) or script.raw_override is not None:
        return out
    for turn in range(JUDGE_MENDS + 1):
        timeout_s = request_timeout(started)
        if timeout_s is None:
            break
        ask = _judge_ask(context, out.plan, out.script, base)
        try:
            answer = await judge(
                ask,
                tenant_leg=context.tenant_leg,
                quota_exhausted=context.quota_exhausted,
                timeout_s=timeout_s,
            )
        except ProblemError as refused:
            log.info("script_draft_unjudged", extra={"reason": refused.code})
            out.spends.append(refused)
            break
        out.spends.append(answer)
        verdict = answer.value
        log.info(
            "script_draft_judged",
            extra={
                "turn": turn,
                "undone": len(verdict.undone),
                "missing": len(verdict.missing),
                "same": len(verdict.same),
                "why_said": verdict.why_said,
                "lines": len(verdict.lines),
            },
        )
        if verdict.clean:
            break
        last = turn == JUDGE_MENDS
        rewrote = await _mend_judged(
            context, out, verdict, ask, started, base=base, check=check, last=last
        )
        if not rewrote:
            # Only lines changed, each for the judge's own words or for nothing at all, which code
            # has read: there is nothing new for a second judge to find.
            break
    return out


async def _mend_judged(
    context: ScriptContext,
    out: _Judged,
    verdict: Verdict,
    ask: JudgeAsk,
    started: float,
    *,
    base: CallScript | None,
    check: Callable[[CallScript], list[str]],
    last: bool,
) -> bool:
    """One round's mends, on `out`; whether a model wrote anything of it again. `last`: nobody
    judges again, so a step whose lines still do not do its part keeps only what it is told to do,
    which the agent follows in its own words."""
    script = _judged_lines(context, out.script, verdict, check)
    keys = [s.id for s in script.stages]
    pairs = [(keys[a], keys[b]) for a, b in verdict.same if b < len(keys)]
    # A person's steps stay two, whatever they share.
    plan, both = without_same(out.plan, pairs if base is None else [])
    undone = [ask.parts[n] for n in verdict.undone]
    has_step = {
        plan.parts[n]: s.key for s in plan.steps for n in s.parts if plan.parts[n] in undone
    }
    read = [
        p
        for words in verdict.unread
        for p in await _parts_asked(context, words, started, out.spends)
        if p.is_step
    ]
    lost = [p for p in (*undone, *verdict.missing, *read) if p not in has_step]
    plan, added = with_goal_parts(plan, lost, ask.goal)
    told = {s.key: s.intent for s in plan.steps if s.key in both}
    script = rebuilt(script, plan, told) if plan is not out.plan else script
    problems: dict[str, list[str]] = {}
    for part, key in has_step.items():
        problems.setdefault(key, []).append(NOT_DONE_RULE.format(words=part.words))
    for key in both:
        problems.setdefault(key, []).append(BOTH_RULE)
    targets = list(dict.fromkeys((*added, *problems)))
    if targets:
        wrote = await _written(context, plan, script, targets, started, problems=problems)
        out.spends += wrote.spends
        script = laid(script, wrote.words)
        unwritten = [k for k in targets if k not in wrote.words]
        bare = [k for k in (*unwritten, *(has_step.values() if last else ())) if k in targets]
        script = _told_by_instruction(script, plan, bare)
        script = _settled(context, script, base=None)
    opens = not verdict.why_said and context.placed
    if opens:
        script, spent = await _opening(context, script, base, started, why_lost=True)
        out.spends += spent
    out.plan, out.script = plan, script
    return bool(targets) or opens


#: What a step is sent back with, in the judged rounds.
NOT_DONE_RULE: Final = (
    'its lines never do what the owner asks here, "{words}"; each turn asks or says exactly that'
)
BOTH_RULE: Final = "it now does what two steps did; ask for it once, in one short question"


def _told_by_instruction(script: CallScript, plan: ScriptPlan, keys: Collection[str]) -> CallScript:
    """`script` with the steps `keys` told what the plan has them do, with no line to copy."""
    if not keys:
        return script
    stages = [
        s.model_copy(
            update={
                "instruction": step.intent[:STAGE_DETAIL_MAX],
                "examples": {},
                "sounds_like": "",
            }
        )
        if s.id in keys and (step := plan.step(s.id)) is not None
        else s
        for s in script.stages
    ]
    return script.model_copy(update={"stages": stages})


#: The share of a better line's words that are the line's it replaces, or the goal's.
_ITS_OWN: Final = 0.8


def _from_these(line: str, words: str) -> bool:
    mine, theirs = typed_words(line), set(typed_words(words))
    return bool(mine) and sum(w in theirs for w in mine) >= _ITS_OWN * len(mine)


_OPENING_PATHS: Final = frozenset({"opening_line", "outbound_opening_line"})


def _judged_lines(
    context: ScriptContext,
    script: CallScript,
    verdict: Verdict,
    check: Callable[[CallScript], list[str]],
) -> CallScript:
    """`script` with each line its judge faults as the judge would say it, where code can stand
    behind that line, and taken out where nothing of it should be said or the better one cannot
    be used: a step needs one good line, and a wrong one is copied."""
    better: dict[str, str] = {}
    out: list[str] = []
    for fault in verdict.lines:
        said = _string_at(script, fault.path) or ""
        line = everyday(fault.better, context.language, allowed=context.owners_words)
        # A judge may cut a line or give it the owner's own words, and write nothing of its own.
        line = line if _from_these(line, f"{said} {_goal_words(context)}") else ""
        if fault.path in _OPENING_PATHS:
            # Its notices are kept by their own words, and it is never left empty.
            if _better_kept(context, script, fault.path, said, line):
                better[fault.path] = line
            continue
        if (
            line
            and _line_kept(context, fault.path, said, line) is None
            and len(line) <= len(said) * 2
        ):
            better[fault.path] = line
        else:
            out.append(fault.path)
    script = _no_new_faults(script, better, check)
    return without_lines(script, out)


def without_lines(script: CallScript, paths: Sequence[str]) -> CallScript:
    """`script` without the example lines at `paths`, one turn left in each step. Any other line, an
    opening or an answer, stays: a call needs it, and its fault is the owner's to read."""
    data = script.model_dump(mode="json")
    turns: dict[tuple[int, str], set[int]] = {}
    for path in paths:
        # stages.<n>.examples.<language>.<field>, and the turn's place after `turns`.
        at = path.split(".")
        if len(at) < 5 or at[0] != "stages" or at[2] != "examples":
            continue
        stage, tag = int(at[1]), at[3]
        if len(at) == 5:
            data["stages"][stage]["examples"][tag][at[4]] = ""
        else:
            turns.setdefault((stage, tag), set()).add(int(at[5]))
    for (stage, tag), gone in turns.items():
        said = data["stages"][stage]["examples"][tag]
        kept = [t for n, t in enumerate(said["turns"]) if n not in gone]
        said["turns"] = kept or said["turns"][:1]
    return CallScript.model_validate(data)


async def _whole(request: WriteRequest) -> WriteResult:
    context, base, started = request.context, request.base, request.started
    if base is not None:
        base = without_unfitting_rails(base, context.brief.fit)
    plan, spends, read = await plan_for(context, base, started, outline=request.outline)
    context = replace(
        context, unneeded=plan.unneeded, brief=replace(context.brief, why=plan.why[:WHY_BUDGET])
    )
    # The adoption shape first: it can put a new step first, and the urgent-help side step
    # hangs off whatever step 1 then is.
    plan = shaped(context, plan)
    plan = with_sensitive_steps(plan, context.brief.fit)
    script = _unspoken_cleared(context, skeleton(plan, base))
    script, opened = await _opening(context, script, base, started)
    spends += opened
    keys = list(plan.keys)
    frame_task = (
        asyncio.create_task(
            write_frame(
                context.written_brief(),
                plan,
                main_task=context.main_task,
                sources=context.owner_sources,
                documents=context.document_words,
                tenant_leg=context.tenant_leg,
                quota_exhausted=context.quota_exhausted,
                timeout_s=request_timeout(started) or MIN_REQUEST_S,
                answers=[
                    (asked, said)
                    for asked, said in owner_answers(context.owners_words)
                    if not any(_same_question(asked, q) for q, _a in plan.answers)
                ],
                doubts=plan.doubts,
                allowed=context.owners_words,
            )
        )
        if base is None or context.pip_owned or not (base.identity or base.goal)
        else None
    )
    facts_task = asyncio.create_task(
        _facts_found(context, script, started, owner_text=context.owners_typed)
    )
    first = await _written(context, plan, script, keys, started)
    spends += first.spends
    facts, facts_spent = await facts_task
    spends += facts_spent
    frame: Frame | None = None
    if frame_task is not None:
        try:
            answer = await frame_task
            spends.append(answer)
            frame = answer.value
        except ProblemError as refused:
            spends.append(refused)
    if not first.words:
        raise WriteRefusedError(first.refused or _nothing_written(), spends)
    script = _unread_cleared(laid(script, first.words))
    if frame is not None:
        script = CallScript.model_validate(script.model_copy(update=frame.fields()).model_dump())
    # A question the steps or the frame only asked back has its honest answer written instead.
    script, unanswered = answered_or_out(script, context.owners_words)
    unanswered += [
        asked
        for asked in plan.doubts
        if not any(_same_question(asked, o.objection) for o in script.objections)
    ]
    honest, honest_spent = await _honest(context, plan, started, unanswered)
    spends += honest_spent
    told = [
        (asked, said)
        for asked, said in plan.answers
        if not any(_same_question(asked, o.objection) for o in honest)
    ]
    script = with_owner_facts(with_honest(with_goal_answers(script, told), honest), facts)
    script = without_screen_help(context, plan, script)
    script = with_sensitive_rails(_settled(context, script, base=None), context.brief.fit)
    # After the owner's pins, whose outcomes stay theirs: an acting step held to a point on the
    # way is never repaired to finish its task (30 Nov 2026, a sign-in held to the OTP).
    script = finished_outcomes(script, owners=_owners_outcomes(context))
    said = script.opening_line.strip()
    owners = (
        base is not None and said == base.opening_line.strip() and not context.pip_owned
    ) or said in context.owners_words
    context, script, read_spends = await _read_for_placed(
        context, script, started, fix_opening=not owners
    )
    spends += read_spends
    done = await _rounds(context, plan, script, keys, started, check=lambda s: checked(s, context))
    held = await _judged(
        context,
        plan,
        done.script,
        started,
        base=None if context.pip_owned else base,
        check=lambda s: checked(s, context),
    )
    plan, done.script = held.plan, held.script
    spends += held.spends

    def check(s: CallScript) -> list[str]:
        return [
            p
            for p in checked(s, context)
            if _FRAME_PARTS.match(p.partition(": ")[0]) or by_step([p], s)
        ]

    script, fixed = await _mended(context, done.script, started, plan=plan, check=check)
    script, heard = await _by_ear(
        context, script, started, base=None if context.pip_owned else base, check=check
    )
    fixed += heard
    # What the last mends wrote is held to the same, now that nothing will write it again.
    script, _lost = answered_or_out(script, context.owners_words)
    script = without_promises(script, context.brief.capabilities, context.owners_words)
    script = in_their_language(script, context.language, context.owners_words)
    script = _policies(context, script, base)
    context, read_details = await _details_read(context, script, started)
    fixed += read_details
    left = [
        *_unwritten(context, script),
        *_warnings(context, [p for p in checked(script, context) if by_step([p], script)], script),
        *_off_step_warnings(context, script),
        *owner_parts_left(context, plan),
    ]
    return WriteResult(script, [*spends, *done.spends, *fixed], left, plan, read)


#: A part of a whole script whose own request was refused, as the owner reads it.
OPENING_UNWRITTEN_RULE: Final = (
    "Pip could not write the opening line this time. Calls start with our standard line "
    "until there is one. Ask Pip again, or write it."
)
FRAME_UNWRITTEN_RULE: Final = (
    "Pip could not write the answers to worries, the goal and the ending this time; ask Pip "
    "again, or write them."
)


def _unwritten(context: ScriptContext, script: CallScript) -> list[LeftOut]:
    """The opening and the frame where their request was refused and there was no earlier one
    to keep. No check names a part that is not there, so without this a rewrite of a live
    script counted as clean and was saved over it (`campaign_script._save_if_rewrite`)."""
    left = []
    if not spoken_opening(context, script).strip():
        left.append(LeftOut("opening_line", "", OPENING_UNWRITTEN_RULE, unfixed=True))
    if not (script.identity.strip() or script.goal.strip()):
        left.append(LeftOut("objections", "", FRAME_UNWRITTEN_RULE, unfixed=True))
    return left


#: The parts outside the steps a whole script's own findings are repaired in, once.
_FRAME_PARTS: Final = re.compile(
    r"^(?:outbound_purpose|business_line|identity|goal|ending|objections\.\d+\.response|"
    r"faqs\.\d+\.answer)$"
)


def _changed_parts(before: CallScript, after: CallScript) -> frozenset[str]:
    """The paths of the lines `after` says differently from `before`, or no longer has."""
    if before == after:
        return frozenset()
    return frozenset(
        path
        for path, text in (*agent_lines(before), *instruction_fields(before))
        if _string_at(after, path) != text
    )


#: The parts said to the person as they are written; the rest the agent follows, in English.
_SAID_PARTS: Final = re.compile(
    r"^(?:opening_line|outbound_opening_line|objections\.\d+\.response|"
    r"example_exchange\.\d+\.text|style\.sample_phrases\.\d+|"
    r"stages\.\d+\.(?:examples|scripts)\..+)$"
)
_FACT_ANSWER: Final = re.compile(r"^faqs\.\d+\.answer$")
#: An answer, which may stand in plain English or in the call's language: the agent says it in
#: its own words.
_ANSWER: Final = re.compile(r"^(?:faqs\.\d+|stages\.\d+\.qa\.\d+)\.(?:answer|translations\..+)$")


def _letters_problem(context: ScriptContext, path: str, text: str) -> str | None:
    """A line written in the wrong letters, whatever else it says: one the agent says must be in
    the call language's own, in every language that has some; one it follows is plain English. An
    owner's note typed in English letters ("villa ela undi ani adagandi") had Pip write the
    opening and the answers the same way, and the draft was offered so (2 Jan 2027)."""
    brief = context.brief
    if _SAID_PARTS.match(path):
        names = (brief.business_name, brief.agent_name, *screen_labels(text))
        language = line_language(path, context.language)
        return own_script_problem(path, text, language, names=names)
    if reads_as_romanised(text):
        return f"{path}: is in an Indian language in English letters; write it in plain English"
    return None if _ANSWER.match(path) else english_problem(path, text)


def _same_figures(before: str, after: str) -> bool:
    return unknown_figure(after, before) is None and unknown_figure(before, after) is None


def _line_kept(context: ScriptContext, path: str, before: str, after: str) -> str | None:
    """Why a fixed line may not replace `before`, or None."""
    if is_remark(after, f"{before} {context.owners_words}"):
        return f"{path}: speaks of the script; give only what is said on the call"
    if _FACT_ANSWER.match(path) and not _same_figures(before, after):
        return f"{path}: changes a figure of the owner's fact; keep every figure as it was"
    return _letters_problem(context, path, after)


LineToFix = tuple[str, str, list[str]]
#: Requests a set of lines gets: the fix, and once more for a line that came back in the wrong
#: letters or with the owner's figure changed.
_LINE_TRIES: Final = 2


async def _lines_fixed(
    context: ScriptContext, lines: Sequence[LineToFix], started: float
) -> tuple[dict[str, str], list[Spent]]:
    """Each of `lines` (path, what it says, what is wrong) written again by the small parts
    request, the ones that may not be kept (`_line_kept`) asked for once more and then left
    out. A refusal or an unusable answer leaves the lines as they were."""
    fixed: dict[str, str] = {}
    spends: list[Spent] = []
    before = {path: said for path, said, _problems in lines}
    asked = list(lines)
    for _try in range(_LINE_TRIES):
        timeout_s = request_timeout(started)
        if not asked or timeout_s is None:
            break
        try:
            answer = await write_parts(
                asked,
                language=context.language,
                tenant_leg=context.tenant_leg,
                quota_exhausted=context.quota_exhausted,
                timeout_s=timeout_s,
                answered=not context.placed,
                allowed=context.owners_words,
            )
        except ProblemError as refused:
            spends.append(refused)
            break
        except UnusableAnswerError:
            log.info("script_parts_unusable")
            break
        spends.append(answer)
        again: list[LineToFix] = []
        for path, text in answer.value.items():
            wrong = _line_kept(context, path, before[path], text)
            if wrong is None:
                fixed[path] = text
            else:
                again.append((path, text, [wrong.partition(": ")[2]]))
        asked = again
    return fixed, spends


def _about(script: CallScript, path: str) -> list[str]:
    """The step a line is in, for a request that is not told of the rest of the script."""
    parts = path.split(".")
    if parts[0] != "stages" or not parts[1].isdigit():
        return []
    stage = script.stages[int(parts[1])]
    return [f'it is in the step "{stage.name.strip()}": {stage.instruction[:_STEP_SHOWN]}']


_STEP_SHOWN: Final = 200


def _to_fix(script: CallScript, found: Sequence[str]) -> list[LineToFix]:
    """The findings of `found` on one line each, by line."""
    return [
        (
            path,
            said,
            [
                *_about(script, path),
                *(p.partition(": ")[2] for p in found if p.partition(": ")[0] == path),
            ],
        )
        for path in dict.fromkeys(p.partition(": ")[0] for p in found)
        if (said := _string_at(script, path)) is not None
    ]


async def _mended(
    context: ScriptContext,
    script: CallScript,
    started: float,
    *,
    plan: ScriptPlan,
    check: Callable[[CallScript], list[str]],
) -> tuple[CallScript, list[Spent]]:
    """`script` with the faults its steps' rounds left, and those outside the steps, fixed line by
    line, and an extra line that still has one taken out (`_without_faulty_extras`): what is left
    for the owner is only what Pip cannot settle. Each new line is kept only where it has no
    fault. One request writes in one language, the call's first; before this, a line the rounds
    left went to the owner as a fault in our own terms."""
    found = [
        p
        for p in check(script)
        if not _owners_instruction(p, plan, script)
        and line_language(p.partition(": ")[0], context.language) == context.language
    ]
    fixed, spends = await _lines_fixed(context, _to_fix(script, found), started)
    if fixed:
        still = {p.partition(": ")[0] for p in check(with_parts(script, fixed))}
        kept = {path: text for path, text in fixed.items() if path not in still}
        script = with_parts(script, kept) if kept else script
    return _without_faulty_extras(context, script, check), spends


#: A better line may be this much longer than the one it replaces.
_LONGER: Final = 1.3


def _better_kept(
    context: ScriptContext, script: CallScript, path: str, before: str, after: str
) -> bool:
    """Whether the reader's `after` may stand for `before`: in the same letters, with the same
    figures, names and question, no longer to speak of, and, in an opening, still saying each
    notice in the words kept beside it, which are never this pass's to change."""
    if not after or len(after) > _LONGER * len(before) + 10:
        return False
    if _line_kept(context, path, before, after) is not None or not _same_figures(before, after):
        return False
    if is_guiding(path):
        return True
    names = typed_names(
        context.owners_words,
        business_name=context.brief.business_name,
        agent_name=context.brief.agent_name,
        language=context.language,
    )
    fields = re.findall(r"\{\{[^}]*\}\}", before)
    if any(kept in before and kept not in after for kept in (*names, *fields)):
        return False
    notices = (script.opening_notices, script.outbound_opening_notices)
    woven = [said for kept in notices for said in (kept.ai, kept.recording) if said]
    if any(said in before and said not in after for said in woven):
        return False
    return asks_question(after) or not asks_question(before)


#: What code lays into a step's instruction (`given_rule_laid`, `time_rule_laid`): ours, so
#: nobody is asked whether the owner asked for it, and a better instruction keeps it.
_LAID: Final = (GIVEN_RULE, ASKED_FIRST, TAKE_ANY_TIME, CHECK_FIRST)


def _bare(instruction: str) -> str:
    for rule in _LAID:
        instruction = instruction.replace(rule, "")
    return " ".join(instruction.split())


def _with_laid(instruction: str, before: str) -> str:
    return " ".join([instruction, *(rule for rule in _LAID if rule in before)])


def _heard_lines(
    context: ScriptContext, script: CallScript, base: CallScript | None, language: str
) -> list[tuple[str, str]]:
    """The lines of `script` in `language` that this request wrote: what the agent says, and in
    the call's own language what each step tells it to do. An answer kept in plain English on a
    call in another language is said in the agent's own words, so nobody hears it."""
    english_answers = re.compile(r"^stages\.\d+\.qa\.\d+\.answer$")
    spoken = [
        (path, text)
        for path, text in (
            *agent_lines(script),
            *((f"objections.{i}.response", o.response) for i, o in enumerate(script.objections)),
        )
        if line_language(path, context.language) == language
        and (is_english(language) or not english_answers.match(path))
    ]
    guiding = (
        [(f"stages.{i}.instruction", _bare(s.instruction)) for i, s in enumerate(script.stages)]
        if language == context.language
        else []
    )
    return [
        (path, text)
        for path, text in (*spoken, *guiding)
        if text.strip()
        and text not in context.owners_words
        and (base is None or _string_at(base, path) != text)
    ]


async def _by_ear(
    context: ScriptContext,
    script: CallScript,
    started: float,
    *,
    base: CallScript | None,
    check: Callable[[CallScript], list[str]],
) -> tuple[CallScript, list[Spent]]:
    """`script` with each line a listener would not say that way said as they would
    (`workers/draft_review`): one reading of the lines this request wrote, a language at a time,
    the better line taken where code can stand behind it and the rest asked of the parts writer
    once. A line is kept only where it brings no fault a check finds. A refused reading leaves
    the draft as it was."""
    spends: list[Spent] = []
    for language in context.languages:
        written = _heard_lines(context, script, base, language)
        # A line said in two places is heard once, and changed in both.
        places: dict[str, list[str]] = {}
        for path, text in written:
            places.setdefault(text, []).append(path)
        lines = [(paths[0], text) for text, paths in places.items()][:LINES_MAX]
        timeout_s = request_timeout(started)
        if not lines or timeout_s is None:
            continue
        try:
            answer = await review(
                ReviewAsk(
                    lines=lines,
                    language=language,
                    register=register_note(language),
                    sounds=prompt_example_line(language) or "",
                    asked=_goal_words(context),
                    facts=context.brief.facts,
                ),
                tenant_leg=context.tenant_leg,
                quota_exhausted=context.quota_exhausted,
                timeout_s=timeout_s,
            )
        except ProblemError as refused:
            log.info("script_draft_unheard", extra={"reason": refused.code})
            return script, [*spends, refused]
        spends.append(answer)
        said = dict(lines)
        better: dict[str, str] = {}
        again: list[LineToFix] = []
        for heard in answer.value or ():
            line = heard.better if is_guiding(heard.path) else everyday(heard.better, language)
            if _better_kept(context, script, heard.path, said[heard.path], line):
                better[heard.path] = line
            elif language == context.language:
                # The parts writer writes in the call's first language alone.
                about = _about(script, heard.path)
                again.append((heard.path, said[heard.path], [*about, heard.problem]))
        fixed, spent = await _lines_fixed(context, again, started) if again else ({}, [])
        spends += spent
        better |= {
            path: line
            for path, line in fixed.items()
            if _better_kept(context, script, path, said[path], line)
        }
        everywhere = {
            path: _with_laid(line, _string_at(script, path) or "") if is_guiding(path) else line
            for first, line in better.items()
            for path in places[said[first]]
        }
        script = _no_new_faults(script, everywhere, check)
        log.info(
            "script_draft_heard",
            extra={"lines": len(lines), "wrong": len(answer.value or ()), "changed": len(better)},
        )
    return script, spends


def _no_new_faults(
    script: CallScript, lines: Mapping[str, str], check: Callable[[CallScript], list[str]]
) -> CallScript:
    """`script` with each of `lines` that brings no fault its place did not have."""
    if not lines:
        return script
    had = {(p.partition(": ")[0], p.partition(": ")[2]) for p in check(script)}
    now = check(with_parts(script, lines))
    faulty = {p.partition(": ")[0] for p in now if tuple(p.partition(": ")[::2]) not in had}
    kept = {path: line for path, line in lines.items() if path not in faulty}
    return with_parts(script, kept) if kept else script


#: A line a step does without: one turn of several, what to say at another moment (confused,
#: stuck, busy), and an answer to a question nobody may ask.
_EXTRA_LINE: Final = re.compile(
    r"^stages\.(?P<stage>\d+)\.(?:examples\.(?P<tag>[^.]+)\."
    r"(?:turns\.(?P<turn>\d+)|(?P<field>[a-z]+))|qa\.(?P<qa>\d+)\.answer)$"
)
#: The checks that say an answer is untrue of the business. One that is only badly put still
#: answers the caller, and stays.
_UNTRUE: Final = frozenset(
    {
        "unsupported_answer",
        "unbacked_thing",
        "unbacked_screen",
        "unbacked_offer",
        "unbacked_assurance",
        "unbacked_promise",
        "booked_claim",
    }
)
#: The fewest turns a step keeps in a language: two are still a pattern to vary.
_TURNS_LEFT: Final = 2


def _without_faulty_extras(
    context: ScriptContext, script: CallScript, check: Callable[[CallScript], list[str]]
) -> CallScript:
    """`script` without the extra lines that still have a fault, where that leaves fewer faults
    than keeping them. Never the owner's own words, whatever a check says of them."""
    found = check(script)
    by = _found_by(script, context) if found else {}
    faulty = {
        m[0]: m
        for f in found
        if (m := _EXTRA_LINE.match(f.partition(": ")[0])) is not None
        and (m["qa"] is None or by.get(f) in _UNTRUE)
        and (_string_at(script, m[0]) or "") not in context.owners_words
    }
    if not faulty:
        return script
    data = script.model_dump()
    # The last of a list first, so the places of the others still hold.
    for m in sorted(faulty.values(), key=lambda m: -int(m["turn"] or m["qa"] or 0)):
        stage = data["stages"][int(m["stage"])]
        if m["qa"] is not None:
            del stage["qa"][int(m["qa"])]
            continue
        said = stage["examples"][m["tag"]]
        if m["field"] is not None:
            said[m["field"]] = ""
        elif len(said["turns"]) > _TURNS_LEFT:
            del said["turns"][int(m["turn"])]
    shorter = CallScript.model_validate(data)
    return shorter if len(check(shorter)) < len(found) else script


def _settled(context: ScriptContext, script: CallScript, *, base: CallScript | None) -> CallScript:
    """The structure mends code makes (`script_structure.settled`) and the owner's names and
    outcomes pinned (`owner_plan.with_owner_plan`)."""
    from apps.api.agents.owner_plan import with_owner_plan

    return with_owner_plan(settled(script, context.lint(), base=base), context.owner_plan)


def _off_step_found(context: ScriptContext, script: CallScript) -> dict[str, str]:
    """Findings on no step (the goal, a quick fact, the script as a whole), with the check that
    made each."""
    registry = script_checks.CheckContext(lint=writer_lint(context), plan=context.owner_plan)
    found = {f.text: f.check for f in script_checks.run(script, registry)}
    # The main task's items are not read where the owner laid out the steps.
    task = "" if context.owner_plan is not None else context.main_task
    named = () if context.replans else named_items(context.request)
    uncovered = frozenset(coverage_problems(script, task, named))
    for problem in structure_problems(
        script, main_task=task, call_back=registry.lint.call_back, named=named
    ):
        found.setdefault(problem, "uncovered_task" if problem in uncovered else "")
    for problem in goal_unreached_problems(script, context.goal or script.goal):
        found.setdefault(problem, "goal_unreached")
    return {p: check for p, check in found.items() if not by_step([p], script)}


def _off_step_warnings(context: ScriptContext, script: CallScript) -> list[LeftOut]:
    """`_off_step_found` as what the owner is asked."""
    return _warnings(context, list(_off_step_found(context, script)), script)


def _nothing_written() -> ProblemError:

    return ProblemError.business_rule(
        ANSWER_UNUSABLE_CODE,
        "AI help could not write this script cleanly this time.",
        remediation="Try again, or add a note saying what the calls should say.",
    )


async def _steps(request: WriteRequest) -> WriteResult:
    """The named steps written again; every other part of the script exactly as it was."""
    context, started = request.context, request.started
    base = request.base or CallScript(schema_version=2)
    plan = plan_from_script(base)
    keys = [k for k in request.step_ids if plan.step(k) is not None]
    first = await _written(context, plan, base, keys, started, notes=request.notes)
    if not first.words:
        raise WriteRefusedError(first.refused or _nothing_written(), first.spends)
    only = dict.fromkeys(keys, request.fields) if request.fields is not None else None
    script = laid(base, first.words, only=only)
    context, script, read_spends = await _read_for_placed(
        context, script, started, fix_opening=False
    )

    def check(s: CallScript) -> list[str]:
        return checked(s, context, before=base)

    done = await _rounds(context, plan, script, keys, started, check=check, only=only)

    def on_keys(s: CallScript) -> list[str]:
        return [p for p in check(s) if by_step([p], s).keys() & set(keys)]

    script, fixed = await _mended(context, done.script, started, plan=plan, check=on_keys)
    script, heard = await _by_ear(context, script, started, base=base, check=on_keys)
    fixed += heard
    return WriteResult(
        script,
        [*first.spends, *read_spends, *done.spends, *fixed],
        _warnings(context, on_keys(script), script),
        plan,
    )


async def _lines(request: WriteRequest) -> WriteResult:
    """The lines at the findings' paths repaired: a step's through the step writer, with
    only the fields the paths name taken from the answer; any other line by one small parts
    request. Held to `request.check` when given: a saved script's step or line is then
    replaced only by one with fewer faults, counted over every line the repair wrote and not
    the faulted ones alone, since a step's example lines are all written again for one."""
    context, started = request.context, request.started
    base = request.base or CallScript(schema_version=2)
    plan = plan_from_script(base)
    on_steps = by_step(request.problems, base)
    only: dict[str, frozenset[str]] = {
        key: frozenset(f for p in found if (f := _field_of(p)) is not None)
        or frozenset({"instruction"})
        for key, found in on_steps.items()
    }
    spends: list[Spent] = []
    script = base
    if on_steps:
        first = await _written(context, plan, base, list(on_steps), started, problems=on_steps)
        spends += first.spends
        if not first.words and first.refused is not None:
            # No faulted step could be written: the refusal, its spends to be metered.
            raise WriteRefusedError(first.refused, spends)
        script = laid(base, first.words, only=only)
    laid_script = script
    off = [p for p in request.problems if not by_step([p], base)]
    lines = [
        (path, said, [p.partition(": ")[2] for p in off if p.partition(": ")[0] == path])
        for path in dict.fromkeys(p.partition(": ")[0] for p in off)
        if (said := _string_at(base, path)) is not None
    ]
    if lines:
        fixed, spent = await _lines_fixed(context, lines, started)
        spends += spent
        script = with_parts(script, fixed) if fixed else script
        if fixed and request.check is not None:
            still = {p.partition(": ")[0] for p in request.check(script)}
            cleared = {k: v for k, v in fixed.items() if k not in still}
            script = with_parts(laid_script, cleared) if cleared else laid_script
    keys = frozenset(script_proposals.finding_key(p, base) for p in request.problems)
    held = request.check
    had = {_where(p, base) for p in held(base)} if held is not None else set()

    def wrote(problem: str, s: CallScript) -> bool:
        return any(
            _field_of(problem) in only[key] for key in by_step([problem], s).keys() & only.keys()
        )

    def check(s: CallScript) -> list[str]:
        found = held(s) if held is not None else checked(s, context, before=base)
        return [
            p
            for p in found
            if script_proposals.finding_key(p, s) in keys
            or (held is not None and wrote(p, s) and _where(p, s) not in had)
        ]

    done = await _rounds(context, plan, script, list(on_steps), started, check=check, only=only)
    script = done.script
    if held is not None:
        script = better_steps(context, base, script, list(on_steps), check, asked=request.problems)
    else:
        script, heard = await _by_ear(context, script, started, base=base, check=check)
        spends += heard
    return WriteResult(
        script, [*spends, *done.spends], _warnings(context, check(script), script), plan
    )


def _string_at(script: CallScript, path: str) -> str | None:
    node: Any = script.model_dump(mode="json")
    for part in path.split("."):
        if isinstance(node, list) and part.isdigit() and int(part) < len(node):
            node = node[int(part)]
        elif isinstance(node, dict) and part in node:
            node = node[part]
        else:
            return None
    return node if isinstance(node, str) else None


async def _opening_only(request: WriteRequest) -> WriteResult:
    script = request.base or CallScript(schema_version=2)
    written, spends = await _opening(
        request.context, script, request.base, request.started, force=True, only=request.parts
    )
    _context, written, read_spends = await _read_for_placed(
        request.context, written, request.started, fix_opening=True
    )
    written, heard = await _by_ear(
        request.context,
        written,
        request.started,
        base=request.base,
        check=lambda s: checked(s, request.context, before=request.base),
    )
    return WriteResult(written, [*spends, *read_spends, *heard])


async def _part(request: WriteRequest) -> WriteResult:
    """One part outside the steps that is more than its lines said again: the quick facts, which
    also take the facts the owner typed, and a part with no words yet, which the frame writer
    writes. Every other part stays as it was."""
    context, started = request.context, request.started
    base = request.base or CallScript(schema_version=2)
    script, spends, left = base, list[Spent](), list[LeftOut]()
    if request.problems:
        lines = await _lines(request)
        script, spends, left = lines.script, lines.spends, lines.left_out
    if "faqs" in request.parts:
        facts, spent = await _facts_found(context, base, started, owner_text=context.owners_typed)
        spends += spent
        script = with_owner_facts(script, facts)
        if script == base:
            raise WriteRefusedError(_no_facts(), spends)
        return WriteResult(script, spends, left)
    timeout_s = request_timeout(started)
    if timeout_s is None:
        raise WriteRefusedError(_nothing_written(), spends)
    try:
        answer = await write_frame(
            context.written_brief(),
            plan_from_script(base),
            main_task=context.main_task,
            sources=context.owner_sources,
            documents=context.document_words,
            tenant_leg=context.tenant_leg,
            quota_exhausted=context.quota_exhausted,
            timeout_s=timeout_s,
            answers=owner_answers(context.owners_words),
            allowed=context.owners_words,
        )
    except ProblemError as refused:
        raise WriteRefusedError(refused, [*spends, refused]) from refused
    written = answer.value.fields()
    update = {part: written[part] for part in request.parts if written.get(part)}
    if not update:
        raise WriteRefusedError(_nothing_written(), [*spends, answer])
    script = CallScript.model_validate(base.model_copy(update=update).model_dump())
    return WriteResult(script, [*spends, answer], left)


def _no_facts() -> ProblemError:
    return ProblemError.business_rule(
        "script_no_facts",
        "Pip found no new facts in what you wrote.",
        remediation="Type the fact in the box for what the calls are for, or add it here yourself.",
    )


async def _outcomes(request: WriteRequest) -> WriteResult:

    ask = request.outcomes
    if ask is None:
        raise ValueError("outcomes mode needs its request")
    context = request.context
    answer = await ask_json(
        ask.request,
        ask.instruction,
        parse=ask.parse,
        salvage=ask.salvage,
        keeps_cut=True,
        json_format=ask.json_format,
        tenant_leg=context.tenant_leg,
        quota_exhausted=context.quota_exhausted,
        max_tokens=ask.max_tokens,
        task=ask.task,
        timeout_s=request_timeout(request.started) or MIN_REQUEST_S,
    )
    return WriteResult(request.base or CallScript(schema_version=2), [answer], value=answer)


# --- the targeted edit (W3.7) -------------------------------------------------------------

#: The text parts outside the steps an edit may change, by the review's part name.
_EDIT_PARTS: Final = (
    "business_line",
    "identity",
    "goal",
    "outbound_purpose",
    "opening_line",
    "outbound_opening_line",
    "ending",
)

EDIT_MAP_INSTRUCTION: Final = (
    "You decide WHERE an owner's change to an AI phone agent's call script goes. You are "
    "given the owner's request and the script's places, each with its key and what it says "
    "now. Return JSON: whole, true only when the request asks for the whole script to be "
    "written again, for a step to be added, removed or moved, or when it cannot be tied to "
    "any place; changes, one per place the request changes and no other, each with its key "
    "exactly as given and change, one short plain-English sentence saying what must change "
    "there, with any line the owner gave in their own words; every_step, for a rule that "
    "holds on every step ('never say sir', 'always use their name'), its change and "
    "lines_only true when only what the agent says changes, else an empty change. A place "
    "the request does not touch is left out. Return ONLY JSON."
)

_EDIT_MAP_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_script_edit_map",
        "strict": True,
        "schema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["whole", "changes", "every_step"],
            "properties": {
                "whole": {"type": "boolean"},
                "changes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["where", "change"],
                        "properties": {"where": {"type": "string"}, "change": {"type": "string"}},
                    },
                },
                "every_step": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": ["change", "lines_only"],
                    "properties": {
                        "change": {"type": "string"},
                        "lines_only": {"type": "boolean"},
                    },
                },
            },
        },
    },
}
#: One change sentence, at most; the step writer reads it as a note.
_CHANGE_CHARS: Final = 400
#: How much of it a warning quotes back.
_CHANGE_SHOWN: Final = 120


@dataclass(frozen=True, slots=True)
class EditMap:
    """Where an owner's change goes: `whole` for a change that reshapes the call, else the
    steps by id and the other parts by path, each with what changes there."""

    whole: bool = False
    steps: dict[str, str] = field(default_factory=dict)
    parts: dict[str, str] = field(default_factory=dict)
    #: The steps of which only the lines the agent says change (a rule on every step).
    lines_only: frozenset[str] = frozenset()
    #: The steps named by the request itself, not only by its rule for every step.
    asked: frozenset[str] = frozenset()


def edit_places(script: CallScript) -> list[tuple[str, str]]:
    """(key, what it says now) for every place an edit may change: each step by its id, the
    text parts outside the steps, each quick fact's answer and each push-back answer."""
    places = [
        (f"stages.{s.id}", f'step "{s.name}": {" ".join(s.instruction.split())[:200]}')
        for s in script.stages
    ]
    places += [
        (name, said[:200]) for name in _EDIT_PARTS if (said := str(getattr(script, name)).strip())
    ]
    places += [
        (f"faqs.{i}.answer", f"{f.question} {f.answer}"[:200]) for i, f in enumerate(script.faqs)
    ]
    places += [
        (f"objections.{i}.response", f"{o.objection} {o.response}"[:200])
        for i, o in enumerate(script.objections)
    ]
    return places


def edit_map_request(
    instruction: str, script: CallScript, language: str, facts: Sequence[FaqEntry] = ()
) -> str:
    lines = [f"Owner's request: {' '.join(instruction.split())}", f"Call language: {language}"]
    if facts:
        lines.append(
            "These facts of the request are already added as quick facts, so they are no change; "
            "where nothing else is asked, changes is empty and whole is false: "
            + "; ".join(f.answer for f in facts)
        )
    lines.append("Places:")
    lines += [f"{key}: {said}" for key, said in edit_places(script)]
    return "\n".join(lines)


def parsed_edit_map(raw: dict[str, Any], script: CallScript, *, added: bool = False) -> EditMap:
    """The model's map held to the script: a key it was not given is dropped, and a map
    naming no place at all is unusable rather than an edit of nothing, except where the request's
    facts are `added` and may be all it asked for."""
    if raw.get("whole") is True:
        return EditMap(whole=True)
    known = {key for key, _said in edit_places(script)}
    steps: dict[str, str] = {}
    parts: dict[str, str] = {}
    for row in raw.get("changes") or []:
        if not isinstance(row, dict):
            continue
        where, change = (
            str(row.get("where") or "").strip(),
            " ".join(str(row.get("change") or "").split())[:_CHANGE_CHARS],
        )
        if where not in known or not change:
            continue
        # One place named twice carries both changes: the second would otherwise replace the
        # first and the owner's other request would be lost unseen.
        into, key = (
            (steps, where.removeprefix("stages."))
            if where.startswith("stages.")
            else (parts, where)
        )
        into[key] = f"{into[key]} {change}" if key in into else change
    asked = frozenset(steps)
    given = raw.get("every_step")
    every: dict[str, Any] = given if isinstance(given, dict) else {}
    rule = " ".join(str(every.get("change") or "").split())[:_CHANGE_CHARS]
    lines_only: set[str] = set()
    if rule:
        for stage in script.stages:
            steps[stage.id] = f"{steps[stage.id]} {rule}" if stage.id in steps else rule
            if every.get("lines_only") is True:
                lines_only.add(stage.id)
    if not steps and not parts and not added:
        raise UnusableAnswerError(
            "changes: name at least one place by its key, or set whole to true"
        )
    return EditMap(steps=steps, parts=parts, lines_only=frozenset(lines_only), asked=asked)


async def edit_map(
    context: ScriptContext,
    script: CallScript,
    timeout_s: float,
    *,
    facts: Sequence[FaqEntry] = (),
) -> JsonAnswer[EditMap]:
    """Where the owner's change goes, in one small request. `facts`: those of the request that
    are quick facts already."""
    return await ask_json(
        edit_map_request(context.request, script, context.language, facts),
        EDIT_MAP_INSTRUCTION,
        parse=lambda raw: parsed_edit_map(raw, script, added=bool(facts)),
        json_format=_EDIT_MAP_FORMAT,
        tenant_leg=context.tenant_leg,
        quota_exhausted=context.quota_exhausted,
        max_tokens=1_200,
        task="script_edit_map",
        timeout_s=timeout_s,
    )


#: The stage fields an edit of only the lines takes from the step writer (`stage_with`).
_LINES_ONLY: Final = frozenset({"examples", "qa"})


def _part_key(path: str) -> str:
    """The review's row key for a part path: "faqs.2.answer" is the "faqs" row."""
    return path.split(".", 1)[0]


def _only_where_mapped(base: CallScript, script: CallScript, mapped: EditMap) -> CallScript:
    """`script` with every step and part the map does not name put back exactly as `base`
    has it, so an edit can never touch a place it was not asked to: whatever a writer or
    repair round did elsewhere is undone here, not trusted to have been left alone."""
    by_id = {s.id: s for s in script.stages}
    stages = [by_id.get(s.id, s) if s.id in mapped.steps else s for s in base.stages]
    named = {_part_key(path) for path in mapped.parts}
    data = base.model_dump(mode="json")
    edited = script.model_dump(mode="json")
    for key in named:
        data[key] = edited[key]
    if "opening_line" in named:
        # The words of the line that say each notice go with the line they are in (D-971).
        data["opening_notices"] = edited["opening_notices"]
    data["stages"] = [s.model_dump(mode="json") for s in stages]
    return CallScript.model_validate(data)


#: What the review says of the facts an owner's note gave.
FACTS_ADDED: Final = "The facts you gave, in your own words."
#: A change the owner asked for that is not in the draft: its step could not be written, or
#: came back as it was.
EDIT_LEFT_RULE: Final = 'Not changed: Pip could not do this part of your request ("{change}").'


def _not_done(base: CallScript, script: CallScript, mapped: EditMap) -> list[LeftOut]:
    """The places the owner's request named that the draft leaves as they were. A rule for
    every step is not one of them: a step with nothing to change under it is right as it is."""
    before = {s.id: s for s in base.stages}
    left = [
        LeftOut(
            f"stages.{stage.id}",
            stage.name,
            EDIT_LEFT_RULE.format(change=mapped.steps[stage.id][:_CHANGE_SHOWN]),
            unfixed=True,
        )
        for stage in script.stages
        if stage.id in mapped.asked and stage == before.get(stage.id)
    ]
    return left + [
        LeftOut(
            _part_key(path), "", EDIT_LEFT_RULE.format(change=change[:_CHANGE_SHOWN]), unfixed=True
        )
        for path, change in mapped.parts.items()
        if _string_at(script, path) == _string_at(base, path)
    ]


async def _edit(request: WriteRequest) -> WriteResult:
    context, started = request.context, request.started
    base = request.base
    if base is None or not context.request.strip():
        return await _whole(replace(request, mode="whole"))
    typed = context.owner_said.strip() or context.instruction
    facts, spends = await _facts_found(context, base, started, owner_text=typed)
    timeout_s = request_timeout(started)
    mapped: EditMap | None = None
    if timeout_s is not None:
        try:
            answer = await edit_map(context, base, timeout_s, facts=facts)
            spends.append(answer)
            mapped = answer.value
        except ProblemError as refused:
            spends.append(refused)
    if mapped is None or mapped.whole:
        log.info("script_edit_written_whole", extra={"mapped": mapped is not None})
        result = await _whole(replace(request, mode="whole"))
        result.spends = [*spends, *result.spends]
        return result
    plan = plan_from_script(base)
    keys = [k for k in mapped.steps if plan.step(k) is not None]
    only = {k: _LINES_ONLY for k in keys if k in mapped.lines_only} or None
    script = base
    if keys:
        first = await _written(context, plan, base, keys, started, notes=mapped.steps)
        spends += first.spends
        if not first.words and first.refused is not None and not mapped.parts:
            raise WriteRefusedError(first.refused, spends)
        script = laid(base, first.words, only=only)
    lines = [
        (path, said, [f"the owner asks: {change}"])
        for path, change in mapped.parts.items()
        if (said := _string_at(base, path)) is not None
    ]
    if lines:
        fixed, spent = await _lines_fixed(context, lines, started)
        spends += spent
        script = with_parts(script, fixed) if fixed else script
    context, script, read_spends = await _read_for_placed(
        context, script, started, fix_opening="opening_line" in mapped.parts
    )
    spends += read_spends

    def check(s: CallScript) -> list[str]:
        return checked(s, context, before=base)

    done = await _rounds(context, plan, script, keys, started, check=check, only=only)
    script, mended = await _mended(
        context,
        done.script,
        started,
        plan=plan,
        check=lambda s: [p for p in check(s) if _touched(p, s, mapped)],
    )
    spends += mended
    script, heard = await _by_ear(
        context,
        _only_where_mapped(base, script, mapped),
        started,
        base=base,
        check=check,
    )
    spends += heard
    script = with_owner_facts(_only_where_mapped(base, script, mapped), facts)
    if script == base:
        raise WriteRefusedError(_nothing_written(), [*spends, *done.spends])
    not_done = _not_done(base, script, mapped)
    kept_as_was = {left.part for left in not_done}
    changed = {
        **{f"stages.{k}": change for k, change in mapped.steps.items() if k in keys},
        **{_part_key(path): change for path, change in mapped.parts.items()},
    }
    changed = {part: change for part, change in changed.items() if part not in kept_as_was}
    if facts:
        changed["faqs"] = " ".join(p for p in (changed.get("faqs"), FACTS_ADDED) if p)
    opening = answered_opening_problem("opening_line", script.opening_line, context.lint())
    left = [
        p for p in (*check(script), *([opening] if opening else ())) if _touched(p, script, mapped)
    ]
    return WriteResult(
        script,
        [*spends, *done.spends],
        [*not_done, *_warnings(context, left, script)],
        plan,
        changed=changed,
    )


def _touched(problem: str, script: CallScript, mapped: EditMap) -> bool:
    """Whether a finding is on a place the edit changed."""
    on_steps = by_step([problem], script)
    if on_steps:
        return bool(on_steps.keys() & mapped.steps.keys())
    path = problem.partition(": ")[0]
    return _part_key(path) in {_part_key(p) for p in mapped.parts}


_MODES: Final = {
    "edit": _edit,
    "whole": _whole,
    "steps": _steps,
    "lines": _lines,
    "part": _part,
    "opening": _opening_only,
    "outcomes": _outcomes,
}


def _names_as_typed(
    context: ScriptContext, script: CallScript, base: CallScript | None
) -> CallScript:
    """`script` with the owner's names as they typed them in every line this request wrote
    (`typed_names`); a line it left as it was is not its to change."""
    brief = context.brief
    names = typed_names(
        "\n".join((context.owners_words, *brief.facts)),
        business_name=brief.business_name,
        agent_name=brief.agent_name,
        language=context.language,
    )
    answers = ((f"objections.{i}.response", o.response) for i, o in enumerate(script.objections))
    wrote = {
        path: said
        for path, said in (*agent_lines(script), *answers)
        if base is None or _string_at(base, path) != said
    }
    mended = script_names_as_typed(script, wrote, names)
    return with_parts(script, mended) if mended else script


async def write_script(request: WriteRequest) -> WriteResult:
    """Write or change a holder's script (see the module). Raises `WriteRefusedError` when
    nothing could be written (its spends still to be metered), and the ladder's
    `ProblemError` for the outcomes mode."""
    result = await _MODES[request.mode](request)
    result.script = _names_as_typed(request.context, result.script, request.base)
    log.info(
        "script_written",
        extra={
            "mode": request.mode,
            "kind": request.context.kind,
            "requests": len(result.spends),
            "left": len(result.left_out),
            "plan": result.plan.source if result.plan is not None else None,
        },
    )
    return result


__all__ = [
    "ADOPTION_OUTLINE_NOTE",
    "Mode",
    "OutcomesAsk",
    "Spent",
    "WriteRefusedError",
    "WriteRequest",
    "WriteResult",
    "adopting",
    "better_steps",
    "by_step",
    "checked",
    "example_problems",
    "laid",
    "meter",
    "metered_if_stopped",
    "openings_kept",
    "plan_for",
    "request_timeout",
    "shaped",
    "stage_with",
    "with_opening",
    "with_parts",
    "write_script",
]
