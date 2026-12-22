"""The languages Mayna is asked for (`whyb_shared.mayna_hearing`)."""

from __future__ import annotations

import pytest
from whyb_shared.mayna_hearing import asked_languages


@pytest.mark.parametrize(
    ("spoken", "asked"),
    [
        (["te-IN"], {"language": "multi", "mayna_languages": "te,en"}),
        (["en-IN"], {"language": "en"}),
        (["te-IN", "hi-IN", "en-IN"], {"language": "multi", "mayna_languages": "te,hi,en"}),
        (
            ["te-IN", "hi-IN", "ta-IN", "kn-IN"],
            {"language": "multi", "mayna_languages": "te,hi,ta,kn"},
        ),
        (["od-IN"], {"language": "multi", "mayna_languages": "or,en"}),
        (["te-IN", "te-IN"], {"language": "multi", "mayna_languages": "te,en"}),
        (["ur-IN"], None),
        (["te-IN", "hi-IN", "ta-IN", "kn-IN", "mr-IN"], None),
        ([], None),
    ],
)
def test_the_languages_asked_for(spoken: list[str], asked: dict[str, str] | None) -> None:
    assert asked_languages(spoken) == asked
