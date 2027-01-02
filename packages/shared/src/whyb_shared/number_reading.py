"""The one number an answer states, or none.

A detail that holds a number is sometimes answered in words around it, or in words alone:
"Rs. 500", "5 lakh", "ఐదు లక్షలు", "ढाई लाख". Keeping the digits and dropping the rest made 0.5 of
the first and 5 of the second. What is read here has one reading. Anything else (a range, two
numbers, a clock time, a code such as A-204, a word standing where a scale would) is None, because
the owner acts on the figure and an empty detail is safer than a wrong one.

The words are data (`call_words.json`, `number_reading.*`), each beside its value.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Final

from whyb_shared import call_words

#: Longer than this is a sentence about the call and not an amount.
_MOST_CHARACTERS: Final = 200
_HUNDRED: Final = Decimal(100)
_THOUSAND: Final = Decimal(1000)
_LAKH: Final = Decimal(100_000)
#: 1,25,000 as India groups it, or 125,000, or no commas at all.
_GROUPED: Final = re.compile(r"(?:\d{1,2}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?")
#: A decimal with nothing before its point, a figure, or a run of letters.
_TOKEN: Final = re.compile(r"(?<![^\s\-₹])\.\d+|\d+(?:,\d+)*(?:\.\d+)?|[^\W\d_]+")
#: The dot of "Rs.", which is no decimal point.
_RUPEE_MARK: Final = re.compile(r"₹|(?<![A-Za-z])(?:Rs|INR)(?![A-Za-z])\.?", re.IGNORECASE)
#: What may stand between two parts of one number: "1 cr. 25 lakh", "5 lakh, 50 thousand".
_BESIDE: Final = re.compile(r"[\s,.]*")
_DASH: Final = re.compile(r"\s*[-\N{EN DASH}\N{EM DASH}]\s*")
#: The dot under a Hindi letter, which some write and some leave out.
_NUKTA: Final = chr(0x093C)


@dataclass(frozen=True, slots=True)
class ReadNumber:
    value: Decimal
    #: A thousand, a lakh or a crore was said, so the figure is whole and not in the unit a
    #: detail's own name states ("Budget (lakhs)").
    scaled: bool
    #: A rupee mark or the word stands beside it.
    rupees: bool = False


@dataclass(frozen=True, slots=True)
class _Words:
    numbers: dict[str, Decimal]
    scales: dict[str, Decimal]
    #: A scale that alone means one of it: "లక్ష", and not "లక్షలు".
    one_of: frozenset[str]
    #: Added to the number after it: साढ़े तीन is 3.5.
    added: dict[str, Decimal]
    point: frozenset[str]
    joins: frozenset[str]
    rupees: frozenset[str]
    around: frozenset[str]
    unread: frozenset[str]
    needs_rupees: frozenset[str]
    also_english: frozenset[str]
    between: frozenset[str]
    unit_names: frozenset[str]
    #: A word that sounds like a number, as that number: "too crores" is two crores.
    sounds_like: dict[str, str]

    def knows(self, word: str) -> bool:
        return (
            word in self.numbers
            or word in self.scales
            or word in self.around
            or word in self.rupees
            or word in self.joins
        )


def _build() -> _Words:
    def values(name: str) -> dict[str, Decimal]:
        table = call_words.table(f"number_reading.{name}")
        return {_plain(word): Decimal(str(value)) for word, value in table.items()}

    def listed(name: str) -> frozenset[str]:
        return frozenset(_plain(word) for word in call_words.words(f"number_reading.{name}"))

    return _Words(
        numbers=values("numbers"),
        scales=values("scales"),
        one_of=listed("one_of_a_scale"),
        added=values("added_to_the_next"),
        point=listed("point"),
        joins=listed("and"),
        rupees=listed("rupees"),
        around=listed("around_a_number"),
        unread=listed("not_read"),
        needs_rupees=listed("only_beside_rupees"),
        also_english=listed("also_english_words"),
        between=listed("between_a_range"),
        unit_names=listed("unit_names"),
        sounds_like={
            _plain(word): _plain(str(number))
            for word, number in call_words.table("number_reading.sounds_like").items()
        },
    )


def _plain(text: str) -> str:
    """`text` with one spelling of each letter, no invisible characters, and its digits as 0-9."""
    out: list[str] = []
    # Taken out first, or "m²" would become "m2".
    for ch in unicodedata.normalize("NFKD", re.sub("[²³]", "", text)):
        digit = unicodedata.decimal(ch, None)
        if digit is not None:
            out.append(str(digit))
        elif ch == "\N{MINUS SIGN}":
            out.append("-")
        elif ch != _NUKTA and unicodedata.category(ch) != "Cf":
            out.append(ch)
    return "".join(out).casefold()


_WORDS: Final = call_words.Live(_build)

#: The combining class of a virama in every Indian script.
_VIRAMA: Final = 9

#: Any letter with its vowel signs: `\w` leaves out the signs of an Indian script.
_MARKS: Final = ("Mn", "Mc")


def _tokens(text: str) -> Iterator[tuple[str, int, int]]:
    at = 0
    while found := _TOKEN.search(text, at):
        start, end = found.span()
        if not found[0][-1].isdigit():
            while end < len(text) and (
                text[end].isalpha() or unicodedata.category(text[end]) in _MARKS
            ):
                end += 1
        yield text[start:end], start, end
        at = end


def _parts(word: str, words: _Words) -> list[str] | None:
    """`word`, or the known words an Indian script runs together in it ("పదివేలు")."""
    if word in words.unread or words.knows(word) or word in words.added or word in words.point:
        return [word]
    if word.isascii():
        return None
    ways: dict[int, list[str]] = {0: []}
    for end in range(1, len(word) + 1):
        for start in range(end - 1, -1, -1):
            if start in ways and words.knows(word[start:end]):
                ways[end] = [*ways[start], word[start:end]]
                break
    return ways.get(len(word))


def _bent_scale(word: str, words: _Words) -> bool:
    """A scale with an ending the list does not have ("ಲಕ್ಷದ"): leaving it out would read
    "5 lakh" as 5. A letter joined on by a virama makes another word ("లక్ష్మి")."""
    return any(
        len(word) > len(scale) > (3 if scale.isascii() else 0)
        and word.startswith(scale)
        and unicodedata.combining(word[len(scale)]) != _VIRAMA
        for scale in words.scales
    )


def _figure(token: str) -> Decimal | None:
    if token.startswith("."):
        return Decimal(f"0{token}")
    return Decimal(token.replace(",", "")) if _GROUPED.fullmatch(token) else None


@dataclass(slots=True)
class _Sum:
    """A number being said: groups of a scale, each smaller than the one before it."""

    words: _Words
    total: Decimal = Decimal(0)
    group: Decimal | None = None
    #: What may still be added to `group`: below ten after "twenty", below a
    #: hundred after "hundred".
    room: Decimal = Decimal(0)
    last: Decimal | None = None
    #: One word said a number with its scale in it: "లక్షన్నర" is a lakh and a half.
    whole: bool = False

    def add(self, value: Decimal) -> bool:
        if self.group is None:
            self.group = value
        elif 0 < value < self.room and value == value.to_integral_value():
            self.group += value
        else:
            return False
        tens = value in (20, 30, 40, 50, 60, 70, 80, 90)
        self.room = Decimal(10) if tens else Decimal(0)
        return True

    def half(self) -> bool:
        if self.group is None or self.group != self.group.to_integral_value():
            return False
        self.group += Decimal("0.5")
        self.room = Decimal(0)
        return True

    def scale(self, word: str) -> bool:
        size = self.words.scales[word]
        if self.group is None and word not in self.words.one_of:
            return False
        held = Decimal(1) if self.group is None else self.group
        if size == _HUNDRED:
            if held >= _HUNDRED:
                return False
            self.group, self.room = held * size, _HUNDRED
            return True
        if self.last is not None and (size >= self.last or held * size >= self.last):
            return False
        self.total += held * size
        self.group, self.room, self.last = None, Decimal(0), size
        return True

    def read(self) -> ReadNumber | None:
        if self.group is None:
            return None if self.last is None else ReadNumber(self.total, scaled=True)
        if self.last is None:
            return ReadNumber(self.group, scaled=self.whole)
        # "5 lakh 2" is two things said, or 5.2 lakh; "two thousand nineteen" is a year.
        least = Decimal(10) if self.last == _THOUSAND else _HUNDRED
        if not least <= self.group < self.last:
            return None
        return ReadNumber(self.total + self.group, scaled=True)


def read_number(text: str) -> ReadNumber | None:
    """The one number `text` states, or None when it states none, several or an unsure one."""
    if len(text) > _MOST_CHARACTERS or any(_other_numeral(ch) for ch in text):
        return None
    return _read(_plain(text), _WORDS())


def number_word(word: str) -> int | None:
    """The whole number one word is, in any language's words or figures."""
    plain = _plain(word)
    if plain.isdigit() and len(plain) <= 2:
        return int(plain)
    value = _WORDS().numbers.get(plain)
    return int(value) if value is not None and value == value.to_integral_value() else None


