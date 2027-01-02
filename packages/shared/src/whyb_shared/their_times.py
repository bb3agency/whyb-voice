"""A clock time the caller said in English, said back in English, with their word for the part of
the day.

Callers of every Indian language give times in English ("ten thirty"), and an agent's model puts
them in the call's own number words, which sounded like reading to the caller who had just said it
(call of 2 Jan 2027). The instructions ask for the caller's words; this holds the reply to them.

Only a time the caller gave, the same hour and minute, is changed: any other is the agent's own,
said as its language says it (`spoken_times`). Nothing here names a language: its
hours and halves are `spoken_style.json`'s and the numbers `number_reading`'s.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from functools import cache
from typing import Final

from whyb_shared.call_words import LivePattern, say
from whyb_shared.number_reading import number_word
from whyb_shared.spoken_numbers import times_in, whole_in_words
from whyb_shared.turn_checks import names_an_hour

_TOKEN: Final = re.compile(r"[^\W_]+(?:[\u0300-\u036f\u0900-\u0dff\u200c\u200d]+[^\W_]*)*")
_FIGURES: Final = re.compile(r"(?<![\d:.])(1[0-2]|0?[1-9])[:.]([0-5]\d)(?![\d:])")
#: An hour no word beside it has to explain.
_CLOCK: Final = re.compile(
    r"\b(?:\d{1,2}|[a-z]+)\s*(?:o['\u2019]?clock|[ap]\.?\s?m\b)", re.IGNORECASE
)
_MINUTES_WORD: Final = LivePattern(lambda: rf"(?:{say('call_clock._MINUTES')})", re.IGNORECASE)
#: Tens a one may follow: "forty five".
_TENS: Final = frozenset({20, 30, 40, 50})


@dataclass(frozen=True, slots=True)
class _Time:
    start: int
    end: int
    hour: int
    minute: int
    native: bool
    #: What stood after it in the last word: the "to" of "to ten thirty" in most languages.
    ending: str = ""
    #: The caller's word for the part of the day, when it is not the language's own.
    part: str = ""


@cache
def _endings(language: str) -> tuple[str, ...]:
    times = times_in(language)
    listed = times.block.get("at_words") or () if times else ()
    return tuple(sorted({str(w) for w in listed if w and " " not in str(w)}, key=len, reverse=True))


@cache
def _at(language: str) -> str:
    """The short word for "at" a figure, and not "o'clock"."""
    times = times_in(language)
    block = times.block if times else {}
    hour_words = block.get("at_words_of_an_hour") or ()
    return next((str(w) for w in block.get("at_words") or () if w not in hour_words), "")


@cache
def _written(language: str) -> dict[str, int]:
    """The numbers `spoken_style.json` writes for the language's own times."""
    times = times_in(language)
    if times is None:
        return {}
    lists = (times.block.get(name) or () for name in ("minutes", "hours_before_minutes"))
    return {str(w): n for words in lists for n, w in enumerate(words, 1) if w and " " not in str(w)}


def _number(word: str, language: str) -> tuple[int, str] | None:
    """The whole number a word is, and the case ending it carries."""
    for ending in ("", *_endings(language)):
        if ending and not word.endswith(ending):
            continue
        bare = word[: len(word) - len(ending)]
        value = number_word(bare)
        if value is None:
            value = _written(language).get(bare)
        if value is not None:
            return value, ending
    return None


def _times(text: str, language: str) -> Iterator[_Time]:
    for found in _FIGURES.finditer(text):
        yield _Time(found.start(), found.end(), int(found[1]), int(found[2]), native=True)
    spoken = times_in(language)
    halves = [str(w) for w in (spoken.block.get("halves") or ())] if spoken else []
    hours = {str(w) for w in spoken.block["hours"]} if spoken else set()
    for at, half in sorted(enumerate(halves, 1), key=lambda item: -len(item[1])):
        for start in (m.start() for m in re.finditer(re.escape(half), text) if half):
            if start == 0 or not text[start - 1].isalnum():
                yield _Time(start, start + len(half), at, 30, native=True)
    words = list(_TOKEN.finditer(text))
    for i, word in enumerate(words[:-1]):
        hour, minute = _number(word[0], language), _number(words[i + 1][0], language)
        if hour is None or minute is None or not 1 <= hour[0] <= 12 or not 10 <= minute[0] <= 59:
            continue
        if text[word.end() : words[i + 1].start()].strip():
            continue
        last, value, ending = i + 1, minute[0], minute[1]
        if value in _TENS and not ending and i + 2 < len(words):
            one = _number(words[i + 2][0], language)
            if one is not None and 1 <= one[0] <= 9:
                last, value, ending = i + 2, value + one[0], one[1]
        part = words[i - 1][0] if i and _part_in_english(words[i - 1][0], language) else ""
        native = word[0] in hours
        yield _Time(word.start(), words[last].end(), hour[0], value, native, ending, part)
    yield from _whole_hours(words, language)


