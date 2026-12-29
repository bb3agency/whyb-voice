"""PII redaction (post-call pipeline step 2, SECURITY-COMPLIANCE §4).

Produces `text_redacted`, which is what EVERY API response returns by default
(hard rule 5). Raw text needs an owner/admin role check and writes an audit_log row.

Design points that matter more than the regexes:

- **Validators, not just patterns.** A 12-digit run is not an Aadhaar; Aadhaar carries
  a Verhoeff check digit, PAN has a fixed letter/digit shape, cards carry Luhn, and a
  phone number has to satisfy the national numbering plan. Running the validator kills
  the false positives that would otherwise redact appointment reference numbers and
  prices out of every Telugu transcript.
- **Spoken-out digits are the hard case.** Indian callers routinely say numbers as
  words, code-mixed ("nine eight seven six", "tommidi enimidi"), in Latin or their own
  letters. A pure regex cannot see those, so `spoken_digit_runs` reads digit words before
  matching. SEC-COMP §4 also allows an LLM-assisted pass; this deterministic layer runs
  first and always, so the LLM is an addition, never the only defence.
- **Redaction is lossy on purpose.** We keep the last 2 digits of a phone so staff can
  recognise a caller they are looking at, and nothing else.

Everything here is pure and synchronous — no I/O — so it is trivially testable and can
run inside any worker step without a budget.
"""

from __future__ import annotations

import re
from collections.abc import Container, Iterator, Sequence
from dataclasses import dataclass, field
from itertools import pairwise
from typing import Final

from whyb_shared.call_words import Live, LivePattern, extend, table
from whyb_shared.devanagari import one_spelling
from whyb_shared.extraction import ascii_digits

# --- Number-shaped patterns ---------------------------------------------------

_AADHAAR_RE = re.compile(r"\b(\d{4})[ -]?(\d{4})[ -]?(\d{4})\b")
#: Written whole in any case, in its three parts only in capitals ("about 2024 a year" is not
#: one), or spelled out letter by letter.
_PAN_RE = re.compile(
    r"\b(?:(?i:[A-Z]{5}\d{4}[A-Z])|[A-Z]{5}[ -]\d{4}[ -]?[A-Z]|[A-Z]{5}\d{4}[ -][A-Z]"
    r"|(?i:(?:[A-Z][ .,-]{1,2}){5}(?:\d[ .,-]{0,2}){4}[A-Z]))\b"
)
_CARD_RE = re.compile(r"\b(?:\d[ -]?){13,19}\b")

# --- Phones -------------------------------------------------------------------
#
# A phone number is matched in TWO STAGES, the way Aadhaar and cards already are here:
# a loose pattern finds a candidate, and a validator built on the numbering plan decides.
# A single regex cannot do it, because the shapes that must match and the shapes that
# must NOT are separated by arithmetic (how many digits, after which prefix), not by
# characters.
#
# THE NUMBERING PLAN, because guessing it is how a client's order ids get destroyed.
# DoT's National Numbering Plan 2003 (last updated 2015) is a uniform 10-digit CLOSED
# scheme: country code 91, trunk prefix 0, and a national number of exactly 10 digits
# either way it is reached.
#   - Mobile: 10 digits, leading 6/7/8/9 (a 4-digit operator prefix starting 6-9 plus a
#     6-digit subscriber number), geographically unbound.
#   - Landline: STD code + subscriber number = 10 digits total; STD codes are 2-4 digits
#     (the eight 2-digit ones are 11, 20, 22, 33, 40, 44, 79, 80) with 6-8 digit
#     subscriber numbers. Leading digit 1-8 — level 9 is mobile, and level 1 is special
#     services except Delhi's 11.
# Sources: DoT NNP 2003 as summarised at https://ozonetel.com/indian-phone-number-system/
# and https://www.sent.dm/en/resources/phone-number-standards/in (checked Aug 2026).
#
# WHAT THAT BUYS, AND WHAT IT COSTS. A bare 10-digit run leading 6-9 is a mobile number
# and nothing else, so it is masked on sight. A bare 10-digit run leading 1-5 is a
# landline OR an order id OR an invoice reference, and the plan gives no way to tell —
# `1234567890` is pinned untouched by `redaction_test` for exactly that reason. So a
# landline is masked only when the text SAYS it is a phone: a `+` country code or the
# trunk `0` (`04023456789`, `+914023456789`). A bare `4023456789` therefore still passes
# through, deliberately: masking it would mean masking every ten-digit reference number
# a clinic reads back to a caller. The digit sweep in `scripts/evidence_redact.py` is the
# right answer for contexts where that trade goes the other way.
#
# History: the `\b` after an optional `+91` CANNOT MATCH when the prefix is present with
# no separator (`1` and `9` are both word characters), which made the country-code branch
# dead code for exactly the format this product stores — `phone_e164`, per CLAUDE.md's
# "Phone: E.164 strings" — and `+919876543210` reached hot-lead notification email
# unmasked. Digit lookarounds fixed that, and hid the rest: with only ONE contiguous run
# permitted, every separator-grouped spelling of the same number stayed unmasked
# (`98765 43210`, `+91 98765 43210`, `9876-543-210`), the trunk form was unmasked
# (`09876543210`), and no landline was covered at all. One number, several spellings,
# one masked — which is not a masked number.
_PHONE_SPAN_RE = re.compile(r"(?<![0-9])(\+?)(\d+(?:[ -]\d+)*)(?![0-9])")
#: Digit groups a phone may be written in. Real display groupings are 5+5, 4+3+3, 3+3+4,
#: 2+4+4 and the like, optionally behind a `91`; none isolates a single digit and none
#: ENDS in a two-digit group. Those two facts are load-bearing, not tidiness: without
#: them a span of unrelated numbers separated only by spaces ("9500 3000 25", "6 7 8 9 10
#: 11 12 13") merges into ten digits leading 6-9 and gets masked as a phone.
_MIN_GROUP_DIGITS = 2
_MIN_LAST_GROUP_DIGITS = 3
_MAX_GROUPS = 4  # a country code plus at most three national groups


