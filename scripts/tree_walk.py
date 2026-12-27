"""Walk a source tree for the guard scripts, pruning build output and vendored packages.

`Path.rglob` descends into every directory before the pattern is applied, so a guard that
scans `apps/` with it lists a local `apps/web/node_modules` and any built `.next` — hundreds
of thousands of files over a bind mount, which made the guards take longer than the suites
they sit beside. `os.walk` lets the skipped directories be removed from the walk itself.
Neither directory exists where CI runs the backend guards, so pruning them changes no
result there.

The other helpers keep the guards from reading the same syntax tree again and again. A file is
parsed once per question (`per_source`) or not at all when it cannot hold the answer
(`mentions`); a parsed tree is not kept, because the trees of this repository together take
more than a gigabyte.
"""

from __future__ import annotations

import ast
import functools
import hashlib
import os
import unicodedata
from collections.abc import Callable, Hashable, Iterable
from fnmatch import fnmatchcase
from pathlib import Path
from typing import Concatenate, Final

#: Never source: package installs, framework build output and bytecode caches.
GENERATED_DIRS: Final[frozenset[str]] = frozenset({"node_modules", ".next", "__pycache__"})


def walk_files(
    root: Path, pattern: str = "*", *, skip: frozenset[str] = GENERATED_DIRS
) -> list[Path]:
    """Every file under `root` whose name matches `pattern`, sorted like `sorted(rglob)`.

    A directory whose NAME is in `skip` is not entered, at any depth. `root` itself is
    walked even if its own name is in `skip`; callers that care check that first.
    """
    found: list[Path] = []
    for directory, subdirs, names in os.walk(root):
        subdirs[:] = [d for d in subdirs if d not in skip]
        found.extend(Path(directory, n) for n in names if fnmatchcase(n, pattern))
    return sorted(found)


def syntax_nodes(root: ast.AST) -> list[ast.AST]:
    """The nodes `ast.walk` yields, in its order, as a list: about 1.6 times as fast, and a
    second question about the same tree walks the list instead of the tree."""
    nodes = [root]
    add = nodes.append
    for node in nodes:  # the list grows while it is walked, which makes it breadth first
        for field in node._fields:
            value = getattr(node, field, None)
            if isinstance(value, list):
                for item in value:
                    if isinstance(item, ast.AST):
                        add(item)
            elif isinstance(value, ast.AST):
                add(value)
    return nodes


def mentions(source: str, names: Iterable[str]) -> bool:
    """Can `source` hold one of these identifiers? False is certain, so its tree need not be
    read. Identifiers only: a string may be spelled in pieces or with escapes. Python reads an
    identifier in NFKC form, so a look-alike spelling is found as well."""
    text = source if source.isascii() else unicodedata.normalize("NFKC", source)
    return any(name in text for name in names)


def per_source[**P, T: Hashable](
    question: Callable[Concatenate[Path, str, P], T],
) -> Callable[Concatenate[Path, P], T]:
    """Ask `question(path, source, ...)` once for as long as the file's bytes stay the same.

    The answer is hashable, so no caller can change it for the next one, and it must depend on
    nothing but its arguments. The bytes are read every time: a guard's own tests rewrite a
    file within one tick of the file system's clock, which its date would not show."""
    answers: dict[Hashable, tuple[bytes, T]] = {}

    @functools.wraps(question)
    def ask(path: Path, *args: P.args, **kwargs: P.kwargs) -> T:
        raw = path.read_bytes()
        digest = hashlib.blake2b(raw).digest()
        key = (path, args, tuple(kwargs.items()))
        known = answers.get(key)
        if known is None or known[0] != digest:
            source = raw.decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")
            known = answers[key] = (digest, question(path, source, *args, **kwargs))
        return known[1]

    return ask


__all__ = ["GENERATED_DIRS", "mentions", "per_source", "syntax_nodes", "walk_files"]
