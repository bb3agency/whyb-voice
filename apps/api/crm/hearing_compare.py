"""Two hearings of one side of a call, put beside each other with the words that differ marked."""

from __future__ import annotations

import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass, field
from difflib import SequenceMatcher
from typing import Final

#: How far from a line's own times a piece may lie and still belong to it: the two hearings cut
#: speech at different pauses.
_NEAR_MS: Final = 1500


@dataclass(frozen=True, slots=True)
class Line:
    text: str
    #: None on a line with no time of its own.
    start_ms: int | None
    end_ms: int | None


@dataclass(frozen=True, slots=True)
class Part:
    text: str
    same: bool


@dataclass(slots=True)
class Row:
    start_ms: int | None
    first: list[Part] = field(default_factory=list)
    second: list[Part] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class Compared:
    rows: list[Row]
    #: Words in the first hearing, and how many of them the second has too.
    words: int
    same: int


def _plain(word: str) -> str:
    """A word without its case and punctuation. By Unicode category, because `\\w` leaves out the
    vowel signs of Telugu and every other Indian script and would make different words equal."""
    folded = unicodedata.normalize("NFC", word).casefold()
    return "".join(c for c in folded if unicodedata.category(c)[0] not in "PSCZ")


def _parts(words: Sequence[str], same: Sequence[bool]) -> list[Part]:
    parts: list[Part] = []
    for word, agrees in zip(words, same, strict=True):
        if parts and parts[-1].same == agrees:
            parts[-1] = Part(f"{parts[-1].text} {word}", agrees)
        else:
            parts.append(Part(word, agrees))
    return parts


def _row(start_ms: int | None, first: str, second: str) -> tuple[Row, int, int]:
    ours, theirs = first.split(), second.split()
    ours_plain, theirs_plain = [_plain(w) for w in ours], [_plain(w) for w in theirs]
    # A word that is only punctuation is no word, so it never counts as a difference.
    ours_same, theirs_same = [not w for w in ours_plain], [not w for w in theirs_plain]
    agreed = 0
    matcher = SequenceMatcher(None, ours_plain, theirs_plain, autojunk=False)
    for block in matcher.get_matching_blocks():
        for step in range(block.size):
            agreed += bool(ours_plain[block.a + step])
            ours_same[block.a + step] = theirs_same[block.b + step] = True
    row = Row(start_ms, _parts(ours, ours_same), _parts(theirs, theirs_same))
    return row, sum(map(bool, ours_plain)), agreed


def _belongs(piece: Line, lines: Sequence[Line]) -> int | None:
    """The line `piece` shares most time with, or the nearest one close by."""
    best: tuple[int, int] | None = None
    start, end = piece.start_ms or 0, piece.end_ms or piece.start_ms or 0
    for at, line in enumerate(lines):
        line_start = line.start_ms or 0
        shared = min(end, line.end_ms or line_start) - max(start, line_start)
        if shared > -_NEAR_MS and (best is None or shared > best[0]):
            best = (shared, at)
    return best[1] if best else None


def compare(first: Sequence[Line], second: Sequence[Line]) -> Compared:
    """One row per line of `first`, with what `second` heard at that time beside it. Speech that
    only `second` heard has a row of its own. Without times on `first`, all of it is one row."""
    if any(line.start_ms is None for line in first):
        rows = [_row(None, " ".join(x.text for x in first), " ".join(x.text for x in second))]
    else:
        beside: list[list[str]] = [[] for _ in first]
        alone: list[Line] = []
        for piece in second:
            at = _belongs(piece, first)
            if at is None:
                alone.append(piece)
            else:
                beside[at].append(piece.text)
        rows = [
            _row(line.start_ms, line.text, " ".join(heard))
            for line, heard in zip(first, beside, strict=True)
        ]
        rows += [_row(piece.start_ms, "", piece.text) for piece in alone]
        rows.sort(key=lambda made: made[0].start_ms or 0)
    return Compared(
        rows=[row for row, _, _ in rows],
        words=sum(words for _, words, _ in rows),
        same=sum(same for _, _, same in rows),
    )


__all__ = ["Compared", "Line", "Part", "Row", "compare"]
