"""Moments about the call itself and not about the business: the caller asks if anybody is there,
asks for a minute, wants to finish what they are saying (D-1166).

Told only from a line that holds nothing else, in the words of `call_words.json`, which the founder
edits on Ops > How agents speak. He may write a line for a moment in a language too, and our own
call loop then says it at once, with no model asked; where there is none the model answers. What the
agent does, staying silent or dropping its question, is the loop's either way (`speech_stops`).
"""

from __future__ import annotations

import re
from typing import Any, Final, Literal, get_args

from whyb_shared import call_words
from whyb_shared import turn_checks as checks
from whyb_shared.spoken_guard import without_greeting

Moment = Literal["hello", "there", "hear_me", "listening", "hold", "back", "let_me"]
MOMENTS: Final[tuple[Moment, ...]] = get_args(Moment)
#: What the agent asks of its own accord, each only when it is true (`speech_stops`, and for a line
#: that breaks up `line_quality`). `louder_please` is held for the founder and said by nothing: a
#: soft voice cannot be told from a television in a quiet room.
Ask = Literal["you_there", "hear_us", "you_break", "louder_please", "say_again", "clear_now"]
#: They only want to know that somebody hears them.
LINE_CHECKS: Final = frozenset[Moment]({"hello", "there", "hear_me", "listening"})
#: Whose line may stand in, so that the same one is not heard twice running. Nothing stands in for
#: agreeing to wait: the model answers then.
_ALSO_FITS: Final[dict[Moment, Moment]] = {
    "hello": "there",
    "there": "hello",
    "hear_me": "there",
    "listening": "there",
    "back": "hello",
    "let_me": "back",
}


def _past_greetings(said: str) -> str:
    rest = said.strip()
    while (shorter := without_greeting(rest)) != rest:
        rest = shorter
    return rest


def _phrases() -> list[tuple[tuple[str, ...], Moment]]:
    """Every phrase with its moment, the longest first. A language is not asked for: callers mix
    them, and no phrase means another moment in another language."""
    found: list[tuple[str, Moment]] = [
        (phrase, moment)
        for by_moment in call_words.table("call_moments.heard").values()
        for moment in MOMENTS
        for phrase in by_moment[moment]
    ]
    stalls: dict[str, Any] = call_words.table("turn_checks.stall_words")
    found += [(phrase, "hold") for lists in stalls.values() for phrase in lists["waits"]]
    cut = [(tuple(checks._words(phrase)), moment) for phrase, moment in found]
    return sorted((c for c in cut if c[0]), key=lambda c: -len(c[0]))


#: Built once and again after an edit: every line of a call is read for a moment on every turn.
_PHRASES: Final = call_words.Live(_phrases)


def moment_of(said: str) -> Moment | None:
    """Which moment `said` is, when it is nothing else; the last one, when it is several."""
    if not checks._words(said):
        return None
    words = checks._words(_past_greetings(said))
    moment: Moment = "hello"
    phrases = _PHRASES() if words else []
    while words:
        found = next((c for c in phrases if tuple(words[: len(c[0])]) == c[0]), None)
        if found is None:
            return None
        moment = found[1]
        words = checks._words(_past_greetings(" ".join(words[len(found[0]) :])))
    return moment


def line_for(moment: Moment, language: str, *, last: str = "") -> str:
    """The founder's line for `moment` in `language`, and never `last`, the one said before it.
    Empty where he wrote none, or no other."""
    by_moment = call_words.table("call_moments.said").get(language.split("-")[0].lower())
    if by_moment is None:
        return ""
    lines = list(by_moment[moment])
    if lines and (other := _ALSO_FITS.get(moment)) is not None:
        lines += by_moment[other]
    return next((str(line) for line in lines if line != last), "")


_CONFUSED: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("call_moments.confused.english"), "call_moments.confused"
    ),
    re.IGNORECASE,
)


def is_confused(said: str) -> bool:
    """The caller says they did not understand."""
    return _CONFUSED.search(said) is not None


#: "Who are you?" and "why did you call?" are the checks' own words for it (`turn_checks`).
_ASKS_WHY: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("call_moments.asks_why.english"), "call_moments.asks_why"
    ),
    re.IGNORECASE,
)


def asks_who_or_why(said: str) -> bool:
    """The caller asks who is calling, why, what this is or what use it is to them, and asks or
    requests nothing beside it. In English, Telugu and Hindi; never told in another language."""
    parts = checks.sentences(said)
    about = [bool(checks._ASKS_WHO.search(p) or _ASKS_WHY.search(p)) for p in parts]
    beside = [p for p, is_it in zip(parts, about, strict=True) if not is_it]
    return any(about) and not (
        any(map(checks._asks_or_requests, beside)) or checks.says_stuck(said)
    )


_LETS_GO: Final = call_words.LivePattern(
    lambda: call_words.extend(
        call_words.say("call_moments.lets_go.english"), "call_moments.lets_go"
    ),
    re.IGNORECASE,
)


def lets_go(said: str) -> bool:
    """The caller does not want what is offered, or wants the call cut."""
    return _LETS_GO.search(said) is not None


def ask_for(ask: Ask, language: str) -> str:
    """The founder's words for `ask` in `language`; empty where he wrote none."""
    by_ask = call_words.table("call_moments.asks").get(language.split("-")[0].lower(), {})
    return next((str(line) for line in by_ask.get(ask, ())), "")


__all__ = [
    "LINE_CHECKS",
    "MOMENTS",
    "Ask",
    "Moment",
    "ask_for",
    "asks_who_or_why",
    "is_confused",
    "lets_go",
    "line_for",
    "moment_of",
]
