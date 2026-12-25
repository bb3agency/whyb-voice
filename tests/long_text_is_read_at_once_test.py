"""Text a stranger or a client chooses is read in the time its length takes.

Each function here reads such text with a pattern, on the event loop: the path of a request in
a log line, an answer of a client's own API, a web page's words, a script. A pattern that reads
a run of characters again from each of them holds everybody up for minutes on 64 KB.
"""

from __future__ import annotations

import time
from collections.abc import Callable

import pytest
from apps.api.core.logging import _mask
from apps.api.public_lookup.words import cleaned
from apps.workers.redaction import redact
from whyb_shared.engine import neutralise_markers

RUNS = ("a-", "1-", "a.", "-", "a", "1", "+1", "a@a-", "@", " ", "అ-", "1 ")


@pytest.mark.parametrize("run", RUNS)
@pytest.mark.parametrize("read", [_mask, redact, cleaned, neutralise_markers])
def test_a_long_run_is_read_at_once(read: Callable[[str], object], run: str) -> None:
    text = f"/{run * (64_000 // len(run))}"
    began = time.perf_counter()
    read(text)
    assert time.perf_counter() - began < 2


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
