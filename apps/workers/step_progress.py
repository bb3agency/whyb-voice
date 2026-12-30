"""After each call on a campaign or inbound line: which steps of its script reached their outcome
(founder, 24 Nov 2026). The reading and what it feeds are `crm/step_progress`.

One answer on the Gemini leg alone (`ask_json(gemini_only=True)`): it reads callers' words,
redacted, and must not reach a vendor whose terms permit training on inputs (Sarvam ToS
s.17.5, D-827), the lead-detail suggestions' reason. Nobody pressed a button for it, so an
account Pip is not on for is not read (`account_content_may_reach_models`)
and its calls keep the extraction's own reading.

A REACHED CLAIM NEEDS THE PERSON'S OWN WORDS. Each `reached` names a caller line and quotes
it; the code checks the line is the caller's and the quote is copied from it
(`campaign_script_ask.copied_in`), the campaign script review's evidence rule, and a claim
that fails is stored as `unclear`. A `moved_on_turn` must name an agent line. The model also
maps the choices of each detail the call notes onto the steps, where the choices follow them;
the mapping is a property of the script and the details, and which choice is noted is then
decided by the furthest step the evidence shows (`crm/step_progress.progress_values`). The
campaign goal and the agent's business outcomes are mapped onto steps the same way, for the
goal verdict and the outcome tag (`workers/step_truth`).

The same answer names what the person raised and the agent left unanswered. No word list can hear
it: "there is some fee on it, isn't there", said as a statement in Telugu, was answered with a
goodbye on the Rytu Khata call of 19 Dec 2026 and nobody was asked for the answer. It rides on
this request, so it costs a few tokens and no second call.

For an agent that connects urgent callers (D-1380) it also says whether this caller had something
that could not wait, against its business's own signs (`URGENT_ASK`). What became of them is the
record's to say and not the model's: `handoff_attempts` knows who was put through.

The reading is taken BEFORE the extraction, so the extraction is asked against it and
settled by it before anything is stored (`pipeline._step_facts`).

Idempotent per call: a stored reading is reused, so a re-driven pipeline never pays twice.
Metered at our cost (`ASSIST_FEATURE_STEP_PROGRESS`, absorbed like the language pass).
"""

from __future__ import annotations

import copy
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import replace
from typing import Any, Final, cast
from uuid import UUID

from whyb_shared.business_outcomes import BusinessOutcome
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    ordered_steps,
    stage_steps,
)
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import ExtractionSchemaSpec, whole_call_detail

from apps.api.agents.assist_leg import google_assist_leg
from apps.api.agents.urgent_calls import CallToReview, call_to_review, queue_on_change
from apps.api.billing.ai_quota import new_assist_ref
from apps.api.billing.models import ASSIST_FEATURE_STEP_PROGRESS
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.crm import assist as crm_assist
from apps.api.crm.step_progress import (
    STEP_STATES,
    StepProgress,
    StepReading,
    Unanswered,
    UrgentReading,
    holder_script,
    side_steps,
    store_progress,
    stored_progress,
    with_sides,
)
from apps.api.db.session import tenant_session
from apps.workers.campaign_script_ask import copied_in
from apps.workers.redaction import redact, redact_turns
from apps.workers.script_assist import JsonAnswer, ask_json

log = get_logger(__name__)

MAX_TOKENS: Final = 3_000
TIMEOUT_S: Final = 40.0
#: The transcript the judge reads, in characters: a long call's tail is where steps end, so
#: the head is cut, never the tail.
TRANSCRIPT_CHARS: Final = 24_000
_QUOTE_MAX: Final = 300
#: How many lines either side of the one the model named a quote is looked for in.
_NEAR_LINES: Final = 2
#: What a call shows that the next judgement of the agent's signs should know.
_TEACHES: Final = frozenset({"missed", "not_urgent"})