def _one_time_code() -> str:
    """'OTP', in Latin letters and as our recogniser writes it in the language's own."""
    return f"(?:{extend(r'\bo\.?t\.?p\b', 'redaction._ONE_TIME_CODE')})"


def _secret_code() -> str:
    # A letter after it makes it another word: the Telugu for "PIN" opens the one for "aunt".
    secret = extend(r"\b(?:code|pin|password)\b", "redaction._SECRET_CODE")
    return rf"(?:{_one_time_code()}|(?:{secret})(?![\u0900-\u0d7f]))"


_OTP_RE: Final = LivePattern(lambda: rf"{_secret_code()}[^0-9]{{0,20}}(\d{{4,8}})\b", re.IGNORECASE)
#: "456789 is my OTP". Not after the end of a sentence: "I paid 4500. The OTP never came."
_OTP_AFTER_RE: Final = LivePattern(
    lambda: rf"(?<!\d)(\d{{4,8}})(?!\d)[^0-9.,;:!?\u0964\n]{{0,12}}{_one_time_code()}",
    re.IGNORECASE,
)
_ONE_TIME_CODE_RE: Final = LivePattern(_one_time_code, re.IGNORECASE)
_SECRET_CODE_RE: Final = LivePattern(_secret_code, re.IGNORECASE)
_SAYS_SECRET_CODE_RE: Final = LivePattern(
    lambda: rf"{_secret_code()}[^0-9]{{0,20}}\Z", re.IGNORECASE
)
_SAYS_ONE_TIME_CODE_AFTER_RE: Final = LivePattern(
    lambda: rf"[^0-9.,;:!?\u0964\n]{{0,12}}{_one_time_code()}", re.IGNORECASE
)
#: The six digits of an Indian address are called a "pin code" too, and the owner needs them.
_POSTAL_NAME_RE: Final = LivePattern(
    lambda: rf"(?:{extend(r'\bpin ?code\b', 'redaction._POSTAL_CODE')})", re.IGNORECASE
)
_POSTAL_CODE_RE: Final = LivePattern(
    lambda: rf"{_POSTAL_NAME_RE.pattern}[^0-9]{{0,20}}[1-8]\d{{5}}\b", re.IGNORECASE
)
_SAYS_POSTAL_CODE_RE: Final = LivePattern(
    lambda: rf"{_POSTAL_NAME_RE.pattern}[^0-9]{{0,20}}\Z", re.IGNORECASE
)
# These two start only where a run of their characters starts. With `\b` there, a long text of
# "a-a-a-..." is read to its end from every letter: 28 s for 64 KB, with the event loop held.
_EMAIL_RE = re.compile(r"(?<![\w.+-])[\w.+-]+@[\w-]+\.[\w.-]+\b")
# UPI ids look like `name@bank` but must not swallow emails; checked after email.
_UPI_RE = re.compile(r"(?<![\w.-])[\w.-]{2,}@(?:ok\w+|paytm|ybl|axl|upi|apl|ibl)\b", re.IGNORECASE)

