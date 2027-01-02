"""The facts an owner typed about a campaign or line, as quick facts they can see and change.

An owner types what a caller will ask about into the box that says what the calls are for, or into
their note to Pip ("each home is 1,850 square feet"). That text is what Pip writes from; no call
ever hears it (`agents/service.campaign_agent_row` composes the script alone), so a fact left in
it is one the agent cannot answer with. One small request finds them and words a caller's
question for each. The answer is the owner's own text: code takes it from where it stands in their
words (`as_typed`), so a figure, a unit or a name can be neither changed nor added, in any
language they typed.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Sequence
from typing import TYPE_CHECKING, Any, Final

from whyb_shared.business_frame import BUSINESS_FRAME
from whyb_shared.call_script import MAX_SCRIPT_FAQS, CallScript, FaqEntry
from whyb_shared.call_words import LivePattern, say

from apps.api.agents.script_lint import unknown_figure
from apps.workers.script_assist import JsonAnswer, ask_json

if TYPE_CHECKING:
    from apps.workers.extraction import TenantModelLeg

#: The owner's words one request carries, in characters.
WORDS_BUDGET: Final = 6_000
#: The most facts taken from one reading.
FACTS_MAX: Final = 20
ANSWER_MAX: Final = 400
QUESTION_MAX: Final = 200

FACTS_INSTRUCTION: Final = (
    "You find the facts in what the owner of a business typed about the calls of an AI phone "
    f"agent for {BUSINESS_FRAME}, in any language. Return JSON: facts, one per thing a caller "
    "could ask about that the owner's words answer. question: what a caller might ask, short, in "
    "plain English. answer: copied from the owner's text character for character, one unbroken "
    "piece of it that says the whole fact, with each figure, name and unit as typed; never "
    "reworded, translated, joined from two places or added to. Leave out what the agent is to do, "
    "ask, say or never say; whom it calls and why; times given only as examples to offer; and "
    "anything the known facts already say. Where there is no such fact, facts is an empty list. "
    "Return ONLY JSON."
)
_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_owner_facts",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "facts": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "question": {"type": "string"},
                            "answer": {"type": "string"},
                        },
                        "required": ["question", "answer"],
                        "additionalProperties": False,
                    },
                }
            },
            "required": ["facts"],
            "additionalProperties": False,
        },
    },
}

#: A piece of the owner's text that tells the agent what to do: by the verb it opens with in
#: English, by the one it ends on in the call languages.
_TELLS_THE_AGENT: Final = LivePattern(
    lambda: (
        rf"^\W*(?:{say('owner_facts._TELLS_THE_AGENT.english')})\b"
        rf"|(?:{say('owner_facts._TELLS_THE_AGENT')})\W*$"
    ),
    re.IGNORECASE,
)
#: The zero-width joiners some Indian words are written with.
_JOINERS: Final = frozenset("\u200c\u200d")
#: What closes or opens a piece of text and is no part of the fact in it.
_EDGE: Final = " \t\n.,;:!?\"'()[]{}\N{DEVANAGARI DANDA}\N{EN DASH}\N{EM DASH}-*\N{BULLET}"


def _words(text: str) -> list[tuple[str, int, int]]:
    """Each word of `text`, folded, with where it stands: letters, figures and the marks Indian
    vowels are written with, which a regular expression's word leaves out."""
    found: list[tuple[str, int, int]] = []
    start: int | None = None
    for at, char in enumerate(f"{text} "):
        if unicodedata.category(char)[0] in "LMN" or char in _JOINERS:
            start = at if start is None else start
        elif start is not None:
            found.append((text[start:at].casefold(), start, at))
            start = None
    return found


def typed_words(text: str) -> list[str]:
    """Each word of `text`, folded, in its order."""
    return [word for word, _start, _end in _words(text)]


def _plain(text: str) -> str:
    return " ".join(typed_words(text))


def as_typed(answer: str, owner_text: str) -> str | None:
    """The piece of `owner_text` that `answer` copies, as the owner typed it with the signs joined
    to it ("₹", "%"), or None where it copies none: every word and figure must be there, in order
    and side by side."""
    wanted = [word for word, _start, _end in _words(answer)]
    typed = _words(owner_text)
    size = len(wanted)
    at = next(
        (
            n
            for n in range(len(typed) - size + 1)
            if [word for word, _start, _end in typed[n : n + size]] == wanted
        ),
        None,
    )
    if not size or at is None:
        return None
    start, end = typed[at][1], typed[at + size - 1][2]
    while start and not owner_text[start - 1].isspace():
        start -= 1
    while end < len(owner_text) and not owner_text[end].isspace():
        end += 1
    return " ".join(owner_text[start:end].split()).strip(_EDGE)


def taken_facts(
    raw: dict[str, Any], owner_text: str, *, known: Iterable[str] = ()
) -> tuple[FaqEntry, ...]:
    """The answer's facts that are the owner's own words, each once: none the business's facts or
    the script's quick facts (`known`) already say, none that tells the agent what to do, and no
    question with a figure the owner did not type."""
    held = [_plain(text) for text in known]
    out: list[FaqEntry] = []
    rows = raw.get("facts")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        question = " ".join(str(row.get("question") or "").split())[:QUESTION_MAX]
        answer = as_typed(str(row.get("answer") or ""), owner_text)
        if not question or not answer or len(answer) > ANSWER_MAX:
            continue
        if _TELLS_THE_AGENT.search(answer) or unknown_figure(question, owner_text):
            continue
        said = f" {_plain(answer)} "
        if any(said in f" {text} " for text in held):
            continue
        held.append(said.strip())
        out.append(FaqEntry(question=question, answer=answer))
    return tuple(out[:FACTS_MAX])


def facts_request(owner_text: str, known: Sequence[str]) -> str:
    lines = [f"What the owner typed:\n{owner_text[:WORDS_BUDGET]}"]
    if known:
        lines.append("Known facts:\n" + "\n".join(f"- {fact}" for fact in known))
    return "\n\n".join(lines)


async def find_facts(
    owner_text: str,
    *,
    known: Sequence[str],
    tenant_leg: TenantModelLeg | None,
    quota_exhausted: bool,
    timeout_s: float,
) -> JsonAnswer[tuple[FaqEntry, ...]]:
    """The facts in the owner's words, in one small request, or the ladder's refusal."""
    return await ask_json(
        facts_request(owner_text, known),
        FACTS_INSTRUCTION,
        parse=lambda raw: taken_facts(raw, owner_text, known=known),
        json_format=_FORMAT,
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=1_500,
        task="owner_facts",
        timeout_s=timeout_s,
    )


def with_owner_facts(script: CallScript, facts: Sequence[FaqEntry]) -> CallScript:
    """`script` with `facts` after the quick facts it has, which stay as the owner left them."""
    room = MAX_SCRIPT_FAQS - len(script.faqs)
    if not facts or room <= 0:
        return script
    return script.model_copy(update={"faqs": [*script.faqs, *facts[:room]]})


__all__ = [
    "FACTS_INSTRUCTION",
    "as_typed",
    "facts_request",
    "find_facts",
    "taken_facts",
    "typed_words",
    "with_owner_facts",
]
