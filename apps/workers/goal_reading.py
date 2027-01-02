"""What the parts of an owner's goal are, and the call's steps held to them.

An owner writes one paragraph: whom to call, what to find out, what to invite them to, what to say
if they ask the price, what the team does afterwards. Read as a whole, a model made the price a
step of every call, put three questions in one step, had the agent "suggest two slots" nobody
asked for and asked the owner where to fit details their goal never needed (2 Jan 2027). So the
model first says what each part is, and that is all it is trusted with: code holds its steps to
the parts. A part said only if they ask becomes an answer; a part with no step gets one; a step
that is no part of a goal that lays the call out goes; a step that asks several things is cut into
one for each (`agents/asked_things`).

The parts are copied from the owner's text, in any language, so code can find them there. What a
step does is plain English whatever the call's language, as every plan is.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any, Final

from whyb_shared.call_script import guides
from whyb_shared.call_words import LivePattern, extend, say

from apps.api.agents.asked_things import (
    asked_in,
    asks_day_or_time,
    given_together,
    one_question_steps,
    said_outcome,
    thing_name,
)
from apps.api.agents.owner_plan import name_key
from apps.api.agents.owner_words import sentences
from apps.api.agents.screen_steps import has_them_act
from apps.api.agents.talk_checks import true_name, true_outcome
from apps.api.agents.turn_checks import content_words
from apps.workers.campaign_script_ask import step_name
from apps.workers.owner_facts import as_typed, typed_words

#: What a part of a goal can be. `who`: whom it calls and why; `ask`: what the agent finds out;
#: `tell`: what it says to everyone; `do`: what the person is invited or helped to do; `answer`:
#: said only if they ask or object; `end`: when the call stops there; `after`: what the business
#: does once the call ends; `rule`: how the agent behaves throughout.
KINDS: Final = ("who", "ask", "tell", "do", "answer", "end", "after", "rule")
#: The kinds that are steps of the call.
STEP_KINDS: Final = frozenset({"ask", "tell", "do"})
#: The fewest step parts of a goal that lays the call out. One that gives less ("book a visit")
#: leaves the rest to Pip, whose steps then stay.
_LAID_OUT: Final = 2
#: The share of a sentence's words its parts must hold for it to count as read.
_READ_SHARE: Final = 0.6

READING_INSTRUCTION: Final = (
    "First read what the call is for into parts: every piece of it, in order, its words copied "
    "exactly, one thing a part, so a sentence that asks three things is three parts. kind: who, "
    "whom it calls and why; ask, one thing the agent finds out; tell, one thing it says to "
    "everyone; do, one thing the person is invited or helped to do; answer, said only if they "
    "ask or object; end, when the call stops there; after, what the business does later and the "
    "person is not told; rule, how the agent must behave. plain: the part in a few plain English "
    'words; for tell, a whole clause that can follow "they know that". step: for ask, tell '
    "and do, the name of the step that does it, written as that step's name is; else empty. "
    "asked: for answer, the question as a person would ask it, in plain English; for end, what "
    "they say; else empty. say: for answer, the words to answer with, copied from the part; "
    "else empty. gives: false where those words only say who will tell them, or where or when; "
    "else true. Every ask, tell and do part has its step, in the goal's order; an answer or end "
    "part is never a step. An invitation and the day and time it is for are one step. What is "
    "told after the last question belongs to the step that closes the call. A step asks one "
    "question, a day with its time counting as one. `does` begins with what the agent does "
    '("Ask when they plan to buy") and says only what its parts say: no offer, choice, time, '
    'place or question of your own. `outcome` says what is known of the person then ("They '
    'have said when they plan to buy"), never what the agent did. Under notes put those of the '
    "details to note that the step's question finds out, as they are written there; one that no "
    "part needs is in no step. finds: each separate thing the step's question finds out, in a "
    "few plain English words, the day and the time being two; none where it asks nothing. Two "
    "things people give in one breath are one step, and no step waits for one of them before it "
    "asks the other."
)

_TEXT: Final[dict[str, object]] = {"type": "string"}
_TEXTS: Final[dict[str, object]] = {"type": "array", "items": {"type": "string"}}
PARTS_SCHEMA: Final[dict[str, object]] = {
    "parts": {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "words": _TEXT,
                "kind": {"type": "string", "enum": list(KINDS)},
                "plain": _TEXT,
                "step": _TEXT,
                "asked": _TEXT,
                "say": _TEXT,
                "gives": {"type": "boolean"},
            },
            "required": ["words", "kind", "plain", "step", "asked", "say", "gives"],
            "additionalProperties": False,
        },
    },
}
#: What each step adds to an outline's own step.
STEP_SCHEMA: Final[dict[str, object]] = {"notes": _TEXTS, "finds": _TEXTS}

#: "If they ask the price": a part said only then, whatever kind it was given.
_ONLY_IF_ASKED: Final = LivePattern(
    lambda: extend(say("goal_reading._ONLY_IF_ASKED.english"), "goal_reading._ONLY_IF_ASKED"),
    re.IGNORECASE,
)
#: "The agent asks when ...": who does it, and the verb's ending, off a step's `does`.
_AGENT_DOES: Final = re.compile(
    r"^(?:the\s+)?(?:ai\s+)?(?:voice\s+)?(?:agent|assistant)\s+(?:then\s+)?([a-z]+?)s?\b(?<!ss)",
    re.IGNORECASE,
)
#: A `does` that speaks to the person, or as the business, is a line and not what the agent does.
_IS_A_LINE: Final = LivePattern(lambda: say("goal_reading._IS_A_LINE"), re.IGNORECASE)
#: "Tell them that our team will call": what goes before the thing told.
_TELLS: Final = LivePattern(lambda: say("goal_reading._TELLS"), re.IGNORECASE)
#: An outcome that says what the agent did, or only that they answered.
_EMPTY_OUTCOME: Final = LivePattern(lambda: say("goal_reading._EMPTY_OUTCOME"), re.IGNORECASE)
#: "They ask price", as a way out of a step.
_ASKS_IT: Final = LivePattern(lambda: say("goal_reading._ASKS_IT"), re.IGNORECASE)
#: "..., and go straight on once they answer": an order to hurry the person on.
_HURRIES: Final = LivePattern(lambda: say("goal_reading._HURRIES"), re.IGNORECASE)


def only_if_asked(words: str) -> bool:
    return _ONLY_IF_ASKED.search(words) is not None


@dataclass(frozen=True, slots=True)
class Part:
    """One piece of the goal: its words as typed, what it is, and for a step part the step that
    does it, by name. `asked` and `say` are an answer's question and the owner's words for it;
    `gives` is False where those only say who will tell them."""

    words: str
    kind: str
    plain: str
    step: str = ""
    asked: str = ""
    say: str = ""
    gives: bool = True

    @property
    def is_step(self) -> bool:
        return self.kind in STEP_KINDS


@dataclass(frozen=True, slots=True)
class Reading:
    """An outline held to the goal: its steps, as the outline gives them; what the agent answers
    when asked, as (question, answer); which details to note each step finds out, by its name;
    and those no part of the goal needs. `read` is False where the answer sorted no parts, and
    then only what the steps themselves show was mended."""

    steps: list[dict[str, Any]]
    answers: tuple[tuple[str, str], ...] = ()
    notes: dict[str, tuple[str, ...]] = field(default_factory=dict)
    #: Each separate thing a step's question finds out, by the step's name.
    finds: dict[str, tuple[str, ...]] = field(default_factory=dict)
    #: The goal's parts, and which of them each step does, by the step's name.
    parts: tuple[Part, ...] = ()
    #: Why this person is called, in the owner's words; "" where the goal does not say.
    why: str = ""
    does: dict[str, tuple[int, ...]] = field(default_factory=dict)
    unneeded: tuple[str, ...] = ()
    read: bool = False


def _rows(raw: dict[str, Any], key: str) -> list[dict[str, Any]]:
    rows = raw.get(key)
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def _flat(value: Any) -> str:
    return " ".join(str(value or "").split())


def parts_of(raw: dict[str, Any], goal: str) -> list[Part]:
    """The answer's parts whose words are the goal's: what the owner did not write is none."""
    return [part for row in _rows(raw, "parts") if (part := part_from(row, goal)) is not None]


def part_from(row: dict[str, Any], goal: str) -> Part | None:
    words, kind = as_typed(_flat(row.get("words")), goal), str(row.get("kind") or "")
    if words is None or kind not in KINDS:
        return None
    if only_if_asked(words) and kind != "end":
        kind = "answer"
    return Part(
        words,
        kind,
        _flat(row.get("plain")).strip(" ."),
        step=_plain_name(_flat(row.get("step"))) if kind in STEP_KINDS else "",
        asked=_flat(row.get("asked")),
        say=as_typed(_flat(row.get("say")), words) or "",
        gives=row.get("gives") is not False,
    )


def _unread(parts: Sequence[Part], goal: str) -> list[str]:
    """The goal's sentences its parts leave out."""
    held = {word for part in parts for word in typed_words(part.words)}
    out = []
    for sentence in sentences(goal):
        said = typed_words(sentence)
        if said and sum(word in held for word in said) < _READ_SHARE * len(said):
            out.append(sentence)
    return out


