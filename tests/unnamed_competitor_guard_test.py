"""One competitor is never named in this repository, which anybody can read.

Our documents call it Competitor A and write its addresses as `competitor-a.example`. What we
learned from it stays; its name, and its parent company's, do not. The names are held here as
digests, because a guard that spelled them out would be the one place they could still be read.
"""

from __future__ import annotations

import hashlib
import re
import subprocess
from pathlib import Path
from typing import Final

REPO_ROOT: Final = Path(__file__).resolve().parents[1]

#: SHA-256 of each name in lower case, and of a common misspelling.
UNNAMED: Final = frozenset(
    {
        "21fb76bbfe8d13ac4d5547fb5b277ee15ae2325cf4d743d0453d3f1f3a32cdd6",
        "3bc1f90bb21ff4f52196019177ca12206a4262f8a816be9eb74ba593c87e1b1a",
        "a95d5e6139e1249d32ac681ccf1e51ed0e8957dfe07ddb37e3cd0333a49d0e3a",
    }
)

#: A run of letters, and the parts of one written in camel case.
_WORD: Final = re.compile(r"[A-Za-z]+")
_PART: Final = re.compile(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+")


def _words(text: str) -> set[str]:
    runs = set(_WORD.findall(text))
    return {word.lower() for run in runs for word in (run, *_PART.findall(run))}


def _names_in(text: str, unnamed: frozenset[str] = UNNAMED) -> bool:
    return any(hashlib.sha256(word.encode()).hexdigest() in unnamed for word in _words(text))


def _tracked() -> list[str]:
    listed = subprocess.run(
        ["git", "ls-files", "-z"], cwd=REPO_ROOT, capture_output=True, check=True
    )
    return [name for name in listed.stdout.decode().split("\0") if name]


def test_no_file_or_file_name_holds_the_name() -> None:
    tracked = _tracked()
    assert len(tracked) > 1000
    found = [
        name
        for name in tracked
        if _names_in(name)
        or (
            (REPO_ROOT / name).is_file()
            and _names_in((REPO_ROOT / name).read_bytes().decode("utf-8", errors="ignore"))
        )
    ]
    assert not found, f"write Competitor A instead in: {found}"


def test_every_way_of_writing_a_name_is_seen() -> None:
    unnamed = frozenset({hashlib.sha256(b"examplename").hexdigest()})
    for written in (
        "Examplename's price",
        "https://app.examplename.com/pricing",
        "docs/call-vs-examplename-2026.md",
        "examplename_script.txt",
        "X-Examplename-Secret",
        "EXAMPLENAME",
        "theExamplenamePrice",
    ):
        assert _names_in(written, unnamed), written
    assert not _names_in("an example name", unnamed)
