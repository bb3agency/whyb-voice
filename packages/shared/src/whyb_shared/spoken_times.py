"""A clock time in the words people of a language say it in, from `spoken_style.json`.

A language's `spoken_times` is filled by the founder, and nobody else makes up a word of it. A time
that needs one he has not given stays in figures ("2:50 PM", `spoken_numbers`). What it holds:

- `parts`: the word for a part of the day, by the time that part begins ("12:00"). `other_parts`:
  words that say one too, so that none is added beside them.
- `hours`: the twelve hours, one first. `halves`: half past each of them. `hours_before_minutes`:
  the hours as they are said in front of minutes, where that is another way than `hours`.
- `minutes`: the 59 minutes, one first; left out where they are said in English.
- `hour`, `half_past`, `quarter_past`, `quarter_to`, `other`: how each is put together, from
  `{part}`, `{hour}`, `{half}`, `{next_hour}` and `{minute}`. One of the middle three that is left
  out is said as `other`. Each has two forms: `at` ("at two ten") and `told` ("it is two ten").
- `at_words`: what stands after a time in figures when something happens AT it. The `at` form takes
  its place. `at_words_of_an_hour`: those of them that also say "o'clock".
An empty word is one still to come.
"""

from __future__ import annotations

import re
import string
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from functools import cached_property
from typing import Any, Final

#: Each pattern and the fields it may hold.
PATTERNS: Final[Mapping[str, frozenset[str]]] = {
    "hour": frozenset({"part", "hour"}),
    "quarter_past": frozenset({"part", "hour"}),
    "half_past": frozenset({"part", "hour", "half"}),
    "quarter_to": frozenset({"part", "next_hour"}),
    "other": frozenset({"part", "hour", "minute"}),
}
#: Those a language cannot do without.
_NEEDED: Final = ("hour", "other")
_LISTS: Final[Mapping[str, int]] = {
    "hours": 12,
    "halves": 12,
    "hours_before_minutes": 12,
    "minutes": 59,
}
_OF_THE_QUARTER: Final = {0: "hour", 15: "quarter_past", 30: "half_past", 45: "quarter_to"}
_DAY_CLOCK: Final = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")
_TIME: Final = (
    r"(?<![\w.,/:₹])(?P<hour>1[0-2]|[1-9])(?::(?P<minute>[0-5]\d))?(?![\d:])"
    r"(?:\s*(?P<half>[ap])(?:\.\s?m\.|m(?![A-Za-z])))?"
)
#: How many words from a time may already say the part of the day.
_NEAR_WORDS: Final = 2
#: The first of the characters a held part of the day is written as (`hold`): private use.
_HELD: Final = 0xE200


def problems(block: Mapping[str, Any]) -> list[str]:
    """Why a `spoken_times` block cannot be used; empty when it can."""
    found: list[str] = []
    for name, count in _LISTS.items():
        words = block.get(name)
        wanted = name == "hours" or bool(words)
        if wanted and not (isinstance(words, list) and len(words) == count):
            found.append(f"`{name}` needs {count} places, one first.")
    parts = block.get("parts")
    if not (isinstance(parts, Mapping) and parts and all(_DAY_CLOCK.fullmatch(k) for k in parts)):
        found.append("`parts` needs a word for each part of the day, by the time it begins.")
    for name, fields in PATTERNS.items():
        pattern = block.get(name)
        if pattern is None and name not in _NEEDED:
            continue
        forms = pattern if isinstance(pattern, Mapping) else {}
        if set(forms) != {"at", "told"} or any(_fields(str(f)) - fields for f in forms.values()):
            found.append(f"`{name}` needs `at` and `told`, of {', '.join(sorted(fields))}.")
    return found


def _fields(pattern: str) -> set[str]:
    try:
        return {name for _, name, _, _ in string.Formatter().parse(pattern) if name is not None}
    except ValueError:
        return {pattern}


def _any_of(words: list[str]) -> str:
    return "|".join(re.escape(word) for word in sorted(words, key=len, reverse=True) if word)


