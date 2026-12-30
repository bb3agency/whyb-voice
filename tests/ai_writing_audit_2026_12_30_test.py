"""What our AI writes for a business is held to what its owner and its sources really say.

No model is asked: each test hands the code an answer a model can really give.
"""

from __future__ import annotations

import pytest
from apps.workers.campaign_script_ask import sourced_in

SAID = (
    "We make a phone app that lets shop owners see every booking and bill in one place "
    "without a computer"
)
#: A source as long as a website's first pages.
AROUND = "Our team helps owners of every size with set up, training and support in each town. " * 40


@pytest.mark.parametrize(("right", "wrong"), [("computer", "computar"), ("phone", "phon")])
def test_a_quote_one_letter_wrong_is_found_in_a_long_source(right: str, wrong: str) -> None:
    source = f"{AROUND}{SAID}. {AROUND}"
    assert sourced_in(SAID.replace(right, wrong), source)


def test_a_quote_that_stops_inside_a_figure_or_loses_a_not_is_no_copy() -> None:
    assert not sourced_in(
        "A first visit to the shop costs 500", "A first visit to the shop costs 5000 on any day"
    )
    assert not sourced_in(
        "Callers can book a table for dinner on any day of the week",
        f"{AROUND}Callers cannot book a table for dinner on any day of the week. {AROUND}",
    )
