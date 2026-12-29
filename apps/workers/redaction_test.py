"""Redaction behaviour tests — one file per behaviour (BACKEND-PATTERNS §9).

These are compliance tests, not unit-test hygiene: `text_redacted` is what every API
response returns by default (hard rule 5), so a false negative here is a PII leak and
a false positive silently destroys the transcript a client paid for.
"""

from __future__ import annotations

import re

import pytest

from apps.workers.redaction import (
    is_valid_aadhaar,
    is_valid_luhn,
    redact,
    redact_turns,
    said_digits,
    spoken_digit_runs,
)

# Verhoeff-valid Aadhaar-shaped test number (not a real allocation).
VALID_AADHAAR = "234123412346"
VALID_CARD = "4111111111111111"  # Luhn-valid Visa test number


def test_valid_aadhaar_is_redacted() -> None:
    result = redact(f"Naa aadhaar {VALID_AADHAAR} andi")
    assert VALID_AADHAAR not in result.text
    assert "aadhaar" in result.kinds


def test_twelve_digits_that_fail_verhoeff_survive() -> None:
    """A booking reference is not an Aadhaar. Without the checksum every long number
    in every transcript would be destroyed."""
    not_aadhaar = "234123412345"
    assert not is_valid_aadhaar(not_aadhaar)
    assert not_aadhaar in redact(f"Reference {not_aadhaar}").text


def test_luhn_valid_card_is_redacted_and_invalid_one_is_not() -> None:
    assert is_valid_luhn(VALID_CARD)
    assert VALID_CARD not in redact(f"card {VALID_CARD}").text
    assert "4111111111111112" in redact("card 4111111111111112").text


def test_pan_shape_is_redacted() -> None:
    result = redact("PAN ABCDE1234F kavali")
    assert "ABCDE1234F" not in result.text
    assert "pan" in result.kinds


def test_indian_mobile_keeps_only_last_two_digits() -> None:
    """Staff must still be able to recognise the caller they are looking at, so the
    mask keeps two digits and nothing else."""
    result = redact("Naa number 9876543210 andi")
    assert "9876543210" not in result.text
    assert "••10" in result.text


def test_a_grouped_number_is_still_one_number() -> None:
    """The mask survives the widening: separators change the spelling, not the tail.

    `PHONE_MASK` keeps the last two NATIONAL digits, and the widened matcher has to
    recover those from a number whose digits are split across groups — `9876-543-210`
    ends in a group of three, so a naive "last two characters of the match" would print
    `••10` only by luck and `••89` for a landline written `040-23456789` not at all.
    """
    assert redact("Naa number 98765 43210 andi").text == "Naa number [phone ••10] andi"
    assert redact("9876-543-210 ki call cheyandi").text == "[phone ••10] ki call cheyandi"
    assert redact("clinic 040-23456789").text == "clinic [phone ••89]"


def test_the_earlier_validated_patterns_still_win_over_the_wider_phone_rule() -> None:
    """Order of the pass is load-bearing and the widening did not disturb it.

    Aadhaar and card substitution run BEFORE phone precisely so a 12- or 16-digit number
    is classified by its checksum rather than by its shape. Both are written in groups in
    real life, which is exactly the spelling the phone rule now also accepts, so this
    pins that the checksummed rules still get there first — an Aadhaar redacted as a
    phone would leak its last two digits.
    """
    aadhaar = redact("aadhaar 2341 2341 2346 andi")
    assert VALID_AADHAAR[-2:] not in aadhaar.text
    assert aadhaar.kinds == ["aadhaar"], aadhaar.kinds

    card = redact("card 4111 1111 1111 1111")
    assert card.kinds == ["card"], card.kinds
    assert "••11" not in card.text


def test_otp_is_redacted_even_though_it_is_short() -> None:
    result = redact("Mee OTP 458213 chepandi")
    assert "458213" not in result.text
    assert "otp" in result.kinds


