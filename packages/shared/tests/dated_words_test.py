"""Days in a note about a call, written as dates."""

from __future__ import annotations

from datetime import UTC, datetime

import pytest
from whyb_shared.dated_words import dated, has_day_words

#: Sunday 20 December 2026, 11:30 in the evening in India: still the 20th there.
CALLED = datetime(2026, 12, 20, 18, 0, tzinfo=UTC)


@pytest.mark.parametrize(
    ("note", "says"),
    [
        (
            "Call them back next year to check if they have started using the app.",
            "Call them back in 2027 to check if they have started using the app.",
        ),
        ("Call them back tomorrow evening.", "Call them back on the evening of 21 December."),
        ("Call them back tomorrow at 5 PM.", "Call them back on 21 December at 5 PM."),
        ("Send the price by tomorrow.", "Send the price by 21 December."),
        ("They will visit the day after tomorrow.", "They will visit on 22 December."),
        ("They will decide by next week.", "They will decide by the week of 21 December."),
        ("They will plant next month.", "They will plant in January 2027."),
        ("They will plant early next month.", "They will plant early January 2027."),
        ("They wait for next year's crop.", "They wait for 2027's crop."),
        ("They asked from last week onwards.", "They asked from the week of 7 December onwards."),
        ("They used it last year.", "They used it in 2025."),
        ("Tomorrow they decide.", "On 21 December they decide."),
        (
            "They are busy. Next week is better.",
            "They are busy. The week of 21 December is better.",
        ),
        ("They are free tonight.", "They are free on the night of 20 December."),
    ],
)
def test_a_day_counted_from_the_call_is_its_date(note: str, says: str) -> None:
    assert dated(note, called_at=CALLED) == says
    assert dated(says, called_at=CALLED) == says, "said once, it stays"


@pytest.mark.parametrize(
    "note",
    [
        'They said "call me tomorrow" and hung up.',
        "They said “next year” and hung up.",
        "They work at Tomorrow Foods.",
        "Tomorrow Foods called about the price.",
        "Call them back on Friday.",
        "Call them back on 21 December.",
        "",
    ],
)
def test_what_is_somebody_elses_or_a_date_already_stays(note: str) -> None:
    assert dated(note, called_at=CALLED) == note


def test_the_day_is_the_one_in_india() -> None:
    late = datetime(2026, 12, 20, 19, 0, tzinfo=UTC)  # 12:30 at night on the 21st in India
    assert dated("Call them tomorrow.", called_at=late) == "Call them on 22 December."


def test_has_day_words() -> None:
    assert has_day_words("Call them next year.") and not has_day_words("Call them in 2027.")
