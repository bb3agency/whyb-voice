"""Which heading each part of a document stands under.

A price list repeats its lines under each heading: "Visit charge: Rs 300" under "Split AC",
"Visit charge: Rs 250" under "Window AC". Cut into passages, or carried by an agent a paragraph
at a time, such a line says nothing without the heading, and an agent reads out the wrong price.
This reads the headings back out of a document's passages, so whoever uses a part can say what
it is under: the known facts (`agents/hot_facts.py`), and the search's keys and answers
(`kb/service.set_headings`).

The passages themselves are never changed: they are the client's approved words, each kept once
and in order (`kb/service.chunk_text`). Pure: strings in, strings out.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Final

#: A line that titles what follows: short, with no digit and no sentence end ("Delivery", "Room
#: tariff", "Batch timings:"). A digit makes it a fact ("Parking: 2 cars"); a full stop makes it a
#: sentence.
_HEADING_MAX_CHARS: Final = 60
_HEADING_MAX_WORDS: Final = 8
_SENTENCE_OR_CLAUSE_END: Final = re.compile(r"[.!?।॥|,;]$")
#: A line ending in a colon titles what follows whatever it holds ("2 BHK flats:"), and a question
#: the answer under it ("Do you deliver on Sunday?").
_TITLE_MAX_CHARS: Final = 120

#: Headings in a row past this many are a list ("Hair spa", "Facial", "Threading", ...), not one
#: heading under another.
_LIST_FROM: Final = 4
#: The most of a heading said before each part under it.
MAX_CONTEXT_CHARS: Final = 120

_BLANK: Final = re.compile(r"\n\s*\n")
_NUMBER: Final = re.compile(r"\d+")
_AMOUNT: Final = re.compile(r"[:₹%=]|\brs\b|\binr\b", re.IGNORECASE)


def is_heading(line: str) -> bool:
    """Whether a line on its own titles what follows it."""
    return (
        "\n" not in line
        and len(line) <= _HEADING_MAX_CHARS
        and len(line.split()) <= _HEADING_MAX_WORDS
        and not any(c.isdigit() for c in line)
        and not _SENTENCE_OR_CLAUSE_END.search(line)
    )


@dataclass(frozen=True, slots=True)
class Part:
    """One paragraph, and the heading it stands under, None where there is none."""

    under: str | None
    text: str


@dataclass(slots=True)
class Passage:
    """One stored passage: the heading that was open where it begins (None when it begins with a
    heading of its own), and its paragraphs that are not headings. A list of bare names, each its
    own paragraph, is one part."""

    under: str | None
    parts: list[Part] = field(default_factory=list)


@dataclass(slots=True)
class _Open:
    """The heading in force while a document is read top to bottom."""

    #: How often each line stands as a heading. One that comes back ("Timings" under every
    #: branch, a name printed on every page) is inside the last that did not.
    counts: Counter[str]
    top: str | None = None
    now: str | None = None
    run: list[str] = field(default_factory=list)

    def heading(self, line: str) -> None:
        name = line.rstrip(":").strip()
        self.run.append(name)
        if len(self.run) >= _LIST_FROM:
            self.top = self.now = None
        elif self.counts[name] > 1 and self.top and self.top != name:
            self.now = _joined(self.top, name)
        else:
            self.now = _joined(self.run[-2] if len(self.run) > 1 else None, name)
            self.top = name

    def text(self) -> str | None:
        """Something else follows: the list just read, one item to a line, if it was one."""
        run, self.run = self.run, []
        return "\n".join(run) if len(run) >= _LIST_FROM else None


def _joined(over: str | None, name: str) -> str:
    whole = f"{over}, {name}" if over and over != name else name
    return whole if len(whole) <= MAX_CONTEXT_CHARS else name[:MAX_CONTEXT_CHARS]


def _shape(line: str) -> str:
    return _NUMBER.sub("#", line)


class _Reader:
    def __init__(self, passages: Sequence[str]) -> None:
        self.paragraphs = [
            [[line.strip() for line in p.split("\n") if line.strip()] for p in _BLANK.split(body)]
            for body in passages
        ]
        alone = [p[0] for paragraphs in self.paragraphs for p in paragraphs if len(p) == 1]
        #: "Class 9" and "Class 10", "1 BHK" and "2 BHK": numbered headings of one series.
        shapes = Counter(_shape(line) for line in set(alone))
        self.series = {
            line
            for line in alone
            if shapes[_shape(line)] > 1
            and any(c.isdigit() for c in line)
            and is_heading(_NUMBER.sub("", line).strip() or "0")
            and not _AMOUNT.search(line)
        }
        counts: Counter[str] = Counter()
        for paragraphs in self.paragraphs:
            for lines in paragraphs:
                counts.update(lines[n].rstrip(":").strip() for n in self._headings(lines))
        self.open = _Open(counts)

    def _headings(self, lines: list[str]) -> list[int]:
        """Which of a paragraph's lines are headings: the line that is the whole paragraph, or
        one inside a list or a page read without its blank lines."""
        if len(lines) == 1:
            line = lines[0]
            return [0] if _titles(line) or is_heading(line) or line in self.series else []
        looks = [is_heading(line) or _titles(line) for line in lines]
        found = []
        for n, line in enumerate(lines[:-1]):
            if not looks[n] or line[0].islower():
                continue
            before = lines[n - 1] if n else None
            # A heading comes after something finished. A line that follows an unfinished one
            # is a sentence wrapped at the page's edge, or one name in a list of them.
            finished = before is None or _finished(before)
            pair = n == 1 and looks[0] and not looks[2 if len(lines) > 2 else 1]
            leads = n == 0 and looks[1] and len(lines) > 2 and not looks[2]
            if (finished and not looks[n + 1]) or pair or leads:
                found.append(n)
        return found

    def read(self) -> list[Passage]:
        out = []
        for paragraphs in self.paragraphs:
            passage: Passage | None = None
            for lines in paragraphs:
                if not lines:
                    continue
                headings = self._headings(lines)
                if passage is None:
                    passage = Passage(self._over_start(lines, headings))
                if len(lines) == 1 and headings:
                    self.open.heading(lines[0])
                    continue
                self._listed(passage)
                under = None if headings[:1] == [0] else self.open.now
                passage.parts.append(Part(under, "\n".join(lines)))
                for n in headings:
                    if n - 1 not in headings:
                        self.open.text()
                    self.open.heading(lines[n])
                self.open.text()
            out.append(passage or Passage(None))
        if out:
            # Lines with nothing under them say what they say ("We do home visits").
            out[-1].parts.extend(Part(None, line) for line in self.open.run)
        return out

    def _listed(self, passage: Passage) -> None:
        listed = self.open.text()
        if listed:
            passage.parts.append(Part(None, listed))

    def _over_start(self, lines: list[str], headings: list[int]) -> str | None:
        """What a passage beginning with these lines stands under."""
        if headings[:1] != [0]:
            return self.open.now
        name = lines[0].rstrip(":").strip()
        top = self.open.top
        return top if self.open.counts[name] > 1 and top != name else None


def _titles(line: str) -> bool:
    return line.endswith((":", "?")) and len(line) <= _TITLE_MAX_CHARS


def _finished(line: str) -> bool:
    return bool(_SENTENCE_OR_CLAUSE_END.search(line)) or any(c.isdigit() for c in line)


def read(passages: Sequence[str]) -> list[Passage]:
    """One document's passages, in reading order, with the heading each part is under."""
    return _Reader(passages).read()


__all__ = ["MAX_CONTEXT_CHARS", "Part", "Passage", "is_heading", "read"]
