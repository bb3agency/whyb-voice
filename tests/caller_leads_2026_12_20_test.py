"""What an agent is told about who leads the call (D-1166), and that live agents are sent it."""

from __future__ import annotations

from typing import Any, Literal

import pytest
from apps.api.agents.live_apply import platform_prompt_revision
from whyb_shared import engine
from whyb_shared.engine import (
    CALLER_LEADS,
    CALLER_LEADS_MARKER,
    CLIENT_SCRIPT_CLOSE,
    PLACED_CALL_HELLO_RULE,
    AgentConfig,
    call_instructions,
    compose_engine_prompt,
)

Direction = Literal["inbound", "outbound", "both"]
DIRECTIONS: tuple[Direction, ...] = ("inbound", "outbound", "both")


def _told(direction: Direction, language: str = "te-IN", **over: Any) -> str:
    cfg = AgentConfig(
        tenant_id="t",
        agent_id="a",
        name="Asha",
        business="Pedal Works",
        direction=direction,
        language_primary=language,
        system_prompt="[OPENING]\nHello, how can I help?\n\n[CONVERSATION]\n1. Ask what is wrong.",
        opening_line="",
        call_is_recorded=True,
        knowledge_tool="search_knowledge",
        **over,
    )
    return f"{compose_engine_prompt(cfg)}\n{call_instructions(cfg)}"


@pytest.mark.parametrize("direction", DIRECTIONS)
@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "en-IN"])
@pytest.mark.parametrize("screen", [False, True])
def test_every_agent_is_told_the_caller_leads_after_its_script(
    direction: Direction, language: str, screen: bool
) -> None:
    prompt = _told(direction, language, caller_has_screen=screen)
    assert prompt.count(CALLER_LEADS) == prompt.count(CALLER_LEADS_MARKER) == 1
    assert prompt.index(CLIENT_SCRIPT_CLOSE) < prompt.index(CALLER_LEADS)
    for pushed in ("is a yes: go on", "back to where you were", "You're here, go on", "Go on.\n"):
        assert pushed not in prompt


@pytest.mark.parametrize("direction", DIRECTIONS)
def test_only_on_a_call_we_place_does_a_hello_mean_go_on(direction: Direction) -> None:
    assert (PLACED_CALL_HELLO_RULE in _told(direction)) is (direction != "inbound")


def test_live_agents_are_sent_it(monkeypatch: pytest.MonkeyPatch) -> None:
    """The start of the workers republishes every live agent when this moves (D-739)."""
    now = platform_prompt_revision()
    monkeypatch.setattr(engine, "CALLER_LEADS", "--- HOW THE CALL GOES ---\n- Otherwise.")
    assert platform_prompt_revision() != now


def test_a_walk_through_begins_only_when_it_is_wanted() -> None:
    """Said where every agent that walks callers through something reads it last, whatever its
    script looks like (D-1171)."""
    begins = "Steps begin only once they ask for it or say yes to your offer"
    for screen in (False, True):
        cfg = AgentConfig(
            tenant_id="t",
            agent_id="a",
            name="Asha",
            business="Pedal Works",
            direction="inbound",
            language_primary="en-IN",
            system_prompt="1. Install App: have them open the browser and tap Install.",
            opening_line="",
            call_is_recorded=True,
            caller_has_screen=screen,
        )
        assert begins in call_instructions(cfg)
    assert begins not in _told("inbound"), "an agent that walks nobody through anything"


def test_a_caller_who_wants_help_is_not_read_as_asking_what_for() -> None:
    """What do I do now? That wants a step, which a who or why turn holds back (D-1171)."""
    from whyb_shared.call_moments import asks_who_or_why

    for what_for in ("What would I do with it?", "Why do I need this?", "मैं इसका क्या करूँ?"):
        assert asks_who_or_why(what_for), what_for
    for wants_help in ("Why do I get an error when I open it?", "मैं क्या करूँ?", "నేనేం చేయాలి?"):
        assert not asks_who_or_why(wants_help), wants_help