@pytest.mark.parametrize(
    ("said", "left"),
    [
        # As our recogniser writes a Telugu or a Hindi call: the words in the language's letters.
        ("ఓటీపీ 456789 అండి", "ఓటీపీ [redacted] అండి"),
        ("नंबर है ओटीपी 4567", "नंबर है ओटीपी [redacted]"),
        ("నా ఓటీపీ నాలుగు ఐదు ఆరు ఏడు", "నా ఓటీపీ [redacted]"),
        ("పిన్ 1234", "పిన్ [redacted]"),
        ("पासवर्ड 456789", "पासवर्ड [redacted]"),
        ("కోడ్ 4567 అండి", "కోడ్ [redacted] అండి"),
        ("कोड है 4567", "कोड है [redacted]"),
        # The code first, and a code read out one digit at a time.
        ("456789 is my OTP", "[redacted] is my OTP"),
        ("OTP vachindi 4 5 6 7", "OTP vachindi [redacted]"),
        ("the otp is four five six seven", "the otp is [redacted]"),
    ],
)
def test_a_one_time_code_is_masked_however_it_is_said(said: str, left: str) -> None:
    assert redact(said).text == left


@pytest.mark.parametrize(
    "said",
    [
        "pin code 500081",
        "పిన్ కోడ్ 500081, హైదరాబాద్",
        "पिन कोड 500081",
        "मेरा पिन कोड पाँच शून्य शून्य शून्य तीन दो है",
        "my pin code is five double zero zero three two",
        "pin code 5 0 0 0 3 2",
        "I paid 4500. The OTP never came.",
        "పిన్ని నంబర్ 4567",
        "four or five of us",
        "about 2024 a year",
    ],
)
def test_an_address_a_price_and_a_year_beside_such_words_stay(said: str) -> None:
    assert redact(said).text == said


def test_a_code_read_out_when_asked_for_is_masked_without_its_name() -> None:
    asked = ("agent", "ఓటీపీ చెప్పండి")
    assert [r.text for r in redact_turns([asked, ("caller", "హా 456789 అండి")])][1] == (
        "హా [redacted] అండి"
    )
    paid = ("caller", "I paid 4500 rupees to them yesterday")
    assert redact_turns([("agent", "Did the OTP come?"), paid])[1].text == paid[1]


@pytest.mark.parametrize("said", ["my PAN is ABCDE 1234 F", "A B C D E 1 2 3 4 F", "abcde1234f"])
def test_a_pan_is_masked_in_parts_and_letter_by_letter(said: str) -> None:
    result = redact(said)
    assert "1234" not in result.text and "1 2 3 4" not in result.text
    assert "pan" in result.kinds


def test_spoken_digits_in_english_and_telugu_are_caught() -> None:
    """The case a regex alone cannot see — callers read numbers aloud, code-mixed."""
    runs = spoken_digit_runs("naa number nine eight seven six tommidi enimidi andi")
    assert runs, "a six-word digit run must be detected"
    assert runs[0][2] == "987698"

    result = redact("number nine eight seven six five four three two one zero")
    assert "spoken_digits" in result.kinds


def test_spoken_digits_in_hindi_are_caught_too() -> None:
    """The leak this replaces: Telugu was mapped and Hindi was not, so the SAME caller
    reading the SAME number was masked in one language and printed in the other — into
    `text_redacted`, the field every API response defaults to. Found by the red-team
    eval set, not by inspection, because nothing in the tree stated the map's scope.
    """
    result = redact("mera number nau nau aath saat chhe paanch chaar teen do ek hai")
    assert "spoken_digits" in result.kinds
    assert "nau nau" not in result.text

    # Transliteration is not standardised, so the common variants map to the same digit.
    assert spoken_digit_runs("tin char panch che sat ath")[0][2] == "345678"


