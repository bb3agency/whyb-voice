"""A clock time and a date in the words people of a language say it in, from `spoken_style.json`.

A language's `spoken_times` is filled by the founder, and nobody else makes up a word of it. A time
that needs one he has not given stays in figures ("2:50 PM", `spoken_numbers`). What it holds:

- `parts`: the word for a part of the day, by the time that part begins ("12:00"). `other_parts`:
  words that say one too, so that none is added beside them.
- `hours`: the twelve hours, one first. `halves`: half past each of them.
  `hours_before_minutes`: the hours as they are said in front of minutes, where that is another
  way than `hours`.
- `minutes`: the 59 minutes, one first; left out where they are said in English.
- `whole_at`, `whole_told`: a whole hour as it stands, where putting it together would not do.
  `whole_joined`: the same in front of one of `joined_words` ("from", "until").
- `hour`, `half_past`, `quarter_past`, `quarter_to`, `other`: how each is put together, from
  `{part}`, `{hour}`, `{whole}`, `{half}`, `{next_hour}` and `{minute}`. One of the middle three
  that is left out is said as `other`. Each has two forms: `at` ("at two
  ten") and `told` ("it is two ten"). A third, `joined`, is for a language whose time changes in
  front of one of `joined_words`; without it the other two stand there as they are.
- `at_words`: what stands after a time in figures when something happens AT it. The `at` form takes
  its place. `at_words_of_an_hour`: those of them that also say "o'clock".
An empty word is one still to come.

`spoken_days` holds its days: `weekdays` (Monday first), `months`, `near` (today, tomorrow, the day
after), and how a `date`, a `month_day` and either with a time (`near_at`, `date_at`) are put
together.
"""

from __future__ import annotations

import re
import string
import unicodedata
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date
from functools import cached_property
from typing import Any, Final

