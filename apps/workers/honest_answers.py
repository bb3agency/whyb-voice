"""What a script says when a caller asks for something nobody has told the agent.

Every business's callers ask a few things its goal, its facts and its files never say: what it
costs, whether it is free today, how long it takes. Left out of the script, the price of one call
was answered by steering back to a visit three times over (2 Jan 2027). So the writer works those
questions out for this business and this call, and writes for each an answer that is true now: the
agent does not have it, and who will tell them where somebody will; and a second one in other
words, for a person who asks again. The owner is asked each of them once, on the page that already
does so (`workers/likely_questions`), and the honest answer stands until they give the real one
(`agents/one_answer`).

The same reading says what the business has for a person who wants something else, only where its
own facts or files say it plainly: one caller asked for a flat of a business that sold only villas,
and was never told.

No list of trades, products or questions is here. Code keeps an answer only in the call's own
letters, with no question behind it, no figure nobody gave and no promise the agent cannot keep.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from whyb_shared.business_frame import BUSINESS_FRAME
from whyb_shared.call_script import Objection
from whyb_shared.call_words import say
from whyb_shared.languages import find_language
from whyb_shared.spoken_guard import in_own_letters, said_as_read
from whyb_shared.spoken_moves import unbacked_promise
from whyb_shared.spoken_style import prompt_example_line

from apps.api.agents.one_answer import asked_again
from apps.api.agents.script_lint import CapabilityManifest, unknown_figure
from apps.api.agents.turn_checks import content_words, is_question
from apps.api.teach.holding import HOLDING_RULE
from apps.workers.answers_first import only_does_not_know
from apps.workers.owner_facts import as_typed
from apps.workers.script_assist import JsonAnswer, ask_json
from apps.workers.step_writer import everyday, register_note, respect_note, told_only

if TYPE_CHECKING:
    from apps.workers.extraction import TenantModelLeg

GAPS_MAX: Final = 5
GOAL_BUDGET: Final = 2_500
FACTS_BUDGET: Final = 3_000
LINE_MAX: Final = 300
MAX_TOKENS: Final = 1_500
#: The share of one answer's words the other holds for the two to be one answer said twice.
_SAME: Final = 0.8

INSTRUCTION: Final = (
    f"You prepare an AI phone agent of {BUSINESS_FRAME} for what its callers will ask and it "
    "cannot answer. Return JSON. gaps: first each question listed under ONLY WHO WILL TELL THEM, "
    "its words copied, then each under CALLERS ASKED that nothing below answers, its words "
    "copied, then the questions the people on THIS call will surely ask that nothing "
    f"below answers, the one that matters most first, at most {GAPS_MAX} besides those listed and "
    f"none when nothing is missing. {HOLDING_RULE} Leave out what only the caller can know. "
    "asked: the question in plain English. line: what the agent says, in the call language, in "
    "one or two short everyday sentences: that it does not have it, naming what it is and never "
    "only that it does not know, then who will tell them and how, only where the owner's words or "
    "what the agent can do say so; where nothing does, only that it does not have it. again: a "
    "different line for a person who asks the same thing again, as true and as short, in other "
    "words. No line asks anything, offers anything, gives a figure, "
    "a time or a reason nobody gave, or leads back to what the call wants of them. "
    "other: for a person who asks for something this business does not have. has: the words below "
    "that say plainly what it has, copied exactly, everything it has for these callers and not "
    "one part of it; empty when nothing says so plainly. line: says at once that it does not "
    "have that, then what it does have, from those words. again: the same in other words. "
    "Return ONLY JSON."
)


def _object(properties: dict[str, object]) -> dict[str, object]:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


_TEXT: Final[dict[str, object]] = {"type": "string"}
_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_honest_answers",
        "strict": True,
        "schema": _object(
            {
                "gaps": {
                    "type": "array",
                    "items": _object({"asked": _TEXT, "line": _TEXT, "again": _TEXT}),
                },
                "other": _object({"has": _TEXT, "line": _TEXT, "again": _TEXT}),
            }
        ),
    },
}


@dataclass(frozen=True, slots=True)
class HonestAsk:
    """`told_by`: what the owner answered only with who will tell them, as (question, their
    words). `documents`: the business's files between their marks. `can`: what the agent can do."""

    business: str
    language: str
    goal: str
    facts: Sequence[str] = ()
    documents: str = ""
    told_by: Sequence[tuple[str, str]] = ()
    #: What a caller will ask that the draft had no answer to (`workers/answers_first`).
    callers_asked: Sequence[str] = ()
    can: CapabilityManifest | None = None
    allowed: str = ""

    @property
    def known(self) -> str:
        return "\n".join((self.goal, *self.facts, self.documents))

    def request(self) -> str:
        row = find_language(self.language)
        told = "\n".join(f"- {asked} ({said})" for asked, said in self.told_by)
        parts = (
            ("Business", self.business),
            ("Call language", row.english_name if row is not None else self.language),
            ("How it is spoken on these calls", register_note(self.language)),
            ("", respect_note(self.language)),
            ("", prompt_example_line(self.language) or ""),
            ("What the call is for", self.goal.strip()[:GOAL_BUDGET]),
            ("The facts", "\n".join(self.facts)[:FACTS_BUDGET]),
            ("", self.documents),
            ("", self.can.brief_lines() if self.can is not None else ""),
            ("ONLY WHO WILL TELL THEM", told),
            ("CALLERS ASKED", "\n".join(f"- {asked}" for asked in self.callers_asked)),
        )
        return "\n\n".join(
            f"{title}: {body}" if title else body for title, body in parts if body.strip()
        )


