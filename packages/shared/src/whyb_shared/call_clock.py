"""The time, as an agent on a call is told it, and what a caller's own words say of a time.

THE CLOCK. The instructions carry the day a call began and no time: they are read once, and a call
lasts up to twenty minutes. So each request to the model carries one line with the time now
(`clock_line`), in front of the caller's last words. There and not among the instructions, because
the model's provider charges a tenth for what it has read before and that ends at the first
difference; and not kept, so no old time is left to be read as the present one. Never last: what
stands last is answered, and a platform that added the time to a turn had its agent read it out
("[It is 11:03 am now.]", 11 Oct 2026, D-739).

THE TIME ITSELF is never left to the model once it is asked for. `asks_the_time` hears the question
and `time_now` is the whole answer, off the clock and in the founder's words. The model told a
caller "two forty-four pm" at 2:44 in the morning with the right time in front of it (27 Dec 2026,
D-1243).

THE CALLER'S WORDS. `read_when` finds a wait ("10 minutes") and a clock ("2:10") in them, which is
what a time the model gives is held against. The words are data (`call_words.json`).
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Final

from whyb_shared.call_words import Live, LivePattern, say, table
from whyb_shared.call_words import words as word_list
from whyb_shared.calling_window import clock_words, ist_wall_clock
from whyb_shared.devanagari import one_spelling
from whyb_shared.spoken_numbers import times_in, whole_in_words

CLOCK_RULE: Final = "Say the time only if they ask."
BOOKED_RULE: Final = (
    "If they want another time, book that time with the same tool before you agree to it, or the "
    "old one stands."
)


def clock_line(now: datetime, *, booked_for: str = "") -> str:
    """What the model is told with every turn. `booked_for`: the call back booked on this call."""
    at = ist_wall_clock(now)
    line = f"For you only: now {clock_words(at)}, {at:%A} {at.day} {at:%B}, India. {CLOCK_RULE}"
    return f"{line} Call back booked for {booked_for}. {BOOKED_RULE}" if booked_for else line


def with_clock(messages: Sequence[Any], line: Any) -> list[Any]:
    """`messages` with `line` in front of what the caller has said since the agent last spoke.
    Unchanged behind a tool's answer, which brings the time itself (`told_at`): a line there would
    be read as the caller's, and one further back would have the whole answer charged again."""
    at = len(messages)
    while at and _is_theirs(messages[at - 1]):
        at -= 1
    return [*messages[:at], line, *messages[at:]] if at < len(messages) else list(messages)


def _is_theirs(message: Any) -> bool:
    return isinstance(message, dict) and message.get("role") in ("user", "developer")


def told_at(answer: Mapping[str, Any], now: datetime) -> dict[str, Any]:
    """A tool's answer with the time it came, for a caller who asked two things at once."""
    return {**answer, "time_in_india": clock_words(ist_wall_clock(now))}


#: In the name of the tool that puts a number on the do-not-call list, which calls off every call
#: back it was promised and answers `recorded` (`apps/api/worker/in_call_tools.py`).
_STOPS_CALLS: Final = "do_not_call"


def booked_on_this_call(answers: Iterable[tuple[str, str]]) -> str:
    """The time of the call back that stands, from each call-back tool's name and answer (JSON) in
    the order they came; empty when none does."""
    stands = ""
    for name, answer in answers:
        if "return_call" not in name and _STOPS_CALLS not in name:
            continue
        try:
            held: Any = json.loads(answer)
        except ValueError:
            continue
        if not isinstance(held, Mapping):
            continue
        if held.get("status") == "booked":
            stands = str(held.get("booked_for") or stands)
        elif held.get("status") in ("cancelled", "recorded"):
            stands = ""
    return stands


_ASKS_TIME: Final = LivePattern(lambda: say("call_clock._ASKS_TIME"), re.IGNORECASE)


def speaks_of_time(said: str) -> bool:
    """The caller's words name the time, so an answer that tells it was asked for."""
    return _ASKS_TIME.search(said) is not None