@dataclass(frozen=True)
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

    def say(self, hour: int, minute: int, *, at: bool, part: str = "") -> str | None:
        """`hour` of twelve or of 24. `part` already in words, or empty to leave it out. None where
        a word it needs is still to come."""
        block, place = self.block, (hour - 1) % 12
        name = _OF_THE_QUARTER.get(minute, "other")
        name = name if name in block else "other"
        hours = block["hours"]
        if name == "other":
            hours = block.get("hours_before_minutes") or hours
        minutes = block.get("minutes")
        words = {
            "hour": hours[place],
            "half": (block.get("halves") or [""] * 12)[place],
            "next_hour": hours[(place + 1) % 12],
            "minute": (minutes[minute - 1] if minutes else self.in_words(minute)) if minute else "",
        }
        pattern = str(block[name]["at" if at else "told"])
        if not pattern or not all(words[field] for field in _fields(pattern) - {"part"}):
            return None
        return " ".join(pattern.format(part=part, **words).split())

    def at(self, hour: int, minute: int) -> str | None:
        """When something happens, with its part of the day: `hour` is of 24."""
        return self.say(hour, minute, at=True, part=self.part_of(hour, minute))

    def in_text(self, text: str, also_parts: tuple[str, ...] = ()) -> str:
        """`text` with its 12-hour clock times in words. The part of the day is said where the time
        shows which half it is in and no word beside it does. A "4" with nothing to say it is a time
        is left."""
        at_words = _any_of(self.block.get("at_words") or []) or "(?!)"
        after = rf"(?:\s*(?P<at>{at_words})(?![^\W\d_]))?"
        parts = (*self._parts, *also_parts)

        def said(found: re.Match[str]) -> str:
            # An "at" word as long as "o'clock" makes a bare figure a time; the case ending alone
            # ("4 కి") may follow any count.
            clock_word = found["at"] is not None and found["at"] in self._hour_words
            if found["minute"] is None and found["half"] is None and not clock_word:
                return found[0]
            hour, minute = int(found["hour"]) % 12, int(found["minute"] or 0)
            near = [
                *text[: found.start()].split()[-_NEAR_WORDS:],
                *text[found.end() :].split()[:_NEAR_WORDS],
            ]
            known = any(word.casefold() in beside.casefold() for beside in near for word in parts)
            part = ""
            if found["half"] and not known:
                part = self.part_of(hour + (12 if found["half"].lower() == "p" else 0), minute)
            words = self.say(hour, minute, at=found["at"] is not None, part=part)
            return found[0] if words is None else words

        return re.sub(_TIME + after, said, text, flags=re.IGNORECASE)

    @property
    def _hour_words(self) -> tuple[str, ...]:
        return tuple(self.block.get("at_words_of_an_hour") or ())

    @cached_property
    def _parts(self) -> tuple[str, ...]:
        words = (*self.block["parts"].values(), *(self.block.get("other_parts") or ()))
        return tuple(dict.fromkeys(str(word) for word in words if word))

    @cached_property
    def _part_of_a_time(self) -> re.Pattern[str]:
        """A part of the day in front of a time in words."""
        lists = ("hours", "halves", "hours_before_minutes")
        begins = _any_of([str(word) for name in lists for word in self.block.get(name) or ()])
        return re.compile(rf"(?P<part>{_any_of(list(self._parts))})(?=\s+(?:{begins}))")

    def hold(self, text: str) -> str:
        """`text` with the part of the day of each time kept from the swaps of everyday words, so
        that a time is said one way wherever it comes from. `put_back` undoes it."""
        return self._part_of_a_time.sub(
            lambda found: chr(_HELD + self._parts.index(found["part"])), text
        )

    def put_back(self, text: str) -> str:
        for place, part in enumerate(self._parts):
            text = text.replace(chr(_HELD + place), part)
        return text


__all__ = ["PATTERNS", "SpokenTimes", "problems"]
