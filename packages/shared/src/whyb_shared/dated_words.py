"""A note about a call names its days by date: "Call them back on 21 December", never "tomorrow".

A note is read for weeks, and "tomorrow" or "next year" then points at the wrong day (founder,
2 Jan 2027). The prompt asks the model for dates; this puts right what it still writes, worked out
from the day of the call. The phrases are English grammar, in `dated_words.json`.

Left alone: words inside quotation marks, which are somebody's own; a name such as "Tomorrow Foods";
and weekdays ("next Friday" is two different days to two people), which only the model, with the
whole call before it, can settle."""

from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta
from functools import cache
from importlib import resources
from typing import Any, Final

import whyb_shared
from whyb_shared.calling_window import ist_wall_clock

_QUOTED: Final = re.compile(r"\"[^\"]*\"|“[^”]*”")
_SENTENCE_START: Final = re.compile(r"(?:^|[.!?:]\s+|\n\s*)$")


@cache
def _words() -> dict[str, Any]:
    held: dict[str, Any] = json.loads(
        resources.files(whyb_shared).joinpath("dated_words.json").read_text(encoding="utf-8")
    )
    return held


@cache
def _pattern() -> re.Pattern[str]:
    words = _words()

    def either(options: list[str]) -> str:
        longest_first = sorted(options, key=len, reverse=True)
        return "|".join(re.escape(o).replace(r"\ ", r"\s+") for o in longest_first)

    return re.compile(
        rf"(?P<before>\b(?:{either([*words['leading'], *words['leading_wide']])})\s+)?"
        rf"\b(?P<said>{either(list(words['phrases']))})"
        rf"(?:\s+(?P<part>{either(words['parts'])}))?\b(?P<whose>['\u2019]s\b)?",
        re.IGNORECASE,
    )


@cache
def _spoken_of() -> re.Pattern[str]:
    return re.compile(rf"\s+(?:{'|'.join(_words()['spoken_of_by'])})\b")


def has_day_words(note: str) -> bool:
    return _pattern().search(note) is not None


def dated(note: str, *, called_at: datetime) -> str:
    """`note` with every day counted from the call written as its date in India."""
    called = ist_wall_clock(called_at).date()
    out, at = [], 0
    for quote in _QUOTED.finditer(note):
        out += [_dated(note[at : quote.start()], called, note[:at]), quote.group()]
        at = quote.end()
    return "".join([*out, _dated(note[at:], called, note[:at])])


def _dated(words: str, called: date, earlier: str) -> str:
    def say(found: re.Match[str]) -> str:
        before, said = found["before"] or "", found["said"]
        opens = _SENTENCE_START.search(earlier + words[: found.start()]) is not None
        named = re.match(r"\s+[A-Z]", words[found.end() :]) is not None
        if said[0].isupper() and (not opens or before or named):
            return found.group()
        # "Next week is better": the week is what is spoken of, so it takes no "in".
        alone = bool(found["whose"]) or _spoken_of().match(words, found.end()) is not None
        written = _written(said, found["part"], called, before=before, alone=alone)
        written += found["whose"] or ""
        if opens and not before:
            written = written[0].upper() + written[1:]
        return before + written

    return _pattern().sub(say, words)


def _written(said: str, part: str | None, called: date, *, before: str, alone: bool) -> str:
    words = _words()
    phrase = words["phrases"][" ".join(said.lower().split())]
    lead = " ".join(before.lower().split())
    kind, values = _counted(phrase, called)
    part = phrase.get("part") or part
    if kind == "day" and part:
        kind, values = "part", {**values, "part": part.lower()}
    wide = lead in words["leading_wide"]
    bare = alone or lead in words["leading"] or (wide and kind in ("month", "year"))
    written: str = words["said"][kind][bare].format(**values)
    return written


def _counted(phrase: dict[str, Any], called: date) -> tuple[str, dict[str, str]]:
    if "years" in phrase:
        return "year", {"year": str(called.year + phrase["years"])}
    if "months" in phrase:
        over = called.year * 12 + called.month - 1 + phrase["months"]
        first = date(over // 12, over % 12 + 1, 1)
        return "month", {"month": f"{first:%B}{_year(first, called)}"}
    if "weeks" in phrase:
        monday = called - timedelta(days=called.weekday()) + timedelta(weeks=phrase["weeks"])
        return "week", {"day": _day(monday, called)}
    return "day", {"day": _day(called + timedelta(days=phrase["days"]), called)}


def _day(day: date, called: date) -> str:
    return f"{day.day} {day:%B}{_year(day, called)}"


def _year(day: date, called: date) -> str:
    """The year, where it is not the call's own."""
    return "" if day.year == called.year else f" {day.year}"


__all__ = ["dated", "has_day_words"]