_ASKS_NOW: Final = LivePattern(lambda: say("call_clock._ASKS_NOW"), re.IGNORECASE)
_NOW: Final = LivePattern(lambda: say("call_clock._NOW"), re.IGNORECASE)
_SENTENCE_END: Final = re.compile(r"(?<=[.?!\u0964])\s+")


def asks_the_time(said: str) -> bool:
    """The caller asks what the time is now: not when something happens, nor how long it takes."""
    return any(_ASKS_NOW.search(part) for part in _SENTENCE_END.split(said.strip()))


def beside_the_time(said: str) -> str:
    """What the caller said beside asking the time: "and when do you open"."""
    left = (_ASKS_NOW.sub(" ", part).strip(" ?.,!") for part in _SENTENCE_END.split(said.strip()))
    return ". ".join(part for part in left if part)


def says_now(text: str) -> bool:
    return _NOW.search(text) is not None


def _in_english(at: datetime) -> str:
    minute = whole_in_words(at.minute).replace(" ", "-")
    words = ("oh", minute) if 0 < at.minute < 10 else (minute,) if at.minute else ()
    half = "AM" if at.hour < 12 else "PM"
    return " ".join((whole_in_words(at.hour % 12 or 12), *words, half))


def time_now(now: datetime, language: str) -> str:
    """The sentence that tells a caller the time, in `language`: the founder's way of saying it, or
    the time alone in figures ("2:44 AM.") where he has written none."""
    at, base = ist_wall_clock(now), language.split("-")[0].lower()
    sentence = str(table("call_clock.told_now").get(base) or "{time}.")
    if base == "en":
        return sentence.replace("{time}", _in_english(at))
    times = times_in(language)
    # He gave a whole hour with no part of the day, and every other minute with it.
    part = times.part_of(at.hour, at.minute) if times is not None and at.minute else ""
    said = times.say(at.hour, at.minute, at=False, part=part) if times is not None else None
    return sentence.replace("{time}", said) if said else f"{clock_words(at)}."


def _plain(word: str) -> str:
    """A word as the lists are looked up by: no marks around it, and one spelling of it."""
    return one_spelling(word.strip(".\"'()").casefold())


_NUMBER_WORDS: Final[Live[frozenset[str]]] = Live(
    lambda: frozenset(map(_plain, table("number_reading.numbers")))
)
_TIME_WORDS: Final[Live[frozenset[str]]] = Live(
    lambda: frozenset(_plain(w) for row in table("call_clock.time_words").values() for w in row)
)
_FIGURES: Final = re.compile(r"\d{1,2}(?:[:.]\d{2})?(?:[ap]\.?m\.?)?", re.IGNORECASE)
_WORD: Final = re.compile(r"[^\s,!?;\-\u0964]+")
#: The lists of a language's `spoken_times` that hold words of a time.
_SAID_IN: Final = ("hours", "halves", "minutes", "hours_before_minutes", "whole_told")


def _words_of_a_time(language: str) -> frozenset[str]:
    times = times_in(language)
    if times is None:
        return frozenset()
    said = [str(words) for name in _SAID_IN for words in times.block.get(name) or ()]
    return frozenset(_plain(word) for words in said for word in words.split())


def names_a_number(text: str) -> bool:
    """A number in words is in `text`, on its own or in a time ("at eleven")."""
    return any(_plain(word) in _NUMBER_WORDS() for word in _WORD.findall(text))


def only_tells_a_time(text: str, language: str) -> bool:
    """`text` is a time of day and nothing else ("The time is two forty-four pm")."""
    counted = _NUMBER_WORDS() | _words_of_a_time(language)
    around, found = _TIME_WORDS(), False
    for word in map(_plain, _WORD.findall(text)):
        number = word in counted or _FIGURES.fullmatch(word) is not None
        found = found or number
        if word and not number and word not in around:
            return False
    return found


#: Within so many hours a call is told by how long ago it was: at 2 in the night "yesterday" is
#: true of a call at 11:58 PM and wrong to say of it.
_BY_THE_HOUR: Final = 6
_DAY_WORDS: Final = {"yesterday": -1, "today": 0, "tonight": 0, "tomorrow": 1}
_A_DAY_WORD: Final = re.compile(rf"\b({'|'.join(_DAY_WORDS)})\b", re.IGNORECASE)


