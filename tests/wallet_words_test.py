"""Every reason a wallet entry can carry has a word on both consoles.

The web prints a reason it does not know as the ledger spells it, so a missing word shows a
client "grant" in the middle of their statement.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest
from apps.api.billing.models import CREDIT_REASONS

LIB = Path(__file__).resolve().parent.parent / "apps/web/src/lib/api"


@pytest.mark.parametrize(
    ("file", "table"),
    [("wallet.ts", "WALLET_REASON_LABEL"), ("credits.ts", "CREDIT_REASON_LABEL")],
)
def test_every_wallet_reason_has_a_word(file: str, table: str) -> None:
    source = (LIB / file).read_text(encoding="utf-8")
    found = re.search(rf"const {table}: Record<\w+, string> = \{{(.*?)\n\}};", source, re.S)
    assert found is not None
    assert set(re.findall(r"^\s*(?:get )?(\w+)(?::|\(\) \{ return say\()", found[1], re.M)) == set(
        CREDIT_REASONS
    )