# Digit words in Latin letters: English, and Telugu and Hindi as a transliterating recogniser
# writes them. Our own call loop asks for each language's own letters (`voice_worker/providers`,
# `mode="transcribe"`); those words are data (`_OWN_LETTER_DIGITS`).
_DIGIT_WORDS: dict[str, str] = {
    "zero": "0", "one": "1", "two": "2", "three": "3", "four": "4",
    "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9",
    "sunna": "0", "okati": "1", "rendu": "2", "moodu": "3", "naalugu": "4",
    "aidu": "5", "aaru": "6", "edu": "7", "enimidi": "8", "tommidi": "9",
    # Hindi, in the Latin transliterations an STT actually emits. Their absence was a
    # LIVE hard-rule-6 leak, not a gap in coverage: `redact` runs on every transcript
    # regardless of vertical or extractor, so a Hindi-speaking caller reading a number
    # digit-by-digit had it survive into `text_redacted` — the field every API response
    # defaults to — while the same caller in Telugu was masked. D-36's stack is
    # Telugu-FIRST, not Telugu-only, and this receiver takes Hindi calls today.
    #
    # Spelling varies by transliterator, so the common variants are all mapped; a wrong
    # extra spelling costs nothing, a missing one costs a phone number. `zero` is
    # already above and `sifar` is the Urdu-inflected form heard in the north.
    "shunya": "0", "sunya": "0", "sifar": "0",
    "ek": "1", "do": "2", "teen": "3", "tin": "3", "chaar": "4", "char": "4",
    "paanch": "5", "panch": "5", "chhe": "6", "che": "6", "chah": "6", "chhah": "6",
    "saat": "7", "sat": "7", "aath": "8", "ath": "8", "nau": "9",
    # Deliberately NOT mapped: "no" (a colloquial 9). The six-word run is what makes the
    # other English collisions ("do", "che", "sat", "char", "tin") safe — nobody says six
    # of those in a row without reading out a number — but "no no no no no no" is exactly
    # what a frustrated caller says, and masking a refusal as a phone number would hide
    # the turn a DNC opt-out lives in.
}  # fmt: skip
_SPOKEN_RUN_MIN = 6
#: Of a code whose name stands beside it, or was said just before it.
_CODE_DIGITS: Final = range(4, 9)
#: Of one given in halves: "10 or 12" is no code.
_HALVES_DIGITS: Final = range(6, 9)
#: How far back its name is looked for.
_CODE_NAME_CHARS: Final = 48

MASK = "[redacted]"
PHONE_MASK = "[phone ••{last2}]"


@dataclass(slots=True)
class RedactionResult:
    text: str
    kinds: list[str] = field(default_factory=list)

    @property
    def changed(self) -> bool:
        return bool(self.kinds)


# --- Validators ---------------------------------------------------------------

