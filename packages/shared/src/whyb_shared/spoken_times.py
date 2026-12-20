"""A clock time in the words people of a language say it in, from `spoken_style.json`.

A language's `spoken_times` is filled by the founder. Until it is, a time goes to the voice in
figures ("2:10 PM", `spoken_numbers`). What it holds:

- `parts`: the word for a part of the day, by the time that part begins ("12:00").
- `hours`: the twelve hours, one first. `minutes`: the 59 minutes, one first, or left out where
  minutes are said in English.
- `hour`, `quarter_past`, `half_past`, `quarter_to`, `other`: how each is put together, from
  `{part}`, `{hour}`, `{next_hour}` and `{minute}`.
- `exceptions`: times said in a word of their own, by clock ("1:30"), with `{part}` where it goes.
- `endings`: a word after the time that is joined to it, and what it becomes there.
"""

from __future__ import annotations

import re
import string
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from typing import Any, Final

#: Each pattern and the fields it may hold.
PATTERNS: Final[Mapping[str, frozenset[str]]] = {
    "hour": frozenset({"part", "hour"}),
    "quarter_past": frozenset({"part", "hour"}),
    "half_past": frozenset({"part", "hour"}),
    "quarter_to": frozenset({"part", "next_hour"}),
    "other": frozenset({"part", "hour", "minute"}),
}
_OF_THE_QUARTER: Final = {0: "hour", 15: "quarter_past", 30: "half_past", 45: "quarter_to"}
_CLOCK: Final = re.compile(r"(?:1[0-2]|[1-9]):[0-5]\d")
_DAY_CLOCK: Final = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")
_TIME: Final = (
    r"(?<![\w.,/:₹])(?P<hour>1[0-2]|[1-9])(?::(?P<minute>[0-5]\d))?(?![\d:])"
    r"(?:\s*(?P<half>[ap])(?:\.\s?m\.|m\b))?"
)
#: How many words from a time may already say the part of the day.
_NEAR_WORDS: Final = 2


def problems(block: Mapping[str, Any]) -> list[str]:
    """Why a `spoken_times` block cannot be used; empty when it can."""
    found: list[str] = []
    hours, minutes, parts = block.get("hours"), block.get("minutes"), block.get("parts")
    if not (isinstance(hours, list) and len(hours) == 12 and all(hours)):
        found.append("`hours` needs the twelve hours, one first.")
    if minutes and not (isinstance(minutes, list) and len(minutes) == 59 and all(minutes)):
        found.append("`minutes` needs all 59, one first, or none.")
    if not (isinstance(parts, Mapping) and parts and all(_DAY_CLOCK.fullmatch(k) for k in parts)):
        found.append("`parts` needs a word for each part of the day, by the time it begins.")
    for name, fields in PATTERNS.items():
        if not (pattern := block.get(name)) or _fields(str(pattern)) - fields:
            found.append(f"`{name}` needs a pattern of {', '.join(sorted(fields))}.")
    for clock, said in (block.get("exceptions") or {}).items():
        if not _CLOCK.fullmatch(clock) or _fields(said) - {"part"}:
            found.append(f"`exceptions` has {clock}, which is not a time like 1:30.")
    return found


def _fields(pattern: str) -> set[str]:
    try:
        return {name for _, name, _, _ in string.Formatter().parse(pattern) if name is not None}
    except ValueError:
        return {pattern}


@dataclass(frozen=True, slots=True)
class SpokenTimes:
    """One language's way of saying a time."""

    block: Mapping[str, Any]
    #: Says a count of minutes where the language gives no words of its own.
    in_words: Callable[[int], str]

    def part_of(self, hour: int, minute: int) -> str:
        """The word for the part of the day at this time of a 24-hour day."""
        begins = sorted(self.block["parts"])
        at = f"{hour:02d}:{minute:02d}"
        # Before the first part of the day it is still the last one's.
        return str(self.block["parts"][max((b for b in begins if b <= at), default=begins[-1])])

    def say(self, hour: int, minute: int, *, part: str = "") -> str:
        """`hour` of twelve or of 24; `part` already in words, or empty to leave it out."""
        hours, twelve = self.block["hours"], hour % 12 or 12
        own = (self.block.get("exceptions") or {}).get(f"{twelve}:{minute:02d}")
        minutes = self.block.get("minutes")
        said = str(own or self.block[_OF_THE_QUARTER.get(minute, "other")]).format(
            part=part,
            hour=hours[twelve - 1],
            next_hour=hours[twelve % 12],
            minute=(minutes[minute - 1] if minutes else self.in_words(minute)) if minute else "",
        )
        return " ".join(said.split())

    def in_text(self, text: str, also_parts: tuple[str, ...] = ()) -> str:
        """`text` with its 12-hour clock times in words. The part of the day is said where the time
        shows which half it is in and no word beside it does. A bare "4" is no time."""
        endings = self.block.get("endings") or {}
        joined = "|".join(re.escape(word) for word in sorted(endings, key=len, reverse=True))
        after = rf"(?:\s*(?P<ending>{joined})(?=[\s.,?!]|$))?" if joined else r"(?P<ending>(?!))?"
        parts = (*(str(word) for word in self.block["parts"].values()), *also_parts)

        def said(found: re.Match[str]) -> str:
            if found["minute"] is None and found["half"] is None:
                return found[0]
            hour, minute = int(found["hour"]) % 12, int(found["minute"] or 0)
            near = [
                *text[: found.start()].split()[-_NEAR_WORDS:],
                *text[found.end() :].split()[:_NEAR_WORDS],
            ]
            known = any(word and word in beside.casefold() for beside in near for word in parts)
            part = ""
            if found["half"] and not known:
                part = self.part_of(hour + (12 if found["half"].lower() == "p" else 0), minute)
            return self.say(hour, minute, part=part) + str(endings.get(found["ending"], ""))

        return re.sub(_TIME + after, said, text, flags=re.IGNORECASE)


__all__ = ["PATTERNS", "SpokenTimes", "problems"]
