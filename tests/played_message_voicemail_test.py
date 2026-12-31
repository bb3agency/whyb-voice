"""A voicemail that picks up a call which plays a message (D-1335, `machine_detection`).

FAILS IF: a voicemail is charged, or a call charged as heard is given back or charged again, in
whichever order the two words come; a person is cut off by a word that comes late; a request that
Plivo did not sign stops a call; or whoever a voicemail stood in for is not tried again.
"""

from __future__ import annotations

import json
import time
from typing import Any

import carrier_routes
import httpx
import pytest
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.engine import voice_records as records
from apps.api.reliability.call_claims import played_since_key
from arq import Retry
from redis.exceptions import RedisError
from tests.dispatch_budget_test import _daytime  # noqa: F401  (autouse: inside calling hours)
from tests.own_call_loop_test import Place, _asks, _file, callback, carrier, hooks, ingests, place
from tests.own_key_engine_money_test import clean_prices
from tests.own_loop_fakes import FakeCarrier
from tests.played_message_test import (
    LINE_COST,
    STEP,
    _all,
    _over,
    _plays,
    line_priced,
    our_engine,
)

__all__ = ["carrier", "clean_prices", "hooks", "line_priced", "our_engine", "place"]

pytestmark = pytest.mark.usefixtures("line_priced", "our_engine")


@pytest.fixture(autouse=True)
def detecting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "played_message_detect_voicemail", True)


async def _playing(handle: str, *, for_s: int = 4) -> None:
    await get_redis().set(played_since_key(handle), str(int(time.time()) - for_s), ex=60)


async def _machine(handle: str) -> str:
    row = await records.read_call(handle)
    fields = {
        "CallUUID": row.carrier_call_id,
        "CallStatus": "in-progress",
        "Event": "MachineDetection",
        "Machine": "true",
    }
    return await callback(handle, fields, kind="machine")


async def _money(left: dict[str, Any]) -> list[Any]:
    """Every movement of the client's credit about this call."""
    return await _all(
        left["tenant"],
        "SELECT reason, delta FROM credit_ledger WHERE ref LIKE :r",
        r=f"%{left['call'].id}%",
    )


async def test_the_word_then_the_end_is_a_voicemail_nobody_pays_for(
    place: Place, carrier: FakeCarrier
) -> None:
    handle = await _plays(place)
    await _playing(handle)
    assert await _machine(handle) == "stopped"
    assert carrier.hung_up == [(await records.read_call(handle)).carrier_call_id]
    left = await _over(handle, 5)
    assert (left["call"].status, left["call"].duration_s) == ("voicemail", 5)
    assert left["call"].outcome_tag, "the lists say why nobody was reached"
    assert await _money(left) == []
    # The line is ours to pay for, whoever picked up.
    [usage] = left["usage"]
    assert usage.unit_cost_paid == LINE_COST and usage.qty > 0
    # The word again, after all of it.
    assert await _machine(handle) == "already_settled"
    await _file(handle)
    assert await _money(left) == []


async def test_the_end_then_the_word_leaves_the_one_charge(
    place: Place, carrier: FakeCarrier
) -> None:
    handle = await _plays(place)
    await _playing(handle)
    left = await _over(handle, 5)
    assert left["call"].status == "completed" and [d.delta for d in left["debits"]] == [-STEP]
    assert await _machine(handle) == "already_settled"
    assert carrier.hung_up == [] and await ingests(handle) == 1
    await _file(handle)
    [status] = await _all(
        left["tenant"], "SELECT status FROM calls WHERE id = :c", c=left["call"].id
    )
    assert status[0] == "completed"
    assert [m.delta for m in await _money(left)] == [-STEP]


