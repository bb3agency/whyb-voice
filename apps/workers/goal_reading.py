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

from whyb_shared.call_words import LivePattern, extend, say

from apps.api.agents.asked_things import (
    asked_in,
    one_question_steps,
    said_outcome,
    thing_name,
)
from apps.api.agents.owner_plan import name_key
from apps.api.agents.owner_words import sentences
from apps.api.agents.talk_checks import true_name, true_outcome
from apps.workers.campaign_script_ask import step_name
from apps.workers.owner_facts import as_typed, typed_words

#: What a part of a goal can be. `who`: whom it calls and why; `ask`: what the agent finds out;
#: `tell`: what it says to everyone; `do`: what the person is invited or helped to do; `answer`:
#: said only if they ask or object; `after`: what the business does once the call ends; `rule`:
#: how the agent behaves throughout.
KINDS: Final = ("who", "ask", "tell", "do", "answer", "after", "rule")
#: The kinds that are steps of the call.
_STEPS: Final = frozenset({"ask", "tell", "do"})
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
    "ask or object; after, what the business does once the call ends; rule, how the agent must "
    "behave. plain: the part in a few plain English words. Under answers give each answer part "
    "its number, asked, the question it answers in plain English, and say, the words to answer "
    "with, copied from it. Each step names under parts the parts it does. Every ask, tell and do "
    "part has its step, in the goal's order; an answer part is never a step. A step asks one "
    "question, a day with its time counting as one, and its `does` says only what its parts say: "
    "no offer, choice, suggestion or question of your own. Under notes put the numbers of the "
    "details to note that the step's question finds out; one that no part needs is in no step. "
    "finds: each separate thing the step's question finds out, in a few plain English words, the "
    "day and the time being two; none where it asks nothing. Two things people give in one "
    "breath are one step, and no step waits for one of them before it asks the other."
)

PARTS_SCHEMA: Final[dict[str, object]] = {
    "parts": {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "words": {"type": "string"},
                "kind": {"type": "string", "enum": list(KINDS)},
                "plain": {"type": "string"},
            },
            "required": ["words", "kind", "plain"],
            "additionalProperties": False,
        },
    },
    "answers": {
        "type": "array",
        "items": {
            "type": "object",
            "properties": {
                "part": {"type": "integer"},
                "asked": {"type": "string"},
                "say": {"type": "string"},
            },
            "required": ["part", "asked", "say"],
            "additionalProperties": False,
        },
    },
}
#: What each step adds to an outline's own step.
STEP_SCHEMA: Final[dict[str, object]] = {
    "parts": {"type": "array", "items": {"type": "integer"}},
    "notes": {"type": "array", "items": {"type": "integer"}},
    "finds": {"type": "array", "items": {"type": "string"}},
}

#: "If they ask the price": a part said only then, whatever kind it was given.
_ONLY_IF_ASKED: Final = LivePattern(
    lambda: extend(say("goal_reading._ONLY_IF_ASKED.english"), "goal_reading._ONLY_IF_ASKED"),
    re.IGNORECASE,
)


def only_if_asked(words: str) -> bool:
    return _ONLY_IF_ASKED.search(words) is not None


@dataclass(frozen=True, slots=True)
class Part:
    words: str
    kind: str
    plain: str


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
    unneeded: tuple[str, ...] = ()
    read: bool = False


def _rows(raw: dict[str, Any], key: str) -> list[dict[str, Any]]:
    rows = raw.get(key)
    return [row for row in rows if isinstance(row, dict)] if isinstance(rows, list) else []


def _numbers(step: dict[str, Any], key: str, most: int) -> list[int]:
    given = step.get(key)
    return [
        n
        for n in (given if isinstance(given, list) else [])
        if isinstance(n, int) and not isinstance(n, bool) and 1 <= n <= most
    ]


def parts_of(raw: dict[str, Any], goal: str) -> list[Part]:
    """The answer's parts, by their place. One whose words are not the goal's keeps its place with
    the kind `who`, which is no step: what the owner did not write is never one."""
    out = []
    for row in _rows(raw, "parts"):
        words = as_typed(str(row.get("words") or ""), goal)
        kind = str(row.get("kind") or "")
        if words is None or kind not in KINDS:
            out.append(Part("", "who", ""))
            continue
        plain = " ".join(str(row.get("plain") or "").split()).strip(" .")
        out.append(Part(words, "answer" if only_if_asked(words) else kind, plain))
    return out


