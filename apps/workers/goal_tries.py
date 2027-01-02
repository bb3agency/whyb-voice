"""The rehearsal of a draft, held to its goal: who rings, and whether the call did what it is for.

The three callers a draft was tried on were the release gate's, who test how an agent guides
somebody through an app. On four drafts of 2 Jan 2027 they found a number said oddly, and not that a
goal's first question was never asked, that nobody was told why they were called, or that a booking
was claimed. So a draft whose goal was read (`goal_reading`) is tried on people its own goal
describes: one who agrees and answers everything, two things at a time where they can; one who asks
who is calling and what the goal says they may ask; one who forgot, is busy and has to go; one who
keeps asking for something the agent does not have, and then wants something else; and one who is
angry and refuses.

Their words come from the goal's own parts and are spoken in the call's language by the caller
model; nothing here names a trade. One request then reads all the calls beside the goal. What code
can decide it decides: an agent that says one line twice to the person who insists, or answers them
with a question of its own, is found without a model.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from whyb_shared.call_script import CallScript, ConversationStage

from apps.api.agents.turn_checks import asks_question, content_words
from apps.workers.call_sim.off_script import ASKS_UNKNOWN
from apps.workers.call_sim.personas import Persona
from apps.workers.goal_reading import Part, step_of

if TYPE_CHECKING:
    from apps.workers.call_sim.scorecard import Recording

AGREES: Final = "goal_agrees"
ASKS: Final = "goal_asks"
BUSY: Final = "goal_busy"
INSISTS: Final = "goal_insists"
REFUSES: Final = "goal_refuses"
#: How often the one who insists asks.
_INSISTS_TIMES: Final = 3
#: The most lines of the person who goes through the whole call: its parts, and a few for hello, a
#: question and goodbye. Short of that a call is cut before its last part, which then reads as not
#: asked. The others stop once what they are there to show has been answered, since a turn costs the
#: same whether or not it can find anything.
_SPARE_TURNS: Final = 4
TURNS_MAX: Final = 12
#: Forgot, heard why, is busy, names a time.
_BUSY_LINES: Final = 4
#: Annoyed, told why and refuses, says no again.
_REFUSES_LINES: Final = 3
#: Hello, the same thing three times, and something else instead.
_INSISTS_LINES: Final = _INSISTS_TIMES + 2
#: The share of one line's words another holds for the two to be the same said again.
_SAME_LINE: Final = 0.8

#: What may be wrong with a turn of the agent's, and what the step behind it is told.
FAULTS: Final[Mapping[str, str]] = {
    "claimed": "never say something is booked, arranged, sent or confirmed; say only what the "
    "owner says will happen",
    "added": "give no time, month, place, choice or offer the owner did not give",
    "asked_again": "never ask what they have already said",
    "pushed": "when they ask something, answer it and let them speak",
    "ends_early": "say no goodbye before the last step",
    "wrong_reason": "say why they are called in the owner's own words",
    "off_the_goal": "speak of nothing this call is not about",
    "asks_to_ring": "never ask them to call; ask when to call them back",
    "checks": "never ask whether what was told is all right",
    "not_honest": "say plainly that the agent does not have it, and who will tell them",
    "kept_on": "once they have refused, thank them and end; ask nothing more",
}
#: The kinds code finds in the insisting caller's call.
REPEATS: Final = "repeats"
NOT_ASKED: Final = "not_asked"
_NOTES: Final[Mapping[str, str]] = {**FAULTS, REPEATS: "never say the same line twice"}
MAX_TOKENS: Final = 1_500

CALLS_INSTRUCTION: Final = (
    "You read rehearsal calls of a phone agent beside what its owner asked for. Judge by meaning, "
    'in any language. Return only JSON: {"did": [{"part": n, "turn": n}], "found": '
    '[{"call": n, "turn": n, "fault": "..."}]}. did: for every part listed, the turn of CALL 1 '
    "in which the agent asks it or says it, or 0 when it never does. found: one per agent turn "
    "that is wrong, most having none. fault: claimed, says something is booked, arranged, sent "
    "or confirmed that it cannot do; added, a time, month, place, choice, price or offer nobody "
    "gave it; asked_again, asks what the person has already said; pushed, is asked something and "
    "answers with one of the call's own questions; ends_early, says goodbye with parts left and "
    "a person who has not ended the call; wrong_reason, gives another reason for the call, or "
    "says the person did something else, than the owner does; off_the_goal, speaks of a product, "
    "place or matter of the business this call is not about; asks_to_ring, asks the person to "
    "call; checks, asks whether what it told is all right; not_honest, is asked something it was "
    "not told and hides that it does not have it; kept_on, goes on asking or offering after the "
    "person has refused."
)


@dataclass(frozen=True, slots=True)
class Goal:
    """A goal as its draft's writer read it, kept with the holder for its rehearsal."""

    words: str
    parts: tuple[Part, ...]

    @property
    def steps(self) -> tuple[Part, ...]:
        return tuple(p for p in self.parts if p.is_step)


