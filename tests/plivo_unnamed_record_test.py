"""An answer that does not name the thing it was asked for is not "there is no such thing".

Plivo says that with a 404 (`own-loop-findings/2026-12-02/plivo/account_api_overview.md`). A 200
without the record is an error told under a success, or an answer that changed.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import Any

import httpx
import pytest
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.engine import plivo_calls
from apps.api.engine.carriers import PlivoCarrier
from apps.api.engine.number_papers import PlivoPapers
from apps.api.engine.plivo_subaccounts import PlivoSubaccounts

READS: dict[str, Callable[[PlivoCarrier], Awaitable[Any]]] = {
    "a call": lambda plivo: plivo.call("c1"),
    "a live call": lambda plivo: plivo_calls.live_call(plivo, "c1"),
    "a queued call": lambda plivo: plivo_calls.queued_call(plivo, "c1"),
    "a client's sub-account": lambda plivo: PlivoSubaccounts(plivo.request).get("SA" + "X" * 18),
    "a client's papers": lambda plivo: PlivoPapers(plivo.request).read("p1"),
}


@pytest.fixture(autouse=True)
def _our_account(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "plivo_auth_id", "MA" + "X" * 18)
    monkeypatch.setattr(get_settings(), "plivo_auth_token", "token")


def _plivo(status: int, body: Any) -> PlivoCarrier:
    answer = httpx.MockTransport(lambda request: httpx.Response(status, json=body))
    return PlivoCarrier(httpx.AsyncClient(transport=answer, base_url="https://carrier.test"))


@pytest.mark.parametrize("read", READS.values(), ids=READS.keys())
async def test_only_a_404_says_that_plivo_holds_no_such_thing(
    read: Callable[[PlivoCarrier], Awaitable[Any]],
) -> None:
    assert await read(_plivo(404, {"error": "not found"})) is None
    for body in ({"error": "insufficient balance", "api_id": "a"}, None, []):
        with pytest.raises(ProblemError) as told:
            await read(_plivo(200, body))
        assert told.value.code == "engine_bad_response"
