"""Which of an agent's languages a line is in, read from the letters it is written in."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter
from collections.abc import Sequence
from functools import cache
from typing import Final

from whyb_shared.languages import LANGUAGES

LATIN: Final = "Latn"
#: A Telugu call has English words and whole short answers in English letters ("OK", "Main Road").
#: Only a longer sentence with no other letters is English.
_ENGLISH_WORDS: Final = 4


@cache
def script_for(tag: str) -> str:
    base = tag.split("-")[0].lower()
    for row in LANGUAGES.values():
        if row.bcp47.split("-")[0].lower() == base:
            return row.script.iso15924
    return LATIN


@cache
def _blocks() -> tuple[tuple[str, int, int], ...]:
    scripts = {row.script for row in LANGUAGES.values()}
    return tuple((s.iso15924, *s.block) for s in scripts if s.block is not None)


def script_of(text: str) -> str:
    """The script most of an Indian-language line is in. English letters count only when there
    are no others: every one of these languages is spoken with English words."""
    seen: Counter[str] = Counter()
    latin = False
    for ch in text:
        if ch.isascii():
            latin |= ch.isalpha()
            continue
        at = ord(ch)
        for script, first, last in _blocks():
            if first <= at <= last:
                seen[script] += 1
                break
    if seen:
        return seen.most_common(1)[0][0]
    return LATIN if latin else ""


def language_of(text: str, language: str, others: Sequence[str]) -> str:
    """The one of the agent's languages `text` is written in; `language` when it may be it."""
    script = script_of(text)
    if not others or not script or script == script_for(language):
        return language
    if script == LATIN and len(text.split()) < _ENGLISH_WORDS:
        return language
    return next((tag for tag in others if script_for(tag) == script), language)


_NUKTA: Final = chr(0x093C)
_ANUSVARA: Final = chr(0x0902)
#: Each nasal, and the first and last of the stops before which its half form is written as an
#: anusvara too: those of its own row, and for the dental one the retroflex row as well, as English
#: words are spelt ("appointment"). Before any other letter it is a sound of its own.
_HALF_NASALS: Final = (
    (0x0919, 0x0915, 0x0918),
    (0x091E, 0x091A, 0x091D),
    (0x0923, 0x091F, 0x0922),
    (0x0928, 0x091F, 0x0927),
    (0x092E, 0x092A, 0x092D),
)
#: A candrabindu, or a half nasal.
_AS_ANUSVARA: Final = re.compile(
    "|".join(
        (
            chr(0x0901),
            *(
                f"{chr(nasal)}{chr(0x094D)}(?=[{chr(first)}-{chr(last)}])"
                for nasal, first, last in _HALF_NASALS
            ),
        )
    )
)


def one_spelling(text: str) -> str:
    """`text` with the Hindi spellings of one word made the same, for comparing and never for
    showing or saying: people and recognisers write the dot under a letter or leave it out, and
    a nasal as a moon-dot, a dot or a half letter. Other scripts are only composed (NFC)."""
    # NFC takes the dot apart from its letter in every spelling of it but three, which no Hindi
    # word has.
    composed = unicodedata.normalize("NFC", text)
    return _AS_ANUSVARA.sub(_ANUSVARA, composed.replace(_NUKTA, ""))


__all__ = ["LATIN", "language_of", "one_spelling", "script_for", "script_of"]