def stands_in_a_figure(word: str) -> bool:
    """`word` is a number, a scale or the word for a point, so it may be part of a longer one."""
    plain, words = _plain(word), _WORDS()
    return (
        plain in words.numbers
        or plain in words.scales
        or plain in words.added
        or plain in words.point
    )


def upper_of_range(text: str) -> ReadNumber | None:
    """The upper figure of "5 to 10 lakh", "1-2 crore" or "one two crores"; None for no range.

    For the details whose own instruction asks for it (D-881)."""
    if len(text) > _MOST_CHARACTERS or any(_other_numeral(ch) for ch in text):
        return None
    words = _WORDS()
    plain = _plain(text)
    ends = [part.strip() for part in _DASH.split(plain) if part.strip()]
    said = [token for token, _, _ in _tokens(" ".join(ends))]
    if len(ends) == 1:
        cuts = [i for i, token in enumerate(said) if token in words.between]
        if len(cuts) == 1:
            ends = [" ".join(said[: cuts[0]]), " ".join(said[cuts[0] + 1 :])]
        elif not cuts:
            ends = _side_by_side(said, words)
    if len(ends) != 2:
        return None
    low, high = _read(ends[0], words), _read(ends[1], words)
    if low is None or high is None:
        return None
    if high.scaled and not low.scaled:
        sizes = [token for token, _, _ in _tokens(ends[1]) if token in words.scales]
        low = _read(f"{ends[0]} {sizes[0]}", words) if len(sizes) == 1 else None
    return high if low is not None and low.value < high.value else None