ASK: Final = (
    "You read a finished phone call against the steps of the script the agent followed. For "
    "each step under STEPS, say whether its outcome was reached. reached: only when the "
    "person's own words show it; give caller_turn, the number of that person's line, and "
    "quote, words copied exactly from that line in the letters it is written in, never "
    "translated or transliterated. A short reply such as done, I did it, or yes it is, "
    "right after the agent asked for that step's action, is the person's own words showing "
    "it. The agent saying it is done, or assuming it, does not count. A step can have "
    "several scenarios: scenario is the one the call was in when the step's outcome was "
    "reached, else the last one of that step it went through, named as under STEPS; empty "
    "for a step with one scenario or none gone through. A side step is gone through only "
    "when the call took the way out into it; one the call did not go into is not_needed, "
    "even when its outcome is the same as a step that was reached. "
    "not_reached: the call never got there; give moved_on_turn, the number "
    "of the agent line that went on to a later step while it was not reached and the person "
    "had not refused, could not do it now or was not the right person, else -1. unclear: the "
    "call does not show either way. Use -1 and an empty quote where a number or quote does "
    "not apply. Under fields, for each detail under DETAILS whose choices follow the steps of "
    "the call (a status or how far they got), map each choice to the step whose outcome it "
    "means, leaving out a choice that means no step; leave out a detail whose choices do not "
    "follow the steps. A yes-or-no detail (choices true) that means one step's outcome was "
    "reached, such as the goal being met or the task being done, maps true to that step. "
    "Under details, for each detail under DETAILS that says whether ONE step's outcome "
    "happened (such as whether something was agreed, sent or received), give that step; "
    "leave out a detail about the whole task or the call as a whole, or about no step. "
    "goal_step: the step whose outcome means the GOAL is met, else -1. Under outcomes, map "
    "each outcome under OUTCOMES that means a step's outcome was reached to that step; leave "
    "out an outcome that means no step. claimed_done_turn: the number of the agent line that "
    "told the person the whole task or every step was done while a step on their way through "
    "the call had not reached its outcome, else -1. unanswered: each thing the person asked, "
    "doubted or objected to about the business or what it offers, as a question or as a "
    "statement, that the agent did not answer: it said it did not know, left it to its team, "
    "talked past it or closed the call. For each give caller_turn and quote as above, and "
    "reply_turn, the number of the agent line that should have answered it, else -1. Leave out "
    "what the agent did answer, then or later, a request to hear something again, a request "
    "for a person or a call back, and a plain no, not now or goodbye."
)
#: Asked besides, of a call an agent that connects urgent callers was on.
URGENT_ASK: Final = (
    " Under urgent, say whether this person had something that could not wait until somebody rang "
    "them back: somebody's safety or health at risk at that moment, harm or loss that grew while "
    "they waited, somebody stuck who could not get out of it alone, or something as pressing as "
    "the examples under URGENT CALLERS, which are examples and not the limits. Go by what was "
    "happening and never by how it was said: it may be said calmly, in passing or about somebody "
    "else, and a person who is only in a hurry, annoyed, or asking for a person or an answer has "
    "nothing urgent. verdict: yes, no, or unclear when the call does not show it either way. For "
    "yes, caller_turn and quote as above, of the first line that shows it, and told_turn, the "
    "number of the agent line that told them the help number, else -1. For no, where the agent "
    "connected them as urgent, caller_turn and quote of the line it connected them for."
)
#: The most unanswered points one call files. A call with more is one the owner opens anyway.
MAX_UNANSWERED: Final = 5

_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "call_step_progress",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "steps": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "step": {"type": "integer"},
                            "state": {"type": "string", "enum": list(STEP_STATES)},
                            "caller_turn": {"type": "integer"},
                            "quote": {"type": "string"},
                            "scenario": {"type": "string"},
                            "moved_on_turn": {"type": "integer"},
                        },
                        "required": [
                            "step",
                            "state",
                            "caller_turn",
                            "quote",
                            "scenario",
                            "moved_on_turn",
                        ],
                        "additionalProperties": False,
                    },
                },
                "fields": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "key": {"type": "string"},
                            "choices": {
                                "type": "array",
                                "items": {
                                    "type": "object",
                                    "properties": {
                                        "choice": {"type": "string"},
                                        "step": {"type": "integer"},
                                    },
                                    "required": ["choice", "step"],
                                    "additionalProperties": False,
                                },
                            },
                        },
                        "required": ["key", "choices"],
                        "additionalProperties": False,
                    },
                },
                "details": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"key": {"type": "string"}, "step": {"type": "integer"}},
                        "required": ["key", "step"],
                        "additionalProperties": False,
                    },
                },
                "goal_step": {"type": "integer"},
                "claimed_done_turn": {"type": "integer"},
                "unanswered": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "caller_turn": {"type": "integer"},
                            "quote": {"type": "string"},
                            "reply_turn": {"type": "integer"},
                        },
                        "required": ["caller_turn", "quote", "reply_turn"],
                        "additionalProperties": False,
                    },
                },
                "outcomes": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {"key": {"type": "string"}, "step": {"type": "integer"}},
                        "required": ["key", "step"],
                        "additionalProperties": False,
                    },
                },
            },
            "required": [
                "steps",
                "fields",
                "details",
                "goal_step",
                "outcomes",
                "claimed_done_turn",
                "unanswered",
            ],
            "additionalProperties": False,
        },
    },
}