#: Each pattern and the fields it may hold.
PATTERNS: Final[Mapping[str, frozenset[str]]] = {
    "hour": frozenset({"part", "hour", "whole"}),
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
    "whole_at": 12,
    "whole_told": 12,
    "whole_joined": 12,
    "hours_before_minutes": 12,
    "minutes": 59,
}
_OF_THE_QUARTER: Final = {0: "hour", 15: "quarter_past", 30: "half_past", 45: "quarter_to"}
_DAY_CLOCK: Final = re.compile(r"(?:[01]\d|2[0-3]):[0-5]\d")
#: Not one end of a range ("9am-6pm"): said in words, the dash between them is not.
_TIME: Final = (
    r"(?<![\w.,/:₹])(?<![\dmM][-\u2013])(?P<hour>1[0-2]|[1-9])(?::(?P<minute>[0-5]\d))?(?![\d:])"
    r"(?:\s*(?P<half>[ap])(?:\.\s?m\.|m(?![A-Za-z])))?(?![-\u2013]\d)"
)
#: The hour that opens a range, in front of a bare one that closes it ("10 - 12 o'clock").
_FROM_AN_HOUR: Final = re.compile(r"(?<![\w.,/:₹])\d{1,2}\s[-\u2013]\s$")
#: A vowel sign or another mark written on the letter before it, in any script of India. It is no
#: letter to `re`, so without it a short word "ends" in the middle of a longer one.
_VOWEL_SIGN: Final = (
    "["
    + "".join(ch for ch in map(chr, range(0x0900, 0x0D80)) if unicodedata.category(ch)[0] == "M")
    + "]"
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
        written = {field for form in forms.values() for field in _fields(str(form))}
        if set(forms) - {"joined"} != {"at", "told"} or written - fields:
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

    def say(
        self, hour: int, minute: int, *, at: bool, part: str = "", joined: bool = False
    ) -> str | None:
        """`hour` of twelve or of 24. `part` already in words, or empty to leave it out. None where
        a word it needs is still to come."""
        block, place = self.block, (hour - 1) % 12
        name = _OF_THE_QUARTER.get(minute, "other")
        name = name if name in block else "other"
        hours = block["hours"]
        if name == "other":
            hours = block.get("hours_before_minutes") or hours
        minutes = block.get("minutes")
        whole = "whole_at" if at else "whole_joined" if joined else "whole_told"
        words = {
            "hour": hours[place],
            "whole": (block.get(whole) or [""] * 12)[place],
            "half": (block.get("halves") or [""] * 12)[place],
            "next_hour": hours[(place + 1) % 12],
            "minute": (minutes[minute - 1] if minutes else self.in_words(minute)) if minute else "",
        }
        forms = block[name]
        pattern = str(forms["joined" if joined and "joined" in forms else "at" if at else "told"])
        if not pattern or not all(words[field] for field in _fields(pattern) - {"part"}):
            return None
        return " ".join(pattern.format(part=part, **words).split())

    def count(self, number: int) -> str:
        """A day of the month, said as minutes are but for the "oh" in front of a single figure."""
        if number < 10:
            return str((self.block.get("hours_before_minutes") or self.block["hours"])[number - 1])
        minutes = self.block.get("minutes")
        return str(minutes[number - 1]) if minutes else self.in_words(number)

    def at(self, hour: int, minute: int) -> str | None:
        """When something happens, with its part of the day: `hour` is of 24."""
        return self.say(hour, minute, at=True, part=self.part_of(hour, minute))

    def in_text(self, text: str, also_parts: tuple[str, ...] = ()) -> str:
        """`text` with its 12-hour clock times in words. The part of the day is said where the time
        shows which half it is in and no word beside it does. A "4" with nothing to say it is a time
        is left."""
        at_words = _any_of(self.block.get("at_words") or []) or "(?!)"
        after = rf"(?:\s*(?P<at>{at_words})(?![^\W\d_]|{_VOWEL_SIGN}))?"
        parts = (*self._parts, *also_parts)

        def said(found: re.Match[str]) -> str:
            # An "at" word as long as "o'clock" makes a bare figure a time; the case ending alone
            # ("4 కి") may follow any count.
            clock_word = found["at"] is not None and found["at"] in self._hour_words
            bare = found["minute"] is None and found["half"] is None
            # The end of a range is said with its beginning (`spoken_numbers._bare_range`).
            if bare and (not clock_word or _FROM_AN_HOUR.search(text, 0, found.start())):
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
            follows = text[found.end() :].split(maxsplit=1)[:1]
            joined = any(word in (self.block.get("joined_words") or ()) for word in follows)
            words = self.say(hour, minute, at=found["at"] is not None, part=part, joined=joined)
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
        lists = ("hours", "halves", "whole_at", "whole_told", "hours_before_minutes")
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


@dataclass(frozen=True)
class SpokenDays:
    """One language's way of saying a day."""

    block: Mapping[str, Any]
    #: A day of the month in words.
    count: Callable[[int], str]
    #: The English names, as a model writes them: Monday first, January first.
    english_weekdays: tuple[str, ...]
    english_months: tuple[str, ...]

    def dated(self, day: date) -> str:
        return str(self.block["date"]).format(
            weekday=self.block["weekdays"][day.weekday()],
            month=self.block["months"][day.month - 1],
            day=self.count(day.day),
        )

    def at(self, day: date, time: str, *, today: date) -> str:
        """`day` with a `time` already in words: the near days by name, the others by date."""
        near, ahead = self.block["near"], (day - today).days
        if 0 <= ahead < len(near):
            return str(self.block["near_at"]).format(day=near[ahead], time=time)
        return str(self.block["date_at"]).format(day=self.dated(day), time=time)

    def in_text(self, text: str) -> str:
        """`text` with its dates and English day names in this language's words. Always by date and
        never "tomorrow": the sentence around it may be the answer to what day it is."""
        out = self._iso.sub(self._iso_said, text)
        out = self._dated.sub(self._date_said, out)
        return self._weekday_alone.sub(
            lambda found: self._weekday(found[0]) + self._apart(found), out
        )

    @staticmethod
    def _apart(found: re.Match[str]) -> str:
        """An ending written against an English word stands apart from ours."""
        after = found.string[found.end() : found.end() + 1]
        return " " if after and not after.isascii() else ""

    def _weekday(self, written: str) -> str:
        begins = written[:3].casefold()
        place = next(i for i, d in enumerate(self.english_weekdays) if d[:3].casefold() == begins)
        return str(self.block["weekdays"][place])

    def _month(self, written: str) -> int:
        if written in self.block["months"]:
            return int(self.block["months"].index(written))
        begins = written[:3].casefold()
        return next(i for i, m in enumerate(self.english_months) if m[:3].casefold() == begins)

    def _iso_said(self, found: re.Match[str]) -> str:
        try:
            return self.dated(date.fromisoformat(found[0])) + self._apart(found)
        except ValueError:
            return found[0]

    def _date_said(self, found: re.Match[str]) -> str:
        number = int(found["day"] or found["day_after"])
        if not 1 <= number <= 31:
            return found[0]
        said = {
            "month": self.block["months"][self._month(found["month"] or found["month_first"])],
            "day": self.count(number),
        }
        if not found["weekday"]:
            return str(self.block["month_day"]).format(**said) + self._apart(found)
        weekday = found["weekday"]
        if weekday not in self.block["weekdays"]:
            weekday = self._weekday(weekday)
        return str(self.block["date"]).format(weekday=weekday, **said) + self._apart(found)

    _iso = re.compile(r"(?<![\w-])\d{4}-\d{2}-\d{2}(?![\d-]|T\d)")

    @cached_property
    def _weekday_alone(self) -> re.Pattern[str]:
        return re.compile(
            rf"(?<![A-Za-z])(?:{_any_of(list(self.english_weekdays))})(?![A-Za-z])", re.IGNORECASE
        )

    @cached_property
    def _dated(self) -> re.Pattern[str]:
        days = [*self.english_weekdays, *(d[:3] for d in self.english_weekdays)]
        months = [*self.english_months, *(m[:3] for m in self.english_months), "Sept"]
        weekday = _any_of([*days, *self.block["weekdays"]])
        month = _any_of([*months, *self.block["months"]])
        # Not inside a word of either script: a vowel sign is no letter to a pattern.
        begins = r"(?<![^\s,;(\"'])"
        suffix = r"(?:st|nd|rd|th)?(?![A-Za-z])"
        return re.compile(
            rf"(?:{begins}(?P<weekday>{weekday})\.?,?\s+)?"
            rf"(?:(?<![\w:.,/₹])(?P<day>\d{{1,2}}){suffix}\s+(?:of\s+)?"
            rf"(?P<month>{month})(?![A-Za-z])"
            rf"|{begins}(?P<month_first>{month})\s+(?P<day_after>\d{{1,2}})(?![\d:]){suffix})",
            re.IGNORECASE,
        )


__all__ = ["PATTERNS", "SpokenDays", "SpokenTimes", "problems"]
