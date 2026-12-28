"""One Hindi word in each way it is written.

People and recognisers write the same word with its dot or without, with a half nasal or the dot
above, and with or without the glide between two vowels ("needed", "number", "yes", "please do").
A list that held one of them missed the others, so a word is written once in the lists and found
in every spelling: a pattern by `either_spelling`, a word compared with a word by `one_spelling`.

The letters are code points here, for no Indian-language word is written in code.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Final

_NUKTA: Final = "\u093c"
_VIRAMA: Final = "\u094d"
_TILT, _DOT = "\u0901", "\u0902"
#: Letters Unicode has with their dot as one character too, by that character.
_DOTTED: Final = {
    "\u0958": "\u0915",
    "\u0959": "\u0916",
    "\u095a": "\u0917",
    "\u095b": "\u091c",
    "\u095c": "\u0921",
    "\u095d": "\u0922",
    "\u095e": "\u092b",
}
_WITH_DOT: Final = {plain: dotted for dotted, plain in _DOTTED.items()}
#: Each half nasal, with the letters it stands before when it is only another way of writing the
#: dot above. "N" is used for its neighbours' as well.
_K, _C, _TT, _T, _P = (
    "\u0915-\u0918",
    "\u091a-\u091d",
    "\u091f-\u0922",
    "\u0924-\u0927",
    "\u092a-\u092d",
)
_HALF_NASALS: Final = (
    f"\u0919{_VIRAMA}(?=[{_K}])"
    f"|\u091e{_VIRAMA}(?=[{_C}])"
    f"|\u0923{_VIRAMA}(?=[{_TT}])"
    f"|\u0928{_VIRAMA}(?=[{_K}{_C}{_TT}{_T}{_P}\u0936-\u0938])"
    f"|\u092e{_VIRAMA}(?=[{_P}])"
)
_ANY_NASAL: Final = f"(?:[{_TILT}{_DOT}]|[\u0919\u091e\u0923\u0928\u092e]{_VIRAMA})"
_INSIDE_A_WORD: Final = "(?<=[\u0904-\u094c\u0958-\u0961])"
#: Vowels that are written alone or behind the glide inside a word, each with its glide form.
_GLIDES: Final = (("\u090f", "\u092f\u0947"), ("\u0908", "\u092f\u0940"))
_ANY: Final = re.compile("[\u0900-\u097f]")

_PIECE: Final = re.compile(
    rf"(?P<nasal>{_HALF_NASALS}|[{_TILT}{_DOT}](?=[\u0915-\u0939]))"
    rf"|(?P<alone>[{_TILT}{_DOT}])"
    rf"|(?P<letter>[{''.join(_WITH_DOT)}])(?:{_NUKTA}\??)?"
    + "".join(
        rf"|(?P<glide{n}>{_INSIDE_A_WORD}(?:{vowel}|{glide}))"
        for n, (vowel, glide) in enumerate(_GLIDES)
    )
)
_UNDOTTED: Final = str.maketrans({**_DOTTED, _NUKTA: "", _TILT: _DOT})
_TWO_CHARACTERS: Final[dict[int, str]] = {
    ord(dotted): plain + _NUKTA for dotted, plain in _DOTTED.items()
}
_FOLDS: Final = tuple(
    (re.compile(found), written)
    for found, written in (
        (_HALF_NASALS, _DOT),
        *((_INSIDE_A_WORD + glide, vowel) for vowel, glide in _GLIDES),
    )
)


def one_spelling(text: str) -> str:
    """`text` with its Hindi words spelt one way, so that two spellings of a word are equal. For
    comparing, never for showing or saying. Any other script is only composed (NFC)."""
    text = unicodedata.normalize("NFC", text)
    if _ANY.search(text) is None:
        return text
    text = text.translate(_UNDOTTED)
    for found, written in _FOLDS:
        text = found.sub(written, text)
    return text


def _either(found: re.Match[str]) -> str:
    if found["nasal"]:
        return _ANY_NASAL
    if found["alone"]:
        return f"[{_TILT}{_DOT}]"
    if letter := found["letter"]:
        return f"(?:{letter}{_NUKTA}?|{_WITH_DOT[letter]})"
    vowel, glide = next(pair for n, pair in enumerate(_GLIDES) if found[f"glide{n}"])
    return f"(?:{vowel}|{glide})"


def either_spelling(pattern: str) -> str:
    """`pattern`, a regular expression, finding each Hindi word in it in every spelling. What
    stands in a character class or behind a look-behind, which must keep its width, is left."""
    if _ANY.search(pattern) is None:
        return pattern
    pattern = pattern.translate(_TWO_CHARACTERS)
    out: list[str] = []
    at = 0
    while at < len(pattern):
        if (kept := _kept(pattern, at)) > at:
            out.append(pattern[at:kept])
            at = kept
        elif found := _PIECE.match(pattern, at):
            out.append(_either(found))
            at = found.end()
        else:
            out.append(pattern[at])
            at += 1
    return "".join(out)


def _kept(pattern: str, at: int) -> int:
    """Where the escape, character class or look-behind that starts at `at` ends, or `at`."""
    if pattern[at] == "\\":
        return at + 2
    if pattern[at] == "[":
        end = at + (3 if pattern.startswith("[^", at) else 2)
        while pattern[end] != "]":
            end += 2 if pattern[end] == "\\" else 1
        return end + 1
    if pattern.startswith(("(?<=", "(?<!"), at):
        end = at + 1
        while pattern[end] != ")":
            end = max(_kept(pattern, end), end + 1)
        return end + 1
    return at


__all__ = ["either_spelling", "one_spelling"]