_VERHOEFF_D = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 2, 3, 4, 0, 6, 7, 8, 9, 5),
    (2, 3, 4, 0, 1, 7, 8, 9, 5, 6),
    (3, 4, 0, 1, 2, 8, 9, 5, 6, 7),
    (4, 0, 1, 2, 3, 9, 5, 6, 7, 8),
    (5, 9, 8, 7, 6, 0, 4, 3, 2, 1),
    (6, 5, 9, 8, 7, 1, 0, 4, 3, 2),
    (7, 6, 5, 9, 8, 2, 1, 0, 4, 3),
    (8, 7, 6, 5, 9, 3, 2, 1, 0, 4),
    (9, 8, 7, 6, 5, 4, 3, 2, 1, 0),
)
_VERHOEFF_P = (
    (0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
    (1, 5, 7, 6, 2, 8, 3, 0, 9, 4),
    (5, 8, 0, 3, 7, 9, 6, 1, 4, 2),
    (8, 9, 1, 6, 0, 4, 3, 5, 2, 7),
    (9, 4, 5, 3, 1, 2, 6, 8, 7, 0),
    (4, 2, 8, 6, 5, 7, 3, 9, 0, 1),
    (2, 7, 9, 3, 8, 0, 6, 4, 1, 5),
    (7, 0, 4, 6, 9, 1, 3, 2, 5, 8),
)


def is_valid_aadhaar(digits: str) -> bool:
    """Verhoeff checksum. UIDAI numbers also never start with 0 or 1."""
    if len(digits) != 12 or not digits.isdigit() or digits[0] in "01":
        return False
    checksum = 0
    for i, digit in enumerate(reversed(digits)):
        checksum = _VERHOEFF_D[checksum][_VERHOEFF_P[i % 8][int(digit)]]
    return checksum == 0


def national_phone_digits(digits: str, *, explicit: bool = False) -> str | None:
    """The ten national digits of an Indian phone number, or None if this is not one.

    `digits` is one run of digits with separators already stripped; `explicit` says the
    text marked it as a phone with a leading `+` (the trunk `0` marks it just as well and
    is detected here).

    The order of the two strips matters: `+91 040 2345 6789` carries BOTH a country code
    and a trunk prefix, and the country code is the outer one.
    """
    # Country code. Length-gated rather than matched greedily, because "91" is also just
    # two digits: a 12-digit reference number starting 91 must not become a phone unless
    # what remains is itself a valid national number.
    if digits.startswith("91") and len(digits) in (12, 13):
        digits = digits[2:]
    if digits.startswith("0") and len(digits) == 11:
        # Trunk prefix. Nothing but a phone number is written as 0 followed by exactly
        # ten digits, so this counts as the text saying "phone" — see `_PHONE_SPAN_RE`.
        digits, explicit = digits[1:], True
    if len(digits) != 10:
        return None
    if digits[0] in "6789":
        return digits  # mobile — nationally unique, unambiguous on its own
    if explicit and digits[0] in "12345678":
        return digits  # landline STD code + subscriber (6-8 overlap with the line above)
    return None


def is_valid_luhn(digits: str) -> bool:
    if not digits.isdigit() or not (13 <= len(digits) <= 19):
        return False
    total = 0
    for i, digit in enumerate(reversed(digits)):
        value = int(digit)
        if i % 2 == 1:
            value *= 2
            if value > 9:
                value -= 9
        total += value
    return total % 10 == 0


# --- Spoken digits ------------------------------------------------------------


#: One spoken word. `\w` alone splits an Indian-language word at its vowel signs, which are
#: marks and not letters, so the Indic blocks (Devanagari to Sinhala, less the danda) are named,
#: with the invisible joiners some recognisers leave inside a word.
_SPOKEN_WORD_RE = re.compile(r"[\w'\u0900-\u0963\u0966-\u0dff\u200c\u200d]+")
_JOINERS = str.maketrans("", "", "\u200c\u200d")


def _word(word: str) -> str:
    """A word as the digit tables are keyed, whichever way it was spelt: the Hindi for "four" and
    "five" in English comes with the dot under its letter or without."""
    return one_spelling(word.translate(_JOINERS)).lower()


#: The digit words in Telugu and Hindi letters: the founder's table (`call_words.json`).
_OWN_LETTER_DIGITS: Final = Live(
    lambda: {_word(word): str(digit) for word, digit in table("redaction._DIGIT_WORDS").items()}
)

#: How a repeated digit is read aloud ("double nine"), each word with its count: the
#: founder's table (`call_words.json`).
_REPEATS: Final = Live(
    lambda: {_word(word): int(count) for word, count in table("redaction._REPEATS").items()}
)


#: What joins a digit to the rest of one figure.
_INSIDE_A_FIGURE: Final = (".", ":", "/")


def _digit_of(word: str) -> str | None:
    return _DIGIT_WORDS.get(word) or _OWN_LETTER_DIGITS().get(word)


def _digit_alone(text: str, start: int, end: int) -> bool:
    """A single written digit that is a number of its own, not part of a time, a price or a
    decimal ("2.5, 3.5")."""
    before = text[start - 1] if start else ""
    after = text[end : end + 2]
    return (
        end - start == 1
        and text[start].isdecimal()
        and before not in _INSIDE_A_FIGURE
        and not (after[:1] in _INSIDE_A_FIGURE and after[1:].isdecimal())
    )


def spoken_digit_runs(text: str, *, shortest: int = _SPOKEN_RUN_MIN) -> list[tuple[int, int, str]]:
    """Find runs of digits said one at a time, as words or as a recogniser writes them ("9 8 4
    8"), that say six digits or more. Returns (start, end, digits).

    Six is the threshold because shorter runs are ordinary speech ("rendu three
    o'clock"), while a phone number or an OTP read aloud is always longer. "double nine" is
    two nines inside a run, not the end of one.
    """
    repeats = _REPEATS()
    runs: list[tuple[int, int, str]] = []
    said: list[tuple[int, int, str]] = []
    repeat, repeat_at = 1, 0

    def close() -> None:
        digits = "".join(digit for _, _, digit in said)
        if len(digits) >= shortest:
            runs.append((said[0][0], said[-1][1], digits))
        said.clear()

    for match in _SPOKEN_WORD_RE.finditer(text):
        word = _word(match.group(0))
        digit = (
            ascii_digits(word)
            if _digit_alone(text, match.start(), match.end())
            else _digit_of(word)
        )
        if digit is not None:
            said.append((repeat_at if repeat > 1 else match.start(), match.end(), digit * repeat))
            repeat = 1
        elif word in repeats:
            repeat, repeat_at = repeats[word], match.start()
        else:
            close()
            repeat = 1
    close()
    return runs


def said_digits(text: str, *, shortest: int = 3) -> list[str]:
    """Every run of digits in `text`, written (in any script) or read aloud a word at a
    time, in the order said; runs shorter than `shortest` are dropped.

    For checking a number against what was said, not for redaction: `spoken_digit_runs`
    needs six digits before it masks anything, so a number read in two halves ("nine eight
    seven six five ... four three two one zero") is two runs here and none there. The
    short-run floor keeps a stray "do" or "ek" in ordinary speech from joining a number.
    """
    runs = ("".join(part.digits for part in run) for run in _number_runs(text))
    return [run for run in runs if len(run) >= shortest]


#: "Twenty" to "ninety-nine" as said, by value: the words `number_reading` knows them by. A
#: number read out in pairs ("ninety-eight forty-eight ...") is said with these.
_TENS: Final = Live(
    lambda: {
        _word(word): str(value)
        for word, value in table("number_reading.numbers").items()
        if str(value).isdecimal() and 10 <= int(value) <= 99
    }
)


@dataclass(frozen=True, slots=True)
class _Part:
    """One written group of digits, or one number word, of a number being given."""

    start: int
    end: int
    digits: str
    #: Said one digit at a time, which `spoken_digit_runs` reads.
    one_by_one: bool = False


def _number_runs(text: str) -> Iterator[list[_Part]]:
    """The digits in `text`, grouped as they were given: every group and digit word up to the
    next other word. "Double nine" is two nines, and "ninety eight" is 98."""
    repeats, tens = _REPEATS(), _TENS()
    run: list[_Part] = []
    repeat, repeat_at = 1, 0
    open_ten = False
    for match in _SPOKEN_WORD_RE.finditer(text):
        token, word = match.group(0), _word(match.group(0))
        written = token.isdecimal()
        digit = ascii_digits(token) if written else _digit_of(word)
        ten = None if digit is not None else tens.get(word)
        if digit is None and ten is None:
            if word in repeats:
                repeat, repeat_at, open_ten = repeats[word], match.start(), False
                continue
            repeat, open_ten = 1, False
            if run:
                yield run
                run = []
            continue
        if open_ten and not written and digit not in (None, "0"):
            run[-1] = _Part(run[-1].start, match.end(), f"{run[-1].digits[0]}{digit}")
            open_ten = False
            continue
        start = repeat_at if repeat > 1 else match.start()
        said = (digit or ten or "") * repeat
        run.append(_Part(start, match.end(), said, one_by_one=ten is None and not written))
        open_ten = ten is not None and ten.endswith("0") and ten != "10" and repeat == 1
        repeat = 1
    if run:
        yield run


#: What may stand between two groups of one number as a recogniser writes it: it puts a comma or a
#: full stop where the caller drew breath. With no space after it, a comma is inside a price, a dot
#: inside a decimal; a colon or a slash is a time or a date.
_NUMBER_GAP: Final = re.compile(r"(?:[\s()+\-\u2013]|[,.\u0964]\s)*")


def _joined(text: str, run: Sequence[_Part]) -> Iterator[list[_Part]]:
    """`run`, cut where what stands between two groups does not join one number."""
    piece: list[_Part] = []
    for part in run:
        if piece and _NUMBER_GAP.fullmatch(text[piece[-1].end : part.start]) is None:
            if not _listed(text, piece):
                yield piece
            piece = []
        piece.append(part)
    if piece and not _listed(text, piece):
        yield piece


def _listed(text: str, piece: Sequence[_Part]) -> bool:
    """Two-digit figures with a comma after each ("72, 85, 90, 64, 71") are a list. A phone read
    in pairs has a comma only at a breath, and often a pair such as "01"."""
    return len(piece) > 1 and all(
        len(part.digits) == 2
        and not part.digits.startswith("0")
        and (after is None or "," in text[part.end : after.start])
        for part, after in zip(piece, [*piece[1:], None], strict=True)
    )


def _whole_number(parts: Sequence[_Part]) -> str | None:
    """The mask for `parts` when together they are one phone, Aadhaar or card number; None when
    they are figures that only stand beside each other (prices, ages, a count)."""
    digits = "".join(part.digits for part in parts)
    if all(len(part.digits) == 4 for part in parts) and (
        is_valid_aadhaar(digits) or is_valid_luhn(digits)
    ):
        return MASK
    national = national_phone_digits(digits)
    if national is None:
        return None
    if sum(len(p.digits) > 2 and p.digits.endswith("00") for p in parts) > 1:
        return None
    values = [int(part.digits) for part in parts]
    if any(len(part.digits) > 1 for part in parts) and (
        all(a < b for a, b in pairwise(values)) and all(len(part.digits) <= 2 for part in parts)
    ):
        return None
    if all(len(part.digits) == 2 and int(part.digits) % 5 == 0 for part in parts):
        return None
    return PHONE_MASK.format(last2=national[-2:])


#: A card number said digit by digit: the longest number read here.
_MOST_PARTS: Final = 19


def _numbers_in(piece: Sequence[_Part]) -> list[tuple[Sequence[_Part], str]]:
    """`piece` as whole numbers with nothing left over, each with its mask; empty when it is not:
    a number said twice is two, and "6 7 8 9 10 11 12 13" is none."""
    # From the end, so each start is judged once however long the piece is.
    ways: dict[int, tuple[int, str]] = {len(piece): (0, "")}
    for start in range(len(piece) - 2, -1, -1):
        for end in range(min(len(piece), start + _MOST_PARTS), start + 1, -1):
            mask = _whole_number(piece[start:end]) if end in ways else None
            if mask is not None:
                ways[start] = (end, mask)
                break
    found: list[tuple[Sequence[_Part], str]] = []
    start = 0
    while start in ways and start < len(piece):
        end, mask = ways[start]
        found.append((piece[start:end], mask))
        start = end
    return found


#: How many turns one number may be given over.
_MOST_TURNS_OF_A_NUMBER: Final = 4


def _edge(text: str, *, at_end: bool) -> list[_Part]:
    """The digits `text` ends with, or begins with, one other word aside ("98480 andi")."""
    pieces = [piece for run in _number_runs(text) for piece in _joined(text, run)]
    if not pieces:
        return []
    piece = pieces[-1] if at_end else pieces[0]
    beside = text[piece[-1].end :] if at_end else text[: piece[0].start]
    return piece if len(_SPOKEN_WORD_RE.findall(beside)) <= 1 else []


#: A one-time code asked for is waited for over so many turns ("one minute" ... "okay" ...
#: "456789"); what else is called a code or a PIN over fewer, for shops have codes too; and one
#: that was given over so many more, for a correction.
_TURNS_TO_A_ONE_TIME_CODE: Final = 8
_TURNS_TO_A_CODE: Final = 3
_TURNS_AFTER_A_CODE: Final = 4
_ANOTHER_QUESTION_RE: Final = re.compile(r"[.?!\u0964].*\?", re.DOTALL)


def _turns_to_wait(text: str) -> int:
    """Over how many turns the code that `text` speaks of is waited for; 0 where it names none.
    The "pin code" of an address is none, nor is one the same turn has left for another
    question ("Coupon code applied. How many pieces?")."""
    if _ONE_TIME_CODE_RE.search(text) is not None:
        return _TURNS_TO_A_ONE_TIME_CODE
    named = [match.end() for match in _SECRET_CODE_RE.finditer(_POSTAL_NAME_RE.sub(" ", text))]
    if not named or _ANOTHER_QUESTION_RE.search(_POSTAL_NAME_RE.sub(" ", text)[named[-1] :]):
        return 0
    return _TURNS_TO_A_CODE


def _asks_something_else(speaker: str, text: str) -> bool:
    """The agent has gone on to its next question. "Sorry?" and "Say it again?" have not."""
    return speaker == "agent" and "?" in text and len(_SPOKEN_WORD_RE.findall(text)) > 4


def _each_whole(piece: list[_Part]) -> list[list[_Part]]:
    """A code said twice in one breath ("456789, 456789") is two pieces, not twelve digits."""
    if len(piece) > 1 and all(len(part.digits) in _CODE_DIGITS for part in piece):
        return [[part] for part in piece]
    return [piece]


def _codes_given(text: str, known: Container[str]) -> list[tuple[int, int, str]]:
    """(start, end, digits) of each piece of a code that `text`, said while one is waited for,
    reads out: the code and hardly a word beside it, said again or put right ("456789, sorry,
    456798") or in halves ("456, then 789"). A code in `known` was given before and is found among
    any words."""
    pieces = [
        (piece[0].start, piece[-1].end, "".join(part.digits for part in piece))
        for run in _number_runs(text)
        for joined in _joined(text, run)
        for piece in _each_whole(joined)
    ]
    whole = [piece for piece in pieces if len(piece[2]) in _CODE_DIGITS]
    halves = [piece for piece in pieces if len(piece[2]) > 1]
    if not whole and len("".join(digits for _, _, digits in halves)) not in _HALVES_DIGITS:
        return []
    beside = text
    for start, end, _ in reversed(pieces):
        beside = f"{beside[:start]} {beside[end:]}"
    words_beside = 5 if len(whole) > 1 else 2
    if len(_SPOKEN_WORD_RE.findall(beside)) <= words_beside * len(pieces):
        return whole or halves
    return [piece for piece in whole if piece[2] in known]


def redact_turns(turns: Sequence[tuple[str, str]]) -> list[RedactionResult]:
    """`redact` over the (speaker, words) of a whole call. A number given with a breath in it is
    two turns of one speaker, and neither half is a number by itself."""
    texts = [text for _, text in turns]
    masked: dict[int, list[tuple[int, int, str]]] = {}
    for first, (speaker, text) in enumerate(turns):
        parts = _edge(text, at_end=True)
        if not parts or first in masked or _whole_number(parts) is not None:
            continue
        given = [(first, parts)]
        at = first
        while len(given) < _MOST_TURNS_OF_A_NUMBER:
            following = next(
                (n for n in range(at + 1, min(at + 3, len(turns))) if turns[n][0] == speaker), None
            )
            head = _edge(texts[following], at_end=False) if following is not None else []
            if following is None or not head:
                break
            given.append((following, head))
            mask = _whole_number([part for _, held in given for part in held])
            if mask is not None:
                for n, held in given:
                    words = mask if n == following else MASK
                    masked.setdefault(n, []).append((held[0].start, held[-1].end, words))
                break
            at = following
    out: list[RedactionResult] = []
    waiting, length = 0, 0
    known: set[str] = set()
    for n, (speaker, text) in enumerate(turns):
        codes = _codes_given(text, known) if (waiting or known) and n not in masked else []
        # After one was given another is a correction, as long as it was; a price is seldom so.
        lengths = {len(digits) for _, _, digits in codes}
        lengths.add(sum(len(digits) for _, _, digits in codes))
        if not waiting or (length and length not in lengths):
            codes = [code for code in codes if code[2] in known]
        if asked := _turns_to_wait(text):
            waiting, length = asked, 0
        elif codes:
            whole = [digits for _, _, digits in codes if len(digits) in _CODE_DIGITS]
            known.update(whole)
            waiting = _TURNS_AFTER_A_CODE
            length = len(whole[0] if whole else "".join(digits for _, _, digits in codes))
        else:
            waiting = 0 if _asks_something_else(speaker, text) else max(waiting - 1, 0)
        hidden = masked.get(n) or [(start, end, MASK) for start, end, _ in codes]
        for start, end, words in sorted(hidden, reverse=True):
            text = f"{text[:start]}{words}{text[end:]}"
        before = turns[n - 1] if n else None
        result = redact(
            text,
            postal_asked=before is not None
            and before[0] != speaker
            and not waiting
            and _POSTAL_NAME_RE.search(before[1]) is not None,
        )
        if codes:
            result.kinds.append("otp")
        if n in masked and "phone" not in result.kinds:
            result.kinds.append("phone")
        out.append(result)
    return out


# --- The pass ------------------------------------------------------------------


#: A canonical UUID, which is never PII. Its hex groups can hold a digit run that passes
#: the numbering plan (`…-5d98-4695-8302-…` reads as `9846958302`), so without this the
#: phone pass corrupts the record ids handed to Pip and to every redacted response.
_UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.IGNORECASE
)