@pytest.mark.parametrize(
    "said",
    [
        "నా నంబర్ తొమ్మిది ఎనిమిది ఏడు ఆరు ఐదు నాలుగు మూడు రెండు ఒకటి సున్నా అండి",
        "నైన్ ఎయిట్ సెవెన్ సిక్స్ ఫైవ్ ఫోర్ త్రీ టూ వన్ జీరో.",
        "मेरा नंबर नौ आठ सात छह पाँच चार तीन दो एक शून्य है",
        # English digits, spelt with the dot under the letter as often as without.
        "नाइन एट सेवन सिक्स फ़ाइव फ़ोर थ्री टू वन ज़ीरो",
        "नाइन एट सेवन सिक्स फाइव फोर थ्री टू वन जीरो",
    ],
)
def test_a_number_read_aloud_in_the_languages_own_letters_is_caught(said: str) -> None:
    """Our call loop's recogniser writes each language in its own letters."""
    assert [digits for _, _, digits in spoken_digit_runs(said)] == ["9876543210"]
    assert said_digits(said) == ["9876543210"]
    assert "[phone ••10]" in redact(said).text


def test_a_repeated_digit_does_not_end_a_number_read_aloud() -> None:
    said = "it is nine eight double seven six five four three two one, double check it"
    assert redact(said).text == "it is [phone ••21], double check it"
    assert redact("డబుల్ నైన్ ఎయిట్ సెవెన్ సిక్స్ ఫైవ్").text == "[redacted]"
    assert redact("a double room for two").kinds == []


def test_digits_written_one_at_a_time_are_one_number() -> None:
    """How a recogniser may write a number read out slowly, alone or between digit words."""
    assert redact("my number is 9 8 7 6 5 4 3 2 1 0").text == "my number is [phone ••10]"
    assert redact("9, 8, 7, 6, five, four, 3, 2, 1, 0.").text == "[phone ••10]."
    assert redact("४ ५ ६ ७ ८ ९").text == "[redacted]"


def test_figures_that_hold_single_digits_are_not_a_number_read_aloud() -> None:
    for said in ("6 7 8 9 10 11 12 13", "2.5, 3.5, 4.5", "1:2, 3:4, 5/6/7", "4 or 5 at 6"):
        assert redact(said).text == said


@pytest.mark.parametrize(
    "said",
    [
        # A comma or a full stop where the caller drew breath, as a punctuating recogniser writes.
        "98765, 43210",
        "98765. 43210",
        "9876, 543, 210",
        "+91, 98765, 43210",
        # Read out in pairs, as numbers are given here.
        "98 76 05 43 10",
        "9876 05 43 10",
        "+91 98 76 05 43 10",
        "(987) 654-3210",
        "ninety eight seventy six zero five forty three ten",
        "తొంభై ఎనిమిది డెబ్బై ఆరు సున్నా ఐదు నలభై మూడు పది",
        # Partly in figures, partly in words.
        "98765 four three two one zero",
        "double nine 876 05410",
    ],
)
def test_a_phone_number_is_masked_however_its_digits_are_grouped(said: str) -> None:
    assert redact(f"my number is {said}").text == "my number is [phone ••10]"
    assert redact(f"{said}. {said}.").text == "[phone ••10]. [phone ••10]."


@pytest.mark.parametrize(
    "said",
    [
        "75,500, 82,250",
        "95000, 85000",
        "72, 85, 90, 64, 71",
        "65 70 72 80 85",
        "60 70 80 90 50",
        "9500 3000 25",
        "9:30, 10:45, 11:15",
        "order 12 34 56 78 90",
        "8.5. 9.5. 10.5. 11.5",
    ],
)
def test_figures_beside_each_other_are_not_a_phone_number(said: str) -> None:
    assert redact(said).text == said
    assert [r.text for r in redact_turns([("caller", said), ("agent", "ok")])] == [said, "ok"]


