"""Numbers people say in English, put back in English where a model wrote them in the call's own
words.

A Telugu speaker reads a phone number "eight zero one nine" and an area "ten acres", and the
number rules say so (`spoken_style.json`, `number_rules`). Told only in words, an agent read a
number out in Telugu digits and a clubhouse in "chadarapu adugulu" (calls of 2 Jan 2027). Here it is
held to it, before a voice has the text and in what Pip writes.

Which languages, which units and how each is written are data (`spoken_numbers.json`,
`in_english`). A unit already in English is listed too: the figure
before it may not be ("nalabhai vela square feet"). A language that is not there is left as it was
written. Small counts and prices are
not touched: those have rules of their own.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from decimal import Decimal
from functools import cache
from typing import Final

from whyb_shared.number_reading import number_word, read_number, stands_in_a_figure
from whyb_shared.spoken_numbers import amount_in_english, figures_data

#: This many digits said one by one are a phone number or a code.
_DIGITS_IN_A_ROW: Final = 4
#: The most words one figure is written in: "two lakh forty thousand".
_FIGURE_WORDS: Final = 6
#: A word of any script with its signs.
_WORD: Final = re.compile(r"[^\s,.;:!?()\"\u0964]+")


@dataclass(frozen=True, slots=True)
class _Units:
    found: re.Pattern[str]
    name: dict[str, str]
    one: dict[str, str]
    endings: dict[str, str]
    digits: dict[str, int]


@cache
def _units(language: str) -> _Units | None:
    held = figures_data()["in_english"].get(language)
    if held is None:
        return None
    name = {form: unit for unit, forms in held["units"].items() for form in forms}
    forms = "|".join(re.escape(form) for form in sorted(name, key=len, reverse=True))
    endings = {str(k): str(v) for k, v in held["endings"].items()}
    ends = "|".join(re.escape(end) for end in sorted(endings, key=len, reverse=True))
    return _Units(
        re.compile(
            rf"(?<![A-Za-z])(?P<unit>{forms})(?P<end>{ends})(?!\w|[\u0c00-\u0c7f\u0900-\u097f])"
        ),
        name,
        {str(k): str(v) for k, v in held["one"].items()},
        endings,
        {str(k): int(v) for k, v in held["digits"].items()},
    )


def in_english_figures(text: str, language: str) -> str:
    """`text` with its native digit runs and its measures said in English, where people of
    `language` say them so."""
    units = _units(language.split("-")[0].lower())
    if units is None:
        return text
    return _digits(_measures(text, units), units)


def _measures(text: str, units: _Units) -> str:
    out, before = "", 0
    for found in units.found.finditer(text):
        words = [
            word
            for word in _WORD.finditer(text, before, found.start())
            if text[word.end() : found.start()].count("\n") == 0
        ][-_FIGURE_WORDS:]
        figure = _figure_ending(text, words, found.start())
        if figure is None:
            continue
        start, said = figure
        unit = units.name[found["unit"]]
        unit = units.one.get(unit, unit) if said == amount_in_english(Decimal(1)) else unit
        end = units.endings[found["end"]]
        out += f"{text[before:start]}{said} {unit}" + (f" {end}" if end else "")
        before = found.end()
    return out + text[before:]


def _figure_ending(text: str, words: list[re.Match[str]], at: int) -> tuple[int, str] | None:
    """Where the longest figure that ends at `at` begins, and the figure in English."""
    for word in words:
        phrase = text[word.start() : at].strip()
        read = read_number(phrase)
        if read is not None and all(_of_a_figure(w) for w in phrase.split()):
            return word.start(), amount_in_english(read.value)
    return None


def _of_a_figure(word: str) -> bool:
    return any(ch.isdigit() for ch in word) or stands_in_a_figure(word)


def _digit(word: str, units: _Units) -> tuple[int, str] | None:
    """The digit a word is, in the language's words, in English or as a figure, and the ending it
    carries."""
    for end, apart in sorted(units.endings.items(), key=lambda pair: len(pair[0])):
        if end and not word.endswith(end):
            continue
        bare = word[: len(word) - len(end)]
        value = units.digits.get(bare, number_word(bare))
        if value is not None and 0 <= value <= 9:
            return value, apart
    return None


def _digits(text: str, units: _Units) -> str:
    """Runs of single digits, each said as English says it: in the language's own words or as
    figures apart ("8 0 1 9"), which a voice reads in the language it speaks."""
    words = list(_WORD.finditer(text))
    out, before, at = "", 0, 0
    while at < len(words):
        run: list[tuple[re.Match[str], int, str]] = []
        for word in words[at:]:
            read = _digit(word[0], units)
            if read is None or (run and text[run[-1][0].end() : word.start()].strip(" ,")):
                break
            run.append((word, *read))
            if read[1]:
                break
        if len(run) >= _DIGITS_IN_A_ROW:
            for word, value, end in run:
                said = amount_in_english(Decimal(value)) + (f" {end}" if end else "")
                out += text[before : word.start()] + said
                before = word.end()
        at += max(1, len(run))
    return out + text[before:]


__all__ = ["in_english_figures"]