def _is_postal_code(digits: str) -> bool:
    return len(digits) == 6 and digits[0] in "12345678"


def redact(text: str, *, postal_asked: bool = False) -> RedactionResult:
    """Deterministic redaction pass over everything outside a UUID. Redacting the gaps
    rather than placeholder-swapping the ids keeps a substituted token from ever meeting
    the patterns. `postal_asked`: the turn before this one asked for an address's pin code."""
    kinds: list[str] = []
    pieces: list[str] = []
    cursor = 0
    for match in _UUID_RE.finditer(text):
        pieces.append(_redact_free_text(text[cursor : match.start()], kinds, postal_asked))
        pieces.append(match.group(0))
        cursor = match.end()
    pieces.append(_redact_free_text(text[cursor:], kinds, postal_asked))
    return RedactionResult(text="".join(pieces), kinds=kinds)


def _redact_free_text(text: str, kinds: list[str], postal_asked: bool) -> str:
    """Order matters: the most specific patterns run first so a card number is not eaten
    by the generic phone rule. Adds what it masked to `kinds`."""
    out = text

    def _note(kind: str) -> None:
        if kind not in kinds:
            kinds.append(kind)

    # OTP first: it is the highest-harm short number and is context-tagged.
    def _otp(match: re.Match[str]) -> str:
        if any(at.end() == match.end(1) for at in _POSTAL_CODE_RE.finditer(match.string)):
            return match.group(0)
        _note("otp")
        return match.group(0).replace(match.group(1), MASK)

    out = _OTP_AFTER_RE.sub(_otp, _OTP_RE.sub(_otp, out))

    def _aadhaar(match: re.Match[str]) -> str:
        digits = "".join(match.groups())
        if not is_valid_aadhaar(digits):
            return match.group(0)
        _note("aadhaar")
        return MASK

    out = _AADHAAR_RE.sub(_aadhaar, out)

    def _card(match: re.Match[str]) -> str:
        digits = re.sub(r"\D", "", match.group(0))
        if not is_valid_luhn(digits):
            return match.group(0)
        _note("card")
        return MASK

    out = _CARD_RE.sub(_card, out)

    def _pan(match: re.Match[str]) -> str:
        _note("pan")
        return MASK

    out = _PAN_RE.sub(_pan, out)

    def _email(match: re.Match[str]) -> str:
        _note("email")
        return MASK

    out = _EMAIL_RE.sub(_email, out)

    def _upi(match: re.Match[str]) -> str:
        _note("upi")
        return MASK

    out = _UPI_RE.sub(_upi, out)

    def _phone(match: re.Match[str]) -> str:
        """Mask every phone number inside one run of digits-and-separators.

        Windows of adjacent digit GROUPS are tried longest-first from each starting
        group, and a window that fails the numbering plan does not consume anything —
        that retry is the whole reason this is a loop rather than one regex. A date
        beside a number (`15-08 9876543210`) is one span to the pattern; a greedy match
        would swallow both, fail on fourteen digits, and leave the phone in the clear.
        """
        plus = bool(match.group(1))
        body = match.group(2)
        groups = [(m.start(), m.end(), m.group(0)) for m in re.finditer(r"\d+", body)]
        pieces: list[str] = []
        cursor = 0
        start_group = 0
        swallowed_plus = False
        while start_group < len(groups):
            for end_group in range(min(start_group + _MAX_GROUPS, len(groups)), start_group, -1):
                window = groups[start_group:end_group]
                if any(len(g[2]) < _MIN_GROUP_DIGITS for g in window):
                    continue
                if len(window[-1][2]) < _MIN_LAST_GROUP_DIGITS:
                    continue
                national = national_phone_digits(
                    # `\d` also matches Telugu and Devanagari digits, and the numbering
                    # plan below compares ASCII, so a number typed on an Indic keyboard
                    # was found and then left unmasked.
                    ascii_digits("".join(g[2] for g in window)),
                    # The `+` belongs to the front of the span, so it only marks a
                    # number that starts there.
                    explicit=plus and start_group == 0,
                )
                if national is None:
                    continue
                pieces.append(body[cursor : window[0][0]])
                # Lossy on purpose: the last two digits stay so staff can recognise the
                # caller they are looking at (module docstring).
                pieces.append(PHONE_MASK.format(last2=national[-2:]))
                cursor = window[-1][1]
                swallowed_plus = swallowed_plus or (plus and start_group == 0)
                start_group = end_group
                break
            else:
                start_group += 1
        if not pieces:
            return match.group(0)
        _note("phone")
        pieces.append(body[cursor:])
        return ("" if swallowed_plus or not plus else "+") + "".join(pieces)

    out = _PHONE_SPAN_RE.sub(_phone, out)

    # A number in groups the pattern above does not take: with a comma or a full stop where the
    # caller drew breath, in pairs, or partly in words.
    pieces = [piece for run in _number_runs(out) for piece in _joined(out, run)]
    for parts, mask in reversed([found for piece in pieces for found in _numbers_in(piece)]):
        if all(part.one_by_one for part in parts):
            continue
        _note("aadhaar" if mask == MASK else "phone")
        before = out[: parts[0].start].rstrip("+(")
        out = before + mask + out[parts[-1].end :]

    # Spoken runs last: they operate on word offsets, so they must not be invalidated
    # by earlier substitutions in the same pass — apply right-to-left.
    for start, end, digits in reversed(spoken_digit_runs(out, shortest=min(_CODE_DIGITS))):
        if len(digits) < _SPOKEN_RUN_MIN and not (
            _SAYS_SECRET_CODE_RE.search(out[max(0, start - _CODE_NAME_CHARS) : start])
            or _SAYS_ONE_TIME_CODE_AFTER_RE.match(out, end)
        ):
            continue
        if _is_postal_code(digits) and (
            postal_asked
            or _SAYS_POSTAL_CODE_RE.search(out[max(0, start - _CODE_NAME_CHARS) : start])
        ):
            continue
        _note("spoken_digits")
        replacement = PHONE_MASK.format(last2=digits[-2:]) if len(digits) == 10 else MASK
        out = out[:start] + replacement + out[end:]

    return out


__all__ = [
    "MASK",
    "PHONE_MASK",
    "RedactionResult",
    "is_valid_aadhaar",
    "is_valid_luhn",
    "national_phone_digits",
    "redact",
    "redact_turns",
    "said_digits",
    "spoken_digit_runs",
]
