"""Where a call got to: which of its script's steps reached their outcome (founder, 24 Nov 2026:
the outcomes must "actually do something").

The after-call judge (`workers/step_progress`) reads the redacted transcript against the
script of the campaign or inbound line the call was on and stores one reading per step on the
call (`calls.step_progress`): `reached` (with the caller turn that shows it, quote-checked by
code), `not_reached` (with the agent turn that moved on, when it did), `unclear`, or, for a
side step (`side_steps`) the call never went into, `not_needed`. Step names and turn indexes
only, never the words (hard rule 6): the call page shows the words from the transcript it
already holds.

The reading is the structural source for three things:

* the call page's "Where the call got to";
* a progress-type detail the call notes (a choice field whose choices follow the steps, or a
  true/false detail that means one step's outcome), whose value is taken from the furthest
  step reached rather than the extraction model's own guess (`progress_values`), so a call
  that never got past step 2 cannot be noted as step 4;
* the campaign goal verdict and the business outcome, through the step each means
  (`goal_step`, `outcomes`; `workers/step_truth` applies them);
* a status or outcome detail about one step's outcome ("Installation Status"), which stands
  when that step was reached whatever the call's later steps did (`details`, applied by
  `workers/step_truth`);
* the review kinds `moved_on_unconfirmed` and `claimed_complete` (`call_mistakes.step_mistakes`);
* whether the person had something urgent and what became of it (`urgent`, D-1380), for an agent
  that connects urgent callers: the review kind `missed_urgent`, the call's "Needs you"
  (`crm/outcomes`) and what the next judgement of its signs learns (`workers/urgent_judgement`);
* what the person raised and the agent did not answer (`unanswered`), question or not, which the
  knowledge-gap detector files beside what its own word matching finds (`insights/detection`).
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field, replace
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript, stage_steps
from whyb_shared.extraction import ExtractionSchemaSpec

from apps.api.agents.script_on_calls import followed_at

StepState = Literal["reached", "not_reached", "unclear", "not_needed"]
STEP_STATES: Final = ("reached", "not_reached", "unclear", "not_needed")
NAME_MAX: Final = 200


@dataclass(frozen=True, slots=True)
class StepReading:
    step: int
    #: The step's scenario names when it was judged (the script may change afterwards).
    name: str
    state: StepState
    #: `reached`: the caller turn whose words show it.
    turn_idx: int | None = None
    #: `not_reached`: the agent turn that went on to a later step without a way out.
    moved_on_turn: int | None = None


@dataclass(frozen=True, slots=True)
class Unanswered:
    """One thing the person raised that the agent left without an answer: turn indexes only."""

    turn_idx: int
    #: The agent turn that should have answered it; None when the call had no later one.
    reply_idx: int | None = None


#: What became of a caller with something urgent (D-1380). `missed`: neither connected nor told the
#: help number. `waiting`: told the number, and nobody of the business has heard of them yet.
#: `connected`: put through, whoever then picked up. `not_urgent`: connected as urgent, and was not.
UrgentState = Literal["missed", "waiting", "connected", "not_urgent"]
URGENT_STATES: Final = ("missed", "waiting", "connected", "not_urgent")


@dataclass(frozen=True, slots=True)
class UrgentReading:
    state: UrgentState
    #: The caller turn that shows it.
    turn_idx: int
    #: The agent turn that answered it; None when the call had no later one.
    reply_idx: int | None = None


@dataclass(frozen=True, slots=True)
class StepProgress:
    steps: tuple[StepReading, ...]
    #: Each progress-type detail of the call's notes: {field key: {choice: step}}. A
    #: true/false detail maps the one choice "true".
    fields: dict[str, dict[str, int]] = field(default_factory=dict)
    #: The step whose outcome means the campaign's goal is met; None when no step does.
    goal_step: int | None = None
    #: The agent's business outcomes that mean a step's outcome: {outcome key: step}.
    outcomes: dict[str, int] = field(default_factory=dict)
    #: The agent turn that told the person the task was done while a step before the last
    #: had not reached its outcome; None when no turn did.
    claimed_done_turn: int | None = None
    #: Each status or outcome detail that is about one step's outcome: {field key: step}.
    details: dict[str, int] = field(default_factory=dict)
    unanswered: tuple[Unanswered, ...] = ()
    #: None when nothing was urgent and nobody was connected as if it were.
    urgent: UrgentReading | None = None

    @property
    def furthest(self) -> int | None:
        reached = [s.step for s in self.steps if s.state == "reached"]
        return max(reached) if reached else None

    def state_of(self, step: int) -> StepState | None:
        return next((s.state for s in self.steps if s.step == step), None)

    def shows_reached(self, step: int) -> bool:
        """Reached itself, or unclear at or before the furthest step reached. Never a side step the
        call did not go into, nor a step read as not reached: the call page shows that one "Not
        done", and a call that closed without it did not do it (20 Dec 2026)."""
        state, furthest = self.state_of(step), self.furthest
        if state in ("not_needed", "not_reached"):
            return False
        return state == "reached" or (furthest is not None and step <= furthest)


