"""A refusal that says what to do carries it as its `remediation`.

A conflict without one is given "Something changed since you opened this. Reload the page, then
try again." (`core/errors`), which stood after "You can ask again a day after our answer." and sent
people to do what cannot help.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "apps" / "api"
#: Words that tell the reader what to do next. "Reload" is what the standing sentence says too.
INSTRUCTS = re.compile(
    r"\b(ask|look) again\b|\bfirst\.|\b(change|publish|turn|choose|approve|ask) [a-z ]*"
    r"(instead|first|before|then)\b|\bAsk Pip\b|\bonce it is\b",
    re.IGNORECASE,
)


def _words(call: ast.Call) -> str:
    texts = [*call.args, *(k.value for k in call.keywords if k.arg == "detail")]
    return " ".join(
        node.value
        for part in texts
        for node in ast.walk(part)
        if isinstance(node, ast.Constant) and isinstance(node.value, str)
    )


def test_a_conflict_that_instructs_does_not_also_say_reload() -> None:
    wrong: list[str] = []
    for path in sorted(ROOT.rglob("*.py")):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if not isinstance(node, ast.Call):
                continue
            named = {k.arg: k.value for k in node.keywords}
            kind = named.get("kind")
            is_conflict = (
                isinstance(node.func, ast.Attribute) and node.func.attr == "conflict"
            ) or (isinstance(kind, ast.Constant) and kind.value == "conflict")
            words = _words(node)
            if (
                is_conflict
                and "remediation" not in named
                and "Reload" not in words
                and INSTRUCTS.search(words)
            ):
                wrong.append(f"{path.relative_to(ROOT)}:{node.lineno} {words}")
    assert wrong == []
