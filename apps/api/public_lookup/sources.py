"""What a lookup asks of the outside, whichever company answers (D-1164).

The rest of the package knows these shapes alone. Another company is another class with the
same method, a key of its own and a line in `offer.py`.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from typing import Literal, Protocol

#: What the caller wants to know, which decides how fresh a page has to be.
About = Literal["weather", "price", "news", "other"]


class SourceError(Exception):
    """The source gave no usable answer. `reason` is ours and safe to log; `needs_us` says a
    person has to act (a refused key, an unpaid bill, a limit)."""

    def __init__(self, reason: str, *, needs_us: bool = False) -> None:
        super().__init__(reason)
        self.reason = reason
        self.needs_us = needs_us


@dataclass(frozen=True, slots=True)
class Extract:
    """A piece of a public page. Nothing in it is ours, and it may hold anything."""

    site: str
    text: str
    #: The page's own date; None when it gives none.
    dated: date | None


@dataclass(frozen=True, slots=True)
class Forecast:
    """The weather at one place, in plain English sentences of our own making."""

    place: str
    text: str


class WebSource(Protocol):
    async def search(self, question: str, *, newest_days: int | None) -> list[Extract]:
        """The best passages for `question`, at most `newest_days` old when it is given."""
        ...


class WeatherSource(Protocol):
    async def forecast(self, place: str) -> Forecast | None:
        """None when no such place is known."""
        ...


__all__ = ["About", "Extract", "Forecast", "SourceError", "WeatherSource", "WebSource"]
