"""A caller who rings in while our call loop rests hears ringing until a copy is awake (D-1176).

FAILS IF: we pick up before a copy is awake although one was on its way; a caller is never picked
up because a copy, Redis or the queue is slow or gone; two callers are promised one copy; a call we
placed, or one our own server takes, is held; or the held time is counted as our own slowness.
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from typing import Any

import carrier_routes
import httpx
import pytest
import pytest_asyncio
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.reliability import loop_awake, loop_reading
from apps.api.reliability.call_claims import CARRIER_PATH
from apps.api.reliability.engine_intake_keys import engine_callback_secret, seal_delivery
from apps.api.reliability.loop_reading import LoopReading
from apps.workers import voice_calls
from main import app as voice_app
from redis.exceptions import ConnectionError as Away
from tests.own_loop_fakes import LOOP_SETTINGS, plivo_holds_the_test_token, sign_as_plivo
from tests.pipecat_cloud_test import HOSTED

_KEYS = (loop_awake.AWAKE_KEY, loop_awake.RINGING_KEY, loop_reading.KEY)


class Queue:
    """The job queue, whose worker wakes `copies` after `after_s`; None never does."""

    def __init__(self) -> None:
        self.asked: list[tuple[str, int, str | None]] = []
        self.after_s: float | None = 0.4
        self._tasks: list[asyncio.Task[None]] = []

    async def __call__(self, job: str, payload: dict[str, Any], *, job_id: str | None) -> str:
        self.asked.append((job, payload["callers"], job_id))
        if self.after_s is not None:
            self._tasks.append(asyncio.create_task(self._wake(payload["callers"], self.after_s)))
        return "queued"

    async def _wake(self, copies: int, after_s: float) -> None:
        await asyncio.sleep(after_s)
        await loop_awake.keep_awake(copies, 0)


@pytest_asyncio.fixture
async def queue(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Queue]:
    for name, value in {**LOOP_SETTINGS, **HOSTED}.items():
        monkeypatch.setattr(get_settings(), name, value)
    monkeypatch.setattr(get_settings(), "own_loop_answer_hold_seconds", 2)
    monkeypatch.setattr(carrier_routes, "plivo_tokens", plivo_holds_the_test_token)
    queue = Queue()
    monkeypatch.setattr(carrier_routes, "enqueue", queue)
    await get_redis().delete(*_KEYS)
    yield queue
    await asyncio.gather(*queue._tasks)
    await get_redis().delete(*_KEYS)


async def _reads(free: int | None, *, calls: int = 0) -> None:
    reading = LoopReading("takes_calls", calls=calls, max_calls=10, free=free, taken_at=time.time())
    await loop_reading.keep_reading(reading)


async def _ring(ref: str = "", *, call: str = "") -> tuple[float, httpx.Response]:
    key = {"callback_key": engine_callback_secret("pipecat")} | ({"ref": ref} if ref else {})
    call = call or f"c-{uuid.uuid4()}"
    form = {"CallUUID": call, "From": "919876500011", "To": "918040000001"}
    transport = httpx.ASGITransport(app=voice_app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://hooks", event_hooks={"request": [sign_as_plivo]}
    ) as client:
        began = time.perf_counter()
        said = await client.post(f"{CARRIER_PATH}/plivo/answer?{httpx.QueryParams(key)}", data=form)
        return time.perf_counter() - began, said


async def test_the_phone_rings_until_a_copy_is_awake_and_not_longer(queue: Queue) -> None:
    await _reads(0)
    took, said = await _ring()
    assert "<Stream" in said.text
    assert 0.4 <= took < 1.9
    [(job, callers, job_id)] = queue.asked
    assert (job, callers) == ("wake_call_loop", 1) and job_id is not None
    assert float(said.headers["X-Ack-Ms"]) < took * 1000 - 300, "the ringing is not our slowness"


async def test_a_copy_already_awake_answers_at_once(queue: Queue) -> None:
    await _reads(1)
    took, said = await _ring()
    assert "<Stream" in said.text and took < 0.4 and queue.asked == []
    # The reading is some seconds old and says none, but one was woken since.
    await get_redis().delete(loop_awake.RINGING_KEY)
    await _reads(0)
    await loop_awake.keep_awake(1, 0)
    took, _ = await _ring()
    assert took < 0.4 and queue.asked == []


async def test_two_callers_are_not_promised_one_copy(queue: Queue) -> None:
    await _reads(1)
    first, second = await asyncio.gather(_ring(), _ring())
    assert sorted(took >= 0.4 for took, _ in (first, second)) == [False, True]
    assert [callers for _, callers, _ in queue.asked] == [2]


async def _counted_for(ref: str) -> float:
    return float(await get_redis().zscore(loop_awake.RINGING_KEY, ref) or 0) - time.time()


async def test_whoever_was_picked_up_is_not_counted_as_ringing_beside_the_next(
    queue: Queue,
) -> None:
    """A campaign's dial is counted for as long as its phone may ring. Answered, it is one of the
    calls the loop counts: counted as both, every caller during a campaign would be left ringing
    beside a free copy."""
    ours = f"pipecat:{uuid.uuid4()}:{uuid.uuid4()}"
    await _reads(1)
    await loop_awake.ringing(ours, 45)
    await _ring(ours)
    assert 0 < await _counted_for(ours) <= loop_awake.PICK_UP_S
    await get_redis().zrem(loop_awake.RINGING_KEY, ours)
    await _ring(call="c-theirs")
    assert 0 < await _counted_for("c-theirs") <= loop_awake.PICK_UP_S


async def test_nobody_is_held_for_more_copies_than_the_pool_may_start(queue: Queue) -> None:
    await _reads(1, calls=9)
    await loop_awake.ringing("a-dial", 45)
    took, said = await _ring()
    assert "<Stream" in said.text and took < 0.4 and queue.asked == []


async def test_a_caller_who_gave_up_and_rings_again_waits_for_one_copy(queue: Queue) -> None:
    await _reads(1)
    await loop_awake.ringing("c-gave-up", 28)
    key = "plivo:c-gave-up"
    told = json.dumps({"CallUUID": "c-gave-up", "CallStatus": "completed", "Direction": "outbound"})
    sealed = seal_delivery(told, engine="pipecat", execution_id=key, event_name="over")
    payload = {"carrier": "plivo", "key_id": key, "kind": "over", "ref": "", "delivery": sealed}
    await voice_calls.settle_carrier_event({}, payload)
    took, _ = await _ring()
    assert took < 0.4 and queue.asked == []


async def test_a_caller_is_picked_up_when_no_copy_wakes_in_time(queue: Queue) -> None:
    queue.after_s = None
    await _reads(0)
    took, said = await _ring()
    assert "<Stream" in said.text and 1.9 <= took < 3.5


async def test_a_queue_or_a_redis_that_is_away_holds_nobody(
    queue: Queue, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def away(*_: Any, **__: Any) -> Any:
        raise Away("gone")

    await _reads(0)
    monkeypatch.setattr(carrier_routes, "enqueue", away)
    took, said = await _ring()
    assert "<Stream" in said.text and took < 1
    monkeypatch.setattr(carrier_routes, "ringing", away)
    took, said = await _ring()
    assert "<Stream" in said.text and took < 1


@pytest.mark.parametrize("case", ["placed", "own_server", "off", "unknown"])
async def test_nobody_else_is_held(
    queue: Queue, monkeypatch: pytest.MonkeyPatch, case: str
) -> None:
    await _reads(None if case == "unknown" else 0)
    if case == "own_server":
        monkeypatch.setattr(get_settings(), "voice_worker_runs_on", "own_server")
    if case == "off":
        monkeypatch.setattr(get_settings(), "own_loop_answer_hold_seconds", 0)
    ref = f"pipecat:{uuid.uuid4()}:{uuid.uuid4()}" if case == "placed" else ""
    took, said = await _ring(ref)
    assert "<Stream" in said.text and took < 1 and queue.asked == []
