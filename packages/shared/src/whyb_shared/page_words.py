"""What a client's website is read by, from `page_words.json`: which pages matter and which parts
of a page are its furniture (D-1348). The words are data so that a language or a habit of the web
is added without a change to the code that reads them."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import cache
from importlib import resources
from typing import Any, Final
from urllib.parse import unquote


@dataclass(frozen=True, slots=True)
class PageKind:
    """One sort of page. `rank` is its place in the file, the first being read first; `after` is
    how many pages of every earlier sort are read before the first of this one."""

    kind: str
    rank: int
    after: int
    words: re.Pattern[str]


@cache
def _raw() -> dict[str, Any]:
    raw: dict[str, Any] = json.loads(
        resources.files(__package__).joinpath("page_words.json").read_text(encoding="utf-8")
    )
    return raw


#: Letters and digits of any script with the marks and joiners that belong to them: `\w` alone
#: cuts a Telugu or Hindi word at each vowel sign.
_WORD: Final = re.compile(r"[\w\u0900-\u0963\u0966-\u0dff\u200c\u200d]+")
_CAPITAL: Final = re.compile(r"(?<=[a-z0-9])(?=[A-Z])|_")


def spoken(text: str) -> str:
    """`text` as its words alone, one space between them: "About-Us.html" and "about us" read
    alike as far as the words go."""
    return " ".join(_WORD.findall(_CAPITAL.sub(" ", unquote(text)))).casefold()


def _any_of(phrases: list[str]) -> re.Pattern[str]:
    """Any of the phrases as whole words of a `spoken` text."""
    said = sorted({spoken(phrase) or phrase for phrase in phrases}, key=len, reverse=True)
    if not said:
        return re.compile("(?!)")
    return re.compile(rf"(?:^|(?<=[ \n]))(?:{'|'.join(map(re.escape, said))})(?=[ \n]|$)")


@cache
def kinds() -> tuple[PageKind, ...]:
    return tuple(
        PageKind(entry["kind"], rank, int(entry.get("after", 0)), _any_of(entry["words"]))
        for rank, entry in enumerate(_raw()["kinds"])
    )


@cache
def phrases(name: str) -> re.Pattern[str]:
    """The list `name` as a pattern over a `spoken` text."""
    return _any_of(list(_raw()[name]))


@cache
def items(name: str) -> frozenset[str]:
    """The list `name` as it is written, for what is compared whole."""
    return frozenset(str(item) for item in _raw()[name])


@cache
def spoken_items(name: str) -> frozenset[str]:
    """The list `name`, each entry `spoken`, for what is compared whole."""
    return frozenset(spoken(str(item)) for item in _raw()[name])


__all__ = ["PageKind", "items", "kinds", "phrases", "spoken", "spoken_items"]
