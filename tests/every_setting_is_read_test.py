"""Every setting is read by the code it claims to steer.

A console field nobody reads saves, says it moved every live agent, and changes nothing: the
speech-to-text field did that from the day the engine that read it was removed (D-1124) until
it was taken out. `check_config_applies` holds a field to its description; this holds it to a
reader."""

from __future__ import annotations

import ast
from pathlib import Path

from whyb_shared.config import Settings

REPO = Path(__file__).resolve().parents[1]
ROOTS = ("apps", "packages", "scripts")

#: Files that only describe settings, whatever they name.
DESCRIPTIONS = frozenset(
    {
        "apps/api/ops/config_catalog.py",
        "apps/api/ops/config_controls.py",
        "apps/api/core/platform_config.py",
    }
)


def _read_names() -> set[str]:
    """Every settings name some code reads: as an attribute, or as a whole string, which is how
    a table of settings per vendor names them."""
    fields = set(Settings.model_fields)
    read: set[str] = set()
    for root in ROOTS:
        for path in (REPO / root).rglob("*.py"):
            rel = path.relative_to(REPO).as_posix()
            if (
                rel in DESCRIPTIONS
                or rel.endswith("_test.py")
                or "/tests/" in rel
                or "node_modules" in rel
            ):
                continue
            for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
                if isinstance(node, ast.Attribute):
                    read.add(node.attr)
                elif isinstance(node, ast.Constant) and isinstance(node.value, str):
                    read.add(node.value)
    return fields & read


def test_every_setting_has_a_reader() -> None:
    assert sorted(set(Settings.model_fields) - _read_names()) == []
