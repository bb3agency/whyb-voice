"""What an owner is asked about a fault Pip could not settle itself: one plain question.

The checks speak to the writer ("names "intent field" on their screen, which no fact, source,
owner's word or the current script gives"), and that is how a fault reached the owner, who can do
nothing with it. Only they can say whether the thing is there, so they are asked that. The words
are data (`whyb_shared/script_questions.json`).
"""

from __future__ import annotations

import json
import re
from collections.abc import Collection
from functools import cache
from importlib import resources
from typing import Final

from whyb_shared.languages import find_language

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


def _in_language() -> str:
    return str(
        json.loads(
            resources.files("whyb_shared").joinpath("script_questions.json").read_text("utf-8")
        )["in_language"]
    )


def named_language(question: str, language: str, main: str) -> str:
    """`question`, saying which language its line is in where that is not the call's own."""
    row = find_language(language)
    if language == main or row is None:
        return question
    return f"{question} {_in_language().format(language=row.english_name)}"


@cache
def _asked_by() -> tuple[tuple[str, str, re.Pattern[str]], ...]:
    """(check, template, the question it makes), the plain ones about a line or a step last."""
    made = []
    for key, template in _questions().items():
        parts = re.split(r"\{(\w+)\}", template)
        pattern = "".join(
            re.escape(part) if n % 2 == 0 else f"(?P<{part}>.+)" for n, part in enumerate(parts)
        )
        made.append((key, template, re.compile(f"^{pattern}$")))
    plain = ("line", "step", "script")
    return tuple(sorted(made, key=lambda one: one[0] in plain))


def still_stands(
    question: str, words: Collection[str], found: Collection[str] | None = None
) -> bool:
    """Whether a question asked of a draft still holds of the script its owner sees, whose texts
    are `words` and whose checks now find `found`, None where they were not run again. One about a
    line that was written again since, or about a fault that is gone, names something they cannot
    find."""
    head = _in_language().partition("{")[0]
    question = question.partition(f" {head}")[0]
    asked = [(k, m) for k, _t, p in _asked_by() if (m := p.match(question)) is not None]
    if not asked:
        return True
    line = asked[0][1].groupdict().get("line") or asked[0][1].groupdict().get("step")
    if line is not None and not any(line.rstrip("\u2026 ") in said for said in words):
        return False
    checks = {k for k, _m in asked} - {"line", "step", "script"}
    return found is None or not checks or bool(checks & set(found))


__all__ = ["after_tries", "named_language", "owner_question", "still_stands"]