def when_was(at: datetime, now: datetime) -> str:
    """How long ago `at` was, for an agent that may speak of it: "3 minutes ago, 2:39 AM"."""
    local, minutes = ist_wall_clock(at), max(0, int((now - at).total_seconds() // 60))
    clock = clock_words(local)
    if minutes < 60 * _BY_THE_HOUR:
        count, unit = (minutes, "minute") if minutes < 60 else (minutes // 60, "hour")
        return f"{count} {unit}{'' if count == 1 else 's'} ago, {clock}"
    days = (ist_wall_clock(now).date() - local.date()).days
    day = {0: "earlier today", 1: "yesterday"}.get(days, f"{days} days ago")
    return f"{day}, {local.day} {local:%b} {local.year}, {clock}"


def dated(text: str, at: datetime) -> str:
    """`text`, written of a call at `at`, with the day behind each "tomorrow" in it. An agent told
    "they want the rest tomorrow" three minutes later took it for tomorrow already, and said that
    they had spoken yesterday (27 Dec 2026)."""
    local = ist_wall_clock(at)

    def with_day(found: re.Match[str]) -> str:
        day = local + timedelta(days=_DAY_WORDS[found[1].lower()])
        return f"{found[0]} ({day.day} {day:%b})"

    return _A_DAY_WORD.sub(with_day, text)


_MINUTES: Final = LivePattern(
    lambda: rf"(?<![\d:.])(\d{{1,3}})\s*(?:{say('call_clock._MINUTES')})", re.IGNORECASE
)
_HOURS: Final = LivePattern(
    lambda: rf"(?<![\d:.])(\d{{1,2}}(?:\.\d)?)\s*(?:{say('call_clock._HOURS')})", re.IGNORECASE
)
_CLOCK: Final = re.compile(r"(?<![\d:.,])(\d{1,2}):([0-5]\d)(?![\d:])")
#: The words for minutes and hours with no figure before them ("in ten minutes", "after an hour"),
#: and the days.
_WAIT_OR_DAY: Final = LivePattern(
    lambda: "|".join(
        (
            rf"(?<![A-Za-z])(?:{say('call_clock._MINUTES')}|{say('call_clock._HOURS')})",
            _A_DAY_WORD.pattern,
            say("turn_checks._TOMORROW"),
            say("call_clock._DAYS"),
            *(
                rf"(?<![A-Za-z]){re.escape(name)}(?![A-Za-z])"
                for day in range(1, 8)
                for name in word_list(f"turn_checks._WEEKDAYS.{day}")
            ),
        )
    ),
    re.IGNORECASE,
)


@dataclass(frozen=True, slots=True)
class SaidWhen:
    #: In minutes; None when they gave none, or more than one.
    wait: float | None
    #: Every clock time in the words, as (hour of twelve, minute): "2:10" and "14:10" are one.
    clocks: frozenset[tuple[int, int]]


def on_the_dial(hour: int, minute: int) -> tuple[int, int]:
    return hour % 12, minute


def names_a_wait_or_day(said: str) -> bool:
    """`said` names how long from now, or a day."""
    return _WAIT_OR_DAY.search(said) is not None


def read_when(words: str) -> SaidWhen:
    waits = {float(n) for n in _MINUTES.findall(words)}
    waits |= {float(n) * 60 for n in _HOURS.findall(words)}
    clocks = frozenset(on_the_dial(int(h), int(m)) for h, m in _CLOCK.findall(words) if int(h) < 25)
    return SaidWhen(waits.pop() if len(waits) == 1 else None, clocks)


__all__ = [
    "BOOKED_RULE",
    "CLOCK_RULE",
    "SaidWhen",
    "asks_the_time",
    "beside_the_time",
    "booked_on_this_call",
    "clock_line",
    "dated",
    "names_a_number",
    "names_a_wait_or_day",
    "on_the_dial",
    "only_tells_a_time",
    "read_when",
    "says_now",
    "speaks_of_time",
    "time_now",
    "told_at",
    "when_was",
    "with_clock",
]