_URGENT_PROPERTIES: Final[dict[str, object]] = {
    "verdict": {"type": "string", "enum": ["yes", "no", "unclear"]},
    "caller_turn": {"type": "integer"},
    "quote": {"type": "string"},
    "told_turn": {"type": "integer"},
}


def _format(urgent: CallToReview | None) -> dict[str, object]:
    """`_FORMAT`, with the urgent answer where it is asked for."""
    if urgent is None:
        return _FORMAT
    asked = copy.deepcopy(_FORMAT)
    schema = cast("dict[str, Any]", asked["json_schema"])["schema"]
    schema["properties"]["urgent"] = {
        "type": "object",
        "properties": _URGENT_PROPERTIES,
        "required": list(_URGENT_PROPERTIES),
        "additionalProperties": False,
    }
    schema["required"].append("urgent")
    return asked


def steps_of(script: CallScript) -> dict[int, list[ConversationStage]]:
    out: dict[int, list[ConversationStage]] = defaultdict(list)
    for stage, step in zip(script.stages, stage_steps(script.stages), strict=True):
        out[step].append(stage)
    return dict(sorted(out.items()))


def step_scenarios(script: CallScript) -> dict[int, tuple[str, ...]]:
    """Each step's scenario names, the main one first: a side step comes after the step it
    is a scenario of in the script's order (`call_script.outcomes_by_stage`)."""
    return {n: tuple(s.name for s in stages) for n, stages in steps_of(script).items()}


def step_names(script: CallScript) -> dict[int, str]:
    """Each step by its main scenario's name. A step is not named by all its scenarios
    joined: a call goes through one of them, and the joined name read on the call page as
    if the caller had been through both."""
    return {n: names[0] for n, names in step_scenarios(script).items()}


def redacted_lines(turns: Sequence[TranscriptTurn]) -> dict[int, tuple[str, str]]:
    """{turn idx: (speaker, redacted words)} for each line with words."""
    out: dict[int, tuple[str, str]] = {}
    read = redact_turns([(turn.speaker, turn.text) for turn in turns])
    for turn, redacted in zip(turns, read, strict=True):
        words = (turn.text_redacted or redacted.text).strip()
        if words and turn.speaker in ("caller", "agent"):
            out[turn.idx] = (turn.speaker, " ".join(words.split()))
    return out


def request_text(
    script: CallScript,
    lines: dict[int, tuple[str, str]],
    spec: ExtractionSchemaSpec,
    *,
    goal: str | None = None,
    outcomes: Sequence[BusinessOutcome] = (),
    urgent: CallToReview | None = None,
) -> str:
    said = {o.step: o.outcome for o in script.step_outcomes}
    sides = side_steps(script)
    steps = []
    for n, stages in steps_of(script).items():
        names = (
            stages[0].name
            if len(stages) == 1
            else "scenarios: " + "; ".join(s.name for s in stages)
        )
        if n in sides:
            names += "; a side step, gone through only by a way out into it"
        aim = said.get(n) or " ".join(s.instruction for s in stages)
        steps.append(redact(f"Step {n} ({names}): {aim}").text)
    details = [
        f"{f.key} ({redact(f.label).text}): "
        + (
            "true"
            if f.type == "bool"
            else "; ".join(f.enum_values or [])
            if f.type == "enum"
            else "free text"
        )
        for f in spec.fields
        if (f.type == "enum" and f.enum_values)
        or f.type == "bool"
        or (f.type == "text" and whole_call_detail(f.key, f.label))
    ]
    ends = [redact(f"{o.key}: {o.label}. {o.meaning}".strip()).text for o in outcomes]
    goal_text = redact(" ".join((goal or script.goal or "").split())).text
    transcript = "\n".join(
        f"[{idx}] {'Person' if speaker == 'caller' else 'Agent'}: {words}"
        for idx, (speaker, words) in sorted(lines.items())
    )[-TRANSCRIPT_CHARS:]
    signs = "; ".join(urgent.signs) if urgent is not None else ""
    called = (
        [
            "URGENT CALLERS\n"
            f"Examples: {redact(signs).text or 'none written.'}\n"
            f"Help number: {urgent.help_number}\n"
            f"The agent connected this person as urgent: {'yes' if urgent.as_urgent else 'no'}"
        ]
        if urgent is not None
        else []
    )
    return "\n\n".join(
        [
            "STEPS\n" + "\n".join(steps),
            "DETAILS\n" + ("\n".join(details) if details else "None."),
            "GOAL\n" + (goal_text or "None."),
            "OUTCOMES\n" + ("\n".join(ends) if ends else "None."),
            *called,
            "TRANSCRIPT\n" + transcript,
        ]
    )


