"""What the server writes and the six daily screens say in Telugu, held against the server's own
source: a sentence reworded here and not in `apps/web/src/lib/words/te.json` would go back to
English on the screen of an owner who reads Telugu, and nobody would be told.

The web's half (`apps/web/tests/words.test.ts`) holds the screens' own sentences.
"""

from __future__ import annotations

import ast
import json
import re
from functools import cache
from pathlib import Path

import pytest
from apps.api.agents.call_mistakes import LESSONS
from apps.api.crm.attention import BLOCK_REMEDIES
from apps.api.tenancy.app_language import APP_LANGUAGES
from apps.api.tenancy.models import APP_LANGUAGES as KEPT_IN_THE_ROW

ROOT = Path(__file__).resolve().parents[1]
WORDS = json.loads((ROOT / "apps/web/src/lib/words/te.json").read_text(encoding="utf-8"))
SERVER: dict[str, str] = WORDS["server"]


def _template(node: ast.expr) -> str | None:
    """The sentence `node` writes, each value in it as `{}`."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return re.sub(r"\{\w*\}", "{}", node.value)
    if isinstance(node, ast.JoinedStr):
        return "".join(
            str(part.value) if isinstance(part, ast.Constant) else "{}" for part in node.values
        )
    return None


@cache
def _written() -> frozenset[str]:
    """Every sentence the API and what it shares write out in their source."""
    found: set[str] = set()
    for folder in ("apps/api", "apps/workers", "packages/shared/src"):
        for path in (ROOT / folder).rglob("*.py"):
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
                if isinstance(node, ast.Constant | ast.JoinedStr) and (words := _template(node)):
                    found.add(words)
    return frozenset(found)


@pytest.mark.parametrize("english", sorted(SERVER))
def test_the_server_still_writes_the_sentence(english: str) -> None:
    assert re.sub(r"\{\w+\}", "{}", english) in _written()


def test_every_mistake_a_call_page_names_has_its_telugu() -> None:
    assert sorted({lesson.label for lesson in LESSONS.values()} - SERVER.keys()) == []


def test_the_screens_and_the_row_know_the_same_languages() -> None:
    assert APP_LANGUAGES == KEPT_IN_THE_ROW


def test_the_everyday_reasons_a_call_was_not_made_have_their_telugu() -> None:
    everyday = {
        "dnc",
        "calling_hours",
        "spend_cap",
        "marked_do_not_call",
        "no_consent",
        "consent_expired",
        "kyc_missing",
        "kyc_not_verified",
        "no_form_consent",
        "big_red_switch",
        "agent_not_live",
    }
    assert everyday <= BLOCK_REMEDIES.keys()
    assert sorted(rule for rule in everyday if BLOCK_REMEDIES[rule] not in SERVER) == []