def _line(value: Any, ask: HonestAsk) -> str:
    """A line as it may be said, or "": in the call's letters, asking nothing, with no figure
    nobody gave and no promise this agent cannot keep."""
    said = " ".join(said_as_read(value).split())[:LINE_MAX] if isinstance(value, str) else ""
    line = told_only(everyday(said, ask.language, allowed=ask.allowed))
    if not line or is_question(line) or only_does_not_know(line):
        return ""
    if unknown_figure(line, ask.known) is not None:
        return ""
    if not ask.language.casefold().startswith("en") and not in_own_letters(line, ask.language):
        return ""
    if ask.can is not None and unbacked_promise(line, ask.can):
        return ""
    return line


def _two(row: dict[str, Any], ask: HonestAsk) -> tuple[str, str]:
    """The first answer and the one for a person who asks again, "" where it is the first again."""
    line, again = _line(row.get("line"), ask), _line(row.get("again"), ask)
    a, b = content_words(line), content_words(again)
    if a and b and len(a & b) >= _SAME * max(len(a), len(b)):
        again = ""
    return line, again


def answers_from(raw: dict[str, Any], ask: HonestAsk) -> tuple[Objection, ...] | None:
    """The answers that may be said, each followed by its second; None for an answer with no
    list, so the ladder's repair gets its chance."""
    rows = raw.get("gaps")
    if not isinstance(rows, list):
        return None
    out: list[Objection] = []
    seen: list[set[str]] = []

    def add(asked: str, line: str, again: str) -> None:
        out.append(Objection(objection=asked, response=line))
        if again:
            out.append(Objection(objection=asked_again(asked), response=again))

    for row in rows:
        asked = " ".join(str(row.get("asked") or "").split()) if isinstance(row, dict) else ""
        words = content_words(asked)
        if not asked or not asked.isascii() or len(asked) > LINE_MAX - 20 or words in seen:
            continue
        line, again = _two(row, ask)
        if line and len(seen) < GAPS_MAX + len(ask.callers_asked):
            seen.append(words)
            add(asked, line, again)
    other = raw.get("other")
    if isinstance(other, dict) and as_typed(str(other.get("has") or ""), ask.known):
        line, again = _two(other, ask)
        if line:
            add(say("honest_answers.ASKS_FOR_ANOTHER"), line, again)
    return tuple(out)


async def honest_answers(
    ask: HonestAsk, *, tenant_leg: TenantModelLeg | None, quota_exhausted: bool, timeout_s: float
) -> JsonAnswer[tuple[Objection, ...]]:
    return await ask_json(
        ask.request(),
        INSTRUCTION,
        parse=lambda raw: answers_from(raw, ask),
        salvage=lambda raw: answers_from(raw, ask),
        keeps_cut=True,
        json_format=_FORMAT,
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=MAX_TOKENS,
        task="honest_answers",
        timeout_s=timeout_s,
    )


__all__ = [
    "GAPS_MAX",
    "INSTRUCTION",
    "HonestAsk",
    "answers_from",
    "honest_answers",
]
