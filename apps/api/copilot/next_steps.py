"""What the panel offers after an answer: two or three things to ask or open next (D-1318).

Chosen by the tool that made the answer, from `next_steps.json`, and never by a model: a second
model call would cost as much as the question it follows. A help answer brings its own, from the
article it used (`help.py`); those are already on the step and are left as they are.

Filtered here rather than in the browser, because this side knows the person's permissions
(`rbac.holds`, the table the routes refuse with), so nothing is offered that the next answer
would have to refuse. The browser leaves out what was already asked and the screen it is on.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from functools import cache
from pathlib import Path
from typing import Final

from pydantic import BaseModel, ConfigDict, Field, model_validator

from apps.api.copilot.schemas import CopilotCheckFix, CopilotStepEvent
from apps.api.copilot.screens import CLIENT_SCREENS, Screen, called, where_is
from apps.api.core.context import Principal
from apps.api.core.rbac import Permission, holds

STEPS_FILE: Final = Path(__file__).parent / "next_steps.json"


class NextStep(BaseModel):
    """One entry of the file: a question to send, or a screen to open."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    ask: str | None = Field(default=None, min_length=3, max_length=45)
    open: str | None = None
    needs: Permission | None = None

    @model_validator(mode="after")
    def _one_of(self) -> NextStep:
        if (self.ask is None) == (self.open is None):
            raise ValueError("a next step either asks or opens")
        return self


@cache
def by_tool() -> dict[str, tuple[NextStep, ...]]:
    return {
        tool: tuple(NextStep.model_validate(step) for step in steps)
        for tool, steps in json.loads(STEPS_FILE.read_text(encoding="utf-8")).items()
        if tool != "_about"
    }


def ask(question: str) -> CopilotCheckFix:
    return CopilotCheckFix(label=question, ask=question)


def open_screen(screen: Screen) -> CopilotCheckFix:
    return CopilotCheckFix(
        label=f"Open {called(screen.name)}",
        screen=called(screen.name),
        route=screen.route,
        where=where_is(screen),
    )


def screen_named(name: str) -> Screen:
    return next(screen for screen in CLIENT_SCREENS if screen.name == name)


def for_tool(tool: str, may: Callable[[Permission], bool]) -> list[CopilotCheckFix]:
    offered = []
    for step in by_tool().get(tool, ()):
        if step.needs is not None and not may(step.needs):
            continue
        if step.ask is not None:
            offered.append(ask(step.ask))
        elif step.open is not None:
            screen = screen_named(step.open)
            if screen.permission is None or may(screen.permission):
                offered.append(open_screen(screen))
    return offered


def offered(step: CopilotStepEvent, principal: Principal) -> CopilotStepEvent:
    """The step with what to offer after it, once it has finished."""
    if step.status != "done" or step.next is not None:
        return step
    steps = for_tool(step.tool, lambda permission: holds(principal, permission))
    return step.model_copy(update={"next": steps}) if steps else step


__all__ = [
    "STEPS_FILE",
    "NextStep",
    "ask",
    "by_tool",
    "for_tool",
    "offered",
    "open_screen",
    "screen_named",
]
