"""The helpers the guards read the tree with (`scripts/tree_walk.py`) answer as the slow way does.

FAILS IF: `syntax_nodes` leaves out a node or changes the order; `mentions` says a file cannot
hold a name it holds; or `per_source` gives a file's old answer after the file changed.
"""

from __future__ import annotations

import ast
from pathlib import Path

from scripts import tree_walk

ROOT = Path(__file__).resolve().parent.parent


def test_the_nodes_are_those_of_ast_walk_in_its_order() -> None:
    files = tree_walk.walk_files(ROOT / "apps" / "api" / "billing", "*.py")
    assert len(files) > 20
    for path in files:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        slow = list(ast.walk(tree))
        fast = tree_walk.syntax_nodes(tree)
        assert len(fast) == len(slow)
        assert all(a is b for a, b in zip(fast, slow, strict=True)), path


def test_a_name_is_found_however_python_reads_it() -> None:
    look_alike = "ｓtart_call()"  # noqa: RUF001 (Python reads it as `start_call`)
    [call] = [n for n in ast.walk(ast.parse(look_alike)) if isinstance(n, ast.Name)]
    assert call.id == "start_call"
    assert tree_walk.mentions(look_alike, {"start_call"})
    assert tree_walk.mentions("a.start_call(1)", {"other", "start_call"})
    assert not tree_walk.mentions("a.stop_call(1)  # “then”", {"start_call"})


def test_an_answer_lasts_as_long_as_the_files_bytes(tmp_path: Path) -> None:
    asked: list[str] = []

    @tree_walk.per_source
    def size(path: Path, source: str, unit: int = 1) -> int:
        asked.append(source)
        return len(source) // unit

    file = tmp_path / "a.py"
    file.write_text("x = 1\n")
    assert [size(file), size(file)] == [6, 6] and len(asked) == 1
    assert size(file, 2) == 3 and len(asked) == 2, "another question is asked"
    file.write_text("x = 2\n")  # the same length, within the same tick of the clock
    assert size(file) == 6 and asked[-1] == "x = 2\n"
