"""A part of a whole as the percentage a person reads.

Rounding alone tells two lies: one of four hundred reads "0%", and all but one of them "100%".
Every whole percentage said in words comes through `percent_words`; the web's twin is
`shareText` (`lib/numberDisplay.ts`), which writes "<1%" and ">99%" where there is no room.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal
from typing import Final

_TENTH: Final = Decimal("0.1")
_HUNDRED: Final = Decimal(100)


def whole_percent(part: int, whole: int) -> int:
    """`part` of `whole` as a whole percentage, half rounded up, from the counts themselves
    rather than a rounded rate (a stored 0.435 is 43.49999... in binary)."""
    return int((Decimal(100 * part) / Decimal(whole)).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def percent_words(part: int, whole: int) -> str:
    """ "34%", with "under 1%" for some that round to none and "over 99%" for all but a few."""
    percent = whole_percent(part, whole)
    if percent == 0 and part > 0:
        return "under 1%"
    if percent == 100 and part < whole:
        return "over 99%"
    return f"{percent}%"


def percent_tenths(part: int, whole: int) -> Decimal:
    """`part` of `whole` to one decimal, never 0.0 for some nor 100.0 for not all."""
    percent = (Decimal(part) * 100 / Decimal(whole)).quantize(_TENTH, rounding=ROUND_HALF_UP)
    if percent == 0 and part > 0:
        return _TENTH
    if percent == _HUNDRED and part < whole:
        return _HUNDRED - _TENTH
    return percent


def rounded_seconds(average: object) -> int | None:
    """An average length as whole seconds, half rounded up, so every screen that shows one
    average shows the same second."""
    if average is None:
        return None
    return int(Decimal(str(average)).quantize(Decimal(1), rounding=ROUND_HALF_UP))


__all__ = ["percent_tenths", "percent_words", "rounded_seconds", "whole_percent"]