def _unread(parts: Sequence[Part], goal: str) -> list[str]:
    """The goal's sentences its parts leave out."""
    held = {word for part in parts for word in typed_words(part.words)}
    out = []
    for sentence in sentences(goal):
        said = typed_words(sentence)
        if said and sum(word in held for word in said) < _READ_SHARE * len(said):
            out.append(sentence)
    return out


def reading_problems(raw: dict[str, Any], goal: str) -> list[str]:
    """What the sorting gets wrong, as the repair is told it; nothing for an answer that sorted
    no parts, which is an older outline's."""
    parts = parts_of(raw, goal)
    if not parts:
        return []
    problems = [
        f'parts.{n}: "{row.get("words")}" is not in what the call is for; copy its words exactly'
        for n, (row, part) in enumerate(zip(_rows(raw, "parts"), parts, strict=True), 1)
        if not part.words
    ]
    problems += [
        f'parts: nothing reads "{said[:120]}"; add its parts' for said in _unread(parts, goal)
    ]
    given = {row.get("part"): row for row in _rows(raw, "answers")}
    problems += [
        f"answers: part {n} needs its question under asked and, under say, the words to answer "
        'with, copied from it without the "if they ask"'
        for n, part in enumerate(parts, 1)
        if part.kind == "answer"
        and as_typed(str(given.get(n, {}).get("say") or ""), part.words) is None
    ]
    steps = _rows(raw, "steps")
    done: set[int] = set()
    for index, step in enumerate(steps):
        mine = _numbers(step, "parts", len(parts))
        done.update(mine)
        if mine and all(parts[n - 1].kind == "answer" for n in mine):
            problems.append(
                f"steps.{index}: is only what to say if they ask; take the step out and leave it "
                "under answers"
            )
        if len(asked_in(str(step.get("does") or "")).things) > 1:
            problems.append(f"steps.{index}: asks several things; give each its own step")
    problems += [
        f'parts.{n}: "{part.words[:120]}" has no step; add one in its place'
        for n, part in enumerate(parts, 1)
        if part.kind in _STEPS and n not in done
    ]
    return problems


def _step_for(part: Part, number: int) -> dict[str, Any] | None:
    """A step for a part no step does, from its own plain words; None where it has none in
    English."""
    plain = part.plain
    if not plain or not plain.isascii():
        return None
    thing = asked_in(f"Ask {plain}.").things
    said = " and ".join(thing) if thing else plain[:1].lower() + plain[1:]
    does = {
        "ask": f"Ask {said}.",
        "tell": f"Tell them {plain[:1].lower() + plain[1:]}.",
    }.get(part.kind, f"{plain[:1].upper() + plain[1:]}.")
    return {
        "name": thing_name(said),
        "does": does,
        "outcome": said_outcome(said) if part.kind == "ask" else "They have answered.",
        "ways_out": [],
        "parts": [number],
        "notes": [],
        "tasks": [],
    }


