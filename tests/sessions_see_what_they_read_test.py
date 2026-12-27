"""A sweep that reads a client table with no client named sees no rows, and reports all well.

Row security gives `untenanted_session` zero rows of a table unless a policy of that table lets a
session with no client read it, and `admin_session` zero rows unless a policy names the console.
Neither raises. So a cron that lost its policy, or was written against the wrong session, goes on
answering "nothing to do", which is how the stalled-call alarm once watched an empty fleet.

This reads every such block in the source against the database's own policies.
"""

from __future__ import annotations

import ast
import re
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import NamedTuple

import pytest
from apps.api.db.session import untenanted_session
from sqlalchemy import text

REPO = Path(__file__).resolve().parents[1]
_STATEMENT = re.compile(r"\b(FROM|JOIN|UPDATE|INSERT INTO|DELETE FROM)\s+([a-z_]+)")
_WRITES = frozenset({"UPDATE", "INSERT INTO", "DELETE FROM"})
_CONSTANT = re.compile(r"\b_?[A-Z][A-Z0-9_]+\b")
_NO_CLIENT = re.compile(r"current_setting\('app\.tenant_id'[^=]*?IS NULL")


class Use(NamedTuple):
    session: str
    verb: str
    table: str
    where: str


class Policy(NamedTuple):
    command: str
    condition: str


def uses(source: str, name: str) -> Iterator[Use]:
    """Each table a block under one of the two sessions names, in its own statements or in a
    module constant it uses."""
    tree = ast.parse(source)
    constants: dict[str, str] = {}
    for node in tree.body:
        if isinstance(node, ast.Assign | ast.AnnAssign) and node.value is not None:
            for target in node.targets if isinstance(node, ast.Assign) else [node.target]:
                if isinstance(target, ast.Name):
                    constants[target.id] = ast.unparse(node.value)
    for node in ast.walk(tree):
        if not isinstance(node, ast.AsyncWith):
            continue
        opened = " ".join(ast.unparse(item.context_expr) for item in node.items)
        session = next((s for s in ("untenanted_session", "admin_session") if s in opened), None)
        if session is None:
            continue
        said = _said_before_a_client_is_named(node, constants)
        for verb, table in sorted(set(_STATEMENT.findall(said))):
            yield Use(session, verb, table, f"{name}:{node.lineno}")


def _said_before_a_client_is_named(block: ast.AsyncWith, constants: Mapping[str, str]) -> str:
    """The block's statements, and the module constants it uses. `enter_tenant` turns the session
    to one client's rows, so only what stands before the first of them is read with none named."""
    named = min(
        (
            node.lineno
            for node in ast.walk(block)
            if isinstance(node, ast.Call) and ast.unparse(node.func).endswith("enter_tenant")
        ),
        default=None,
    )
    if named is None:
        body = "\n".join(ast.unparse(statement) for statement in block.body)
        return " ".join([body, *(constants.get(c, "") for c in set(_CONSTANT.findall(body)))])
    said = []
    for statement in block.body:
        for node in ast.walk(statement):
            if getattr(node, "lineno", named) >= named:
                continue
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                said.append(node.value)
            elif isinstance(node, ast.Name):
                said.append(constants.get(node.id, ""))
    return " ".join(said)


def blind(use: Use, policies: Mapping[str, list[Policy]]) -> bool:
    """No policy of the table lets this session's statement meet a row."""
    if use.table not in policies:
        return False
    for policy in policies[use.table]:
        if use.verb in _WRITES and policy.command == "SELECT":
            continue
        if policy.condition == "true" or _NO_CLIENT.search(policy.condition):
            return False
        if use.session == "admin_session" and "app.admin" in policy.condition:
            return False
    return True


async def _policies() -> dict[str, list[Policy]]:
    """By table under row security; one with no policy at all is in it with none."""
    async with untenanted_session() as session:
        secured = await session.execute(
            text(
                "SELECT c.relname, p.cmd, coalesce(p.qual, p.with_check, 'true') "
                "FROM pg_class c LEFT JOIN pg_policies p "
                "ON p.schemaname = 'public' AND p.tablename = c.relname "
                "WHERE c.relnamespace = 'public'::regnamespace AND c.relrowsecurity"
            )
        )
        found: dict[str, list[Policy]] = {}
        for table, command, condition in secured:
            held = found.setdefault(str(table), [])
            if command is not None:
                held.append(Policy(str(command), str(condition)))
    return found


async def test_no_sweep_reads_a_table_that_shows_it_nothing() -> None:
    policies = await _policies()
    found = [
        use
        for path in sorted((REPO / "apps").rglob("*.py"))
        if not path.name.endswith("_test.py")
        for use in uses(path.read_text(encoding="utf-8"), str(path.relative_to(REPO)))
        if use.table in policies
    ]
    assert len(found) > 60, "the scan has stopped finding the blocks it judges"
    assert [use for use in found if blind(use, policies)] == []


@pytest.mark.parametrize(
    ("statement", "session", "expected"),
    [
        ("SELECT id FROM calls", "untenanted_session", True),
        ("SELECT id FROM organizations", "untenanted_session", True),
        ("SELECT id FROM organizations", "admin_session", False),
        ("SELECT tenant_id FROM engine_agent_routes", "untenanted_session", False),
        ("UPDATE engine_agent_routes SET engine = 'x'", "untenanted_session", True),
        ("SELECT id FROM outbox_messages", "untenanted_session", False),
    ],
)
async def test_the_reading_agrees_with_what_the_database_does(
    statement: str, session: str, expected: bool
) -> None:
    source = (
        f'_SQL = "{statement}"\nasync def f():\n    async with {session}() as s:\n        s(_SQL)\n'
    )
    policies = await _policies()
    assert [blind(use, policies) for use in uses(source, "x.py")] == [expected]


def test_what_is_read_before_a_client_is_named_is_still_judged() -> None:
    """A walk that turns one session from client to client reads its rows after `enter_tenant`; a
    question asked before the first of them is asked with no client named."""
    source = (
        '_ALL = "SELECT id FROM calls"\n'
        '_ONE = "SELECT id FROM leads"\n'
        "async def f():\n"
        "    async with untenanted_session() as s:\n"
        "        s(_ALL)\n"
        "        for t in ids:\n"
        "            await enter_tenant(s, t)\n"
        "            s(_ONE)\n"
    )
    assert [use.table for use in uses(source, "x.py")] == ["calls"]
