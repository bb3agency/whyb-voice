"""What an agent is told to ask says nothing of how the answer is kept: on the call of 2 Jan 2027
"2 crore" was said back as "200 lakhs"."""

from __future__ import annotations

import pytest
from apps.api.agents.script_builder import asked_as, asking_only_noted, job_details
from whyb_shared.call_script import CallScript, ConversationStage, compile_call_script
from whyb_shared.lead_fields import core_fields
from whyb_shared.number_reading import names_a_scale
from whyb_shared.verticals import templates


@pytest.mark.parametrize(
    ("label", "asked"),
    [
        ("Budget (lakhs)", "Budget"),
        ("Amount (in lakhs)", "Amount"),
        ("Turnover in crores", "Turnover"),
        ("Land (acres)", "Land (acres)"),
        ("Size (sq ft)", "Size (sq ft)"),
        ("Symptom / reason", "Symptom / reason"),
        ("Interested in", "Interested in"),
        ("(lakhs)", "(lakhs)"),
    ],
)
def test_the_unit_an_answer_is_kept_in_is_not_asked(label: str, asked: str) -> None:
    assert asked_as(label) == asked


#: A script of today's shape: an empty one lists no details, and would prove nothing.
SCRIPT = CallScript(
    schema_version=2,
    stages=[ConversationStage(id="ask", name="Ask", instruction="Ask what they need.")],
)


def _fields() -> list[tuple[str, dict[str, object]]]:
    return [(key, field) for key, fields in templates().items() for field in fields]


def test_no_business_types_agent_is_told_how_an_answer_is_kept() -> None:
    """FAILS IF: a unit, or when to write "true", reaches the call of any business type; or a
    detail whose name alone says little ("Where") loses what it means."""
    explained = 0
    for vertical, field in _fields():
        details = job_details([field], core_fields({}))
        said = compile_call_script(SCRIPT, collect=details.asked)
        assert all(asked.label in said for asked in details.asked), (vertical, field["key"])
        assert not names_a_scale(said), (vertical, field["key"])
        reason = str(field.get("reason") or "")
        if field["type"] == "bool":
            assert not reason or reason not in said, (vertical, field["key"])
        elif reason and not names_a_scale(reason) and reason in said:
            explained += 1
    assert explained > 20


def test_a_step_saved_with_the_old_name_still_asks_it() -> None:
    stored = [{"key": "budget_lakhs", "label": "Budget (lakhs)", "reason": "'2 crore' is 200"}]
    script = CallScript(
        schema_version=2,
        stages=[
            ConversationStage(
                id="budget", name="Budget", instruction="Ask it.", collect=["Budget (lakhs)"]
            )
        ],
    )
    kept = asking_only_noted(script, job_details(stored, core_fields({})).asked)
    assert kept.stages[0].collect == ["Budget"]