def _with_every_part(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    """`steps` with one for each ask, tell or do part that has none, after the step of the part
    before it."""
    out = list(steps)
    for number, part in enumerate(parts, 1):
        if part.kind not in _STEPS or any(number in s["parts"] for s in out):
            continue
        step = _step_for(part, number)
        if step is None:
            continue
        at = max(
            (i + 1 for i, s in enumerate(out) if s["parts"] and min(s["parts"]) < number), default=0
        )
        out.insert(at, step)
    return out


_CLOSE: Final = {
    "name": "Close",
    "does": "Thank them and say goodbye.",
    "outcome": "They have been thanked.",
    "ways_out": [],
    "parts": [],
    "notes": [],
    "tasks": [],
}


def _closed(steps: list[dict[str, Any]], parts: Sequence[Part]) -> list[dict[str, Any]]:
    """`steps` ending on a step that only closes the call, and says there what the business does
    next where the goal says it."""
    after = [p.plain for p in parts if p.kind == "after" and p.plain and p.plain.isascii()]
    last = steps[-1] if steps else None
    if last is None or any(parts[n - 1].kind in _STEPS for n in last["parts"]):
        last = dict(_CLOSE)
        steps = [*steps, last]
    said = " ".join(str(last["does"]).split())
    missing = [a for a in after if not set(typed_words(a)) <= set(typed_words(said))]
    if after and len(missing) == len(after):
        last = {**last, "does": f"Say {'; '.join(after)}. {said}"}
    return [*steps[:-1], last]


#: The most things one step's question can find out.
_FINDS_MAX: Final = 4


def _finds(step: dict[str, Any]) -> list[str]:
    given = step.get("finds")
    said = [" ".join(f.split()).strip(" .") for f in given or [] if isinstance(f, str)]
    return list(dict.fromkeys(f for f in said if f and f.isascii()))[:_FINDS_MAX]


def _plain_name(name: str) -> str:
    """A step's name in words an owner reads: an id a model wrote ("assess_needs") is its words."""
    spaced = re.sub(r"(?<=[a-z])(?=[A-Z])|[_\-]+", " ", name) if " " not in name.strip() else name
    said = " ".join(spaced.split())
    return said[:1].upper() + said[1:]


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


def _answers(raw: dict[str, Any], parts: Sequence[Part]) -> tuple[tuple[str, str], ...]:
    given = {row.get("part"): row for row in _rows(raw, "answers")}
    out = []
    for number, part in enumerate(parts, 1):
        if part.kind != "answer":
            continue
        row = given.get(number, {})
        asked = " ".join(str(row.get("asked") or part.plain).split())
        said = as_typed(str(row.get("say") or ""), part.words) or part.words
        if asked and said:
            out.append((asked, said))
    return tuple(out)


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
    the owner has the calls note, as the request numbered them. `books`: whether the agent has an
    action that books, None where that is not known. `keeps_steps`: the steps are not only the
    goal's (the script's own, or a shape code lays), so one that is no part of it stays."""
    parts = parts_of(raw, goal)
    steps = [
        {
            **step,
            "name": step_name(_plain_name(str(step.get("name") or ""))),
            "parts": _numbers(step, "parts", len(parts)),
            "notes": [(n, notes[n - 1]) for n in _numbers(step, "notes", len(notes))],
            "finds": _finds(step),
        }
        for step in _rows(raw, "steps")
    ]
    read = bool(parts) and bool(steps)
    if read:
        kinds = [p.kind for p in parts]
        laid_out = sum(kind in _STEPS for kind in kinds) >= _LAID_OUT and not keeps_steps
        last = len(steps) - 1
        steps = [
            s
            for i, s in enumerate(steps)
            if not (s["parts"] and all(kinds[n - 1] == "answer" for n in s["parts"]))
            and (i == last or not laid_out or any(kinds[n - 1] in _STEPS for n in s["parts"]))
        ]
        steps = _closed(_with_every_part(steps, parts), parts)
    finds = {label for s in steps for _n, label in s["notes"]}
    steps = [dict(s) for s in one_question_steps(steps, room=room)]
    names = {
        name_key(str(s.get("name") or "")): step_name(_plain_name(str(s.get("name") or "")))
        for s in _rows(raw, "steps")
    }
    for s in reversed(steps):
        if s.get("cut_from"):
            names[name_key(str(s["cut_from"]))] = str(s["name"])
    steps = _retargeted(steps, names)
    by_name = {
        name_key(step_name(str(s["name"]))): tuple(label for _n, label in s["notes"])
        for s in steps
        if s["notes"]
    }
    told = [
        {
            **s,
            "name": true_name(str(s["name"]), str(s.get("does") or ""), books),
            "outcome": true_outcome(str(s.get("outcome") or ""), books),
        }
        for s in steps
    ]
    by_name |= {
        name_key(str(now["name"])): by_name[name_key(str(was["name"]))]
        for was, now in zip(steps, told, strict=True)
        if name_key(str(was["name"])) in by_name
    }
    return Reading(
        told,
        answers=_answers(raw, parts),
        notes=by_name,
        finds={name_key(str(s["name"])): tuple(s["finds"]) for s in told if s.get("finds")},
        unneeded=tuple(n for n in notes if n not in finds) if read else (),
        read=read,
    )


__all__ = [
    "PARTS_SCHEMA",
    "READING_INSTRUCTION",
    "STEP_SCHEMA",
    "Part",
    "Reading",
    "only_if_asked",
    "parts_of",
    "reading_problems",
    "settled_reading",
]