def _done_by(steps: Sequence[dict[str, Any]], parts: Sequence[Part]) -> list[tuple[int, ...]]:
    """Which parts each step does, by the name the part gives. By name and not by number: a model
    that counted its parts from nought put every step on the part before its own, so the first
    question of a goal was lost and its last sentence was said twice (2 Jan 2027)."""
    names = [name_key(_plain_name(_flat(step.get("name")))) for step in steps]
    return [
        tuple(n for n, p in enumerate(parts) if p.is_step and p.step and name_key(p.step) == name)
        for name in names
    ]


def _things(part: Part) -> int:
    """How many things an `ask` part finds out, as its own words or its plain ones show."""
    said = [f"Ask {part.plain}."] + ([part.words] if part.words.isascii() else [])
    return max(len(asked_in(s).things) for s in said)


def reading_problems(raw: dict[str, Any], goal: str) -> list[str]:
    """What the sorting gets wrong, as the repair is told it; nothing for an answer that sorted
    no parts, which is an older outline's."""
    parts = parts_of(raw, goal)
    if not _rows(raw, "parts"):
        return []
    problems = [
        f'parts: "{_flat(row.get("words"))}" is not in what the call is for; copy its words exactly'
        for row in _rows(raw, "parts")
        if part_from(row, goal) is None
    ]
    problems += [
        f'parts: nothing reads "{said[:120]}"; add its parts' for said in _unread(parts, goal)
    ]
    steps = _rows(raw, "steps")
    done = _done_by(steps, parts)
    for part in parts:
        if part.kind == "answer" and not (part.asked and part.say):
            problems.append(
                f'parts: "{part.words[:120]}" needs its question under asked and, under say, the '
                'words to answer with, copied from it without the "if they ask"'
            )
        if part.kind == "ask" and _things(part) > 1:
            problems.append(f'parts: "{part.words[:120]}" asks several things; make each a part')
    for index, step in enumerate(steps):
        if len(asked_in(_does(step)).things) > 1:
            problems.append(f"steps.{index}: asks several things; give each its own step")
        if done[index] or index == len(steps) - 1:
            continue
        problems.append(
            f'steps.{index}: no part names "{_flat(step.get("name"))}" as its step; name it on '
            "the part it does, or take the step out if none of the goal asks for it"
        )
    held = {n for mine in done for n in mine}
    problems += [
        f'parts: "{part.words[:120]}" has no step; add one in its place and name it under step'
        for n, part in enumerate(parts)
        if part.is_step and n not in held
    ]
    return problems


