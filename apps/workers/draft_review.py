"""One reading of a whole draft by ear, before its owner sees it.

No list of words finishes everyday speech: a Telugu draft of 2 Jan 2027 passed every check and still
said in book words what people say on the phone in six others. So the lines are read by a model
in the call's own language, all at once in one request, as somebody who takes such calls would
hear them: it names each line nobody would say, the very words at fault, and the line as they
would say it. The same reading holds each step to what the owner asked: an offer, a choice or a
question neither their words nor the business's facts give is named too, which no list can know.

Code keeps the judge honest. A fault counts only where the words it names stand in the line; a
better line is taken only in the call language's letters, with every figure and name the old one
had, and with no fault of a check the old one did not have. A line Pip did not write is never sent,
and the owner's own words are never changed. One request a draft, and one more for the lines
whose better form code could not take.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Final

from whyb_shared.business_frame import BUSINESS_FRAME
from whyb_shared.languages import find_language

from apps.workers.script_assist import JsonAnswer, ask_json

if TYPE_CHECKING:
    from apps.workers.extraction import TenantModelLeg

#: The owner's words and the facts one request carries, in characters: what a line may rest on.
ASKED_BUDGET: Final = 2_000
FACTS_BUDGET: Final = 1_200
#: The lines one request reads, and the room their better forms take. A whole draft has fewer.
LINES_MAX: Final = 60
MAX_TOKENS: Final = 4_000

#: What may be wrong with a line, and how the writer is told it.
FAULTS: Final[Mapping[str, str]] = {
    "bookish": 'says "{words}", which people write and do not say on the phone; say it as they do',
    "stiff": 'says "{words}", which nobody says on the phone; say it as a person would',
    "not_asked": 'says "{words}", which neither the owner nor the facts ask for; leave it out',
}

REVIEW_INSTRUCTION: Final = (
    f"You listen to the lines of a phone call script of an AI voice agent for {BUSINESS_FRAME} "
    "as a person who takes such calls in the call language every day. Return JSON: faults, one "
    "per line that is wrong and no others, most lines having none. line: its number. fault: "
    "bookish, a word of books, news or offices where people on the phone use another, often an "
    "English one; stiff, a sentence nobody would say aloud; not_asked, an offer, a choice, a "
    "question or a push that neither the owner's words nor the facts ask for. words: the words "
    "at fault, copied exactly from the line, as few as show it. better: the whole line as they "
    "would say it, in the call language's own letters, meaning the same, every figure and name "
    "kept, no longer than it was, nothing added. A line that is right, if plain, is left out. A "
    "step line says in plain English what the agent does there; only not_asked is read of it. "
    "Return ONLY JSON."
)
_FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "whyb_draft_review",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "faults": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "line": {"type": "integer"},
                            "fault": {"type": "string", "enum": list(FAULTS)},
                            "words": {"type": "string"},
                            "better": {"type": "string"},
                        },
                        "required": ["line", "fault", "words", "better"],
                        "additionalProperties": False,
                    },
                }
            },
            "required": ["faults"],
            "additionalProperties": False,
        },
    },
}


@dataclass(frozen=True, slots=True)
class Heard:
    """A line found wrong: where it is, what is wrong with it as the writer is told, and how the
    reader would say it."""

    path: str
    problem: str
    better: str


@dataclass(frozen=True, slots=True)
class ReviewAsk:
    """What one reading is asked of: the lines by path, and what they may rest on."""

    lines: Sequence[tuple[str, str]]
    language: str
    register: str = ""
    sounds: str = ""
    asked: str = ""
    facts: Sequence[str] = ()

    def request(self) -> str:
        row = find_language(self.language)
        name = row.english_name if row is not None else self.language
        about = [f"Call language: {name}"]
        if self.register:
            about.append(f"How it is spoken on these calls: {self.register}")
        if self.sounds:
            about.append(self.sounds)
        if self.asked.strip():
            about.append(f"What the owner asked for:\n{self.asked.strip()[:ASKED_BUDGET]}")
        if self.facts:
            about.append(f"The facts: {'; '.join(self.facts)[:FACTS_BUDGET]}")
        numbered = [
            f"{n}. {'(step) ' if is_guiding(path) else ''}{' '.join(said.split())}"
            for n, (path, said) in enumerate(self.lines, 1)
        ]
        return "\n".join([*about, "The lines:", *numbered])


def is_guiding(path: str) -> bool:
    """A line the agent follows and never says."""
    return path.endswith(".instruction")


def heard_wrong(raw: dict[str, Any], lines: Sequence[tuple[str, str]]) -> tuple[Heard, ...]:
    """The faults that stand: on a line that was sent, of a kind that line can have, whose words
    are in it, one a line."""
    out: dict[str, Heard] = {}
    rows = raw.get("faults")
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        number, fault = row.get("line"), row.get("fault")
        if not isinstance(number, int) or not 1 <= number <= len(lines):
            continue
        if not isinstance(fault, str) or fault not in FAULTS:
            continue
        path, said = lines[number - 1]
        words = " ".join(str(row.get("words") or "").split())
        if not words or words.casefold() not in " ".join(said.split()).casefold():
            continue
        if is_guiding(path) and fault != "not_asked":
            continue
        better = " ".join(str(row.get("better") or "").split())
        out.setdefault(path, Heard(path, FAULTS[fault].format(words=words), better))
    return tuple(out.values())


async def review(
    ask: ReviewAsk,
    *,
    tenant_leg: TenantModelLeg | None,
    quota_exhausted: bool,
    timeout_s: float,
) -> JsonAnswer[tuple[Heard, ...]]:
    """The draft's lines read once, or the ladder's refusal, which leaves them as they were."""
    return await ask_json(
        ask.request(),
        REVIEW_INSTRUCTION,
        parse=lambda raw: heard_wrong(raw, ask.lines),
        salvage=lambda raw: heard_wrong(raw, ask.lines),
        keeps_cut=True,
        json_format=_FORMAT,
        tenant_leg=tenant_leg,
        quota_exhausted=quota_exhausted,
        max_tokens=MAX_TOKENS,
        task="draft_review",
        timeout_s=timeout_s,
    )


__all__ = [
    "FAULTS",
    "LINES_MAX",
    "REVIEW_INSTRUCTION",
    "Heard",
    "ReviewAsk",
    "heard_wrong",
    "is_guiding",
    "review",
]