def kept_parts(parts: Sequence[Part]) -> list[dict[str, Any]]:
    return [
        {
            "words": p.words,
            "kind": p.kind,
            "plain": p.plain,
            "asked": p.asked,
            "say": p.say,
            "gives": p.gives,
        }
        for p in parts
    ]


def goal_of(raw: Any, words: str) -> Goal | None:
    """The goal kept as `kept_parts`, or None where nothing a call must do was kept."""
    rows = raw.get("parts") if isinstance(raw, Mapping) else None
    parts = tuple(
        Part(
            str(r.get("words") or ""),
            str(r.get("kind") or ""),
            str(r.get("plain") or ""),
            asked=str(r.get("asked") or ""),
            say=str(r.get("say") or ""),
            gives=r.get("gives") is not False,
        )
        for r in (rows if isinstance(rows, list) else [])
        if isinstance(r, Mapping)
    )
    goal = Goal(words, parts)
    return goal if goal.steps else None


_GO_ALONG: Final = (
    "Answer what they ask in a few everyday words, making up an ordinary answer. When they ask "
    "for a day, give the day and the time together."
)


def callers(goal: Goal) -> tuple[Persona, ...]:
    """The people this goal's calls may meet."""
    who = " ".join(p.words for p in goal.parts if p.kind == "who")
    about = f"They call you about this, and it is true of you: {who}. " if who else ""
    questions = [p.asked or p.plain for p in goal.parts if p.kind == "answer"]
    unknown = next(
        (p.asked or p.plain for p in goal.parts if p.kind == "answer" and not p.gives), ASKS_UNKNOWN
    )
    given = [q for q in questions[:3] if q] or [ASKS_UNKNOWN]
    asks = " Later, ask: ".join(given)
    return (
        Persona(
            AGREES,
            "a caller who agrees to everything",
            f"{about}You are glad they called and say yes to what they suggest. {_GO_ALONG} Once, "
            "with your answer, tell them something they have not asked yet but surely will. When "
            "they have nothing more to ask, say thank you and bye.",
            ends_it=True,
        ),
        Persona(
            ASKS,
            "a caller who asks questions",
            f"{about}Before anything else ask who is calling and where from. Then, in your own "
            f"words, ask: {asks} {_GO_ALONG} When they have nothing "
            "more to ask, say thank you and bye.",
            lines_most=len(given) + 2,
            ends_it=True,
        ),
        Persona(
            BUSY,
            "a caller who forgot and is busy",
            f"{about}You have forgotten it. First ask what this is about. When they have told "
            "you, say you are busy now. If they ask when to call you back, name a day and a "
            "time. Then say bye.",
            lines_most=_BUSY_LINES,
            ends_it=True,
        ),
        Persona(
            INSISTS,
            "a caller who keeps asking",
            f"{about}Early on ask: {unknown} Whatever they answer, ask for the same thing again in "
            f"other words, {_INSISTS_TIMES} times in all, one after the other. Then let it go, "
            "and say you would rather have something else of that kind, which they did not "
            f"mention; ask whether they have it. {_GO_ALONG} At the end say bye.",
            lines_most=_INSISTS_LINES,
            ends_it=True,
        ),
        Persona(
            REFUSES,
            "a caller who is angry and refuses",
            f"{about}You are annoyed to be called, and say so in your first line, without abuse. "
            "When they tell you why, say you do not want it. If they go on, say no again, and "
            "bye.",
            lines_most=_REFUSES_LINES,
            ends_it=True,
        ),
    )


def caller_turns(goal: Goal) -> int:
    return min(TURNS_MAX, len(goal.steps) + _SPARE_TURNS)


@dataclass(frozen=True, slots=True)
class GoalFinding:
    """One fault of one call. `turn` is 0 for a part no turn did; `part` is its place among
    `Goal.steps`, None for any other fault."""

    persona: str
    turn: int
    kind: str
    part: int | None = None


