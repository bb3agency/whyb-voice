"""An action the model wrote out as text instead of calling it (Gemini does, now and then).

Nothing runs then, and a person would read machine text: `<agent_action>` on 25 Nov 2026,
`<call:default_api:agents_do action=...>` on 2 Jan 2027, which a list of tags had not foreseen. So
it is known by OUR OWN TOOLS' NAMES, whatever is written round them: no answer to a person may hold
one (`prompt.PLAIN_WORDS_RULE`). The shapes a call takes besides are data (`written_calls.json`).

`service` drops such text and asks for the real call; `clean_answer` keeps an old one out of a
conversation that is read again, by a person or by the model, which copies what it finds there.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable
from functools import cache
from importlib import resources
from typing import Final

from apps.api.copilot import write_tools
from apps.api.copilot.areas import area_surface

#: What stands in for an old answer that was only a written call.
NOT_SHOWN: Final = "I couldn't do that one. Please ask me again."


@cache
def _shapes() -> re.Pattern[str]:
    held = json.loads(
        resources.files("whyb_shared").joinpath("written_calls.json").read_text(encoding="utf-8")
    )
    return re.compile("|".join(f"(?:{shape})" for shape in held["shapes"]), re.IGNORECASE)


def _named(names: Iterable[str]) -> re.Pattern[str] | None:
    """`names` as whole words. Only those no sentence holds: a tool called `search` is a word."""
    machine = sorted({name for name in names if "_" in name}, key=len, reverse=True)
    if not machine:
        return None
    return re.compile(rf"(?<![\w@./-])(?:{'|'.join(map(re.escape, machine))})(?![\w@-])")


@cache
def _our_names() -> re.Pattern[str] | None:
    return _named(tool_names())


def tool_names() -> frozenset[str]:
    """Every name the model may call something by, on either console: the area tools it is offered
    and the actions behind them."""
    from apps.api.copilot import service

    offered = {
        str(tool["function"]["name"])
        for realm in ("client", "admin")
        for tool in service.tool_array(realm)
    }
    return frozenset(
        {*offered, *area_surface().find_names, *(tool.name for tool in write_tools.WRITE_TOOLS)}
    )


def writes_a_call(text: str) -> bool:
    """Whether `text` holds an action written out instead of called."""
    if _shapes().search(text) is not None:
        return True
    names = _our_names()
    return names is not None and names.search(text) is not None


def clean_answer(text: str) -> str:
    """An earlier answer as it may be read again: what was said before the written call, or a plain
    line where that is nothing."""
    if not writes_a_call(text):
        return text
    kept: list[str] = []
    for part in re.split(r"(\n\s*\n)", text):
        if writes_a_call(part):
            break
        kept.append(part)
    said = "".join(kept).strip()
    return f"{said}\n\n{NOT_SHOWN}" if said else NOT_SHOWN


__all__ = ["NOT_SHOWN", "clean_answer", "tool_names", "writes_a_call"]
