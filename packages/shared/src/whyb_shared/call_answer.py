"""What one person answered a campaign, read in the after-call request (D-1413).

The campaign's people are sorted by this one answer: interested, undecided, not interested, or
not clear. It rides the extraction request every call already makes (`extraction.
build_extraction_prompt`), so it costs its own few tokens and never a second request.

The evidence is asked for before the verdict, and it is line numbers, which code can check: a
verdict whose lines do not exist, or are the agent's, is no verdict (`read_answer`), and neither
is one the rest of the same reading contradicts (`consistent_answer`). Both become "unclear",
which claims nothing. No confidence is asked for: a model's own number is not evidence.

What each group means is written from the campaign's goal and never from a list of words, and the
reasons offered are the ones this campaign's own calls have given so far.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Final, Literal, get_args

from pydantic import BaseModel, Field

#: The groups a call's answer can fall in. A person nobody reached has no call to read.
AnswerGroup = Literal["interested", "undecided", "not_interested", "unclear"]
ANSWER_GROUPS: Final[tuple[AnswerGroup, ...]] = get_args(AnswerGroup)
#: The groups whose reasons are the campaign's own list; an unclear call has none.
REASONED_GROUPS: Final[tuple[AnswerGroup, ...]] = ("interested", "undecided", "not_interested")

WhoAnswered = Literal["the_person", "someone_else", "not_known"]
WHO_ANSWERED: Final[tuple[WhoAnswered, ...]] = get_args(WhoAnswered)

#: Why a call is unclear, where code decided it: the words are data (`campaigns/people_words.json`).
UnclearBecause = Literal["someone_else", "no_line", "disagrees"]

#: The key the answer stands under: one no business names a detail of its own by.
ANSWER_KEY: Final = "campaign_answer"

WHY_MAX: Final = 120
REASON_NAME_MAX: Final = 40
#: The most lines one side may rest on: more is the whole call copied out.
LINES_MAX: Final = 12


@dataclass(frozen=True, slots=True)
class AnswerBrief:
    """What the request is told of the campaign: what the call was for, what it should end with,
    and the reasons its calls have given, by group, as key and name."""

    purpose: str = ""
    goal: str = ""
    reasons: Mapping[AnswerGroup, Mapping[str, str]] = field(default_factory=dict)


class CallAnswer(BaseModel):
    model_config = {"extra": "forbid"}

    group: AnswerGroup
    #: The caller's lines, by the number the prompt gave them.
    lines: list[int] = Field(default_factory=list)
    #: One short sentence in English: why they are in this group.
    why: str = ""
    #: A reason the campaign already has, or the name of a new one; never both.
    reason_key: str | None = None
    reason_name: str | None = None
    #: The day they gave for talking again or deciding, `YYYY-MM-DD`.
    again_on: str | None = None
    #: Set when code made the call unclear.
    because: UnclearBecause | None = None


def _one_line(value: str) -> str:
    return " ".join(value.split()).replace('"', "\N{RIGHT DOUBLE QUOTATION MARK}")


def _keys(brief: AnswerBrief) -> list[str]:
    return list(dict.fromkeys(key for known in brief.reasons.values() for key in known))


def answer_section(brief: AnswerBrief | None) -> str:
    """The `campaign_answer` key of the request; empty for a call of no campaign."""
    if brief is None:
        return ""
    about = [
        f'The business rang them about: "{_one_line(brief.purpose)}".' if brief.purpose else "",
        f'A good call ends with: "{_one_line(brief.goal)}".' if brief.goal else "",
    ]
    offer = " ".join(filter(None, about)) or "The offer is what the agent said it rang about."
    known = [
        f"      {group}: " + "; ".join(f"{key} = {_one_line(name)}" for key, name in names.items())
        for group, names in brief.reasons.items()
        if names
    ]
    listed = "\n".join(known) if known else "      none yet"
    return (
        '- "campaign_answer": what this person answered the business, an object. '
        f"{offer}\n"
        "  Find the evidence first and decide last, in this order:\n"
        '    "who": the_person when the one speaking is who the call was for, someone_else when a\n'
        "      relative, a colleague or a wrong number answered, not_known when it cannot be told.\n"
        '    "lines_for": the [number]s of the CALLER\'s lines that accept the offer or ask for\n'
        "      its next step, [] when none does.\n"
        '    "lines_against": the [number]s of the CALLER\'s lines that refuse it, put it off, doubt\n'
        "      it or set a condition, [] when none does.\n"
        '    "group": where they stood at the END of the call, one of:\n'
        "      interested      they heard the offer and accepted it, or asked for its next step;\n"
        "      undecided       they heard the offer and left it open: they will think about it, must\n"
        "                      ask somebody, have a doubt or a condition, it is not the time, or\n"
        "                      they asked to be called later and said nothing more of it;\n"
        "      not_interested  they heard the offer and refused it, however politely;\n"
        "      unclear         somebody else answered, the offer was never put to them, their words\n"
        "                      could not be made out, the call ended before they answered it, or\n"
        "                      their answers pull both ways and the last one does not settle it.\n"
        "      A short yes counts only as the answer to the question just before it: to a greeting,\n"
        "      to whether they can hear or can talk, or while listening, it accepts nothing. A\n"
        "      polite word with no step to it is not interest. When two groups both fit, unclear.\n"
        '    "why": at most 12 English words on what they said that puts them there, such as what\n'
        "      they want to ask, whom they must ask or what stops them; never a name, a number or\n"
        "      an address.\n"
        '    "known_reason": the key of the reason below that says the same, from the same group,\n'
        "      else null:\n"
        f"{listed}\n"
        '    "new_reason": only when none of those fits, the reason as a heading of 1 to 4 plain\n'
        "      English words that would fit other people too, without a name or a number; else\n"
        "      null. Null for unclear.\n"
        '    "again_on": the day they gave for deciding or for talking again, as YYYY-MM-DD worked\n'
        "      out from the call's date, null when they gave none.\n"
    )


def answer_property(brief: AnswerBrief) -> dict[str, Any]:
    """The `campaign_answer` object of the strict schema. Its order is the order it is written in,
    so the lines come before the group that rests on them."""
    lines = {"type": "array", "items": {"type": "integer"}}
    words = {"type": ["string", "null"]}
    properties: dict[str, Any] = {
        "who": {"type": "string", "enum": list(WHO_ANSWERED)},
        "lines_for": lines,
        "lines_against": lines,
        "group": {"type": "string", "enum": list(ANSWER_GROUPS)},
        "why": {"type": "string"},
        "known_reason": {"type": ["string", "null"], "enum": [*_keys(brief), None]},
        "new_reason": words,
        "again_on": words,
    }
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


def with_answer(schema: dict[str, Any], brief: AnswerBrief | None) -> dict[str, Any]:
    """A strict response schema that also holds the `campaign_answer`, last, so the goal and the
    outcome are judged before it."""
    if brief is None:
        return schema
    properties = {**schema["properties"], ANSWER_KEY: answer_property(brief)}
    return {**schema, "properties": properties, "required": list(properties)}


def _unclear(because: UnclearBecause, why: str = "") -> CallAnswer:
    return CallAnswer(group="unclear", because=because, why=why)


def _word[T: str](raw: object, known: Collection[T]) -> T | None:
    said = raw.strip().lower() if isinstance(raw, str) else ""
    return next((word for word in known if word == said), None)


def read_answer(
    raw: object,
    brief: AnswerBrief,
    *,
    speakers: Mapping[int, str],
    called_at: datetime | None = None,
) -> CallAnswer | None:
    """The model's `campaign_answer`, held to what code can check. None when it gave none at all, which is
    a call read without the question and not an unclear one.

    `speakers` is who said each numbered line (`extraction.line_speakers`). Every line cited must
    be there and be the caller's: one that is not means the verdict was written and then given
    lines, so none of it stands."""
    # Imported here: `extraction` builds its request from this module.
    from whyb_shared.extraction import callback_day, cited_line

    group = _word(raw.get("group"), ANSWER_GROUPS) if isinstance(raw, dict) else None
    if not isinstance(raw, dict) or group is None:
        return None
    why = _sentence(raw.get("why"))
    if _word(raw.get("who"), WHO_ANSWERED) == "someone_else":
        return _unclear("someone_else", why)
    if group == "unclear":
        return CallAnswer(group=group, why=why)
    sides: list[list[int]] = []
    for side in ("lines_for", "lines_against"):
        cited = raw.get(side)
        named = [cited_line(n) for n in (cited if isinstance(cited, list) else [])][:LINES_MAX]
        if any(n is None or speakers.get(n) != "caller" for n in named):
            return _unclear("no_line", why)
        sides.append([n for n in named if n is not None])
    accepts, holds_back = sides
    needed = {
        "interested": accepts,
        "not_interested": holds_back,
        "undecided": accepts + holds_back,
    }[group]
    if not needed:
        return _unclear("no_line", why)
    key = raw.get("known_reason")
    known = isinstance(key, str) and key in brief.reasons.get(group, {})
    name = None if known else _name(raw.get("new_reason"))
    return CallAnswer(
        group=group,
        lines=sorted(set(needed)),
        why=why,
        reason_key=key if known else None,
        reason_name=name,
        again_on=callback_day(raw.get("again_on"), called_at=called_at),
    )


def _sentence(raw: object) -> str:
    return " ".join(raw.split())[:WHY_MAX].strip() if isinstance(raw, str) else ""


def _name(raw: object) -> str | None:
    said = " ".join(raw.split()) if isinstance(raw, str) else ""
    return said if said and len(said) <= REASON_NAME_MAX else None


def consistent_answer(
    answer: CallAnswer | None,
    *,
    goal_reached: str | None,
    refused: bool,
    plainly_refused: bool,
    callback_requested: bool,
) -> CallAnswer | None:
    """The answer, made unclear where the rest of the same reading says otherwise: the two halves
    cannot both be right, and nothing in them says which is.

    `refused` is any refusal (`extraction.said_no`); `plainly_refused` is one with nothing behind
    it but not wanting it. A price or a doubt given as the reason still leaves the thing open, so
    it does not contradict undecided. Nor does a goal not reached contradict interest: somebody who
    asks for the next step has not taken it yet."""
    if answer is None or answer.group == "unclear":
        return answer
    disagrees = {
        "interested": refused,
        "undecided": plainly_refused or goal_reached == "yes",
        "not_interested": goal_reached == "yes" or callback_requested,
    }[answer.group]
    return _unclear("disagrees", answer.why) if disagrees else answer


def lines_of(answer: CallAnswer, line_turns: Sequence[Any]) -> list[int]:
    """The turns behind the cited lines, by their `idx`: what a screen quotes and plays."""
    found = (line_turns[n - 1].idx for n in answer.lines if 0 < n <= len(line_turns))
    return list(dict.fromkeys(found))


__all__ = [
    "ANSWER_GROUPS",
    "ANSWER_KEY",
    "REASONED_GROUPS",
    "REASON_NAME_MAX",
    "WHO_ANSWERED",
    "WHY_MAX",
    "AnswerBrief",
    "AnswerGroup",
    "CallAnswer",
    "UnclearBecause",
    "answer_property",
    "answer_section",
    "consistent_answer",
    "lines_of",
    "read_answer",
    "with_answer",
]