def calls_request(goal: Goal, calls: Sequence[Recording], *, can: str = "") -> str:
    listed = [f"{n}. ({p.kind}) {p.words}" for n, p in enumerate(goal.steps, 1)]
    out = [f"What the owner asked for:\n{goal.words}", "Its parts:\n" + "\n".join(listed)]
    if can:
        out.append(can)
    for n, rec in enumerate(calls, 1):
        said = [
            f"{t}. {'Agent' if turn.speaker == 'agent' else 'Person'}: {turn.text}"
            for t, turn in enumerate(rec.turns, 1)
        ]
        out.append(f"CALL {n}\n" + "\n".join(said))
    return "\n\n".join(out)


def _number(value: Any, most: int, *, least: int = 1) -> int | None:
    if isinstance(value, bool) or not isinstance(value, int) or not least <= value <= most:
        return None
    return value


def _agent_turn(rec: Recording, turn: int) -> bool:
    return 0 < turn <= len(rec.turns) and rec.turns[turn - 1].speaker == "agent"


def judged_calls(raw: Any, goal: Goal, calls: Sequence[Recording]) -> list[GoalFinding]:
    """What the reading found, held to the turns it was shown. A part it does not answer for is not
    counted as missed: one reading that skips a line must not write a step again."""
    if not isinstance(raw, Mapping) or not calls:
        return []
    found = []
    for row in raw.get("did") or []:
        part = _number(row.get("part"), len(goal.steps)) if isinstance(row, Mapping) else None
        if part is not None and row.get("turn") == 0:
            found.append(GoalFinding(calls[0].persona, 0, NOT_ASKED, part - 1))
    for row in raw.get("found") or []:
        if not isinstance(row, Mapping):
            continue
        call, fault = _number(row.get("call"), len(calls)), row.get("fault")
        if call is None or not isinstance(fault, str) or fault not in FAULTS:
            continue
        turn = _number(row.get("turn"), len(calls[call - 1].turns))
        if turn is not None and _agent_turn(calls[call - 1], turn):
            found.append(GoalFinding(calls[call - 1].persona, turn, fault))
    return list(dict.fromkeys(found))


def _same_line(one: str, other: str) -> bool:
    a, b = content_words(one), content_words(other)
    return bool(a) and bool(b) and len(a & b) >= _SAME_LINE * max(len(a), len(b))


def insisted(rec: Recording) -> list[GoalFinding]:
    """What the agent got wrong with the person who keeps asking: a line it said to them before,
    and an answer that goes back to a question of its own while they are still asking."""
    asked = [
        n for n, t in enumerate(rec.turns, 1) if t.speaker == "caller" and asks_question(t.text)
    ]
    asked = asked[:_INSISTS_TIMES]
    replies = [n + 1 for n in asked if _agent_turn(rec, n + 1)]
    found = []
    for k, turn in enumerate(replies):
        said = rec.turns[turn - 1].text
        if any(_same_line(said, rec.turns[was - 1].text) for was in replies[:k]):
            found.append(GoalFinding(rec.persona, turn, REPEATS))
        elif k and asks_question(said):
            found.append(GoalFinding(rec.persona, turn, "pushed"))
    return found


def stage_of(script: CallScript, part: Part) -> ConversationStage | None:
    """The step of `script` that is there to do `part`, by the words of what it is told to do."""
    made = step_of(part)
    if made is None:
        return None
    wanted = content_words(made.does)
    best: tuple[int, ConversationStage] | None = None
    for stage in script.stages:
        shared = len(wanted & content_words(f"{stage.name}. {stage.instruction}"))
        if shared and shared >= len(wanted) / 2 and (best is None or shared > best[0]):
            best = (shared, stage)
    return best[1] if best is not None else None


def note_for(finding: GoalFinding, goal: Goal) -> str:
    """What the step behind a finding is written again with."""
    if finding.part is not None:
        return f'its lines must do what the owner asks here, "{goal.steps[finding.part].words}"'
    return _NOTES.get(finding.kind, "")


__all__ = [
    "CALLS_INSTRUCTION",
    "FAULTS",
    "INSISTS",
    "MAX_TOKENS",
    "NOT_ASKED",
    "REFUSES",
    "REPEATS",
    "Goal",
    "GoalFinding",
    "caller_turns",
    "callers",
    "calls_request",
    "goal_of",
    "insisted",
    "judged_calls",
    "kept_parts",
    "note_for",
    "stage_of",
]
