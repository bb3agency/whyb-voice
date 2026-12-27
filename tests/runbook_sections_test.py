"""A place that sends an operator to a section of a runbook names one that is there.

The payments runbook was rewritten in parts A and B while eight rows of the alarm index, whose
words are the alarm mail itself, went on sending the reader to its §4, §5 and §6.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]
RUNBOOKS = REPO_ROOT / "runbooks"

#: `topup-payments.md` B4, `calls-stopped.md` §9, `deploy-failed.md` §4a.
_REFERENCE = re.compile(
    r"([a-z][a-z0-9-]+\.md)`?,?\)?\s+(?:§+\s*([0-9][0-9a-z.]*|[A-Z][a-z]+)|([AB][0-9]+)\b)"
)
_HEADING = re.compile(r"^#{2,5} +(.+)$", re.MULTILINE)
_NUMBER = re.compile(r"(?:PART )?([A-Z]?[0-9]*[a-z]?(?:\.[0-9]+)*)[.\s—:]")
#: What wraps a sentence over two lines: the comment mark or the quotes of the next one.
_WRAPPED = re.compile(r"\s*\n\s*(?:#:?|//|\*|\")?\s*")


def _sections(text: str) -> set[str]:
    found = set(re.findall(r"^\*\*([0-9]+\.[0-9]+) ", text, re.MULTILINE))
    for heading in _HEADING.findall(text):
        plain = re.sub(r"[*`]", "", heading).strip() + " "
        if (number := _NUMBER.match(plain)) and number.group(1):
            found.add(number.group(1))
        found.add(plain.split()[0])
    # The numbered steps of a section are called by it: §7.8 is step 8 of section 7.
    for part in re.split(r"^## ", text, flags=re.MULTILINE)[1:]:
        if number := re.match(r"([0-9]+)\.", part):
            found |= {
                f"{number.group(1)}.{s}" for s in re.findall(r"^([0-9]+)\. ", part, re.MULTILINE)
            }
    return found


def _missing(text: str, sections: dict[str, set[str]]) -> list[str]:
    flat = _WRAPPED.sub(" ", text)
    named = [(name, (a or b).rstrip(".")) for name, a, b in _REFERENCE.findall(flat)]
    return [f"{n} {s}" for n, s in named if n in sections and s not in sections[n]]


@pytest.fixture(scope="module")
def sections() -> dict[str, set[str]]:
    return {f.name: _sections(f.read_text(encoding="utf-8")) for f in RUNBOOKS.glob("*.md")}


def test_the_reader_tells_a_section_that_is_there_from_one_that_is_not(
    sections: dict[str, set[str]],
) -> None:
    assert (
        _missing("`runbooks/topup-payments.md` B4, `runbooks/calls-stopped.md` §9.", sections) == []
    )
    assert _missing("`runbooks/topup-payments.md` §6.", sections) == ["topup-payments.md 6"]


def test_every_section_a_runbook_or_an_alarm_sends_a_reader_to_is_there(
    sections: dict[str, set[str]],
) -> None:
    sources = [*RUNBOOKS.glob("*.md"), REPO_ROOT / "docs" / "OPERATIONS.md"]
    for root in ("apps/api", "apps/workers", "apps/voice-runtime"):
        sources += [p for p in (REPO_ROOT / root).rglob("*.py") if not p.name.endswith("_test.py")]
    wrong = {
        str(path.relative_to(REPO_ROOT)): missing
        for path in sources
        if (missing := _missing(path.read_text(encoding="utf-8"), sections))
    }
    assert not wrong, f"no such section: {wrong}"