def progress_json(progress: StepProgress) -> str:
    return json.dumps(
        {
            "steps": [
                {
                    "step": s.step,
                    "name": s.name,
                    "state": s.state,
                    "turn_idx": s.turn_idx,
                    "moved_on_turn": s.moved_on_turn,
                }
                for s in progress.steps
            ],
            "fields": progress.fields,
            "goal_step": progress.goal_step,
            "outcomes": progress.outcomes,
            "claimed_done_turn": progress.claimed_done_turn,
            "details": progress.details,
            "unanswered": [
                {"turn_idx": u.turn_idx, "reply_idx": u.reply_idx} for u in progress.unanswered
            ],
            **({"urgent": asdict(progress.urgent)} if progress.urgent is not None else {}),
        }
    )


def _int(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) else None


def _urgent(raw: Any) -> UrgentReading | None:
    if not isinstance(raw, dict) or raw.get("state") not in URGENT_STATES:
        return None
    turn = _int(raw.get("turn_idx"))
    if turn is None:
        return None
    return UrgentReading(raw["state"], turn, _int(raw.get("reply_idx")))


def read_progress(raw: Any) -> StepProgress | None:
    """The stored reading, or None for a call never judged. Read defensively: the column is
    ours, and one malformed entry must not hide the rest."""
    if not isinstance(raw, dict):
        return None
    steps: list[StepReading] = []
    for row in raw.get("steps") or []:
        if not isinstance(row, dict) or row.get("state") not in STEP_STATES:
            continue
        step = _int(row.get("step"))
        if step is None:
            continue
        steps.append(
            StepReading(
                step=step,
                name=str(row.get("name") or "")[:NAME_MAX],
                state=row["state"],
                turn_idx=_int(row.get("turn_idx")),
                moved_on_turn=_int(row.get("moved_on_turn")),
            )
        )
    fields: dict[str, dict[str, int]] = {}
    for key, mapping in (raw.get("fields") or {}).items():
        if isinstance(mapping, dict):
            steps_of = {str(choice): _int(step) for choice, step in mapping.items()}
            fields[str(key)] = {c: s for c, s in steps_of.items() if s is not None}
    outcomes = raw.get("outcomes")
    details = raw.get("details")
    left = raw.get("unanswered")
    return StepProgress(
        steps=tuple(sorted(steps, key=lambda s: s.step)),
        fields=fields,
        goal_step=_int(raw.get("goal_step")),
        claimed_done_turn=_int(raw.get("claimed_done_turn")),
        outcomes=(
            {str(k): v for k, v in outcomes.items() if _int(v) is not None}
            if isinstance(outcomes, dict)
            else {}
        ),
        details=(
            {str(k): v for k, v in details.items() if _int(v) is not None}
            if isinstance(details, dict)
            else {}
        ),
        unanswered=tuple(
            Unanswered(turn_idx=turn, reply_idx=_int(row.get("reply_idx")))
            for row in (left if isinstance(left, list) else [])
            if isinstance(row, dict) and (turn := _int(row.get("turn_idx"))) is not None
        ),
        urgent=_urgent(raw.get("urgent")),
    )


async def stored_progress(session: AsyncSession, call_id: UUID) -> StepProgress | None:
    """The stored reading with the side steps the call did not need read so (`with_sides`),
    so a reading stored before that rule shows and counts the same as a new one."""
    raw = (
        await session.execute(text("SELECT step_progress FROM calls WHERE id = :c"), {"c": call_id})
    ).scalar()
    progress = read_progress(raw)
    if progress is None:
        return None
    script = await holder_script(session, call_id)
    return with_sides(progress, side_steps(script)) if script is not None else progress


async def store_progress(session: AsyncSession, call_id: UUID, progress: StepProgress) -> None:
    await session.execute(
        text("UPDATE calls SET step_progress = CAST(:p AS jsonb) WHERE id = :c"),
        {"p": progress_json(progress), "c": call_id},
    )


#: Whose script a call followed: its inbound line's, else its campaign's, or, for a campaign's
#: Test call (kept out of `calls.campaign_id`), the campaign that placed it. The line comes
#: first because only a call that rang through a line's engine agent carries it: a campaign's
#: call-back placed through a line keeps the campaign (D-905) and was spoken from the line's
#: script, the one `mistake_fixes.holder_of_latest_call` repairs.
_HOLDER_SQL: Final = text(
    "SELECT l.id AS line_id, l.script AS line_script, g.id AS campaign_id, "
    "g.script AS campaign_script, COALESCE(c.started_at, c.created_at) AS began "
    "FROM calls c LEFT JOIN inbound_lines l ON l.id = c.inbound_line_id AND l.script IS NOT NULL "
    "LEFT JOIN campaigns g ON g.id = COALESCE(c.campaign_id, "
    "  (SELECT t.id FROM campaigns t WHERE c.id = ANY(t.test_call_ids) LIMIT 1)) "
    "WHERE c.id = :c"
)


