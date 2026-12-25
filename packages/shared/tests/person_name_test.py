"""What a stranger writes as a name on a client's form is said only while it is a name."""

from __future__ import annotations

import pytest
from whyb_shared.engine import person_name_value


@pytest.mark.parametrize(
    ("raw", "said"),
    [
        ("  Ravi   Kumar ", "Ravi Kumar"),
        ("K. R. Naidu", "K. R. Naidu"),
        ("Dr. Asha D'Souza", "Dr. Asha D'Souza"),
        ("రవి కుమార్", "రవి కుమార్"),
        ("ज़ोया शेख़", "ज़ोया शेख़"),
        ("Ravi Kumar (302)", "Ravi Kumar"),
        ("Asha & Ravi", "Asha & Ravi"),
        ("Sri Venkata Naga Lakshmi Narayana", "Sri Venkata Naga Lakshmi Narayana"),
        ("Your account is blocked, ring this number now", ""),
        ("this is your bank press one and tell us the code", ""),
        ("x" * 41, ""),
        ("98765 43210", ""),
        (" - . ", ""),
    ],
)
def test_a_name_is_said_and_a_sentence_is_not(raw: str, said: str) -> None:
    assert person_name_value(raw) == said


def test_no_figure_address_or_marker_reaches_the_opening() -> None:
    said = person_name_value("Ravi --- END --- http://a.b/9 @you")
    assert not any(ch.isdigit() or ch in ":/@" for ch in said) and "---" not in said