def _does(step: dict[str, Any]) -> str:
    """A step's `does` as what the agent is to do: "The agent asks when ..." is "Ask when ...",
    and with no order to hurry the person on."""
    said = _flat(step.get("does"))
    found = _AGENT_DOES.match(said)
    if found is not None:
        verb = found[1]
        said = f"{verb[:1].upper()}{verb[1:]}{said[found.end() :]}"
    return _HURRIES.sub("", said).strip()


def told_clause(does: str) -> str:
    """The thing a step tells: "Tell them that our team will call." is "our team will call"."""
    first = re.split(r"(?<=[.!?])\s", does.strip(), maxsplit=1)[0]
    found = _TELLS.match(first)
    return first[found.end() :].strip(" .") if found is not None else ""


def _clause_of(part: Part) -> str:
    """What a `tell` part says, in English."""
    words = part.words.strip(" .")
    if words.isascii():
        return told_clause(words) or words[:1].lower() + words[1:]
    return part.plain


def _question_of(part: Part) -> str:
    said = part.plain
    if not said or not said.isascii():
        return ""
    things = asked_in(f"Ask {said}.").things
    return " and ".join(things) if things else said[:1].lower() + said[1:]


def _step_for(part: Part, number: int) -> dict[str, Any] | None:
    """A step for a part no step does, from its own words; None where it has none in English."""
    if part.kind == "ask":
        said = _question_of(part)
        does, name = f"Ask {said}.", thing_name(said) if said else ""
    elif part.kind == "tell":
        said = _clause_of(part)
        does, name = f"Tell them {said}.", step_name(_plain_name(part.plain or said))
    else:
        said = part.plain
        does, name = f"{said[:1].upper()}{said[1:]}.", step_name(_plain_name(said))
    if not said or not said.isascii():
        return None
    return {
        "name": name,
        "does": does,
        "outcome": "",
        "ways_out": [],
        "parts": (number,),
        "notes": [],
        "finds": [],
        "tasks": [],
    }


