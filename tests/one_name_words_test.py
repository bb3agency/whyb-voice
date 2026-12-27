"""One thing has one name wherever a client reads it.

The dashboard says outgoing and incoming calls, a spending limit and auto top-up. The emails,
the bell and the refusals the server writes say the same words: a person who reads "auto-recharge
is off" in an email looks for a switch of that name on Billing and finds none.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

_OTHER_NAMES = re.compile(
    r"\b(?:outbound|inbound) calls?\b|\bspend(?:ing)? cap\b|\bmonthly cap\b|\bauto-recharge\b",
    re.IGNORECASE,
)

#: What a client never reads: the operator's console and its alarms, Pip's instructions and
#: tool results, script tests (an operator's tool), prompts, and texts of record whose words
#: change only with a new version (the agreements, the callers' notice).
_NOT_A_CLIENTS = (
    "apps/api/admin/",
    "apps/api/billing/caps.py",
    "apps/api/engine/carrier_refusals.py",
    "apps/api/agents/experiments.py",
    "apps/api/compliance/caller_notice.py",
    "apps/api/copilot/",
    "apps/api/core/alarm_guide.py",
    "apps/api/healer/wording.py",
    "apps/api/legal/catalogue.py",
    "apps/api/ops/",
    "apps/workers/business_copy.py",
    "apps/workers/call_sim/",
)
#: The pledge a client accepted, kept word for word by its version.
_PLEDGE = "No cold calls. On behalf of this business"
_NOT_SHOWN_CALLS = frozenset({"alert", "warning", "error", "info", "exception", "text"})
_NOT_SHOWN_KEYWORDS = frozenset({"summary", "description"})


def _not_shown(tree: ast.Module) -> set[int]:
    skipped: set[int] = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
            skipped.add(id(node.value))
        if isinstance(node, ast.Call):
            func = node.func
            name = func.attr if isinstance(func, ast.Attribute) else getattr(func, "id", None)
            if name in _NOT_SHOWN_CALLS:
                skipped.update(id(inner) for inner in ast.walk(node))
        if isinstance(node, ast.keyword) and node.arg in _NOT_SHOWN_KEYWORDS:
            skipped.update(id(inner) for inner in ast.walk(node.value))
    return skipped


def _other_names_in(source: str) -> list[tuple[int, str]]:
    tree = ast.parse(source)
    skipped = _not_shown(tree)
    return [
        (node.lineno, node.value)
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and id(node) not in skipped
        and " " in node.value
        and not node.value.startswith(_PLEDGE)
        and _OTHER_NAMES.search(node.value)
    ]


def test_the_server_uses_the_names_the_dashboard_uses() -> None:
    found = [
        f"{where}:{line} {said!r}"
        for root in ("apps/api", "apps/workers")
        for path in sorted((ROOT / root).rglob("*.py"))
        if not path.name.endswith("_test.py")
        and not (where := path.relative_to(ROOT).as_posix()).startswith(_NOT_A_CLIENTS)
        and _OTHER_NAMES.search(source := path.read_text(encoding="utf-8"))
        for line, said in _other_names_in(source)
    ]
    assert not found, "say outgoing/incoming calls, spending limit, auto top-up:\n" + "\n".join(
        found
    )


def test_a_second_name_is_seen_in_a_sentence_and_not_in_a_log_line() -> None:
    source = 'log.info("inbound call taken now")\nREASON = "Outbound calls are paused."\n'
    assert _other_names_in(source) == [(2, "Outbound calls are paused.")]
