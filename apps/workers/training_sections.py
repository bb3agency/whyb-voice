"""The company training as fixed sections, each item backed by a quote the code finds.

WHY. Asked for the training as free text, the writer blended whatever sources it read: given
a guide written for one campaign, Rytu Khata's training described the company as "helping
farmers install the app" and carried the campaign's opening and call steps, and said nothing
was missing (founder, 24 Nov 2026). A sentence in the ask does not stop that; a shape does.

HOW. Two established patterns. Voice-agent prompts are written as labelled sections that
keep the business and how to speak apart from the task and call flow (OpenAI realtime
prompting guide, developers.openai.com/cookbook/examples/realtime_prompting_guide; ElevenLabs
prompting guide, elevenlabs.io/docs/conversational-ai/best-practices/prompting-guide; read 24
Nov 2026). Grounded extraction asks for a verbatim quote per field and has the code check it,
treating a field with no checked quote as absent rather than filled ("Traceable by Design",
arxiv.org/pdf/2605.30995; SafePassage, arxiv.org/html/2510.00276v1; read 24 Nov 2026). So:

* the writer returns items under fixed keys, each with the source passage it rests on; there
  is no key for a call's opening, steps or reason for calling, so they have nowhere to go;
* an item whose quote is not a passage of what the writer was given (`sourced_in`) is sent
  back once, named, for the words to be copied right (`refused_as`), and only then dropped,
  never kept on the model's word. Dropped at once, one letter different in a quote of the
  owner's spoken brief emptied "What it offers" and "Who its customers are" while the owner
  had said both (a client's account, 30 Dec 2026);
* a figure an item says stands in its own quote, so a true passage never backs a changed price;
* an item resting on an answer the owner gave is read as they gave it: a writer's rewording added
  "in specific regions" to one that said no such thing (a client's account, 30 Dec 2026);
* the text agents read is built here under fixed headings, so every training has the same
  shape and nothing is written that no source says;
* a part only material about the business can give (`MISSING_PARTS`) with no checked item is
  named, and the owner is asked for it rather than the part being guessed.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Any, Final

from apps.api.agents.draft_checks import clip_words
from apps.api.kb.figures import figures
from apps.workers.campaign_script_ask import quoted_in, sourced_in

#: (key, heading) in the order agents read them. The first three are what the business is;
#: the rest are true on every call. Nothing here is about one piece of work.
SECTIONS: Final[tuple[tuple[str, str], ...]] = (
    ("business", "About the business"),
    ("offer", "What it offers"),
    ("customers", "Who its customers are"),
    ("speaking", "How agents speak"),
    ("names", "Names and how to say them"),
    ("policies", "Policies"),
    ("questions", "Questions callers ask"),
    ("objections", "Objections and how to answer them"),
)
#: The parts only material about the business can give; one with no checked item is asked of
#: the owner (founder, 24 Nov 2026).
MISSING_PARTS: Final = ("business", "offer", "customers")
#: Each of them as a repair asks for it (`refused_as`).
PART_ASKED: Final[dict[str, str]] = {
    "business": "what the company is and does",
    "offer": "what it sells or provides",
    "customers": "who buys it or signs up for it, and who uses it",
}
_ITEMS_PER_SECTION: Final = 20
_ITEM_CHARS: Final = 600

_ITEM: Final[dict[str, object]] = {
    "type": "object",
    "properties": {"text": {"type": "string"}, "quote": {"type": "string"}},
    "required": ["text", "quote"],
    "additionalProperties": False,
}
_QUESTION: Final[dict[str, object]] = {
    "type": "object",
    "properties": {
        "question": {"type": "string"},
        "answer": {"type": "string"},
        "quote": {"type": "string"},
    },
    "required": ["question", "answer", "quote"],
    "additionalProperties": False,
}
SCHEMA: Final[dict[str, object]] = {
    "type": "object",
    "properties": {
        key: {"type": "array", "items": _QUESTION if key == "questions" else _ITEM}
        for key, _heading in SECTIONS
    },
    "required": [key for key, _heading in SECTIONS],
    "additionalProperties": False,
}

#: What each key holds, for the ask. Kept beside `SECTIONS` so the two cannot drift.
FIELDS_ASK: Final = (
    "Return JSON with these keys, each a list of items; an item has text (one plain English "
    "sentence an agent reads) and quote (the exact words of the material it comes from, "
    "copied character for character, in whatever language the material uses). "
    "business: what the business is and what it does, as a company. "
    "offer: what it sells or provides. "
    "customers: who it serves. "
    "speaking: how its agents talk on any call (tone, how to address people, words to use or "
    "avoid). "
    "names: names and how to say them. "
    "policies: prices, hours, delivery, payment, returns, privacy. "
    "questions: questions any caller may ask, each with question, a short spoken answer and "
    "quote. "
    "objections: what a caller may object and how to answer. "
    "Never put in any list what one call or one piece of work is for, who it calls, how it "
    "opens or its steps: each script holds those. Leave a list empty rather than fill it from "
    "material that does not say it."
)


@dataclass(frozen=True, slots=True)
class Refused:
    """One item the material does not back: its quote is not there, or, with `figure`, is there
    and does not hold a figure the item says."""

    key: str
    line: str
    quote: str
    figure: bool = False


@dataclass(frozen=True, slots=True)
class Written:
    """The training as agents read it, and the parts the material did not give."""

    text: str
    missing: tuple[str, ...]
    #: The items dropped because nothing in the material backs them.
    refused: tuple[Refused, ...] = ()

    @property
    def unsourced(self) -> int:
        return len(self.refused)


def _clean(value: object) -> str:
    """One line, cut after a whole word: `quoted_in` finds no quote that ends inside one, so a
    true long quote would drop its item as invented."""
    return clip_words(value, _ITEM_CHARS) if isinstance(value, str) else ""


def _sentence(text: str) -> str:
    return text if text[-1:] in ".?!" else f"{text}."


@dataclass(frozen=True, slots=True)
class Answer:
    """What the owner answered about their business: as agents read it, and their words alone."""

    line: str
    words: str


def _answered(quote: str, answers: Sequence[Answer], corpus: str) -> Answer | None:
    """The owner's answer `quote` rests on, or None: one it holds half of, or whose words nothing
    else in the material has."""
    for answer in answers:
        if not quoted_in(quote, answer.line):
            continue
        whole = len(quote.split()) * 2 >= len(answer.words.split())
        if whole or not quoted_in(quote, corpus.replace(answer.words, "")):
            return answer
    return None


def _kept(
    raw: Mapping[str, Any], key: str, corpus: str, answers: Sequence[Answer] = ()
) -> tuple[list[str], list[Refused]]:
    """(lines, refused) of one section: items whose quote is a passage of `corpus` and holds every
    figure they say."""
    value = raw.get(key)
    lines: list[str] = []
    refused: list[Refused] = []
    for item in (value if isinstance(value, list) else [])[:_ITEMS_PER_SECTION]:
        if not isinstance(item, Mapping):
            continue
        quote = _clean(item.get("quote"))
        if key == "questions":
            question, answer = _clean(item.get("question")), _clean(item.get("answer"))
            if not (question and answer):
                continue
            said, line = answer, f"Asked: {_sentence(question)} Answer: {_sentence(answer)}"
        else:
            said = _clean(item.get("text"))
            if not said:
                continue
            line = _sentence(said)
        if not sourced_in(quote, corpus):
            refused.append(Refused(key, line, quote))
            continue
        if (theirs := _answered(quote, answers, corpus)) is not None:
            line = _sentence(theirs.line)
        elif not figures(said) <= figures(quote):
            refused.append(Refused(key, line, quote, figure=True))
            continue
        if line not in lines:
            lines.append(line)
    return lines, refused


def written(raw: Mapping[str, Any], corpus: str, answers: Sequence[Answer] = ()) -> Written:
    """The sections of `raw` checked against `corpus` (what the writer was given about the
    business, never the current training: quoting it would carry forward what no source
    says) and built into the text agents read. `answers`: the owner's own, which `corpus` holds
    too, each given once and in their words."""
    told: set[str] = set()
    blocks: list[str] = []
    missing: list[str] = []
    refused: list[Refused] = []
    for key, heading in SECTIONS:
        lines, dropped = _kept(raw, key, corpus, answers)
        lines = [line for line in lines if line not in told]
        told.update(lines)
        refused += dropped
        if lines:
            blocks.append("\n".join([f"{heading}:", *lines]))
        elif key in MISSING_PARTS:
            missing.append(key)
    return Written("\n\n".join(blocks), tuple(missing), tuple(refused))


#: How many refused items one repair names, and how much of each: enough to find it again.
_REFUSED_SAID: Final = 12
_REFUSED_CHARS: Final = 160


def _sent_back(item: Refused) -> str:
    line = clip_words(item.line, _REFUSED_CHARS)
    if item.figure:
        return (
            f'in {item.key}, "{line}" has a figure its quote does not: quote the words that hold '
            "it, with the figure as they write it"
        )
    return (
        f'in {item.key}, the quote "{clip_words(item.quote, _REFUSED_CHARS)}" is not in the '
        f'material word for word: for "{line}" copy the words the material really has, or leave '
        "the item out when it does not say it"
    )


def refused_as(found: Written, *, limit: int | None = None) -> str | None:
    """What a first answer is sent back with, or None when it stands: every item the material does
    not back, each of `MISSING_PARTS` left empty, since the owner's own words mostly hold it among
    other things, and a text over `limit` characters. The second answer is taken as it is
    (`written`, `within`)."""
    said = [_sent_back(item) for item in found.refused[:_REFUSED_SAID]]
    said += [
        f"{key} is empty: read the owner's overview and the documents again for {PART_ASKED[key]}, "
        "and leave it empty only when neither says it"
        for key in found.missing
    ]
    if limit is not None and len(found.text) > limit:
        said.append(
            f"every text, question and answer together come to {len(found.text)} characters and "
            f"at most {limit} characters fit: keep what is needed on most calls, in fewer words"
        )
    return "; ".join(said) or None


def within(found: Written, limit: int) -> Written:
    """`found` with no more than `limit` characters of text: the longest section gives up its last
    line until it fits. Without this a business with much to say was told its training could not be
    written, and kept the old one."""
    blocks = [block.split("\n") for block in found.text.split("\n\n")]
    while len(text := "\n\n".join("\n".join(block) for block in blocks)) > limit:
        longest = max(blocks, key=lambda block: sum(map(len, block[1:])) if block[2:] else 0)
        if longest[2:]:
            longest.pop()
        else:
            blocks.pop()
    return found if text == found.text else replace(found, text=text)


def corpus_of(sources: str, owner_words: Sequence[str]) -> str:
    """Where a quote may come from: the material and the owner's own edits."""
    return "\n\n".join([sources, *owner_words])


__all__ = [
    "FIELDS_ASK",
    "MISSING_PARTS",
    "PART_ASKED",
    "SCHEMA",
    "SECTIONS",
    "Answer",
    "Refused",
    "Written",
    "corpus_of",
    "refused_as",
    "within",
    "written",
]
