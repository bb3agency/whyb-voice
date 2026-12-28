"""What is offered after an answer fits the tool that made it and the person reading it (D-1318)."""

from __future__ import annotations

import pytest

from apps.api.copilot import next_steps, service, write_tools
from apps.api.copilot.schemas import CopilotCheckFix, CopilotStepEvent
from apps.api.copilot.screens import CLIENT_SCREENS
from apps.api.core.rbac import Permission, role_has


def _step(tool: str, status: str = "done", **more: object) -> CopilotStepEvent:
    return CopilotStepEvent.model_validate(
        {"id": "1", "tool": tool, "status": status, "args": "", **more}
    )


def _labels(tool: str, role: str) -> list[str]:
    def may(permission: Permission) -> bool:
        return role_has(role, permission)

    return [step.label for step in next_steps.for_tool(tool, may)]


def test_every_lookup_a_client_has_offers_something_and_no_entry_is_for_a_tool_that_went() -> None:
    reads = {tool.name for tool in service.realm_read_tools("client")}
    listed = set(next_steps.by_tool())
    # Help brings its own, from the article it used.
    assert reads - listed == {"help_lookup"}
    assert {name for name in listed - reads if write_tools.tool_named(name) is None} == set()


def test_every_screen_it_opens_is_a_screen_of_the_console() -> None:
    names = {screen.name for screen in CLIENT_SCREENS}
    opened = {s.open for steps in next_steps.by_tool().values() for s in steps if s.open}
    assert opened <= names


def test_an_owner_is_offered_two_or_three_and_never_the_same_twice() -> None:
    for tool in next_steps.by_tool():
        labels = _labels(tool, "owner")
        assert 2 <= len(labels) <= 3, tool
        assert len(set(labels)) == len(labels), tool


def test_staff_are_offered_nothing_their_role_refuses() -> None:
    assert "Call back the ones we missed" in _labels("calls_recent", "owner")
    assert _labels("calls_recent", "staff") == ["Which of these need a person?", "Open Calls"]
    assert "Change my spending limit" not in _labels("billing_settings", "staff")


@pytest.mark.parametrize("status", ["running", "refused", "failed"])
def test_a_step_that_did_not_finish_offers_nothing(status: str) -> None:
    step = _step("calls_recent", status)
    assert next_steps.offered(step, None) is step  # type: ignore[arg-type]


def test_what_a_tool_offered_itself_is_kept() -> None:
    own = [CopilotCheckFix(label="How do I pause it?", ask="How do I pause it?")]
    step = _step("help_lookup", next=own)
    assert next_steps.offered(step, None).next == own  # type: ignore[arg-type]
