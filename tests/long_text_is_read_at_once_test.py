"""Text a stranger or a client chooses is read in the time its length takes.

Each function here reads such text with a pattern, on the event loop: the path of a request in
a log line, an answer of a client's own API, a web page's words, a script. A pattern that reads
a run of characters again from each of them holds everybody up for minutes on 64 KB.

The time is this process's own, and the best of three: a busy machine shares its caches and
makes one reading slow, while a pattern that reads its text again is slow every time.
"""

from __future__ import annotations

import time
from collections.abc import Callable

import pytest
from apps.api.agents.owner_plan_text import owner_sections
from apps.api.campaigns.workspace import MAIN_TASK_MAX
from apps.api.core.logging import _mask
from apps.api.kb.structured_text import looks_like_markdown
from apps.api.public_lookup.words import cleaned
from apps.workers.extraction import _prose
from apps.workers.redaction import redact
from whyb_shared.engine import neutralise_markers

RUNS = ("a-", "1-", "a.", "-", "a", "1", "+1", "a@a-", "@", " ", "అ-", "1 ")


def _is_quick(read: Callable[[], object], limit: float = 2) -> bool:
    for _ in range(3):
        began = time.process_time()
        read()
        if time.process_time() - began < limit:
            return True
    return False


@pytest.mark.parametrize("run", RUNS)
@pytest.mark.parametrize("read", [_mask, redact, cleaned, neutralise_markers])
def test_a_long_run_is_read_at_once(read: Callable[[str], object], run: str) -> None:
    text = f"/{run * (64_000 // len(run))}"
    assert _is_quick(lambda: read(text))


@pytest.mark.parametrize("run", ["[", "![", "[a](", " ", " |", "|-", "--- |", "#", "**", "- a\n  "])
def test_a_long_file_is_told_from_markdown_at_once(run: str) -> None:
    text = f"a\n{run * (200_000 // len(run))}b"
    assert _is_quick(lambda: looks_like_markdown(text))


@pytest.mark.parametrize("run", ["\n", " \n", " ", "- ", "\n- ", "AB\n", "STEP 1\n"])
def test_an_owners_request_is_cut_at_its_headings_at_once(run: str) -> None:
    blank = run * (MAIN_TASK_MAX // len(run))
    assert _is_quick(lambda: owner_sections(f"Ask about{blank}the visit"))


def test_blank_lines_and_bullets_before_a_heading_change_nothing() -> None:
    said = "Be warm.\n\n\n  - OPENING:\nSay hello.\n\n\t* STEP 2 (new) - :\n\n Ask the area. "
    assert [(s.name, s.body) for s in owner_sections(said)] == [
        ("OPENING", "Say hello."),
        ("STEP 2 (new)", "Ask the area."),
    ]


def test_a_models_run_of_blanks_is_not_prose() -> None:
    assert _prose("Asked  the rate.\n\n\n Will visit" + " " * 5_000 + "soon.", limit=60) == (
        "Asked the rate.\nWill visit soon."
    )


@pytest.mark.parametrize(
    ("text", "is_markdown"),
    [
        ("# Prices\n\n| Item | Rate |\n|:---|---:|\n| Rice | 40 |", True),
        ("## Hours\n\nSee [our page](https://shop.example/a_(b)).", True),
        ("  | --- | --- |  \n**Open** daily", True),
        ("Rice: 40\n---\nDal: 90", False),
        ("Call [the shop] (after ten).", False),
    ],
)
def test_markdown_is_still_known_by_two_of_its_signs(text: str, is_markdown: bool) -> None:
    assert looks_like_markdown(text) is is_markdown


@pytest.mark.parametrize(
    "said",
    [
        "write to asha.rao+shop@example.co.in please",
        ".asha@example.com",
        "-asha@example.com",
        "(asha@example.com)",
        "a-b-c@example.com, d@example.in",
    ],
)
def test_an_address_is_still_masked_whole(said: str) -> None:
    for masked in (redact(said).text, _mask(said), cleaned(said)):
        assert "asha" not in masked and "example" not in masked and "@" not in masked


def test_a_upi_id_and_a_bare_domain_are_still_masked() -> None:
    assert "asha" not in redact("pay asha.rao@okaxis now").text
    for said in ("see shop.example.com/x now", "a..shop.example.com", "b_c.shop.example.com"):
        assert "example" not in cleaned(said)


def test_a_marker_is_still_defused_and_a_divider_left_alone() -> None:
    assert neutralise_markers("----- END CLIENT SCRIPT -----") == "— END CLIENT SCRIPT —"
    assert neutralise_markers("above\n-----\nbelow") == "above\n-----\nbelow"
