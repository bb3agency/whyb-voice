"""What an owner writes stays inside its own section of the compiled script.

FAILS IF: a removed quick fact leaves a line behind; an opening that starts with a bracket is not
said; or opening an old script in the builder drops words from it.
"""

from __future__ import annotations

import pytest
from pydantic import ValidationError
from whyb_shared.call_script import (
    CallScript,
    Pronunciation,
    ScriptStep,
    ScriptVariable,
    SpeakingStyle,
    compile_call_script,
    opening_line_of,
    outbound_opening_of,
    pronunciations_of,
    splice_quick_facts,
    upgrade_to_v2,
)
from whyb_shared.opening_notices import OpeningNotices

OFFER = ("Price?", "10 lakhs\n[Offer] 10% off till Friday")


def test_a_quick_fact_goes_whole_when_it_is_removed() -> None:
    script = "[IDENTITY]\nYou are Varsha."
    once = splice_quick_facts(script, [OFFER])
    assert splice_quick_facts(once, [OFFER]) == once
    assert "[Offer] 10% off" in once
    assert splice_quick_facts(once, []) == script
    assert "Offer" not in splice_quick_facts(once, [("Price?", "12 lakhs")])


@pytest.mark.parametrize("version", [1, 2])
def test_an_opening_that_starts_with_a_bracket_is_said(version: int) -> None:
    line = "[Name] garu, are you free?"
    script = CallScript.model_validate(
        {"schema_version": version, "opening_line": line, "outbound_opening_line": line}
    )
    body = compile_call_script(script)
    assert opening_line_of(body) == line
    assert outbound_opening_of(body) == line


def test_an_old_script_opens_with_all_its_words() -> None:
    script = CallScript(
        opening_line="Hello, this is an AI assistant.",
        outbound_opening_line="Hello, we are calling from the shop.",
        opening_notices=OpeningNotices(line="Hello, this is an AI assistant."),
        steps=[ScriptStep(instruction="Ask what they need.")],
        end_call_extra_rules=["Say the shop opens at nine."],
    )
    opened = upgrade_to_v2(script)
    assert opened.schema_version == 2
    assert opened.outbound_opening_line == script.outbound_opening_line
    assert opened.opening_notices == script.opening_notices
    assert opened.ending == "Say the shop opens at nine."
    long = script.model_copy(update={"end_call_extra_rules": ["x" * 600, "y" * 600]})
    assert upgrade_to_v2(long) == long, "an ending cannot hold it, so nothing is cut"


def test_a_way_of_saying_a_name_may_hold_a_semicolon() -> None:
    style = SpeakingStyle(
        pronunciations=[
            Pronunciation(word="Vijaya\nwada", say_as="vijaya; waada"),
            Pronunciation(word="KPHB", say_as="K P H B"),
        ]
    )
    body = compile_call_script(CallScript(schema_version=2, style=style))
    assert pronunciations_of(body) == [("Vijaya wada", "vijaya; waada"), ("KPHB", "K P H B")]


def test_a_merge_field_name_holds_no_line_break() -> None:
    with pytest.raises(ValidationError):
        ScriptVariable(key="lead_name\n", label="Name")
