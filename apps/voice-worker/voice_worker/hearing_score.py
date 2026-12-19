"""The arithmetic and the report of the hearing test (`voice_worker/measure_hearing.py`): how far
what a recogniser heard is from what was said. Nothing here talks to anything.

WHAT WAS SAID is a text file, one line for each thing the caller said. Where more than one way of
writing is right, all of them are given, because a recogniser may write "appointment" in either
script and a number in digits or in words, and neither is a mistake of hearing:

    {98765 43210|తొమ్మిది ఎనిమిది ...}      any of these is right
    {name: వర్ష|Varsha}                     the same, counted among the names
    {number: ...} and {english: ...}        the same, for those
    {|అండి}                                 may be left out

A word with a digit in it counts as a number and one in Latin letters as English without being
marked. Names have to be marked: nothing in a word says it is one.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Final

import numpy as np

from voice_worker.latency import figures
from voice_worker.settings import SAMPLE_RATE

KINDS: Final = ("number", "name", "english")
#: A line of up to this many words is a short answer, the kind a recogniser drops whole.
SHORT_WORDS: Final = 2

_FRAME: Final = SAMPLE_RATE // 50
_FRAME_S: Final = _FRAME / SAMPLE_RATE
#: Quieter than this is silence whatever the line sounds like (16-bit samples).
_FLOOR: Final = 20.0
#: Where between the line's own noise and its loudest speech a sound counts as speech.
_SPEECH_SHARE: Final = 0.35
#: Speech less than this many times louder than the line's noise cannot be told from it.
_CLEAR_OF_NOISE: Final = 3.0
#: Unless it is this loud: a recording cut close around one word is speech from end to end.
_LOUD: Final = 300.0
#: A shorter quiet is a pause inside what is being said, and a shorter sound is a click.
_PAUSE_FRAMES: Final = 25
_CLICK_FRAMES: Final = 4

_GROUP: Final = re.compile(r"\{(?:\s*(name|number|english)\s*:)?([^{}]*)\}")
_DIGIT_EDGE: Final = re.compile(r"(?<=\d)(?=[^\d\s])|(?<=[^\d\s])(?=\d)")


class TranscriptError(ValueError):
    """The text file cannot be read as a transcript."""


def words_of(text: str) -> list[str]:
    """The words alone: no case, punctuation, currency signs or joiners, digits in one script, and
    digits written apart ("98765 43210", "2,500") as one number."""
    kept = []
    for ch in unicodedata.normalize("NFC", text):
        kind = unicodedata.category(ch)
        if kind == "Nd":
            kept.append(str(unicodedata.digit(ch)))
        elif kind[0] in "PSZC":
            # A joiner only changes how letters are drawn, and an apostrophe is inside its word.
            kept.append("" if kind == "Cf" or ch in "'\N{RIGHT SINGLE QUOTATION MARK}" else " ")
        else:
            kept.append(ch.casefold())
    words: list[str] = []
    for word in _DIGIT_EDGE.sub(" ", "".join(kept)).split():
        if words and word.isdigit() and words[-1].isdigit():
            words[-1] += word
        else:
            words.append(word)
    return words


@dataclass(frozen=True, slots=True)
class Slot:
    """One word, or one marked group, of what was said."""

    ways: tuple[tuple[str, ...], ...]
    line: int
    kind: str = ""


def _kind(ways: Iterable[Sequence[str]]) -> str:
    joined = "".join(word for way in ways for word in way)
    if any(ch.isdigit() for ch in joined):
        return "number"
    return "english" if any("a" <= ch <= "z" for ch in joined) else ""


def read_transcript(text: str) -> list[Slot]:
    slots: list[Slot] = []
    for number, line in enumerate(text.splitlines()):
        at = 0
        for found in [*_GROUP.finditer(line), None]:
            plain = line[at : found.start()] if found else line[at:]
            if "{" in plain or "}" in plain:
                raise TranscriptError(f"line {number + 1}: a {{ or }} without its pair")
            slots += [Slot(((word,),), number, _kind([[word]])) for word in words_of(plain)]
            if found is None:
                break
            ways = tuple(tuple(words_of(way)) for way in found[2].split("|"))
            if not any(ways):
                raise TranscriptError(f"line {number + 1}: an empty {{ }}")
            slots.append(Slot(ways, number, found[1] or _kind(ways)))
            at = found.end()
    return slots


@dataclass(frozen=True, slots=True)
class _Step:
    #: None for a word nobody said.
    slot: int | None
    right: bool
    #: Which word heard; None when the word was not heard at all.
    heard: int | None
    before: _Step | None


type _Cell = tuple[int, _Step | None]


def _cost(cell: _Cell) -> int:
    return cell[0]


def _extra(cell: _Cell, heard: int) -> _Cell:
    return cell[0] + 1, _Step(None, False, heard, cell[1])


def _word(row: list[_Cell], said: str, slot: int, heard: Sequence[str]) -> list[_Cell]:
    out: list[_Cell] = [(row[0][0] + 1, _Step(slot, False, None, row[0][1]))]
    for at, word in enumerate(heard):
        right = word == said
        # The first of equals: a word heard wrongly before one missed and another made up.
        out.append(
            min(
                (row[at][0] + (not right), _Step(slot, right, at, row[at][1])),
                (row[at + 1][0] + 1, _Step(slot, False, None, row[at + 1][1])),
                _extra(out[at], at),
                key=_cost,
            )
        )
    return out


def _align(slots: Sequence[Slot], heard: Sequence[str]) -> list[_Step]:
    """The fewest mistakes that turn what was said, each group written any of its ways, into what
    was heard."""
    row: list[_Cell] = [(0, None)]
    for at in range(len(heard)):
        row.append(_extra(row[at], at))
    for index, slot in enumerate(slots):
        rows = []
        for way in slot.ways:
            after = row
            for said in way:
                after = _word(after, said, index, heard)
            rows.append(after)
        row = [min(cells, key=_cost) for cells in zip(*rows, strict=True)]
    steps: list[_Step] = []
    step = row[-1][1]
    while step is not None:
        steps.append(step)
        step = step.before
    return steps[::-1]


def _letter_mistakes(slots: Sequence[Slot], heard: str) -> int:
    """As `_align`, over letters with the spaces gone, so a word split in two costs nothing."""
    letters = np.frombuffer(heard.encode("utf-32-le"), dtype=np.uint32)
    places = np.arange(len(letters) + 1)
    row = places.copy()
    for slot in slots:
        rows = []
        for way in slot.ways:
            after = row
            for said in "".join(way):
                best = after + 1
                best[1:] = np.minimum(best[1:], after[:-1] + (letters != ord(said)))
                after = np.minimum.accumulate(best - places) + places
            rows.append(after)
        row = np.min(rows, axis=0)
    return int(row[-1])


@dataclass(slots=True)
class Score:
    words: int = 0
    missed: int = 0
    wrong: int = 0
    extra: int = 0
    letters: int = 0
    letter_mistakes: int = 0
    #: Right and all, for each of `KINDS`.
    kinds: dict[str, list[int]] = field(default_factory=lambda: {kind: [0, 0] for kind in KINDS})
    short: dict[str, int] = field(
        default_factory=lambda: {"right": 0, "heard wrongly": 0, "not heard": 0}
    )
    #: Each number, name, English word and short answer that did not come out: kind, said, heard.
    lost: list[tuple[str, str, str]] = field(default_factory=list)

    @property
    def mistakes(self) -> int:
        return self.missed + self.wrong + self.extra

    def add(self, other: Score) -> None:
        for name in ("words", "missed", "wrong", "extra", "letters", "letter_mistakes"):
            setattr(self, name, getattr(self, name) + getattr(other, name))
        for kind, (right, every) in other.kinds.items():
            self.kinds[kind][0] += right
            self.kinds[kind][1] += every
        for outcome, count in other.short.items():
            self.short[outcome] += count


def score(slots: Sequence[Slot], text: str) -> Score:
    heard = words_of(text)
    steps = _align(slots, heard)
    of: dict[int, list[_Step]] = {}
    for step in steps:
        if step.slot is not None:
            of.setdefault(step.slot, []).append(step)
    said_steps = [step for mine in of.values() for step in mine]
    found = Score(
        words=sum(len(slot.ways[0]) for slot in slots),
        missed=sum(step.heard is None for step in said_steps),
        wrong=sum(step.heard is not None and not step.right for step in said_steps),
        extra=sum(step.slot is None for step in steps),
        letters=sum(len("".join(slot.ways[0])) for slot in slots),
        letter_mistakes=_letter_mistakes(slots, "".join(heard)),
    )

    def came_out(mine: Iterable[_Step]) -> str:
        return " ".join(heard[step.heard] for step in mine if step.heard is not None)

    for index, slot in enumerate(slots):
        if slot.kind:
            mine = of.get(index, [])
            right = all(step.right for step in mine)
            found.kinds[slot.kind][0] += right
            found.kinds[slot.kind][1] += 1
            if not right:
                ways = " | ".join(" ".join(way) for way in slot.ways)
                found.lost.append((slot.kind, ways, came_out(mine)))
    for line in sorted({slot.line for slot in slots}):
        here = [index for index, slot in enumerate(slots) if slot.line == line]
        if sum(len(slots[index].ways[0]) for index in here) > SHORT_WORDS:
            continue
        mine = [step for index in here for step in of.get(index, [])]
        if all(step.right for step in mine):
            found.short["right"] += 1
            continue
        outcome = "heard wrongly" if came_out(mine) else "not heard"
        found.short[outcome] += 1
        said = " ".join(word for index in here for word in slots[index].ways[0])
        found.lost.append((f"short answer, {outcome}", said, came_out(mine)))
    return found


# -- when the caller stopped ---------------------------------------------------------------------


def speech_in(pcm: bytes) -> list[tuple[float, float]]:
    """Where somebody is speaking, in seconds, judged by loudness against the line's own noise.
    Empty when speech cannot be told from the noise."""
    samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float64)
    frames = samples[: len(samples) // _FRAME * _FRAME].reshape(-1, _FRAME)
    if not len(frames):
        return []
    loud = np.sqrt((frames**2).mean(axis=1))
    # The caller is silent for most of a call, so their speech is the loudest few of its frames.
    noise, speech = max(float(np.percentile(loud, 10)), _FLOOR), float(np.percentile(loud, 99))
    if speech < noise * _CLEAR_OF_NOISE:
        return [(0.0, len(loud) * _FRAME_S)] if speech >= _LOUD else []
    heard = np.flatnonzero(loud > noise * (speech / noise) ** _SPEECH_SHARE)
    runs = np.split(heard, np.flatnonzero(np.diff(heard) > _PAUSE_FRAMES) + 1)
    return [
        (float(run[0]) * _FRAME_S, float(run[-1] + 1) * _FRAME_S)
        for run in runs
        if len(run) >= _CLICK_FRAMES
    ]


def waits(
    spoken: Sequence[tuple[float, float]], finals: Sequence[tuple[float, str]]
) -> list[int | None]:
    """For each stretch of speech, milliseconds from its end to the first final words after it.
    None when none came before the next stretch was over: those belong to the next."""
    found: list[int | None] = []
    for index, (_, end) in enumerate(spoken):
        until = spoken[index + 1][1] if index + 1 < len(spoken) else float("inf")
        came = [at for at, text in finals if end <= at < until and words_of(text)]
        found.append(round((min(came) - end) * 1000) if came else None)
    return found


# -- the report -----------------------------------------------------------------------------------


def _share(part: int, whole: int) -> str:
    return f"{100 * part / whole:.1f}%" if whole else "-"


def report(clips: Sequence[Mapping[str, Any]], names: Sequence[str]) -> str:
    """The table. No word of any transcript is in it. Each clip holds `name`, and `heard`: for each
    service its `failed`, `score` and `waits_ms`. Only a clip that every service finished counts
    overall, so that all of them are judged on the same sound."""
    label = "word mistakes / letter mistakes"
    wide = max([len(label), *(len(str(clip["name"])) for clip in clips)])

    def line(first: str, cells: Iterable[str]) -> str:
        return f"{first:<{wide}}" + "".join(f"  {cell:>20}" for cell in cells)

    lines = [line(label, names)]
    totals = {name: Score() for name in names}
    together: list[tuple[int | None, ...]] = []
    finished = 0
    for clip in clips:
        cells = []
        whole = not any(clip["heard"][name]["failed"] for name in names)
        finished += whole
        for name in names:
            got: Score | None = clip["heard"][name]["score"]
            if got is None:
                cells.append(f"failed: {clip['heard'][name]['failed']}")
                continue
            if whole:
                totals[name].add(got)
            words = _share(got.mistakes, got.words)
            cells.append(f"{words} / {_share(got.letter_mistakes, got.letters)}")
        lines.append(line(clip["name"], cells))
        if whole:
            together += zip(*(clip["heard"][name]["waits_ms"] for name in names), strict=True)

    wide = 44
    every = list(totals.values())
    lines += [
        "",
        line(f"OVERALL, {finished} of {len(clips)} clips, finished by all", names),
        line("words said", (str(t.words) for t in every)),
        line("word mistakes", (_share(t.mistakes, t.words) for t in every)),
        line("  missed / wrong / made up", (f"{t.missed} / {t.wrong} / {t.extra}" for t in every)),
        line("letter mistakes", (_share(t.letter_mistakes, t.letters) for t in every)),
    ]
    for kind, shown in zip(KINDS, ("numbers", "names", "English words"), strict=True):
        lines.append(
            line(f"{shown} right", (f"{t.kinds[kind][0]} of {t.kinds[kind][1]}" for t in every))
        )
    for outcome in ("right", "heard wrongly", "not heard"):
        lines.append(line(f"short answers {outcome}", (str(t.short[outcome]) for t in every)))

    # A stretch that one service gave no words for is left out of everyone's times.
    shared = [times for times in together if None not in times]
    timed = [
        figures(t for times in shared if (t := times[at]) is not None) for at in range(len(names))
    ]
    lines += [
        line(
            "speech that got no final words",
            (str(sum(times[at] is None for times in together)) for at in range(len(names))),
        ),
        line(
            "end of speech to final words, median ms",
            (f"{got.median_ms:.0f}" if got else "-" for got in timed),
        ),
        line("  nine in ten within, ms", (f"{got.p90_ms:.0f}" if got else "-" for got in timed)),
        f"({len(shared)} stretches of speech timed on every service)",
    ]
    return "\n".join(lines)


__all__ = [
    "KINDS",
    "Score",
    "Slot",
    "TranscriptError",
    "read_transcript",
    "report",
    "score",
    "speech_in",
    "waits",
    "words_of",
]