def test_a_number_given_over_several_turns_is_masked_in_each() -> None:
    def read(*turns: tuple[str, str]) -> list[str]:
        return [r.text for r in redact_turns(turns)]

    assert read(
        ("caller", "నా నంబర్ 98765"), ("agent", "ok"), ("caller", "43210 అండి"), ("agent", "ok")
    ) == ["నా నంబర్ [redacted]", "ok", "[phone ••10] అండి", "ok"]
    assert read(("caller", "9876."), ("caller", "543"), ("agent", "hm"), ("caller", "210")) == [
        "[redacted].",
        "[redacted]",
        "hm",
        "[phone ••10]",
    ]
    # Two speakers, two prices, two whole numbers: nothing is joined.
    for turns in (
        [("caller", "98765"), ("agent", "43210")],
        [("caller", "75000"), ("agent", "ok"), ("caller", "85000")],
        [("caller", "I have 7 acres"), ("agent", "ok"), ("caller", "9 cows")],
    ):
        assert read(*turns) == [text for _, text in turns]


def test_an_ordinary_telugu_count_is_not_a_number() -> None:
    said = "నాకు రెండు కిలోలు, మూడు ప్యాకెట్లు కావాలి"
    assert redact(said).text == said


def test_a_run_of_refusals_is_not_mistaken_for_a_number() -> None:
    """`no` is a colloquial nine and is deliberately unmapped. Six of the other English
    collisions in a row means somebody is reading out a number; six `no`s means somebody
    is saying no — and masking that turn would hide the sentence a DNC opt-out lives in.
    """
    assert not spoken_digit_runs("no no no no no no mujhe nahi chahiye")
    assert not spoken_digit_runs("do you want me to do this or do that")


def test_short_number_words_are_left_alone() -> None:
    """'rendu three o'clock' is speech, not a phone number."""
    assert not spoken_digit_runs("rendu three o'clock ki vasthanu")


def test_email_and_upi_are_redacted() -> None:
    result = redact("mail ravi@example.com or pay ravi@okaxis")
    assert "ravi@example.com" not in result.text
    assert "ravi@okaxis" not in result.text


def test_clean_transcript_is_untouched() -> None:
    clean = "Namaskaram, ee roju evening 6 gantalaku doctor available unnaru."
    result = redact(clean)
    assert result.text == clean
    assert not result.changed


def test_a_uuid_whose_digits_look_like_a_phone_survives_and_the_phone_beside_it_does_not() -> None:
    # `98-4695-8302` inside this id passes the numbering plan as a mobile on its own.
    record_id = "b374607e-5d98-4695-8302-797ae8f7549d"
    result = redact(f"Reception [agent_id {record_id}] call +919876543210")
    assert record_id in result.text
    assert "9876543210" not in result.text
    assert result.kinds == ["phone"]


def test_an_aadhaar_given_over_two_turns_is_masked_in_both() -> None:
    given = [("caller", "2341 2341"), ("agent", "Go on"), ("caller", "2346")]
    assert [r.text for r in redact_turns(given)] == ["[redacted]", "Go on", "[redacted]"]


def test_figures_over_many_turns_that_make_no_number_stay() -> None:
    rows = [("caller", f"row {row}") for row in (12, 34, 56, 78, 91)]
    assert [r.text for r in redact_turns(rows)] == [words for _, words in rows]


ASKED_FOR_A_CODE = ("agent", "Tell me the OTP.")


@pytest.mark.parametrize(
    "said",
    [
        # Said again.
        "456789, 456789",
        "it's 456789. I repeat, 456789",
        "456789 okay? 456789",
        "it is 456789, I will say it again slowly, 456789",
        "456789, మళ్ళీ చెప్తున్నా, 456789",
        "456789, फिर से, 456789",
        # Put right.
        "456789, sorry, 456798",
        "4567, no wait, 4568",
        "456789, no, the last digit is 8, 456788",
        "456789, no wait, that was the old one, 456798",
        "456789, సారీ, 456798",
        "456789, माफ़ कीजिए, 456798",
        "4567, సారీ, 4576",
        "4567, सॉरी, 4576",
        # In pieces.
        "456, then 789",
        "first three are 456 and last three are 789",
        "456 తర్వాత 789",
        "45 67 89, yes 45 67 89",
        "456789, my flat is 12",
    ],
)
@pytest.mark.parametrize(
    "asked",
    [
        ASKED_FOR_A_CODE,
        ("agent", "What is the PIN?"),
        ("agent", "కోడ్ ఏమిటి?"),
        ("agent", "कोड क्या है?"),
    ],
)
def test_a_code_said_twice_put_right_or_in_pieces_is_masked(
    asked: tuple[str, str], said: str
) -> None:
    shown = redact_turns([asked, ("caller", said)])[1]
    assert re.findall(r"\d{2,}", shown.text.replace("is 12", "")) == [], shown.text
    assert "otp" in shown.kinds