def _quoted_turn(quote: str, turn: object, lines: dict[int, tuple[str, str]]) -> int | None:
    """The caller line `quote` is copied from (`copied_in`): the line named, else the nearest
    caller line within `_NEAR_LINES` of it, so a line numbered one off still stands on the
    words it quotes. None when no caller line there holds the quote."""
    if not quote or not isinstance(turn, int) or isinstance(turn, bool):
        return None
    near = sorted(range(turn - _NEAR_LINES, turn + _NEAR_LINES + 1), key=lambda i: abs(i - turn))
    for idx in near:
        line = lines.get(idx)
        if line is not None and line[0] == "caller" and copied_in(quote, line[1]):
            return idx
    return None


def _scenario(row: dict[str, Any], scenarios: Sequence[str]) -> str | None:
    """The scenario the model says the call went through, as the script names it."""
    said = " ".join(str(row.get("scenario") or "").split()).casefold()
    return next((s for s in scenarios if " ".join(s.split()).casefold() == said), None)


def checked(
    raw: dict[str, Any],
    *,
    names: dict[int, str],
    lines: dict[int, tuple[str, str]],
    spec: ExtractionSchemaSpec,
    outcomes: Sequence[BusinessOutcome] = (),
    scenarios: dict[int, tuple[str, ...]] | None = None,
    sides: frozenset[int] = frozenset(),
    ordered: frozenset[int] | None = None,
    urgent: CallToReview | None = None,
) -> StepProgress:
    """What the code can stand behind: a `reached` whose caller line and quote check out, a
    `moved_on_turn` that is an agent line, every step present (`unclear` when not judged),
    `not_needed` only for a side step (`sides`) and for each one the call is shown past
    without going into (`with_sides`), a detail's choices mapped onto steps (`_fields`), the
    step a status detail is about (`_details`), and a goal step and outcome keys that name
    real steps and real outcomes.

    A `moved_on_turn` is kept only for a step done in order (`ordered`,
    `call_script.ordered_steps`; None: every step): leaving a question the caller passed over
    is following them, not a mistake (D-1165).

    `names` is each step's main scenario (`step_names`); a step with several (`scenarios`)
    is named by the one the model says the call went through when it is one of them."""
    last = max(names) if names else 0
    found: dict[int, StepReading] = {}
    rows = raw.get("steps")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        step, state = row.get("step"), row.get("state")
        if not isinstance(step, int) or step not in names or step in found:
            continue
        if state not in STEP_STATES:
            continue
        quote = " ".join(str(row.get("quote") or "").split())[:_QUOTE_MAX]
        moved = row.get("moved_on_turn")
        name = _scenario(row, (scenarios or {}).get(step, ())) or names[step]
        reading = StepReading(step=step, name=name, state="unclear")
        if state == "reached":
            turn = _quoted_turn(quote, row.get("caller_turn"), lines)
            if turn is not None:
                reading = StepReading(step, name, "reached", turn_idx=turn)
        elif state == "not_reached":
            agent = isinstance(moved, int) and lines.get(moved, ("", ""))[0] == "agent"
            reading = StepReading(
                step,
                name,
                "not_reached",
                moved_on_turn=moved
                if agent and step < last and (ordered is None or step in ordered)
                else None,
            )
        elif state == "not_needed" and step in sides:
            reading = StepReading(step, name, "not_needed")
        found[step] = reading
    steps = tuple(found.get(n, StepReading(n, name, "unclear")) for n, name in names.items())
    goal_step = raw.get("goal_step")
    progress = with_sides(
        StepProgress(
            steps=steps,
            fields=_fields(raw, names, spec),
            goal_step=goal_step if isinstance(goal_step, int) and goal_step in names else None,
            outcomes=_outcomes(raw, names, outcomes),
            details=_details(raw, names, spec),
            unanswered=_unanswered(raw, lines),
            urgent=_urgent(raw, lines, urgent),
        ),
        sides,
    )
    claimed = raw.get("claimed_done_turn")
    # Kept only where the code agrees a step before the last is unfinished: the judge's word
    # that the agent claimed it all done is not enough on a call the evidence shows complete.
    # A side step the call did not need is not unfinished.
    unfinished = any(
        not progress.shows_reached(n) and progress.state_of(n) != "not_needed"
        for n in names
        if n < last
    )
    if isinstance(claimed, int) and lines.get(claimed, ("", ""))[0] == "agent" and unfinished:
        return replace(progress, claimed_done_turn=claimed)
    return progress


