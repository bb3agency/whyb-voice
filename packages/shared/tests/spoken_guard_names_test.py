"""A person's or a business's name in a spoken line.

FAILS IF: a short name is found inside an ordinary word, which refuses a good opening or takes a
sentence out of it; or a name with an Indian-language ending joined to it is missed.
"""

from __future__ import annotations

from whyb_shared.spoken_guard import introduced_opening_problem, latin_words, names_used


def test_a_name_is_found_only_where_it_stands_as_one() -> None:
    assert names_used("Is the manual with you?", ["Anu"]) == []
    assert introduced_opening_problem("opening", "Is the material ready?", names=["Ria"]) is None
    for said in ("This is Anu.", "నేను Anuని మాట్లాడుతున్నాను", "ANU here"):
        assert names_used(said, ["Anu"]) == ["Anu"], said
    assert names_used("నేను అనుని మాట్లాడుతున్నాను", ["అను"]) == ["అను"]


def test_a_name_inside_a_word_does_not_break_the_word() -> None:
    assert latin_words("यह manual है, Anu", "hi-IN", names=["Anu"]) == ["manual"]
