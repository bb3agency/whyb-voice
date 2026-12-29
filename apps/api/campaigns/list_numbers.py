"""The phone numbers in a cell or a line of a raw list (D-1313).

`ingest.normalize_phone` reads one number typed as one number, and stays the only judge of what
a number is. A raw list writes more than that in a cell: "ph: 098480 01212", "98480 01213 / 14",
two numbers with a comma, a landline with its area code, a float Excel made of a number. This
finds the numbers, hands each to `normalize_phone`, and says what is wrong with one that is not
whole, so its owner is asked about it and nobody is ever dialled on a guess.
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from typing import Final, Literal

from whyb_shared.indian_mobile import INDIA_E164_PREFIX, is_indian_mobile_e164

from apps.api.ingest.service import normalize_phone

NumberKind = Literal["mobile", "landline", "foreign"]

#: Digits, and what is written between the digits of one number.
_RUN: Final = re.compile(r"\+?\s?\(?\d(?:[\d\s().\-–]*\d)?")  # noqa: RUF001 -- a typed dash
#: Between two numbers in one cell.
_BETWEEN: Final = re.compile(r"[/,;|&\n]|\b(?:or|and)\b", re.IGNORECASE)
_WHOLE: Final = 10
#: "98480 01213 / 14": the last digits of a second number that is otherwise the first.
_LAST_DIGITS: Final = re.compile(r"\s*\d{1,4}\s*")
_AS_FLOAT: Final = re.compile(r"\d(?:\.\d+)?[eE]\+?\d{1,2}|\d{10,13}\.0+")
#: A letter typed or read in place of the digit it looks like.
_LOOKS_LIKE: Final = str.maketrans({"O": "0", "o": "0", "l": "1", "I": "1", "|": "1", "S": "5"})


@dataclass(frozen=True, slots=True)
class Number:
    e164: str
    kind: NumberKind
    start: int
    end: int


def digits_of(text: str) -> str:
    """The digits in any script, as ASCII."""
    return "".join(str(unicodedata.decimal(c)) for c in text if c.isdecimal())


def _judge(piece: str) -> tuple[str, NumberKind] | None:
    e164 = normalize_phone(piece.strip())
    if e164 is None:
        digits = digits_of(piece).removeprefix("0")
        # An area code opens 1 to 8 and a landline has ten digits with it (040 2345 6782).
        # `normalize_phone` takes ten bare digits for a mobile alone and leaves these to us.
        if len(digits) == _WHOLE and digits[0] in "2345":
            return INDIA_E164_PREFIX + digits, "landline"
        return None
    if not e164.startswith(INDIA_E164_PREFIX):
        return e164, "foreign"
    return e164, "mobile" if is_indian_mobile_e164(e164) else "landline"


def _pieces(run: re.Match[str]) -> list[tuple[int, int]]:
    """One stretch of digits as the numbers in it: a space ends a number once it is whole, so
    "98480 01212 98480 01213" is two and "+91 98480 01212" stays one."""
    text, base = run.group(), run.start()
    if len(digits_of(text)) <= 13:
        return [(run.start(), run.end())]
    found: list[tuple[int, int]] = []
    start: int | None = None
    # Counted as it goes: counting from `start` again at each part takes minutes on a long line of
    # brackets.
    digits = 0
    for part in re.finditer(r"[^\s\-–]+", text):  # noqa: RUF001 -- a typed dash
        start = part.start() if start is None else start
        digits += len(digits_of(part.group()))
        if digits >= _WHOLE:
            found.append((base + start, base + part.end()))
            start, digits = None, 0
    if start is not None:
        found.append((base + start, run.end()))
    return found


def numbers_in(text: str) -> list[Number]:
    """Every whole phone number in `text`, in order, each once."""
    found: list[Number] = []
    seen: set[str] = set()
    for run in _RUN.finditer(text):
        for start, end in _pieces(run):
            judged = _judge(text[start:end])
            if judged is not None and judged[0] not in seen:
                seen.add(judged[0])
                found.append(Number(*judged, start=start, end=end))
    return found


def _as_typed(cell: str) -> str:
    """A number Excel kept as a decimal, written out when none of its digits were lost."""
    text = cell.strip()
    if not _AS_FLOAT.fullmatch(text):
        return cell
    try:
        value = Decimal(text)
    except InvalidOperation:
        return cell
    return str(int(value)) if len(digits_of(text.upper().split("E")[0])) >= _WHOLE else cell


def whole_numbers(cell: str) -> list[Number]:
    """The numbers of a cell that is there to hold one, its short second number included."""
    text = _as_typed(cell)
    found = numbers_in(text)
    if len(found) == 1 and found[0].kind == "mobile":
        after = _BETWEEN.split(text[found[0].end :])
        for tail in after[1:]:
            if _LAST_DIGITS.fullmatch(tail):
                ending = digits_of(tail)
                other = found[0].e164[: -len(ending)] + ending
                if other != found[0].e164:
                    found.append(Number(other, "mobile", found[0].start, len(text)))
    return found


PhoneProblem = Literal["two", "landline", "foreign", "letter", "cut", "short", "long", "none"]


@dataclass(frozen=True, slots=True)
class PhoneCell:
    """A row's phone: a number to call, or what is wrong and the numbers it may mean."""

    e164: str | None
    problem: PhoneProblem | None
    may_be: tuple[str, ...] = ()


def read_phone(cell: str) -> PhoneCell:
    """What a phone cell says. One mobile is the answer whatever stands beside it; anything a
    person has to settle comes back as a problem with the choices."""
    found = whole_numbers(cell)
    mobiles = [n.e164 for n in found if n.kind == "mobile"]
    if len(mobiles) == 1:
        return PhoneCell(mobiles[0], None)
    if mobiles:
        return PhoneCell(None, "two", tuple(mobiles))
    landlines = [n.e164 for n in found if n.kind == "landline"]
    if landlines:
        return PhoneCell(None, "landline", tuple(landlines))
    if found:
        return PhoneCell(None, "foreign", tuple(n.e164 for n in found))
    digits = digits_of(cell)
    if _AS_FLOAT.fullmatch(cell.strip()):
        return PhoneCell(None, "cut")
    if len(digits) >= 7:
        meant = [n.e164 for n in numbers_in(cell.translate(_LOOKS_LIKE)) if n.kind == "mobile"]
        if len(meant) == 1:
            return PhoneCell(None, "letter", tuple(meant))
    if len(digits) < 5:
        return PhoneCell(None, "none")
    national = digits.removeprefix("0")
    if len(national) > _WHOLE:
        national = national.removeprefix("91")
    return PhoneCell(None, "short" if len(national) < _WHOLE else "long")


__all__ = [
    "Number",
    "PhoneCell",
    "PhoneProblem",
    "digits_of",
    "numbers_in",
    "read_phone",
    "whole_numbers",
]