@dataclass(frozen=True, slots=True)
class MadeStep:
    name: str
    does: str
    outcome: str


def step_of(part: Part) -> MadeStep | None:
    """The step a part of the goal is, from its own words; None where it has none in English."""
    made = _step_for(part, 0)
    if made is None:
        return None
    return MadeStep(str(made["name"]), str(made["does"]), _outcome(made, [part]))


def _outcome(step: dict[str, Any], parts: Sequence[Part]) -> str:
    """What is known of the person once a step is done: what they said for a step that asks, what
    they now know for one that tells. The model's own where it says more than that it was done."""
    does, mine = str(step["does"]), [parts[n] for n in step["parts"]]
    things = asked_in(does).things
    if len(things) == 1 and (any(p.kind == "ask" for p in mine) or not mine):
        return said_outcome(things[0])
    own = _flat(step.get("outcome"))
    if own and not _EMPTY_OUTCOME.search(own):
        return own
    told = told_clause(does) or next((_clause_of(p) for p in mine if p.kind == "tell"), "")
    if told and told.isascii():
        return f"They know {told}."
    return say("goal_reading.SAID_YES_OR_NO") if any(p.kind == "do" for p in mine) else own


def _with_every_part(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    """`steps` with one for each ask, tell or do part that has none, after the step of the part
    before it."""
    out = list(steps)
    for number, part in enumerate(parts):
        if not part.is_step or any(number in s["parts"] for s in out):
            continue
        step = _step_for(part, number)
        if step is None:
            continue
        at = max(
            (i + 1 for i, s in enumerate(out) if s["parts"] and min(s["parts"]) < number), default=0
        )
        out.insert(at, step)
    return out


def _acts(does: str) -> bool:
    return guides(does) or has_them_act(does)


def _told_first(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    """`steps` with what is only told said before the question after it, in one step: a step that
    told and then waited had to ask something to be answered, and asked "is that all right?"."""
    out: list[dict[str, Any]] = []
    for step in steps:
        before = out[-1] if out else None
        if (
            before is not None
            and before["parts"]
            and all(parts[n].kind == "tell" for n in before["parts"])
            and not asked_in(before["does"]).things
            and len(asked_in(step["does"]).things) == 1
        ):
            out[-1] = {
                **step,
                "does": (
                    f"First say {'; '.join(_clause_of(parts[n]) for n in before['parts'])}, "
                    f"then ask {asked_in(step['does']).things[0]}."
                ),
                "parts": (*before["parts"], *step["parts"]),
                "ways_out": [*(before.get("ways_out") or []), *(step.get("ways_out") or [])],
                "told": before["name"],
            }
            continue
        out.append(step)
    return out


def _invited_once(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    """`steps` with an invitation and the day and time it is for as one step: as two, the first
    asked "when can you come" and the second asked it again (2 Jan 2027)."""
    out: list[dict[str, Any]] = []
    for step in steps:
        before = out[-1] if out else None
        things = asked_in(step["does"]).things
        if (
            before is not None
            and [parts[n].kind for n in before["parts"]] == ["do"]
            and not asked_in(before["does"]).things
            and not _acts(before["does"])
            and len(things) == 1
            and asks_day_or_time(things[0])
        ):
            out[-1] = {
                **step,
                "name": before["name"],
                "does": f"{before['does'].rstrip(' .')} and ask {things[0]}.",
                "parts": (*before["parts"], *step["parts"]),
                "ways_out": [*(before.get("ways_out") or []), *(step.get("ways_out") or [])],
                "notes": [*before["notes"], *step["notes"]],
                "finds": [*before["finds"], *step["finds"]],
                "cut_from": step["name"],
            }
            continue
        out.append(step)
    return out


_CLOSE: Final = {
    "name": "Close",
    "ways_out": [],
    "parts": (),
    "notes": [],
    "finds": [],
    "tasks": [],
}


def _closed(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    """`steps` ending on the one step that closes the call: it tells what the goal has left to
    tell, thanks them and ends. What is told after the last question is the close's, since a step
    of its own ended on "is that all right?" and the close then said goodbye again."""
    last = len(steps)
    while (
        last
        and not asked_in(steps[last - 1]["does"]).things
        and all(parts[n].kind == "tell" for n in steps[last - 1]["parts"])
    ):
        last -= 1
    tail = steps[last:]
    told = [n for s in tail for n in s["parts"]]
    # Of a goal that only tells, the telling is the call and not its close.
    if not last:
        last, told = len(steps) - (1 if tail and not tail[-1]["parts"] else 0), []
    clauses = [_clause_of(parts[n]) for n in told]
    clauses += [_clause_of(p) for p in parts if p.kind == "after" and p.plain.isascii()]
    clauses = [c for c in dict.fromkeys(clauses) if c and c.isascii()]
    does = [f"Tell them {'; '.join(clauses)}."] if clauses else []
    named = tail[-1]["name"] if tail and not tail[-1]["parts"] else _CLOSE["name"]
    close = {
        **_CLOSE,
        "name": named,
        "does": " ".join([*does, "Thank them and end the call."]),
        "outcome": f"They know {'; '.join(clauses)}." if clauses else "They have been thanked.",
        "parts": tuple(told),
        "cut_from": tail[0]["name"] if tail else None,
    }
    return [*steps[:last], close]


def _plain_name(name: str) -> str:
    """A step's name in words an owner reads: an id a model wrote ("assess_needs") is its words."""
    spaced = re.sub(r"(?<=[a-z])(?=[A-Z])|[_\-]+", " ", name) if " " not in name.strip() else name
    said = " ".join(spaced.split())
    return said[:1].upper() + said[1:]


#: The most things one step's question can find out.
_FINDS_MAX: Final = 4


def _listed(step: dict[str, Any], key: str) -> list[str]:
    given = step.get(key)
    said = [_flat(f).strip(" .") for f in (given if isinstance(given, list) else [])]
    return list(dict.fromkeys(f for f in said if f))


def _retargeted(steps: list[dict[str, Any]], names: dict[str, str]) -> list[dict[str, Any]]:
    """`steps` with each way out to a step that was renamed or cut going to what it is now."""
    return [
        {
            **s,
            "ways_out": [
                {**w, "to": names.get(name_key(str(w.get("to") or "")), w.get("to"))}
                for w in s.get("ways_out") or []
                if isinstance(w, dict)
            ],
        }
        for s in steps
    ]


def _answers(parts: Sequence[Part]) -> tuple[tuple[str, str], ...]:
    """What the agent answers when asked, in the owner's words. Where those only say who will
    tell them, it says first that it does not have it: "our team will share it" alone was heard
    as a way round the question."""
    out = []
    for part in parts:
        if part.kind != "answer":
            continue
        asked = part.asked or part.plain
        if asked and not asked.endswith("?"):
            asked = f"{say('goal_reading.WHAT_ABOUT').format(thing=asked)}"
        said = part.say or part.words
        if part.say and not part.gives:
            said = f"{say('goal_reading.NOT_WITH_ME')} {said[:1].upper()}{said[1:]}"
        if asked and said:
            out.append((asked, said))
    return tuple(out)


def _stems(text: str) -> set[str]:
    return {w[:5] for w in content_words(text)}


def _only_asks(when: str, parts: Sequence[Part]) -> bool:
    """Whether a way out is somebody asking what the goal already answers ("they ask the price"):
    the agent answers and the call stays where it is."""
    if not _ASKS_IT.search(when):
        return False
    asked = _stems(when)
    return any(p.kind == "answer" and asked & _stems(f"{p.asked} {p.plain}") for p in parts)


def _without_questions(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    return [
        {
            **s,
            "ways_out": [
                w
                for w in s.get("ways_out") or []
                if isinstance(w, dict) and not _only_asks(_flat(w.get("when")), parts)
            ],
        }
        for s in steps
    ]


def _ended_by(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    """`steps` with each case the goal ends the call on as a way out of the first step."""
    cases = [p.plain or p.asked for p in parts if p.kind == "end" and (p.plain or p.asked)]
    if not steps or not cases:
        return steps
    first = steps[0]
    have = [w for w in first.get("ways_out") or [] if isinstance(w, dict)]
    known = {name_key(str(w.get("when") or "")) for w in have}
    more = [{"when": c, "to": "end"} for c in cases if name_key(c) not in known]
    return [{**first, "ways_out": [*more, *have]}, *steps[1:]]


def settled_reading(
    raw: dict[str, Any],
    goal: str,
    notes: Sequence[str] = (),
    *,
    room: int,
    books: bool | None,
    keeps_steps: bool = False,
) -> Reading:
    """The outline `raw` with what its repair left wrong put right by code. `notes`: the details
    the owner has the calls note. `books`: whether the agent has an action that books, None where
    that is not known. `keeps_steps`: the steps are not only the goal's (the script's own, or a
    shape code lays), so one that is no part of it stays."""
    parts = parts_of(raw, goal)
    given = _rows(raw, "steps")
    labels = {label.casefold(): label for label in notes}
    steps = [
        {
            **step,
            "name": step_name(_plain_name(_flat(step.get("name")))),
            "does": _does(step),
            "parts": done,
            "notes": [
                labels[n.casefold()] for n in _listed(step, "notes") if n.casefold() in labels
            ],
            "finds": [f for f in _listed(step, "finds") if f.isascii()][:_FINDS_MAX],
        }
        for step, done in zip(given, _done_by(given, parts), strict=True)
    ]
    names = {name_key(_flat(g.get("name"))): s["name"] for g, s in zip(given, steps, strict=True)}
    read = bool(parts) and bool(steps)
    if read:
        held = {n for s in steps for n in s["parts"]}
        missing = any(p.is_step and n not in held for n, p in enumerate(parts))
        loose = [i for i, s in enumerate(steps[:-1]) if not s["parts"]]
        # Parts and steps that do not name each other may still be each other: then nothing is
        # taken out or added here, and the draft's judge, who reads what each step asks, settles
        # it (`workers/draft_judge`).
        settled = not (missing and loose)
        laid_out = sum(p.is_step for p in parts) >= _LAID_OUT and not keeps_steps
        if settled and laid_out:
            steps = [s for i, s in enumerate(steps) if i not in loose]
        if settled:
            steps = _with_every_part(steps, parts)
        steps = [{**s, "does": _own_does(s, parts)} for s in steps]
        if not keeps_steps:
            steps = _told_first(_invited_once(steps, parts), parts)
        if settled and not keeps_steps:
            steps = _closed(steps, parts)
        steps = _ended_by(_without_questions(steps, parts), parts)
    finds = {label for s in steps for label in s["notes"]}
    steps = [dict(s) for s in one_question_steps(steps, room=room)]
    for s in reversed(steps):
        for was in (s.get("cut_from"), s.get("told")):
            if was:
                names[name_key(str(was))] = str(s["name"])
    steps = _retargeted(steps, names)
    told = [
        {
            **s,
            "name": true_name(str(s["name"]), s["does"], books),
            "outcome": true_outcome(_outcome(s, parts) if read else _flat(s["outcome"]), books),
            "finds": _found_out(s),
        }
        for s in steps
    ]

    def by_name(key: str) -> dict[str, tuple[Any, ...]]:
        return {name_key(str(s["name"])): tuple(s[key]) for s in told if s.get(key)}

    return Reading(
        told,
        answers=_answers(parts),
        notes=by_name("notes"),
        finds=by_name("finds"),
        parts=tuple(parts),
        why=" ".join(p.words for p in parts if p.kind == "who"),
        does=by_name("parts"),
        unneeded=tuple(n for n in notes if n not in finds) if read else (),
        read=read,
    )


def _found_out(step: dict[str, Any]) -> list[str]:
    """The separate things a step finds out, with the day and the time it asks where the model
    named fewer: the agent is told to take both at once (`linked_details`)."""
    finds = list(step["finds"])
    things = asked_in(step["does"]).things
    both = given_together(things[0]) if len(things) == 1 else ()
    return finds if len(finds) > 1 else list(both) or finds


def _own_does(step: dict[str, Any], parts: Sequence[Part]) -> str:
    """What a step does, or its part's own words where the model wrote a line to say instead
    ("You will have counselling at our office, thanks, goodbye.")."""
    does = str(step["does"])
    if not step["parts"] or not _IS_A_LINE.search(does):
        return does
    own = _step_for(parts[step["parts"][0]], step["parts"][0])
    return str(own["does"]) if own is not None else does


__all__ = [
    "KINDS",
    "PARTS_SCHEMA",
    "READING_INSTRUCTION",
    "STEP_KINDS",
    "STEP_SCHEMA",
    "Part",
    "Reading",
    "only_if_asked",
    "part_from",
    "parts_of",
    "reading_problems",
    "settled_reading",
    "step_of",
    "told_clause",
]
