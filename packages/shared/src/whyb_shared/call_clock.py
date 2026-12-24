"""The time, as an agent on a call is told it, and what a caller's own words say of a time.

THE CLOCK. The instructions carry the day a call began and no time: they are read once, and a call
lasts up to twenty minutes. So each request to the model carries one line with the time now
(`clock_line`), in front of the caller's last words. There and not among the instructions, because
the model's provider charges a tenth for what it has read before and that ends at the first
difference; and not kept, so no old time is left to be read as the present one. Never last: what
stands last is answered, and a platform that added the time to a turn had its agent read it out
("[It is 11:03 am now.]", 11 Oct 2026, D-739).

THE CALLER'S WORDS. `read_when` finds a wait ("10 minutes") and a clock ("2:10") in them, which is
what a time the model gives is held against. The words are data (`call_words.json`).
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final

from whyb_shared.call_words import LivePattern, say
from whyb_shared.calling_window import clock_words, ist_wall_clock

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


_MINUTES: Final = LivePattern(
    lambda: rf"(?<![\d:.])(\d{{1,3}})\s*(?:{say('call_clock._MINUTES')})", re.IGNORECASE
)
_HOURS: Final = LivePattern(
    lambda: rf"(?<![\d:.])(\d{{1,2}}(?:\.\d)?)\s*(?:{say('call_clock._HOURS')})", re.IGNORECASE
)
_CLOCK: Final = re.compile(r"(?<![\d:.,])(\d{1,2}):([0-5]\d)(?![\d:])")


@dataclass(frozen=True, slots=True)
class SaidWhen:
    #: In minutes; None when they gave none, or more than one.
    wait: float | None
    #: Every clock time in the words, as (hour of twelve, minute): "2:10" and "14:10" are one.
    clocks: frozenset[tuple[int, int]]


def on_the_dial(hour: int, minute: int) -> tuple[int, int]:
    return hour % 12, minute


def read_when(words: str) -> SaidWhen:
    waits = {float(n) for n in _MINUTES.findall(words)}
    waits |= {float(n) * 60 for n in _HOURS.findall(words)}
    clocks = frozenset(on_the_dial(int(h), int(m)) for h, m in _CLOCK.findall(words) if int(h) < 25)
    return SaidWhen(waits.pop() if len(waits) == 1 else None, clocks)


__all__ = [
    "BOOKED_RULE",
    "CLOCK_RULE",
    "SaidWhen",
    "booked_on_this_call",
    "clock_line",
    "on_the_dial",
    "read_when",
    "speaks_of_time",
    "told_at",
    "with_clock",
]