async def holder_script(session: AsyncSession, call_id: UUID) -> CallScript | None:
    """The script the call followed: as it stood when the call began, never one saved after it or
    one the checks kept off calls (`script_on_calls.followed_at`)."""
    row = (await session.execute(_HOLDER_SQL, {"c": call_id})).first()
    if row is None or not (row.line_script or row.campaign_script):
        return None
    followed = (
        await followed_at(session, "line", row.line_id, row.began)
        if row.line_script
        else await followed_at(session, "campaign", row.campaign_id, row.began)
    )
    script = followed or CallScript.model_validate(row.line_script or row.campaign_script)
    return None if script.raw_override is not None or not script.stages else script


def side_steps(script: CallScript) -> frozenset[int]:
    """The steps a call goes into only by a way out: no scenario of them is on the path the
    call takes when no way out holds (each section's Otherwise, else the next section, from
    the first: how the engine's own step list runs). "Not registered", taken only when the
    person says they never registered, is one; a step with any scenario on that path is not."""
    stages = script.stages
    at = {stage.id: i for i, stage in enumerate(stages)}
    on_path: set[int] = set()
    i: int | None = 0 if stages else None
    while i is not None and i not in on_path:
        on_path.add(i)
        after = stages[i].otherwise
        i = at.get(after) if after else (i + 1 if i + 1 < len(stages) else None)
    by_step: dict[int, list[int]] = {}
    for index, step in enumerate(stage_steps(stages)):
        by_step.setdefault(step, []).append(index)
    return frozenset(
        step for step, indexes in by_step.items() if not any(i in on_path for i in indexes)
    )


def with_sides(progress: StepProgress, sides: frozenset[int]) -> StepProgress:
    """`progress` with each side step (`side_steps`) the call is shown past, and nothing shows
    it went into, read `not_needed`: one before the furthest step reached that is not reached
    on a caller line of its own. A side step often shares its outcome with the step it leads
    back to, so the line showing that step was also read as showing the side step, and "Not
    registered" read Done on a call that never took it (28 Nov 2026). A side step beyond the
    furthest keeps its reading: the call did not get that far.

    Applied when the reading is taken and again when it is shown, so a reading stored before
    this rule reads the same."""
    furthest = progress.furthest
    if not sides or furthest is None:
        return progress
    main_lines = {
        s.turn_idx for s in progress.steps if s.state == "reached" and s.step not in sides
    }

    def went_in(s: StepReading) -> bool:
        return s.state == "reached" and s.turn_idx not in main_lines

    steps = tuple(
        replace(s, state="not_needed", turn_idx=None, moved_on_turn=None)
        if s.step in sides and s.step < furthest and s.state != "not_needed" and not went_in(s)
        else s
        for s in progress.steps
    )
    return progress if steps == progress.steps else replace(progress, steps=steps)


def progress_values(
    progress: StepProgress, data: Mapping[str, Any], spec: ExtractionSchemaSpec
) -> dict[str, Any]:
    """What each progress-type detail of `data` becomes under the reading; a value of None
    means the detail is dropped (shown as not mentioned).

    A choice field takes the choice of the furthest step reached: the choice mapped to the
    highest step at or before it. A noted choice that names a later step than the furthest
    reached, with no earlier choice to fall back to, is dropped, as is any mapped choice on a
    call where no step was reached: the reading governs (call review of 25 Nov 2026, "First
    expense recorded" noted on a call that stopped at step 3). With no step reached and no
    noted choice beyond it, the detail is left alone.

    A true/false detail mapped to one step ("true" means that step's outcome) noted true for a
    step the call did not reach becomes false when the step is shown not reached, else is
    dropped.

    A detail about one step's outcome (`StepProgress.details`) is not touched here: its value
    stands when that step was reached, which `workers/step_truth.settle` decides."""
    furthest = progress.furthest
    types = {f.key: f.type for f in spec.fields}
    out: dict[str, Any] = {}
    for key, mapping in progress.fields.items():
        if key not in data:
            continue
        noted = data[key]
        if types.get(key) == "bool":
            step = mapping.get("true")
            if noted is True and step is not None and not progress.shows_reached(step):
                out[key] = False if progress.state_of(step) == "not_reached" else None
            continue
        upto = [(step, choice) for choice, step in mapping.items()]
        upto = [pair for pair in upto if furthest is not None and pair[0] <= furthest]
        if upto:
            out[key] = max(upto, key=lambda pair: pair[0])[1]
            continue
        noted_step = mapping.get(str(noted)) if isinstance(noted, str) else None
        if noted_step is not None and (furthest is None or noted_step > furthest):
            out[key] = None
    return {key: value for key, value in out.items() if data.get(key) != value}


__all__ = [
    "STEP_STATES",
    "StepProgress",
    "StepReading",
    "StepState",
    "Unanswered",
    "UrgentReading",
    "UrgentState",
    "holder_script",
    "progress_json",
    "progress_values",
    "read_progress",
    "side_steps",
    "store_progress",
    "stored_progress",
    "with_sides",
]
