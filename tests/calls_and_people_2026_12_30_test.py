"""Calls and the people on them, as the founder approved on 30 Dec 2026 (D-1359)."""

from __future__ import annotations

import httpx
import pytest
from tests.one_caller_walk_2026_12_25_test import _our_loop_selected, place
from tests.own_call_loop_test import CALLER, Place, carrier, loop, rings
from whyb_shared.engine import (
    CALL_NUMBER_RULE,
    CONFIDENTIALITY_MARKER,
    TRUTHFUL_ANSWER_MARKER,
    WITHHELD_NUMBER_RULE,
)

__all__ = ["_our_loop_selected", "carrier", "loop", "place"]

pytestmark = pytest.mark.rls

HIDDEN = "Caller number hidden: yes"


# --- 1. a caller who withheld their number ---------------------------------------------------


@pytest.mark.parametrize("shown", ["anonymous", "+266696687"])
async def test_an_agent_is_told_the_caller_withheld_their_number(
    place: Place, loop: httpx.AsyncClient, shown: str
) -> None:
    prompt = (await rings(loop, place.e164, caller=shown))["system_prompt"]
    assert WITHHELD_NUMBER_RULE in prompt
    # After the rule that says it has their number, and before the last word of the instructions.
    assert prompt.index(CALL_NUMBER_RULE) < prompt.index(WITHHELD_NUMBER_RULE)
    assert prompt.index(WITHHELD_NUMBER_RULE) < prompt.index(CONFIDENTIALITY_MARKER)
    assert prompt.index(TRUTHFUL_ANSWER_MARKER) < prompt.index(HIDDEN)
    assert "266696687" not in prompt


async def test_a_caller_whose_number_shows_reads_as_before(
    place: Place, loop: httpx.AsyncClient
) -> None:
    prompt = (await rings(loop, place.e164, caller=CALLER))["system_prompt"]
    assert WITHHELD_NUMBER_RULE not in prompt and "number hidden" not in prompt
    assert CALL_NUMBER_RULE in prompt
