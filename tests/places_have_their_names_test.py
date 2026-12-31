"""A sentence that sends somebody to a screen uses the name the screen has now.

`tests/owner_words_test` keeps retired words out of what Pip says; this reads every sentence
our server, workers and emails hold. Screens were renamed (D-1205) and their own list says what
each was called before, so "Turn it off in Notification settings" is caught by its old name.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

import pytest
from apps.api.copilot.admin_screens import ADMIN_SCREENS
from apps.api.copilot.screens import CLIENT_SCREENS
from apps.api.ops.config_catalog import FIELD_META, GROUPS

ROOT = Path(__file__).resolve().parent.parent
TREES = ("apps/api", "apps/workers", "packages/shared/src")

#: Names a part of a screen no longer has, or never had, and the one it has.
_RETIRED_PARTS = {
    "Credentials and keys": "Keys",
    "Keys and secrets": "Keys",
    "Secrets panel": "Keys",
    "Notification settings": "Alerts",
    "Tell my team screen": "Alerts",
    "Spend page": "Money board",
}
#: Held for the change that owns the file.


def _retired() -> dict[str, str]:
    current = {screen.name for screen in (*CLIENT_SCREENS, *ADMIN_SCREENS)}
    former = {old: screen.name for screen in CLIENT_SCREENS for old in screen.formerly}
    return {old: new for old, new in {**former, **_RETIRED_PARTS}.items() if old not in current}


def _sentences(source: str) -> list[tuple[int, str]]:
    """Every string that is not a docstring, with its line."""
    tree = ast.parse(source)
    documented = {
        id(node.body[0].value)
        for node in ast.walk(tree)
        if isinstance(node, ast.Module | ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef)
        and node.body
        and isinstance(node.body[0], ast.Expr)
    }
    return [
        (node.lineno, node.value)
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and id(node) not in documented
    ]


def _sent_to(text: str, old: str) -> bool:
    """Sent there by name: "on Line protection", not a sentence that merely has the words."""
    return (
        re.search(rf"\b(?:[Oo]n|[Ii]n|[Uu]nder|[Oo]pen|the) {re.escape(old)}\b", text) is not None
    )


def test_no_sentence_names_a_place_by_a_name_it_lost() -> None:
    retired = _retired()
    found = [
        f"{path.relative_to(ROOT).as_posix()}:{line} says {old!r}, which is {new!r} now"
        for tree in TREES
        for path in sorted((ROOT / tree).rglob("*.py"))
        if not path.name.endswith("_test.py")
        for line, text in _sentences(path.read_text(encoding="utf-8"))
        for old, new in retired.items()
        if _sent_to(text, old)
    ]
    assert not found, "\n".join(found)


def test_no_sentence_quotes_a_setting_by_a_name_it_lost() -> None:
    """Only names long enough to be nobody's ordinary words: "Razorpay mode" is also English."""
    former = {
        meta.was: meta.label
        for meta in FIELD_META.values()
        if meta.was is not None and len(meta.was.split()) >= 5
    }
    found = [
        f"{path.relative_to(ROOT).as_posix()}:{line} says {old!r}, which is {new!r} now"
        for tree in TREES
        for path in sorted((ROOT / tree).rglob("*.py"))
        if not path.name.endswith("_test.py")
        for line, text in _sentences(path.read_text(encoding="utf-8"))
        for old, new in former.items()
        if old in text
    ]
    assert not found, "\n".join(found)


@pytest.mark.parametrize(
    ("text", "old", "sent"),
    [
        ("Turn it off in Notification settings.", "Notification settings", True),
        ("Save it under Credentials and keys.", "Credentials and keys", True),
        ("Line protection answers a call.", "Line protection", False),
    ],
)
def test_the_scan_tells_a_direction_from_a_mention(text: str, old: str, sent: bool) -> None:
    assert _sent_to(text, old) is sent


def test_the_keys_section_is_still_called_keys() -> None:
    assert "Keys" in {topic.label for group in GROUPS for topic in group.topics}
