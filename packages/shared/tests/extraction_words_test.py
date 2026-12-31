"""What the after-call reading does to the words of a summary and of a detail.

FAILS IF: taking a feeling out of a summary changes a figure in it; an ordinary word is rewritten to
the business's name; a choice is taken for another with a different figure in it; or a date with
a time is refused as a phone number.
"""

from __future__ import annotations

import re
import time

import pytest
from whyb_shared.document_ingest import serialise_row
from whyb_shared.extraction import (
    ExtractionField,
    ExtractionSchemaSpec,
    _cited_line,
    build_extraction_prompt,
    coerce_value,
    spell_business_name,
    without_feelings,
)
from whyb_shared.lead_fields import OUTPUT_KEYS
from whyb_shared.said_choice import matching_choice


@pytest.mark.parametrize(
    ("written", "kept"),
    [
        (
            "The caller was upset and agreed to pay 1,25,000 rupees.",
            "The caller agreed to pay 1,25,000 rupees.",
        ),
        (
            "They have 2.5 acres near Rs. 500 plots. The caller was happy.",
            "They have 2.5 acres near Rs. 500 plots.",
        ),
        (
            "Dr. Rao quoted Rs. 1.5 lakh. They seemed pleased!",
            "Dr. Rao quoted Rs. 1.5 lakh.",
        ),
    ],
)
def test_a_figure_beside_a_feeling_is_kept_whole(written: str, kept: str) -> None:
    assert without_feelings(written) == kept


def test_a_summary_with_a_long_gap_is_read_at_once() -> None:
    began = time.process_time()
    assert without_feelings("The caller was happy" + " " * 1500 + "and agreed to pay.") == (
        "The caller agreed to pay."
    )
    assert time.process_time() - began < 1


def test_only_a_name_is_written_the_business_way() -> None:
    assert spell_business_name("They want a medical test.", "Medicare") == (
        "They want a medical test."
    )
    assert spell_business_name("The caller booked a table.", "Booker") == (
        "The caller booked a table."
    )
    assert spell_business_name("Asked Medicaare for a test.", "Medicare") == (
        "Asked Medicare for a test."
    )
    assert spell_business_name("Asked about Raitu Khata's price.", "Rytu Khata") == (
        "Asked about Rytu Khata's price."
    )


def test_a_date_with_a_time_is_no_phone_number() -> None:
    when = ExtractionField(key="preferred_time", label="Preferred time", type="text")
    for said in ("2026-12-26 10:30", "26-12-2026 10:30", "2026-12-26T10:30"):
        assert coerce_value(when, said) == (said, None)
    for phone in ("98765 43210", "2026-12-26 9876543210", "call 98765-43210"):
        assert coerce_value(when, phone)[1] is not None, phone


def test_yes_and_no_are_read_in_the_callers_letters() -> None:
    wants = ExtractionField(key="wants_visit", label="Wants a visit", type="bool")
    for said in ("అవును", "हाँ", "haan", "Yes."):
        assert coerce_value(wants, said) == (True, None), said
    for said in ("లేదు", "కాదు", "नहीं", "nahi", "No."):
        assert coerce_value(wants, said) == (False, None), said


def test_a_choice_with_a_figure_is_only_that_figure() -> None:
    sizes = ["2BHK", "3BHK", "Villa"]
    assert matching_choice("3 bhk", sizes) == "3BHK"
    assert matching_choice("౩ బీహెచ్‌కే", sizes) in ("3BHK", None)
    assert matching_choice("4 BHK", sizes) is None
    assert matching_choice("2 BHK", ["3BHK", "Villa"]) is None
    assert matching_choice("10 years", ["5 years", "New"]) is None


def test_no_detail_may_take_a_key_the_reading_answers_itself() -> None:
    """A detail saved under one of these is left out of the request, so it would never be filled."""
    prompt = build_extraction_prompt(ExtractionSchemaSpec(fields=[]), "caller: hello")
    asked = set(re.findall(r'^- "([a-z_]+)":', prompt, re.MULTILINE))
    assert "next_step_why" in asked
    assert asked | {"evidence", "moments"} <= OUTPUT_KEYS


def test_a_row_of_a_price_list_is_one_line() -> None:
    assert serialise_row(["Item", "Open\nhours"], ["Idli", "Mon to Fri\n\n10 to 6"]) == (
        "Item: Idli; Open hours: Mon to Fri 10 to 6"
    )


def test_a_whole_number_is_kept_as_one() -> None:
    """FAILS IF: a budget is said back on the next call as "2500000.0"."""
    budget = ExtractionField(key="budget", label="Budget", type="number")
    assert repr(coerce_value(budget, 2500000.0)[0]) == "2500000"
    assert coerce_value(budget, 2.5) == (2.5, None)


@pytest.mark.parametrize(
    ("raw", "line"),
    [("4", 4), (" [ 4 ] ", 4), ("[4", 4), ("4 5", None), (" " * 100_000 + "x", None)],
)
def test_a_cited_line_is_read_at_once_whatever_the_model_wrote(raw: str, line: int | None) -> None:
    began = time.perf_counter()
    assert _cited_line(raw) == line
    assert time.perf_counter() - began < 1
