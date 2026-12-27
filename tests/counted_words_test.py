"""A count in a sentence has its own word, and a date is said as a person says it: "1 lead",
"3 leads", never "3 lead(s)"; "28 Dec 2026, 02:30 pm IST", never "2026-12-28T09:00:00+00:00".

Read from the source: every string a module of the api writes, but docstrings, log lines,
alarm details (`alert(...)`, written for a runbook) and the modules whose text no person reads.
The workers' strings are nearly all alarm details and job results, so they are left out; what
they send to a person uses the same helpers, `owner_text.counted`, `ist_day`, `ist_moment`.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Iterator
from pathlib import Path

import pytest
from apps.api.core.owner_text import counted

ROOT = Path(__file__).resolve().parent.parent
_EITHER = re.compile(r"[a-z]\((?:s|es|ies)\)")

#: Tool results the model reads and answers from in its own words, and two guards' own errors.
_NO_PERSON_READS = frozenset(
    f"apps/api/{name}.py"
    for name in (
        "copilot/admin_actions",
        "copilot/admin_tools",
        "copilot/agent_reads",
        "copilot/call_actions",
        "copilot/console_reads",
        "copilot/follow_up_actions",
        "copilot/lead_actions",
        "copilot/charts",
        "copilot/knowledge_reads",
        "copilot/routine_actions",
        "copilot/tools",
        "kb/patterns",
        "retrieval/supermemory_index",
    )
)
#: Fewer words than this is a key or a label.
_A_SENTENCE = 4
_NOT_A_SCREEN = frozenset({"alert", "warning", "error", "info", "exception", "ValueError"})


def _skipped(tree: ast.Module) -> set[int]:
    skipped: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
            skipped.add(id(node.value))
        if isinstance(node, ast.Call):
            called = node.func.attr if isinstance(node.func, ast.Attribute) else None
            called = node.func.id if isinstance(node.func, ast.Name) else called
            if called in _NOT_A_SCREEN:
                skipped.update(id(inner) for inner in ast.walk(node))
    return skipped


def _sources(mentions: str) -> Iterator[tuple[str, ast.Module, set[int]]]:
    for path in sorted((ROOT / "apps" / "api").rglob("*.py")):
        where = path.relative_to(ROOT).as_posix()
        if path.name.endswith("_test.py") or where in _NO_PERSON_READS:
            continue
        source = path.read_text(encoding="utf-8")
        if re.search(mentions, source):
            tree = ast.parse(source)
            yield where, tree, _skipped(tree)


def test_no_sentence_says_an_instant_as_a_machine_writes_it() -> None:
    found: list[str] = []
    for where, tree, skipped in _sources(r"\.isoformat\("):
        for node in ast.walk(tree):
            if not isinstance(node, ast.JoinedStr) or id(node) in skipped:
                continue
            words = "".join(str(v.value) for v in node.values if isinstance(v, ast.Constant))
            if len(words.split()) >= _A_SENTENCE and any(
                ".isoformat(" in ast.unparse(v) for v in node.values
            ):
                found.append(f"{where}:{node.lineno} {words!r}")
    assert not found, "write it with owner_text.ist_day or ist_moment:\n" + "\n".join(found)


def test_no_sentence_leaves_the_plural_to_the_reader() -> None:
    found: list[str] = []
    for where, tree, skipped in _sources(_EITHER.pattern):
        found.extend(
            f"{where}:{node.lineno} {node.value!r}"
            for node in ast.walk(tree)
            if isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and id(node) not in skipped
            and _EITHER.search(node.value)
        )
    assert not found, "write it with owner_text.counted:\n" + "\n".join(found)


@pytest.mark.parametrize(
    ("n", "words", "said"),
    [
        (0, ("lead",), "0 leads"),
        (1, ("lead",), "1 lead"),
        (1204, ("lead",), "1,204 leads"),
        (1, ("try", "tries"), "1 try"),
        (2, ("lead is", "leads are"), "2 leads are"),
    ],
)
def test_a_count_carries_its_noun(n: int, words: tuple[str, ...], said: str) -> None:
    assert counted(n, *words) == said
