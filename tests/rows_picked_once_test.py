"""A statement that changes at most N rows picks them once.

`UPDATE ... WHERE id IN (SELECT ... LIMIT :n FOR UPDATE SKIP LOCKED)` does not: the planner may
run the subquery again for each row it looks at, and every run skips what the last one took, so
the LIMIT holds for one run and not for the statement
(https://www.postgresql.org/message-id/17074.1553696061@sss.pgh.pa.us). Whether it happens
depends on the plan, so a test of the behaviour can pass by luck; this reads the statements.
The way that holds is `WITH picked AS MATERIALIZED (...)`.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Iterator
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
_PICKS_IN_A_SUBQUERY = re.compile(
    r"(?:\bIN|=|\bANY)\s*\(\s*SELECT\b(?:(?!\bAS MATERIALIZED\b).)*?\bLIMIT\b[^()]*"
    r"\bSKIP\s+LOCKED\b",
    re.IGNORECASE | re.DOTALL,
)
_CHANGES = re.compile(r"\b(?:UPDATE\s+\w+\s+(?:\w+\s+)?SET|DELETE\s+FROM)\b", re.IGNORECASE)


def _text_of(node: ast.expr) -> str | None:
    if isinstance(node, ast.Constant):
        return node.value if isinstance(node.value, str) else None
    if isinstance(node, ast.JoinedStr):
        return "".join(
            str(part.value) if isinstance(part, ast.Constant) else " x " for part in node.values
        )
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Add):
        left, right = _text_of(node.left), _text_of(node.right)
        return None if left is None and right is None else f"{left or ' x '}{right or ' x '}"
    return None


def _unsafe(source: str) -> Iterator[int]:
    for node in ast.walk(ast.parse(source)):
        if isinstance(node, ast.Constant | ast.JoinedStr | ast.BinOp):
            sql = _text_of(node)
            if sql and _CHANGES.search(sql) and _PICKS_IN_A_SUBQUERY.search(sql):
                yield node.lineno


def test_no_statement_picks_its_rows_in_a_subquery() -> None:
    found = [
        f"{path.relative_to(ROOT)}:{line}"
        for folder in ("apps", "packages")
        for path in sorted((ROOT / folder).rglob("*.py"))
        if ".venv" not in path.parts and "node_modules" not in path.parts
        for line in _unsafe(path.read_text(encoding="utf-8"))
    ]
    assert found == [], "pick the rows in `WITH picked AS MATERIALIZED (...)` instead"


def test_the_reading_tells_the_two_apart() -> None:
    pick = "SELECT id FROM t WHERE a < :b ORDER BY a LIMIT :n FOR UPDATE SKIP LOCKED"
    assert list(_unsafe(f'x = "UPDATE t SET a = 1 " "WHERE id IN ({pick})"'))
    assert list(_unsafe(f'x = f"DELETE FROM t WHERE {{c}} AND " + "id = ({pick})"'))
    safe = f"WITH picked AS MATERIALIZED ({pick}) UPDATE t SET a = 1 "
    assert not list(_unsafe(f'x = "{safe} WHERE id IN (SELECT id FROM picked)"'))