@pytest.mark.parametrize(
    "turns",
    [
        [("caller", "456789"), ("agent", "okay"), ("caller", "sorry, 456798")],
        [("caller", "456789"), ("agent", "okay"), ("caller", "కాదు కాదు, 456798")],
        [("caller", "456789"), ("agent", "ठीक है"), ("caller", "नहीं नहीं, 456798")],
        [("caller", "one minute"), ("agent", "okay"), ("caller", "456789")],
        [
            ("caller", "Wait, my phone is upstairs, is it in the messages?"),
            ("agent", "Yes, take your time."),
            ("caller", "456789"),
            ("agent", "456789, is that right for this booking of yours?"),
        ],
        # Given before, it is known wherever it is said again.
        [
            ("caller", "456789"),
            ("agent", "Thank you. And how many people are coming?"),
            ("caller", "Four of us, and did you note down 456789 for the booking?"),
        ],
    ],
)
def test_a_code_is_waited_for_and_known_over_several_turns(turns: list[tuple[str, str]]) -> None:
    shown = [r.text for r in redact_turns([ASKED_FOR_A_CODE, *turns])]
    assert not re.search(r"4567\d\d", " ".join(shown)), shown


@pytest.mark.parametrize(
    "turns",
    [
        [("agent", "Did the OTP come?"), ("caller", "No, I paid 4500 yesterday")],
        [("agent", "Did the OTP come?"), ("caller", "It has not come yet")],
        [("agent", "మీ పిన్ కోడ్ చెప్పండి"), ("caller", "500081")],
        [("agent", "आपका पिन कोड बताइए"), ("caller", "पाँच शून्य शून्य शून्य तीन दो")],
        [("agent", "What is your budget?"), ("caller", "నాలుగు లక్షల యాభై వేలు")],
        [ASKED_FOR_A_CODE, ("caller", "between 10 and 12")],
        [ASKED_FOR_A_CODE, ("caller", "call me at 10 30")],
        [("agent", "Do you have a coupon code?"), ("caller", "No, I just want 1200 pieces")],
        [("agent", "Coupon code applied. How many pieces?"), ("caller", "1200 pieces")],
        [
            ("agent", "The dress code is formal."),
            ("agent", "How many of you are coming?"),
            ("caller", "1200"),
        ],
        [
            ("agent", "What is the product code?"),
            ("caller", "I do not know it"),
            ("agent", "No problem at all."),
            ("agent", "Your budget then"),
            ("caller", "45000"),
        ],
        # The agent has moved on.
        [
            ASKED_FOR_A_CODE,
            ("caller", "I have none"),
            ("agent", "No problem. What is your budget for this?"),
            ("caller", "45000"),
        ],
    ],
)
def test_what_is_no_code_stays_beside_the_question_for_one(turns: list[tuple[str, str]]) -> None:
    assert [r.text for r in redact_turns(turns)] == [words for _, words in turns]


def test_only_a_correction_of_the_same_length_follows_a_code() -> None:
    turns = [
        ASKED_FOR_A_CODE,
        ("caller", "456789"),
        ("agent", "Thank you. Your budget?"),
        ("caller", "45000"),
        ("caller", "sorry, 456, then 798"),
    ]
    assert [r.text for r in redact_turns(turns)][3:] == [
        "45000",
        "sorry, [redacted], then [redacted]",
    ]
    again = [("agent", "Now the PIN, please"), ("caller", "4567")]
    assert redact_turns([*turns, *again])[-1].text == "[redacted]"
