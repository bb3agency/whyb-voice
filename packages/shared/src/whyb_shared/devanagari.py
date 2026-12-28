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

_NUKTA: Final = chr(0x093C)
_VIRAMA: Final = chr(0x094D)
_TILT, _DOT = chr(0x0901), chr(0x0902)


def _from_to(*ends: tuple[int, int]) -> str:
    """Runs of letters, by their first and last, as the inside of a character class."""
    return "".join(f"{chr(first)}-{chr(last)}" for first, last in ends)


#: Letters Unicode has with their dot as one character too, by that character.
_DOTTED: Final = {
    chr(0x0958 + n): chr(plain)
    for n, plain in enumerate((0x0915, 0x0916, 0x0917, 0x091C, 0x0921, 0x0922, 0x092B))
}
_WITH_DOT: Final = {plain: dotted for dotted, plain in _DOTTED.items()}
#: The stops of each row of the alphabet: k, c, retroflex t, t and p.
_K, _C, _TT, _T, _P = (
    (0x0915, 0x0918),
    (0x091A, 0x091D),
    (0x091F, 0x0922),
    (0x0924, 0x0927),
    (0x092A, 0x092D),
)
_S: Final = (0x0936, 0x0938)
#: Each nasal whose half form is only another way of writing the dot above, and the letters it is
#: that before. The dental one is used for its neighbours' as well.
_HALF_NASALS: Final = "|".join(
    f"{chr(nasal)}{_VIRAMA}(?=[{_from_to(*before)}])"
    for nasal, before in (
        (0x0919, (_K,)),
        (0x091E, (_C,)),
        (0x0923, (_TT,)),
        (0x0928, (_K, _C, _TT, _T, _P, _S)),
        (0x092E, (_P,)),
    )
)
_NASALS: Final = "".join(map(chr, (0x0919, 0x091E, 0x0923, 0x0928, 0x092E)))
_ANY_NASAL: Final = f"(?:[{_TILT}{_DOT}]|[{_NASALS}]{_VIRAMA})"
_CONSONANTS: Final = _from_to((0x0915, 0x0939))
_INSIDE_A_WORD: Final = f"(?<=[{_from_to((0x0904, 0x094C), (0x0958, 0x0961))}])"
#: Vowels that are written alone or behind the glide inside a word, each with its glide form.
_GLIDES: Final = (
    (chr(0x090F), chr(0x092F) + chr(0x0947)),
    (chr(0x0908), chr(0x092F) + chr(0x0940)),
)
_ANY: Final = re.compile(f"[{_from_to((0x0900, 0x097F))}]")

_PIECE: Final = re.compile(
    rf"(?P<nasal>{_HALF_NASALS}|[{_TILT}{_DOT}](?=[{_CONSONANTS}]))"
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
    if text.isascii():
        return text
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
