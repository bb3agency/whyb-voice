"""The separate things one plan sentence asks the person, and a step for each.

A step asks one question. A plan that says "Ask if it is to live in or to invest, when they plan to
buy, and their budget" is three, and written as one step its turns asked all three and the call
went on after whichever was answered (2 Jan 2027). Read from the plan's own English, which every
plan is written in whatever language the call is in, so it holds for every call language. A day and
its time are one thing: the person says both in a breath.
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final

from whyb_shared.call_words import LivePattern, say

from apps.api.agents.linked_details import ASKED_FIRST, GIVEN_RULE, waits_for_one, without_waiting
from apps.api.agents.turn_checks import content_words

#: An asking verb ("ask", "find out"), with who is asked.
_ASKS: Final = LivePattern(
    lambda: rf"\b(?:{say('asked_things._ASKS')})\b\s*(?:(?:{say('asked_things._WHO')})\b\s*)?",
    re.IGNORECASE,
)
#: How one more thing asked begins ("when they ...", "their ...").
_LEAD: Final = LivePattern(lambda: rf"(?:{say('asked_things._LEAD')})\b", re.IGNORECASE)
_DAY_OR_TIME: Final = LivePattern(
    lambda: rf"\b(?:{say('asked_things._DAY_OR_TIME')})\b", re.IGNORECASE
)
#: What a name drops from the front of a thing asked ("if it is", "their").
_NAME_HEAD: Final = LivePattern(
    lambda: rf"^(?:{say('asked_things._NAME_HEAD')})\b\s*", re.IGNORECASE
)
#: Two choices by themselves, which a list of things to ask gives without "whether".
_CHOICE: Final = LivePattern(lambda: say("asked_things._CHOICE"), re.IGNORECASE)
_SENTENCE: Final = re.compile(r"(?<=[.!?])\s+")
_JOIN: Final = re.compile(r"\s*[,;]\s*(?:and\s+(?:also\s+)?)?|\s+and\s+(?:also\s+)?", re.IGNORECASE)
#: The most words of a thing asked that stand as its step's name, and what a cut name never ends
#: on ("Whether the unit is a").
_NAME_WORDS: Final = 8
_NAME_TAIL: Final = LivePattern(lambda: say("campaign_script_ask._NAME_TAIL"), re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class Asked:
    """A plan sentence's things asked, with the words before the first and after the last."""

    before: str
    things: tuple[str, ...]
    after: str


def asks_day_or_time(thing: str) -> bool:
    return _DAY_OR_TIME.search(thing) is not None


def given_together(thing: str) -> tuple[str, ...]:
    """The day and the time of a `thing` that asks both, which people say in one breath."""
    parts = [p for p in re.split(r"\s+and\s+", thing) if asks_day_or_time(p)]
    return tuple(parts) if len(parts) > 1 else ()


def _both_time(one: str, other: str) -> bool:
    return asks_day_or_time(one) and asks_day_or_time(other)


def _things(said: str) -> list[str]:
    out: list[str] = []
    chosen = {c.strip() for c in said.split(",")[1:] if _CHOICE.search(c.strip()) is not None}
    for piece in _JOIN.split(said.strip(" .?!")):
        part = _ASKS.sub("", piece, count=1).strip() if _ASKS.match(piece) else piece.strip()
        if not part:
            continue
        opens = _LEAD.match(part) is not None or _ASKS.match(piece) is not None or part in chosen
        if out and (not opens or _both_time(out[-1], part)):
            out[-1] = f"{out[-1]} and {part}"
        else:
            out.append(part)
    return out