async def test_the_word_between_the_end_and_its_charge_changes_nothing(place: Place) -> None:
    """The ending is written and its charge still waits in the queue."""
    handle = await _plays(place)
    await _playing(handle)
    row = await records.read_call(handle)
    ended = {
        "CallUUID": row.carrier_call_id,
        "CallStatus": "completed",
        "Direction": "outbound",
        "Duration": "5",
        "HangupCauseName": "Normal Hangup",
    }
    assert await callback(handle, ended) == "closed"
    assert await _machine(handle) == "already_settled"
    await _file(handle)
    charged = await _all(row.tenant_id, "SELECT delta FROM credit_ledger WHERE reason = 'usage'")
    assert [c.delta for c in charged] == [-STEP]


@pytest.mark.parametrize("for_s", [11, None])
async def test_a_late_word_cuts_nobody_off(
    place: Place, carrier: FakeCarrier, for_s: int | None
) -> None:
    """Late, or nobody can say how long the message has played."""
    handle = await _plays(place)
    if for_s is not None:
        await _playing(handle, for_s=for_s)
    assert await _machine(handle) == "too_late"
    assert carrier.hung_up == []
    left = await _over(handle, 24)
    assert left["call"].status == "completed" and len(left["debits"]) == 1


async def test_a_stop_that_fails_is_tried_again_however_late(
    place: Place, carrier: FakeCarrier, monkeypatch: pytest.MonkeyPatch
) -> None:
    handle = await _plays(place)
    await _playing(handle)

    async def away(_call: str) -> bool:
        raise ProblemError(kind="dependency", code="engine_unreachable", title="Away", detail="")

    with monkeypatch.context() as patched:
        patched.setattr(carrier, "hang_up", away)
        with pytest.raises(Retry):
            await _machine(handle)
    await _playing(handle, for_s=30)
    assert await _machine(handle) == "stopped" and len(carrier.hung_up) == 1
    # And a message that played out to the machine all the same is no more charged.
    left = await _over(handle, 26, cause="End Of XML Instructions")
    assert left["call"].status == "voicemail" and await _money(left) == []


async def test_plivos_word_comes_in_signed_and_only_a_machine_is_one(
    place: Place, hooks: httpx.AsyncClient
) -> None:
    handle = await _plays(place)
    said = {"CallUUID": "c-1", "CallStatus": "in-progress", "Event": "MachineDetection"}
    address = _asks("plivo/machine", ref=handle)
    taken = await hooks.post(address, data={**said, "Machine": "true"})
    assert taken.status_code == 202 and "ignored" not in json.dumps(taken.json())
    ignored = await hooks.post(address, data={**said, "Machine": "false"})
    assert "ignored" in json.dumps(ignored.json())
    unsigned = httpx.AsyncClient(transport=hooks._transport, base_url="http://hooks")
    async with unsigned:
        refused = await unsigned.post(address, data={**said, "Machine": "true"})
    assert refused.status_code == 401
    bare = await hooks.post(address.split("?")[0], data={**said, "Machine": "true"})
    assert bare.status_code == 401


async def test_the_message_says_when_it_began_once(place: Place, hooks: httpx.AsyncClient) -> None:
    handle = await _plays(place)
    await hooks.post(_asks("plivo/play", ref=handle), data={"CallUUID": "c-1"})
    began = await get_redis().get(played_since_key(handle))
    assert abs(time.time() - int(str(began))) < 5
    await get_redis().set(played_since_key(handle), "7")
    await hooks.post(_asks("plivo/play", ref=handle), data={"CallUUID": "c-1"})
    assert await get_redis().get(played_since_key(handle)) == "7"


async def test_the_message_plays_when_its_start_cannot_be_kept(
    place: Place, hooks: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    handle = await _plays(place)
    held = get_redis()

    class ReadOnly:
        get = staticmethod(held.get)

        async def set(self, *_a: Any, **_k: Any) -> None:
            raise RedisError("read only")

    monkeypatch.setattr(carrier_routes, "get_redis", ReadOnly)
    said = await hooks.post(_asks("plivo/play", ref=handle), data={"CallUUID": "c-1"})
    assert said.status_code == 200 and "<Play>" in said.text
    assert await held.get(played_since_key(handle)) is None
