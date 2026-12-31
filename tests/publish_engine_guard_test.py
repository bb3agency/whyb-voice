"""Every write of an agent's configuration goes to the engine the agent works on (D-1097).

A publish must not go to whichever engine its caller happened to be acting on.
`publishes_where_it_works` decides it in one place, so what has to hold is that nothing writes an
agent's configuration without it.
"""

from __future__ import annotations

import ast
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
#: The adapter calls that make or change what an engine agent says and is.
WRITES = {"create_agent", "update_agent"}
DECORATOR = "publishes_where_it_works"


def _modules() -> list[tuple[str, ast.Module]]:
    found = []
    for base in ("apps/api", "apps/workers"):
        for path in sorted((ROOT / base).rglob("*.py")):
            name = path.relative_to(ROOT).as_posix()
            if not name.startswith("apps/api/engine/"):
                found.append((name, ast.parse(path.read_text(encoding="utf-8"))))
    return found


def _writes_to_an_engine(function: ast.AsyncFunctionDef) -> bool:
    """Calls `engine.create_agent(...)` or the like. `lifecycle.create_agent` is our own row."""
    return any(
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr in WRITES
        and isinstance(node.func.value, ast.Name)
        and node.func.value.id not in {"lifecycle", "agents_service", "service"}
        for node in ast.walk(function)
    )


def test_every_publish_is_decided_by_where_the_agent_works() -> None:
    publishers: set[str] = set()
    undecided: list[str] = []
    for name, module in _modules():
        for node in ast.walk(module):
            if not isinstance(node, ast.AsyncFunctionDef) or not _writes_to_an_engine(node):
                continue
            publishers.add(node.name)
            decided = any(
                isinstance(d, ast.Name) and d.id == DECORATOR for d in node.decorator_list
            )
            if not decided:
                undecided.append(f"{name}:{node.lineno} {node.name}")
    assert {"publish_agent", "publish_line", "publish_campaign_agent", "publish_variant"} <= (
        publishers
    ), "the scan no longer sees the publishes it is about"
    assert not undecided, (
        f"these write an agent's configuration without @{DECORATOR}, so they act on whichever "
        f"engine their caller acts on: {undecided}"
    )
