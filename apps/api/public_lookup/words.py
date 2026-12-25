"""What may be asked of the outside, and what of its answer an agent may read (D-1164).

A page is written by anybody. What can be taken out of it in code is taken out here: our own
prompt markers, addresses, and anything that could be a phone, account or payment number. What
cannot is why an agent that has just read a page may not act until the caller speaks again
(`voice_worker/tools.py`).
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable, Sequence
from datetime import date
from typing import Final

from whyb_shared.engine import neutralise_markers

from apps.api.public_lookup.sources import Extract
from apps.api.retrieval.cache import QuestionNotCacheableError, normalise

#: The most of one page, and of all of them, an agent reads while a caller waits.
PAGE_CHARS: Final = 500
ALL_CHARS: Final = 1200
#: Of a page's text, what is cleaned at all: far more than the `PAGE_CHARS` kept.
_READ_CHARS: Final = 4000

_SPACE: Final = re.compile(r"\s+")
#: Zero-width and direction marks, which hide a number from the patterns below.
_HIDDEN: Final = re.compile(r"[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]")
_ADDRESS: Final = re.compile(
    r"(?:https?://|www\.)\S+"
    # An email or a UPI id, and a bare domain with whatever follows it. Each starts only where
    # a run of its characters starts, or a long run is read to its end from every letter.
    r"|(?<![\w.+-])[\w.+-]+@[\w.-]+"
    r"|(?<![a-z0-9-])(?<![a-z0-9-]\.)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b(?:/\S*)?",
    re.IGNORECASE,
)
_DATE: Final = re.compile(
    r"(?<!\d)(?:\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]\d{4})(?!\d)"
)
#: Nine digits or more with nothing but phone punctuation between them. A comma ends the run, so
#: an amount in lakhs stays.
_LONG_NUMBER: Final = re.compile(r"\+?\(?\d(?:[ ().\-]{0,3}\d){8,}")


class QuestionRefusedError(Exception):
    """This question may not leave. `reason` is ours and safe to log."""

    def __init__(self, reason: str) -> None:
        super().__init__(reason)
        self.reason = reason


def _holds(question: str, name: str) -> bool:
    """`name`, folded as `question` is, stands in it as whole words."""
    try:
        wanted = normalise(name)
    except QuestionNotCacheableError:
        return False
    return len(wanted) > 2 and f" {wanted} " in f" {question} "


def assert_may_leave(text: str, *, ours: Iterable[str], callers: Iterable[str]) -> None:
    """Refuse a question that carries something personal, or that is about the business itself:
    the web never answers for it. `ours` is what the business is called, `callers` what the
    person on the line is."""
    try:
        asked = normalise(text)
    except QuestionNotCacheableError as refused:
        raise QuestionRefusedError("personal" if text.strip() else "empty") from refused
    if any(_holds(asked, name) for name in ours):
        raise QuestionRefusedError("about_the_business")
    if any(_holds(asked, name) for name in callers):
        raise QuestionRefusedError("personal")


def cleaned(text: str) -> str:
    """`text` with what an agent must never repeat from a page taken out of it."""
    plain = _HIDDEN.sub("", unicodedata.normalize("NFKC", text))
    plain = _ADDRESS.sub(" ", plain)
    out, at = [], 0
    for when in _DATE.finditer(plain):
        out += [_LONG_NUMBER.sub(" ", plain[at : when.start()]), when.group()]
        at = when.end()
    out.append(_LONG_NUMBER.sub(" ", plain[at:]))
    return neutralise_markers(_SPACE.sub(" ", "".join(out)).strip())


def age(dated: date, today: date) -> str:
    days = (today - dated).days
    if days <= 0:
        return "today"
    return "yesterday" if days == 1 else f"{days} days old"


def passages(extracts: Sequence[Extract], *, today: date, must_be_dated: bool) -> str:
    """The pages as the agent reads them, each with its date and how old it is. One with no date
    is left out where the answer is worth nothing without it."""
    told: list[str] = []
    room = ALL_CHARS
    for extract in extracts:
        if must_be_dated and extract.dated is None:
            continue
        words = cleaned(extract.text[:_READ_CHARS])[: min(PAGE_CHARS, room)].strip()
        if not words:
            continue
        when = (
            f"{extract.dated.isoformat()}, {age(extract.dated, today)}"
            if extract.dated is not None
            else "no date given"
        )
        told.append(f"[{cleaned(extract.site) or 'a web page'}; {when}] {words}")
        room -= len(words)
        if room <= 0:
            break
    return "\n".join(told)


__all__ = [
    "ALL_CHARS",
    "PAGE_CHARS",
    "QuestionRefusedError",
    "age",
    "assert_may_leave",
    "cleaned",
    "passages",
]
