"""A number detail answered in words around a figure, or in words alone.

FAILS IF: "Rs. 500" is stored as 0.5 or "5 lakh" as 5; an amount in lakhs is not turned into the
unit a detail's own name counts in; or an answer with no one reading (a range, two numbers, a clock
time, a code) is stored as some number.
"""

from __future__ import annotations

import pytest
from whyb_shared.extraction import (
    ExtractionField,
    ExtractionSchemaSpec,
    clean_moment_candidates,
    coerce_value,
)
from whyb_shared.number_reading import read_number, scale_named_in

AMOUNT = ExtractionField(key="amount", label="Amount", type="number")
LAKHS = ExtractionField(key="budget_lakhs", label="Budget (lakhs)", type="number")
COVER = ExtractionField(
    key="sum_assured",
    label="Sum assured",
    type="number",
    reason="Cover amount in LAKHS of rupees. Two numbers are a range, take the upper figure.",
)


@pytest.mark.parametrize(
    ("said", "value"),
    [
        ("Rs. 500", 500),
        ("Rs.500", 500),
        ("₹ 5,00,000", 500_000),
        ("INR 1,25,000.50", 125_000.5),
        ("125,000", 125_000),
        ("500 rupees", 500),
        ("Rs. 1,500/-", 1500),
        ("రూ.500", 500),
        ("5 lakh", 500_000),
        ("5lakhs", 500_000),
        ("₹5L", 500_000),
        ("₹45 lakhs per acre", 4_500_000),
        ("1.2 crore", 12_000_000),
        ("1 crore and 25 lakh", 12_500_000),
        ("1 cr. 25 lakh", 12_500_000),
        ("5 lakh 50 thousand", 550_000),
        ("5k", 5000),
        ("౫౦౦", 500),
        ("౫ లక్షలు", 500_000),
        ("५ लाख", 500_000),
        ("5 லட்சம்", 500_000),
        ("ఐదు లక్షలు", 500_000),
        ("పదివేలు", 10_000),
        ("రెండున్నర లక్షలు", 250_000),
        ("లక్షన్నర", 150_000),
        ("వెయ్యి నూట పదహారు", 1116),
        ("ముగ్గురు", 3),
        ("ढाई लाख", 250_000),
        ("साढ़े तीन लाख", 350_000),
        ("सवा लाख", 125_000),
        ("पौने दो लाख", 175_000),
        ("पच्चीस हज़ार", 25_000),
        ("two hundred and fifty", 250),
        ("fifteen hundred", 1500),
        ("two and a half lakh", 250_000),
        ("one point two crore", 12_000_000),
        ("two thousand nineteen", 2019),
        ("about 5000 rupees", 5000),
        ("3BHK", 3),
        ("-5", -5),
        ("\N{ZERO WIDTH SPACE}5\N{RIGHT-TO-LEFT MARK}00", 500),
        (45, 45),
        (4.5, 4.5),
    ],
)
def test_an_amount_is_the_amount_that_was_said(said: str | float, value: float) -> None:
    assert coerce_value(AMOUNT, said) == (value, None)


@pytest.mark.parametrize(
    "said",
    [
        "5 to 6 lakh",
        "3-4",
        "दो तीन लाख",
        "3 adults and 2 children",
        "2 BHK, 45 lakh",
        "5 lakh and 2 cars",
        "5 rupees 50 paise",
        "12:99",
        "10:30",
        "25/12/2026",
        "A-204",
        "B12",
        "1.2.3",
        "5,00,00",
        "98765 43210",
        "nine eight seven",
        "2½ lakh",
        "2 dozen",
        "5 L",
        "5 ಲಕ್ಷದ",
        "5 lakhs 50",
        "lakhs",
        "a few lakhs",
        "chala mandi",
        "5" + " five" * 100,
        1e999,
        float("nan"),
    ],
)
def test_an_answer_with_no_one_reading_is_left_empty(said: str | float) -> None:
    assert coerce_value(AMOUNT, said) == (None, "could not read a number from Amount")


@pytest.mark.parametrize(
    ("said", "lakhs"),
    [
        ("45", 45),
        ("45 lakhs", 45),
        ("1.2 crore", 120),
        ("50 thousand", 0.5),
        ("₹45,00,000", 45),
        ("కోటిన్నర", 150),
        (45, 45),
        ("₹45", 45),
        (4_500_000, 4_500_000),
    ],
)
def test_an_amount_is_stored_in_the_unit_its_detail_counts_in(
    said: str | int, lakhs: float
) -> None:
    assert coerce_value(LAKHS, said) == (lakhs, None)
    assert coerce_value(COVER, said) == (lakhs, None)


def test_a_range_is_its_upper_figure_only_where_the_detail_asks_for_it() -> None:
    for said, lakhs in {
        "1-2 crore": 200,
        "one two crores": 200,
        "ten fifteen lakhs": 15,
        "5 నుంచి 10 లక్షలు": 10,
        "50 thousand to 1 lakh": 1,
    }.items():
        assert coerce_value(COVER, said) == (lakhs, None), said
        assert coerce_value(LAKHS, said)[0] is None, said
    for said in ("10-5 lakh", "A-204", "one two three", "2026-12-25"):
        assert coerce_value(COVER, said)[0] is None, said


def test_a_place_called_koti_is_no_unit() -> None:
    assert scale_named_in("Koti branch visitors") is None
    assert scale_named_in("Amount in lakhs or crores") is None
    assert scale_named_in("బడ్జెట్ (లక్షల్లో)") == 100_000


def test_a_phone_number_a_model_wrote_as_a_decimal_gains_no_digit() -> None:
    phone = ExtractionField(key="callback_number", label="Callback number", type="number")
    assert coerce_value(phone, 9876543210.0) == ("+919876543210", None)


def test_every_whole_number_said_the_indian_way_reads_back() -> None:
    from whyb_shared.spoken_numbers import whole_in_words

    for n in [
        *range(1, 100),
        *range(1000, 100_000, 4500),
        125_000,
        1_10_000,
        7_050_000,
        12_345_600,
    ]:
        read = read_number(whole_in_words(n))
        assert read is not None and read.value == n, n


def test_a_unit_named_beside_another_is_none_of_them() -> None:
    either = ExtractionField(
        key="loan", label="Loan", type="number", reason="The loan, in lakhs or crores."
    )
    assert coerce_value(either, "5 lakh") == (500_000, None)


def test_a_moment_that_makes_no_sense_costs_only_itself() -> None:
    spec = ExtractionSchemaSpec(fields=[AMOUNT])
    good = {"kind": "complaint", "line": 2, "label": "Raised a doubt"}
    broken = [
        {"kind": ["complaint"], "line": 1},
        {"kind": {}},
        {"kind": "complaint", "line": float("inf")},
        {"kind": "complaint", "line": float("nan")},
    ]
    odd = {**good, "line": 3, "importance": float("inf")}
    found = clean_moment_candidates([*broken, good, odd], spec)
    assert [(m.line, m.importance) for m in found] == [(2, 2), (3, 2)]


def test_a_value_the_database_cannot_hold_is_cleaned() -> None:
    note = ExtractionField(key="note", label="Note", type="text")
    assert coerce_value(note, "wants\x00 a visit") == ("wants a visit", None)