def _side_by_side(said: Sequence[str], words: _Words) -> list[str]:
    """ "one two crores" as its two figures; anything else as it was."""
    cuts = [
        i
        for i in range(1, len(said))
        if said[i - 1] in words.numbers
        and said[i] in words.numbers
        and words.numbers[said[i - 1]] < words.numbers[said[i]]
    ]
    return [" ".join(said[: cuts[0]]), " ".join(said[cuts[0] :])] if len(cuts) == 1 else []


def _other_numeral(ch: str) -> bool:
    """A half or a Roman numeral written as one character, which would read as other digits."""
    return (
        ch not in "²³"
        and unicodedata.numeric(ch, None) is not None
        and unicodedata.decimal(ch, None) is None
    )


def _read(text: str, words: _Words) -> ReadNumber | None:
    marked = _RUPEE_MARK.search(text) is not None
    text = _RUPEE_MARK.sub(" ", text) if marked else text
    said = list(_tokens(text))
    figures = any(token[-1].isdigit() for token, _, _ in said)
    parts: list[str] = []
    sign, last_end = 1, 0
    for n, (token, start, end) in enumerate(said):
        between, last_end = text[last_end:start], end
        in_words = n > 0 and not (said[n - 1][0][-1].isdigit() or token[-1].isdigit())
        if n and not (_BESIDE.fullmatch(between) or (in_words and between == "-")):
            parts.append("")
        if token[-1].isdigit():
            before = text[:start]
            if before.endswith("-"):
                # "A-204" is a code, "- 5" and "x-5" are not an amount below zero.
                if n or (len(before) > 1 and not before[-2].isspace()):
                    return None
                sign = -1
            elif before and before[-1].isascii() and before[-1].isalpha():
                return None
            parts.append(token)
            continue
        if token in words.sounds_like and n + 1 < len(said) and said[n + 1][0] in words.scales:
            token = words.sounds_like[token]
        known = _parts(token, words)
        if known is None:
            if not figures or _bent_scale(token, words):
                return None
            parts.append("")
        else:
            parts += known
    marked = marked or any(part in words.rupees for part in parts)
    if not marked and any(part in words.needs_rupees for part in parts):
        return None
    if any(part in words.unread for part in parts):
        return None
    if figures:
        parts = ["" if part in words.also_english else part for part in parts]
    found = _said(parts, words)
    return None if found is None else ReadNumber(sign * found.value, found.scaled, marked)


