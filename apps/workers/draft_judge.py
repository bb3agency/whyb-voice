"""Whether a written draft does what its owner asked: each thing asked, each thing said, and nothing
else, read by meaning against the goal itself.

The plan is held to the goal before a word is written (`goal_reading`), and the plan can still be
read wrong: two drafts of 2 Jan 2027 had lost the goal's first question and nothing noticed, because
every check read the script against itself. So the finished draft is read once more beside the
owner's own words, by a model that has not written it, as a list: which step does each part of the
goal, what the goal asks for that no step does, which two steps do one job, whether the opening
says why this person is called, and which lines add, claim or push what the owner never asked for.

Code decides what each of those means (`script_writer`, the judged rounds): a part no step does gets
its step, of two steps with one job the later goes, a faulted line takes the judge's better one only
where code can stand behind it. Everything the judge names is checked against what it was shown: a
part, a step and a line by their numbers, words by being there.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from whyb_shared.business_frame import BUSINESS_FRAME

from apps.workers.goal_reading import Part, code_parts
from apps.workers.owner_facts import as_typed, typed_words
from apps.workers.script_assist import JsonAnswer, UnusableAnswerError, ask_json

if TYPE_CHECKING:
    from apps.workers.extraction import TenantModelLeg

GOAL_BUDGET: Final = 2_500
FACTS_BUDGET: Final = 1_200
LINES_MAX: Final = 90
MAX_TOKENS: Final = 3_000

#: What may be wrong with a line, and how the writer is told it.
FAULTS: Final[Mapping[str, str]] = {
    "added": 'says "{words}", a time, place, choice or offer the owner never gave; leave it out',
    "claimed": 'says "{words}" is done or arranged, and nothing on this call does it; say only '
    "what the owner says will happen",
    "wrong_reason": 'says "{words}", which is not why this person is called; say the owner\'s own '
    "reason, with their word for what the person did",
    "off_the_goal": 'speaks of "{words}", which this call is not about; leave it out',
    "asks_to_ring": 'says "{words}", asking them to ring; ask when to call them back',
    "checks": 'asks "{words}" after telling them something; tell it and stop',
    "ends_early": 'says "{words}", ending the call before its last step; leave the goodbye out',
    "empty": 'says "{words}", which only praises or notes their answer; leave it out',
    "pushes": 'answers and then asks "{words}"; answer, and let them speak',
}

JUDGE_INSTRUCTION: Final = (
    f"You check a phone call script of an AI voice agent for {BUSINESS_FRAME} against what its "
    "owner asked for. Judge by meaning, in any language. You are given the owner's words, their "
    "parts by number, the facts, what the agent can do, the steps by number and every line by "
    "number. Return JSON. did: for every part listed, the number of the step whose own lines ask "
    "it or say it, or 0 when none does: a step that only comes near it, or asks a part of it, "
    "does not. missing: what the owner's words ask the agent to find out, tell or do that no "
    "part listed holds, their words copied exactly and nothing of yours; most often none. same: "
    "each pair of steps that ask or say the same thing, or ask for one day or time twice. "
    "why_said: whether the "
    "opening or the first step says why this person is called, as the owner gives it; true when "
    "they give no reason. lines: one per line that is wrong, most having none. fault: added, a "
    "time, month, place, choice, price or offer that neither the owner nor the facts give; "
    "claimed, something said to be booked, arranged, sent or confirmed that the agent cannot do; "
    "wrong_reason, another reason for the call, or another thing the person did, than the "
    "owner's; off_the_goal, a product, place or matter of the business that this call is not "
    "about; asks_to_ring, asking them to call; checks, asking whether what was told is all "
    "right; ends_early, a goodbye before the last step; empty, praise, or saying an answer is "
    "noted; pushes, an answer to their question that goes on to ask one of the call's own. "
    "words: the words at fault, copied exactly. better: the whole line put right in the same "
    "language, as short, every other word kept; empty when nothing of it should be said. "
    "Return ONLY JSON."
)


def _rows_of(properties: dict[str, object]) -> dict[str, object]:
    return {
        "type": "array",
        "items": {
            "type": "object",
            "properties": properties,
            "required": list(properties),
            "additionalProperties": False,
        },
    }


_TEXT: Final[dict[str, object]] = {"type": "string"}
_NUMBER: Final[dict[str, object]] = {"type": "integer"}
_PROPERTIES: Final[dict[str, object]] = {
    "did": _rows_of({"part": _NUMBER, "step": _NUMBER}),
    "missing": _rows_of({"words": _TEXT}),
    "same": _rows_of({"step": _NUMBER, "other": _NUMBER}),
    "why_said": {"type": "boolean"},
    "lines": _rows_of(
        {
            "line": _NUMBER,
            "fault": {"type": "string", "enum": list(FAULTS)},
            "words": _TEXT,
            "better": _TEXT,
        }
    ),
}
_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_draft_judge",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": _PROPERTIES,
            "required": list(_PROPERTIES),
            "additionalProperties": False,
        },
    },
}


@dataclass(frozen=True, slots=True)
class Shown:
    """One step as the judge reads it: its name, what it does and the paths of its lines."""

    name: str
    does: str


@dataclass(frozen=True, slots=True)
class JudgeAsk:
    """`goal`: the owner's words. `parts`: theirs that a step must do. `steps` in call order, and
    `lines` as (path, text, the number of its step or 0 for one outside the steps)."""

    goal: str
    parts: Sequence[Part]
    steps: Sequence[Shown]
    lines: Sequence[tuple[str, str, int]]
    can: str = ""
    facts: Sequence[str] = ()

    def request(self) -> str:
        out = [f"What the owner asked for:\n{self.goal.strip()[:GOAL_BUDGET]}"]
        listed = [f"{n}. ({p.kind}) {p.words}" for n, p in enumerate(self.parts, 1)]
        out.append("Its parts that a step must do:\n" + ("\n".join(listed) or "none listed"))
        if self.facts:
            out.append(f"The facts: {'; '.join(self.facts)[:FACTS_BUDGET]}")
        if self.can:
            out.append(self.can)
        out.append(
            "The steps:\n"
            + "\n".join(f"{n}. {s.name}: {s.does}" for n, s in enumerate(self.steps, 1))
        )
        said = []
        for n, (path, text, step) in enumerate(self.lines[:LINES_MAX], 1):
            where = f"step {step}" if step else path.partition(".")[0].replace("_", " ")
            said.append(f"{n}. [{where}] {' '.join(text.split())}")
        return "\n\n".join([*out, "The lines:\n" + "\n".join(said)])


@dataclass(frozen=True, slots=True)
class LineFault:
    path: str
    problem: str
    better: str


@dataclass(frozen=True, slots=True)
class Verdict:
    """`undone`: the parts of `JudgeAsk.parts` no step does, by their place. `missing`: what the
    goal asks for that no part held. `same`: pairs of steps with one job, by their place, the
    earlier first."""

    undone: tuple[int, ...] = ()
    missing: tuple[Part, ...] = ()
    #: Words of the goal it points at that code cannot read: another language's, mostly.
    unread: tuple[str, ...] = ()
    same: tuple[tuple[int, int], ...] = ()
    why_said: bool = True
    lines: tuple[LineFault, ...] = ()

    @property
    def clean(self) -> bool:
        return self == Verdict()

    @property
    def faults(self) -> int:
        """How much is wrong, a thing of the goal that is not there above all else."""
        lost = len(self.undone) + len(self.missing) + len(self.unread)
        return 100 * lost + 10 * (len(self.same) + (not self.why_said)) + len(self.lines)


def _number(value: Any, most: int, *, least: int = 1) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or not least <= value <= most:
        return None
    return value


def _listed(raw: dict[str, Any], key: str) -> list[dict[str, Any]]:
    rows = raw.get(key)
    return [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []


def judged(raw: dict[str, Any], ask: JudgeAsk, *, lenient: bool = False) -> Verdict:
    """The judge's answer, held to what it was shown. Refused unless it answers for every part:
    one left out would pass as asked. `lenient`: after that refusal, what it did answer stands."""
    did: dict[int, int] = {}
    for row in _listed(raw, "did"):
        part = _number(row.get("part"), len(ask.parts))
        step = _number(row.get("step"), len(ask.steps), least=0)
        if part is not None and step is not None:
            did[part] = step
    if not lenient and set(did) != set(range(1, len(ask.parts) + 1)):
        raise UnusableAnswerError("did: give every part listed its step, or 0")
    known = [set(typed_words(p.words)) for p in ask.parts]

    def new(words: str) -> bool:
        return not any(set(typed_words(words)) <= held for held in known)

    missing = [
        lost
        for row in _listed(raw, "missing")
        for lost in _pointed_at(str(row.get("words") or ""), ask.goal)
        if new(lost.words)
    ]
    unread = [
        said
        for row in _listed(raw, "missing")
        if (said := as_typed(str(row.get("words") or ""), ask.goal)) is not None
        and new(said)
        and not code_parts(said)
    ]
    same = set()
    for row in _listed(raw, "same"):
        one = _number(row.get("step"), len(ask.steps))
        other = _number(row.get("other"), len(ask.steps))
        if one is not None and other is not None and one != other:
            same.add((min(one, other) - 1, max(one, other) - 1))
    return Verdict(
        undone=tuple(sorted(part - 1 for part, step in did.items() if step == 0)),
        missing=tuple(missing),
        unread=tuple(unread),
        same=tuple(sorted(same)),
        why_said=raw.get("why_said") is not False,
        lines=_line_faults(raw, ask),
    )


def _pointed_at(words: str, goal: str) -> list[Part]:
    """The parts of the goal a judge points at by copying their words. The goal alone is read for
    what they are: whatever else a judge writes is its opinion of a script, and a step named
    "Script does not provide a section to address" was once made of one (2 Jan 2027)."""
    said = as_typed(words, goal)
    return [p for p in code_parts(said) if p.is_step] if said else []


def _line_faults(raw: dict[str, Any], ask: JudgeAsk) -> tuple[LineFault, ...]:
    shown = ask.lines[:LINES_MAX]
    out: dict[str, LineFault] = {}
    for row in _listed(raw, "lines"):
        number, fault = _number(row.get("line"), len(shown)), row.get("fault")
        if number is None or not isinstance(fault, str) or fault not in FAULTS:
            continue
        path, said, step = shown[number - 1]
        words = " ".join(str(row.get("words") or "").split())
        if not words or words.casefold() not in " ".join(said.split()).casefold():
            continue
        # The last step is where the call is thanked and ended.
        if fault == "ends_early" and step == len(ask.steps):
            continue
        better = " ".join(str(row.get("better") or "").split())
        out.setdefault(path, LineFault(path, FAULTS[fault].format(words=words), better))
    return tuple(out.values())


async def judge(
    ask: JudgeAsk, *, tenant_leg: TenantModelLeg | None, quota_exhausted: bool, timeout_s: float
) -> JsonAnswer[Verdict]:
    return await ask_json(
        ask.request(),
        JUDGE_INSTRUCTION,
        parse=lambda raw: judged(raw, ask),
        salvage=lambda raw: judged(raw, ask, lenient=True),
        keeps_cut=True,
        json_format=_FORMAT,
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=MAX_TOKENS,
        task="draft_judge",
        timeout_s=timeout_s,
    )


__all__ = [
    "FAULTS",
    "JUDGE_INSTRUCTION",
    "JudgeAsk",
    "LineFault",
    "Shown",
    "Verdict",
    "judge",
    "judged",
]
