"""The tests beside the code in `apps/` run under the same fixtures as the tests here.

FAILS IF: `tests/conftest.py` applies a fixture to every test and `apps/conftest.py` does not
import it. The tests under `apps/` then depend on what ran before them: a dial hold two failed
dials left in Redis, a schedule another test's dials filled, a date nobody pinned.
"""

from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _applied_to_every_test() -> set[str]:
    tree = ast.parse((ROOT / "tests" / "conftest.py").read_text(encoding="utf-8"))
    return {
        node.name
        for node in tree.body
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef)
        for decorator in node.decorator_list
        if isinstance(decorator, ast.Call)
        and any(
            keyword.arg == "autouse" and ast.literal_eval(keyword.value)
            for keyword in decorator.keywords
        )
    }


def test_apps_imports_every_fixture_the_suite_applies_by_itself() -> None:
    tree = ast.parse((ROOT / "apps" / "conftest.py").read_text(encoding="utf-8"))
    imported = {
        alias.name
        for node in tree.body
        if isinstance(node, ast.ImportFrom) and node.module == "tests.conftest"
        for alias in node.names
    }
    applied = _applied_to_every_test()
    assert len(applied) > 10, "the scan no longer sees the suite's own fixtures"
    assert applied - imported == set()
