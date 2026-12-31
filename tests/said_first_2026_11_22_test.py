"""D-1026: a placed call tells the model the words it actually opened with.

One engine agent serves every dial of a campaign or line and quotes one greeting, while a dial
may open with the campaign's second opening or a name check instead. The dial sends its own
first words as THIS CALL's "Said first", and START OF THE CALL says those replace the quote.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.engine import pipecat
from apps.api.engine.pipecat import PipecatEngine
from tests.agent_config_fixtures import _cfg as _base_cfg
from tests.engine_subjects.pipecat import PipecatSubject
from tests.own_loop_fakes import configured
from whyb_shared.engine import (
    SAID_FIRST_LINE,
    SAID_FIRST_RULE,
    START_OF_CALL_HEADER,
    THIS_CALL_HEADER,
    AgentConfig,
    CallContext,
    compose_engine_prompt,
    said_first_values,
)

SECOND = "Namaskaram Asha garu, a quick call about the offer you asked for. Is now a good time?"


async def _dial(monkeypatch: pytest.MonkeyPatch, **ctx: str) -> dict[str, str]:
    """The values one dial of our loop filled, from an agent greeting with its own words."""
    subject = PipecatSubject()
    ref = await subject.create_agent(
        _base_cfg(
            tenant_id=str(uuid.uuid4()),
            agent_id=str(uuid.uuid4()),
            opening_line="Namaskaram, Sunrise nunchi.",
        )
    )
    filled: list[dict[str, str]] = []
    real = pipecat.call_variables

    def seen(*args: Any, **kwargs: Any) -> dict[str, str]:
        filled.append(real(*args, **kwargs))
        return filled[-1]

    monkeypatch.setattr(pipecat, "call_variables", seen)
    context = CallContext(call_id=str(uuid.uuid4()), from_e164="+918035739222", **ctx)
    with configured(subject.carrier):
        await PipecatEngine.start_outbound_call(subject, ref, "+919876543210", context)
    return filled[-1]


async def test_a_dial_with_its_own_first_words_sends_them_as_said_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    values = await _dial(monkeypatch, lead_name="Asha", opening=SECOND)
    assert values["said"] == SECOND
    assert not values.get("said_2")


async def test_a_dial_on_the_agents_own_greeting_sends_no_said_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    values = await _dial(monkeypatch)
    assert not values.get("said") and not values.get("said_2")


def test_a_long_opening_is_split_on_a_word_across_the_two_values() -> None:
    opening = " ".join(["the east facing two bedroom flat you asked about"] * 6)
    values = said_first_values(opening)
    assert all(len(v) <= 150 for v in values.values())
    assert opening.startswith(f"{values['said']} {values['said_2']}")
    assert opening[len(values["said"])] == " ", "cut mid-word"


def _cfg(**kw: object) -> AgentConfig:
    return AgentConfig(
        tenant_id="t",
        agent_id="a",
        name="Sunrise",
        system_prompt="[OPENING]\nNamaskaram, Sunrise nunchi. Is now a good time?",
        opening_line="Idi AI assistant.",
        **kw,  # type: ignore[arg-type]
    )


def test_an_agent_that_places_calls_reads_said_first_beside_its_quoted_greeting() -> None:
    for cfg in (
        _cfg(direction="outbound"),
        _cfg(direction="inbound", places_call_backs=True),
    ):
        prompt = compose_engine_prompt(cfg)
        start = prompt[prompt.index(START_OF_CALL_HEADER) :]
        quoted_end = start.index('".') + 2
        assert start[quoted_end:].startswith(SAID_FIRST_RULE), cfg.direction
        assert SAID_FIRST_LINE in prompt[prompt.rindex(THIS_CALL_HEADER) :]


def test_an_answering_agent_that_places_no_calls_reads_neither() -> None:
    prompt = compose_engine_prompt(_cfg(direction="inbound"))
    assert SAID_FIRST_RULE not in prompt and SAID_FIRST_LINE not in prompt