def _said(parts: Sequence[str], words: _Words) -> ReadNumber | None:
    """The number `parts` say, where every word of it stands beside the next one."""

    def counts(part: str) -> bool:
        return bool(part) and (
            part[-1].isdigit()
            or part in words.numbers
            or part in words.scales
            or part in words.added
            or part in words.point
        )

    at = [i for i, part in enumerate(parts) if counts(part)]
    if not at:
        return None
    run = parts[at[0] : at[-1] + 1]
    # A word between two numbers makes them two: "5 rupees 50 paise", "3 adults and 2 children".
    if any(not counts(part) and part not in words.joins for part in run):
        return None
    total = _Sum(words)
    i = 0
    while i < len(run):
        part = run[i]
        after = run[i + 1] if i + 1 < len(run) else ""
        if part in words.joins:
            joined = _half_after(run, i, words)
            if joined:
                if not total.half():
                    return None
                i = joined
                continue
            sized = i + 2 < len(run) and run[i - 1] in words.scales and run[i + 2] in words.scales
            if any(p[-1].isdigit() for p in run) and not sized:
                # "5 lakh and 2" is two things; "1 crore and 25 lakh" is one, and so is "two
                # hundred and fifty" in words.
                return None
        elif part in words.added:
            value = words.numbers.get(after)
            if value is not None and value >= 1:
                if not total.add(value + words.added[part]):
                    return None
                i += 1
            elif words.added[part] > 0 and after in words.scales:
                if not total.add(1 + words.added[part]):
                    return None
            else:
                return None
        elif part in words.point:
            digits = _digits_after(run, i, words)
            if not digits or total.group is None or total.group % 1:
                return None
            total.group += Decimal(f"0.{digits}")
            total.room = Decimal(0)
            i += len(digits)
        elif part[-1].isdigit():
            value = _figure(part)
            if value is None or not total.add(value):
                return None
            total.room = Decimal(0)
        elif part in words.numbers:
            if not total.add(words.numbers[part]):
                return None
            total.whole = total.whole or words.numbers[part] >= _THOUSAND
        elif not total.scale(part):
            return None
        i += 1
    return total.read()


def _half_after(run: Sequence[str], at: int, words: _Words) -> int:
    """Where "and a half" ends, or 0."""
    i = at + 1
    while i < len(run) and run[i] in words.joins:
        i += 1
    return i + 1 if i < len(run) and words.numbers.get(run[i]) == Decimal("0.5") else 0


def _digits_after(run: Sequence[str], at: int, words: _Words) -> str:
    out = ""
    for part in run[at + 1 :]:
        value = words.numbers.get(part)
        if value is None or not 0 <= value <= 9 or value % 1:
            break
        out += str(int(value))
    return out


def names_a_scale(text: str) -> bool:
    """`text` names a thousand, a lakh or a crore, one or several."""
    words = _WORDS()
    return any(token in words.unit_names for token, _, _ in _tokens(_plain(text)))


def scale_named_in(text: str) -> Decimal | None:
    """The one scale `text` names ("Budget (lakhs)"), or None for none or several."""
    words = _WORDS()
    named = {
        words.scales[token]
        for token, _, _ in _tokens(_plain(text))
        if token in words.unit_names and token in words.scales
    }
    return named.pop() if len(named) == 1 else None


__all__ = ["ReadNumber", "read_number", "scale_named_in", "upper_of_range"]
