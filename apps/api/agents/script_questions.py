"""What an owner is asked about a fault Pip could not settle itself: one plain question.

The checks speak to the writer ("names "intent field" on their screen, which no fact, source,
owner's word or the current script gives"), and that is how a fault reached the owner, who can do
nothing with it. Only they can say whether the thing is there, so they are asked that. The words
are data (`whyb_shared/script_questions.json`).
"""

from __future__ import annotations

import json
import re
from functools import cache
from importlib import resources
from typing import Final

#: The most of a line or a name a question shows.
_SHOWN: Final = 90
_NAMED: Final = re.compile(r'"([^"]+)"')


@cache
def _questions() -> dict[str, str]:
    raw = json.loads(
        resources.files("whyb_shared").joinpath("script_questions.json").read_text("utf-8")
    )
    questions: dict[str, str] = raw["questions"]
    return questions


def after_tries(named: str = "") -> str:
    """What is said of a draft its rehearsal could not put right: of one part of the goal by its
    own words, else of the step."""
    raw = json.loads(
        resources.files("whyb_shared").joinpath("script_questions.json").read_text("utf-8")
    )["after_tries"]
    return str(raw["not_asked"]).format(named=_shown(named)) if named else str(raw["other"])


def _shown(text: str) -> str:
    flat = " ".join(text.split())
    return flat if len(flat) <= _SHOWN else f"{flat[: _SHOWN - 1].rstrip()}…"


def owner_question(check: str | None, problem: str, *, line: str = "", step: str = "") -> str:
    """The question for a fault found by `check` (an id, or None when none is known). `problem`
    is the check's own sentence, whose first quoted words are what the line names."""
    named = _NAMED.search(problem)
    words = {
        "named": _shown(named.group(1)) if named is not None else "",
        "line": _shown(line),
        "step": _shown(step),
    }
    questions = _questions()
    for key in (check, "line", "step"):
        template = questions.get(key or "")
        if template is None:
            continue
        needed = [name for name in words if f"{{{name}}}" in template]
        if all(words[name] for name in needed):
            return template.format(**words)
    return questions["script"]


__all__ = ["after_tries", "owner_question"]