def _part_in_english(word: str, language: str) -> bool:
    return word.isascii() and names_an_hour(word) and _number(word, language) is None


def _whole_hours(words: list[re.Match[str]], language: str) -> Iterator[_Time]:
    """ "two o'clock" and "afternoon two" of a caller, and the language's own "at two o'clock"."""
    spoken = times_in(language)
    if spoken is None:
        return
    hours = {str(w) for w in spoken.block["hours"]}
    of_an_hour = tuple(str(w) for w in spoken.block.get("at_words_of_an_hour") or ())
    for i, word in enumerate(words):
        read = _number(word[0], language)
        if read is None or not 1 <= read[0] <= 12:
            continue
        after = words[i + 1] if i + 1 < len(words) else None
        if after is not None and not read[1] and after[0] in of_an_hour:
            if word[0] in hours or word[0].isdigit():
                # Where "o'clock" carries the "at" in its ending, the short "at" stands after a
                # figure; where it is a word of its own, it stays.
                inflected = after[0].endswith(tuple(w for w in _endings(language) if w != after[0]))
                ending = _at(language) if inflected else after[0]
                yield _Time(word.start(), after.end(), read[0], 0, True, ending)
            continue
        before = words[i - 1][0] if i else ""
        minutes = _number(after[0], language) if after is not None else None
        whole = minutes is None or minutes[0] < 10
        if word[0] not in hours and whole and _part_in_english(before, language):
            yield _Time(word.start(), word.end(), read[0], 0, False, read[1], before)


def in_their_words(text: str, said: Iterable[str], language: str) -> str:
    """`text` with each clock time the caller gave in English said as they said it."""
    native = [t for t in _times(text, language) if t.native]
    if not native:
        return text
    theirs = {
        (t.hour, t.minute): t.part for line in said for t in _times(line, language) if not t.native
    }
    spoken = times_in(language)
    parts = spoken._parts if spoken is not None else ()
    out, before = "", 0
    for time in sorted(native, key=lambda t: (t.start, -t.end)):
        if (time.hour, time.minute) not in theirs or time.start < before:
            continue
        end, ending = time.end, time.ending
        minutes = re.match(r"\s*([^\s,.?!]+)", text[end:])
        if not ending and minutes is not None and _MINUTES_WORD.match(minutes[1]):
            # "ten thirty minutes-at": the word for minutes goes, and "at" stays, as it is said
            # after a figure.
            if minutes[1].endswith(_endings(language)):
                ending = _at(language)
            end += minutes.end()
        elif not ending and text[end : end + 1].strip() and text[end].isalpha():
            ending = re.match(r"\S*?(?=[\s,.?!]|$)", text[end:])[0]  # type: ignore[index]
            end += len(ending)
        words = whole_in_words(time.hour)
        if time.minute:
            words = f"{words} {whole_in_words(time.minute)}"
        lead = text[before : time.start]
        if part := theirs[time.hour, time.minute]:
            last = lead.split()[-1:]
            if last and last[0] in parts:
                lead = f"{lead.rstrip()[: -len(last[0])]}{part} "
        out += lead + words + (f" {ending}" if ending else "")
        before = end
    return out + text[before:]


def gives_clock_time(said: str, language: str) -> bool:
    """A caller's line names an hour of the clock: its minutes too, or a word that makes the figure
    a time ("afternoon three", "at five o'clock"). "Tomorrow afternoon" and "on the 4th" do not."""
    if _CLOCK.search(said) or any(True for _ in _times(said, language)):
        return True
    spoken = times_in(language)
    of_an_hour = spoken.block.get("at_words_of_an_hour") or () if spoken else ()
    words = [found[0] for found in _TOKEN.finditer(said)]
    for i, word in enumerate(words):
        read = _number(word, language)
        if read is None or not 1 <= read[0] <= 12:
            continue
        after = words[i + 1] if i + 1 < len(words) else ""
        if (i and names_an_hour(words[i - 1])) or (after and after.startswith(tuple(of_an_hour))):
            return True
    return False


__all__ = ["gives_clock_time", "in_their_words"]
