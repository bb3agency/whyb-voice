"""The script-writing engine held to outside practice (audit of 27 Dec 2026, D-1263).

Good lines are in `tests/fixtures/script_checks/good_lines.json`: ordinary reminder, delivery,
visit and booking lines, which no check that stops a script going live may fault."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from apps.api.agents import script_checks
from apps.api.agents.script_lint import CapabilityManifest, LintContext
from whyb_shared.call_script import CallScript

GOOD = json.loads(
    (Path(__file__).parent / "fixtures" / "script_checks" / "good_lines.json").read_text(
        encoding="utf-8"
    )
)


def _step_saying(line: str, tag: str) -> CallScript:
    return CallScript.model_validate(
        {
            "schema_version": 2,
            "stages": [
                {"id": "why", "name": "Reason", "instruction": "Say why the call is made."},
                {
                    "id": "ask",
                    "name": "Ask",
                    "instruction": "Talk about it.",
                    "examples": {tag: {"turns": [line]}},
                },
                {"id": "close", "name": "Close the call", "instruction": "Thank them and close."},
            ],
        }
    )


def _blocks(line: str, tag: str) -> list[str]:
    context = LintContext(
        manifest=CapabilityManifest(),
        facts=GOOD["facts"],
        agent_name="Anjali",
        business_name="Sunrise",
        language=tag,
        promo=False,
        places_calls=True,
    )
    found = script_checks.run(_step_saying(line, tag), context)
    return [f.check for f in script_checks.blocking(found)]


@pytest.mark.parametrize(
    ("tag", "line"), [(tag, line) for tag, lines in GOOD["lines"].items() for line in lines]
)
def test_an_ordinary_line_never_stops_a_script_going_live(tag: str, line: str) -> None:
    """FAILS IF: "We sent you a message. Did it come?" or "half a kilo, or one?" reads as an
    action and "is it done?" in one turn, which refuses Put it live."""
    assert _blocks(line, tag) == []


@pytest.mark.parametrize(
    ("tag", "line"),
    [(tag, line) for tag, lines in GOOD["asks_too_soon"].items() for line in lines],
)
def test_an_action_and_is_it_done_in_one_turn_still_stops_it(tag: str, line: str) -> None:
    assert _blocks(line, tag) == ["asked_done_too_soon"]