def _urgent(
    raw: dict[str, Any], lines: dict[int, tuple[str, str]], urgent: CallToReview | None
) -> UrgentReading | None:
    """Whether the caller had something urgent, on their own quoted words, and what became of them,
    on our record of who was put through."""
    row = raw.get("urgent")
    if urgent is None or not isinstance(row, dict):
        return None
    quote = " ".join(str(row.get("quote") or "").split())[:_QUOTE_MAX]
    turn = _quoted_turn(quote, row.get("caller_turn"), lines)
    if turn is None:
        return None
    reply = next((idx for idx in sorted(lines) if idx > turn and lines[idx][0] == "agent"), None)
    if row.get("verdict") == "no":
        return UrgentReading("not_urgent", turn, reply) if urgent.as_urgent else None
    if row.get("verdict") != "yes":
        return None
    if urgent.put_through:
        return UrgentReading("connected", turn, reply)
    told = row.get("told_turn")
    heard = isinstance(told, int) and lines.get(told, ("", ""))[0] == "agent"
    return UrgentReading("waiting" if heard else "missed", turn, reply)


def _unanswered(raw: dict[str, Any], lines: dict[int, tuple[str, str]]) -> tuple[Unanswered, ...]:
    """The points left unanswered whose words are the caller's own. `reply_turn` stands when it is
    an agent line after them; otherwise the next agent line is the one that should have."""
    found: dict[int, Unanswered] = {}
    rows = raw.get("unanswered")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        quote = " ".join(str(row.get("quote") or "").split())[:_QUOTE_MAX]
        turn = _quoted_turn(quote, row.get("caller_turn"), lines)
        if turn is None or turn in found:
            continue
        after = [idx for idx in sorted(lines) if idx > turn and lines[idx][0] == "agent"]
        named = row.get("reply_turn")
        reply = named if named in after else next(iter(after), None)
        found[turn] = Unanswered(turn_idx=turn, reply_idx=reply)
    return tuple(found[turn] for turn in sorted(found)[:MAX_UNANSWERED])


def _fields(
    raw: dict[str, Any], names: dict[int, str], spec: ExtractionSchemaSpec
) -> dict[str, dict[str, int]]:
    """A choice detail's choices mapped onto at least two different steps (one step is not
    progress), and a true/false detail's "true" mapped onto one step."""
    choices = {
        f.key: {v.casefold(): v for v in f.enum_values or []}
        for f in spec.fields
        if f.type == "enum" and f.enum_values
    }
    choices.update({f.key: {"true": "true"} for f in spec.fields if f.type == "bool"})
    yes_no = {f.key for f in spec.fields if f.type == "bool"}
    out: dict[str, dict[str, int]] = {}
    rows = raw.get("fields")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict) or row.get("key") not in choices:
            continue
        key = str(row["key"])
        mapping: dict[str, int] = {}
        for item in row.get("choices") or []:
            if not isinstance(item, dict):
                continue
            choice = choices[key].get(str(item.get("choice", "")).strip().casefold())
            step = item.get("step")
            if choice is not None and isinstance(step, int) and step in names:
                mapping.setdefault(choice, step)
        if len(set(mapping.values())) >= (1 if key in yes_no else 2):
            out[key] = mapping
    return out


