"""Names kept as the owner typed them in the lines a writer writes.

A writer told to write in a call language's own letters took a brand in capitals for initials and
spelled it there, letter by letter, which a voice then reads out as letters (2 Jan 2027). A name
is the owner's: it stays in English letters, as they typed it, in every call language that takes
English words so. Hindi writes every word in its own letters (`spoken_guard.OWN_LETTER_LANGUAGES`),
where only the business's and the agent's names may stay.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Sequence
from functools import lru_cache
from typing import Final

from whyb_shared.call_script import CallScript
from whyb_shared.call_words import Live, generation, table
from whyb_shared.spoken_guard import OWN_LETTER_LANGUAGES, has_indic_letters

#: Each English letter's name, by the language whose letters it is written in.
_LETTERS: Final = Live(lambda: table("typed_names._LETTERS"))
#: The Indian scripts stand in Unicode in blocks of this size, each sound at the same place in its
#: block, so a letter's name listed for one is read in the others by its place.
_BLOCK: Final = 0x80
_DEVANAGARI: Final = 0x0900
_TELUGU: Final = 0x0C00
#: The most names a writer is told of.
_TOLD: Final = 8
_BETWEEN: Final = r"[\s.\-\u200c\u200d]*"
_CAPITALS: Final = re.compile(r"(?<![\w'])[A-Z][A-Z0-9&]{2,}(?![\w'])")
#: A word of a name, three letters at least: of fewer, the letters may be another word.
_NAME_WORD: Final = re.compile(r"(?<![\w'])[A-Z][A-Za-z0-9]{2,}(?![\w'])")


def typed_names(
    owner_text: str, *, business_name: str = "", agent_name: str = "", language: str = ""
) -> tuple[str, ...]:
    """The names lines in `language` keep in English letters: the business's and the agent's, and
    each word the owner typed in capitals."""
    given = [n.strip() for n in (business_name, agent_name) if n.strip() and n.isascii()]
    if language.split("-")[0].casefold() not in OWN_LETTER_LANGUAGES:
        given += _CAPITALS.findall(owner_text)
    return tuple(dict.fromkeys(given))


def names_note(names: Sequence[str]) -> str:
    """What a writer of lines in an Indian language is told of `names`; "" for none."""
    if not names:
        return ""
    return (
        "Names stay as typed, in English letters, never spelled out letter by letter: "
        f"{'; '.join(names[:_TOLD])}."
    )


@lru_cache(maxsize=512)
def _spelled(name: str, block: int, _edition: int) -> re.Pattern[str] | None:
    """`name` with each letter said by its name, in the letters of `block`. `_edition` is the
    word file's, so an edited list is read."""
    letters = _LETTERS().get("hi" if block == _DEVANAGARI else "te", {})
    shift = 0 if block == _DEVANAGARI else block - _TELUGU
    parts = []
    for char in name.casefold():
        said = char if char.isdigit() else letters.get(char)
        if not said:
            return None
        placed = "".join(c if c.isascii() else chr(ord(c) + shift) for c in said)
        parts.append(f"(?:{placed})")
    own = f"[{chr(block)}-{chr(block + _BLOCK - 1)}]"
    return re.compile(rf"(?<!{own}){_BETWEEN.join(parts)}")


def with_names_as_typed(line: str, names: Iterable[str]) -> str:
    """`line` with each of `names` that it spells out letter by letter put back as typed."""
    blocks = {ord(c) - ord(c) % _BLOCK for c in line if has_indic_letters(c)}
    for name in names:
        for word in _NAME_WORD.findall(name):
            for block in blocks:
                spelled = _spelled(word, block, generation())
                if spelled is not None:
                    line = spelled.sub(word, line)
    return line


def script_names_as_typed(
    script: CallScript, paths: dict[str, str], names: Sequence[str]
) -> dict[str, str]:
    """The lines of `paths` (path, what it says) that spell a name out, as they read mended. An
    opening whose words that say a notice would change is left: they are kept beside the line
    and must stay in it."""
    notices = [
        said
        for kept in (script.opening_notices, script.outbound_opening_notices)
        for said in (kept.ai, kept.recording)
        if said
    ]
    return {
        path: mended
        for path, said in paths.items()
        if (mended := with_names_as_typed(said, names)) != said
        and not any(n in said and n not in mended for n in notices)
    }


__all__ = ["names_note", "script_names_as_typed", "typed_names", "with_names_as_typed"]