def asked_in(does: str) -> Asked:
    """What `does` asks. A sentence that only asks for an act ("ask them to open the app") asks no
    question, and what follows the asking stays with it. One that waits for what was just asked
    ("only after they give a day, ask the time") asks more of the same thing, which people give
    in one breath, so the two are one (`linked_details`)."""
    # Our own rules in a step are no question, where a script's words are read as a plan.
    plain = does.replace(GIVEN_RULE, "").replace(ASKED_FIRST, "")
    sentences = _SENTENCE.split(" ".join(plain.split()))
    before: list[str] = []
    after: list[str] = []
    things: list[str] = []
    for sentence in sentences:
        waits = waits_for_one(sentence, things)
        if waits:
            sentence = without_waiting(sentence, things)
        found = _ASKS.search(sentence)
        rest = sentence[found.end() :] if found is not None else ""
        if found is None or re.match(r"to\b", rest, re.IGNORECASE):
            (after if things else before).append(sentence)
            continue
        head = sentence[: found.start()].strip(" ,")
        lead = re.sub(r"(?:,?\s*\b(?:and|then))+$", "", head, flags=re.IGNORECASE).strip(" ,")
        if lead:
            before.append(f"{lead}.")
        more = _things(rest)
        if things and more and (waits or _both_time(things[-1], more[0])):
            things[-1] = f"{things[-1]} and {more.pop(0)}"
        things += more
    return Asked(" ".join(before), tuple(things), " ".join(after))


def thing_name(thing: str) -> str:
    """A thing asked as its step's name: "when they plan to buy" is "When they plan to buy"."""
    said = _NAME_HEAD.sub("", thing).strip()
    words = (said or thing).split()
    name = " ".join(words[:_NAME_WORDS])
    if len(words) > _NAME_WORDS:
        name = _NAME_TAIL.sub("", name).strip() or name
    return name[:1].upper() + name[1:]


def said_outcome(thing: str) -> str:
    """What is true once `thing` was asked and answered."""
    return f"They have said {re.sub(r'^if ', 'whether ', thing, flags=re.IGNORECASE)}."


#: Letters two forms of one word share ("invest", "investment").
_STEM: Final = 5


def _stems(text: str) -> set[str]:
    return {w[:_STEM] for w in content_words(text)}


def _shared_out(notes: Sequence[Any], things: Sequence[str]) -> list[list[Any]]:
    """Each of a step's details to note (its label, or (number, label)) with the thing asked that
    finds it out, by the words they share; one of each left over belong together. What cannot be
    told apart so goes with none."""
    out: list[list[Any]] = [[] for _ in things]
    left = []
    for note in notes:
        label = note[1] if isinstance(note, tuple) else note
        best = max(range(len(things)), key=lambda n: len(_stems(label) & _stems(things[n])))
        if _stems(label) & _stems(things[best]):
            out[best].append(note)
        else:
            left.append(note)
    empty = [n for n, found in enumerate(out) if not found]
    if len(left) == 1 and len(empty) == 1:
        out[empty[0]].append(left[0])
    return out


def one_question_steps(steps: Sequence[Mapping[str, Any]], *, room: int) -> list[Mapping[str, Any]]:
    """`steps` (an outline's) with each that asks several things cut into a step for each, in
    their order, while the plan has room for them (`room`, all its steps). What stood before the
    asking goes with the first and what followed it, its ways out with it, with the last."""
    out: list[Mapping[str, Any]] = []
    left = room - len(steps)
    for step in steps:
        asked = asked_in(str(step.get("does") or ""))
        more = len(asked.things) - 1
        if more < 1 or more > left:
            out.append(step)
            continue
        left -= more
        notes = _shared_out(step.get("notes") or [], asked.things)
        finds = _shared_out(step.get("finds") or [], asked.things)
        for n, thing in enumerate(asked.things):
            last = n == more
            said = (asked.before if n == 0 else "", f"Ask {thing}.", asked.after if last else "")
            out.append(
                {
                    **step,
                    "name": thing_name(thing),
                    "does": " ".join(part for part in said if part),
                    "outcome": said_outcome(thing),
                    "ways_out": step.get("ways_out") or [] if last else [],
                    "parts": step.get("parts") or [],
                    "tasks": step.get("tasks") or [] if n == 0 else [],
                    "notes": notes[n],
                    "finds": finds[n],
                    "cut_from": step.get("name"),
                }
            )
    return out


__all__ = [
    "Asked",
    "asked_in",
    "asks_day_or_time",
    "given_together",
    "one_question_steps",
    "said_outcome",
    "thing_name",
]