def _details(
    raw: dict[str, Any], names: dict[int, str], spec: ExtractionSchemaSpec
) -> dict[str, int]:
    """Each status or outcome detail (`whole_call_detail`) the model says is about one step,
    onto a real step. A detail of any other kind is read from what the caller said, never
    from the steps, so it is not taken."""
    keys = {f.key for f in spec.fields if whole_call_detail(f.key, f.label)}
    out: dict[str, int] = {}
    rows = raw.get("details")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        key, step = row.get("key"), row.get("step")
        if key in keys and isinstance(step, int) and not isinstance(step, bool) and step in names:
            out.setdefault(str(key), step)
    return out


def _outcomes(
    raw: dict[str, Any], names: dict[int, str], outcomes: Sequence[BusinessOutcome]
) -> dict[str, int]:
    keys = {o.key for o in outcomes}
    out: dict[str, int] = {}
    rows = raw.get("outcomes")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        key, step = row.get("key"), row.get("step")
        if key in keys and isinstance(step, int) and step in names:
            out.setdefault(str(key), step)
    return out


async def judge_call_steps(
    tenant_id: UUID,
    call_id: UUID,
    turns: Sequence[TranscriptTurn],
    spec: ExtractionSchemaSpec,
    *,
    goal: str | None = None,
    outcomes: Sequence[BusinessOutcome] = (),
) -> StepProgress | None:
    """The call's stored reading, else a new one stored now; None for a call with no script
    of steps, no words, or an account Pip is not on for. `goal` is the
    campaign's goal (the script's own when None) and `outcomes` the agent's business
    outcomes, each mapped onto the step it means."""
    async with tenant_session(tenant_id) as session:
        known = await stored_progress(session, call_id)
        if known is not None:
            return known
        script = await holder_script(session, call_id)
        if script is None:
            return None
        if not await account_content_may_reach_models(session, tenant_id=tenant_id):
            return None
        urgent = await call_to_review(session, tenant_id=tenant_id, call_id=call_id)
    lines = redacted_lines(turns)
    if not any(speaker == "caller" for speaker, _ in lines.values()):
        return None
    names, scenarios = step_names(script), step_scenarios(script)
    sides, ordered = side_steps(script), ordered_steps(script)
    feature = ASSIST_FEATURE_STEP_PROGRESS

    def parse(raw: dict[str, Any]) -> StepProgress | None:
        if not isinstance(raw.get("steps"), list):
            return None
        return checked(
            raw,
            names=names,
            lines=lines,
            spec=spec,
            outcomes=outcomes,
            scenarios=scenarios,
            sides=sides,
            ordered=ordered,
            urgent=urgent,
        )

    try:
        answer: JsonAnswer[StepProgress] = await ask_json(
            request_text(script, lines, spec, goal=goal, outcomes=outcomes, urgent=urgent),
            ASK if urgent is None else ASK + URGENT_ASK,
            parse=parse,
            azure_format=_format(urgent),
            tenant_leg=google_assist_leg(),
            max_tokens=MAX_TOKENS,
            task="step_progress",
            timeout_s=TIMEOUT_S,
            health_leg="extraction",
            gemini_only=True,
        )
    except ProblemError as refused:
        async with tenant_session(tenant_id) as session:
            await crm_assist.meter_refusal(
                session, tenant_id=tenant_id, refusal=refused, feature=feature
            )
        log.info(
            "call_step_progress_refused", extra={"call_id": str(call_id), "reason": refused.code}
        )
        return None
    async with tenant_session(tenant_id) as session:
        await crm_assist.meter_earlier(
            session, tenant_id=tenant_id, earlier=answer.earlier, feature=feature
        )
        await crm_assist.meter_assist(
            session,
            tenant_id=tenant_id,
            ref=new_assist_ref(),
            result=answer,
            model=answer.model,
            feature=feature,
        )
        await store_progress(session, call_id, answer.value)
        if answer.value.urgent is not None and answer.value.urgent.state in _TEACHES:
            # The line between urgent and not was drawn wrongly on this call: the signs are judged
            # again with it before them.
            await queue_on_change(session, tenant_id=tenant_id)
    log.info(
        "call_step_progress_stored",
        extra={
            "call_id": str(call_id),
            "steps": len(answer.value.steps),
            "furthest": answer.value.furthest,
        },
    )
    return answer.value


__all__ = [
    "ASK",
    "URGENT_ASK",
    "checked",
    "judge_call_steps",
    "redacted_lines",
    "request_text",
    "step_names",
    "step_scenarios",
]
