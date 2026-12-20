"""Slow model jobs nobody waits for never hold more than one of the main worker's slots.

FAILS IF: two repairs, or a repair and a backfill translation, run at once; a job without the turn
does its work anyway, is lost, or waits for ever; or a translation somebody is waiting for waits
its turn behind them.
"""

from __future__ import annotations

import asyncio
import time
import uuid
from datetime import UTC, datetime
from typing import Any

import pytest
from apps.api.core.queue import BULK_JOBS, DEFAULT_QUEUE, WORKER_JOB_TIMEOUT_S, get_queue
from apps.workers import background_turn as turns
from apps.workers import call_translation, speech_heal


class _Work:
    """Stands in for the model work and remembers how many ran at once."""

    def __init__(self) -> None:
        self.now = self.most = self.runs = 0

    async def __call__(self, *_args: Any, **_kwargs: Any) -> str:
        self.runs += 1
        self.now += 1
        self.most = max(self.most, self.now)
        await asyncio.sleep(0.05)
        self.now -= 1
        return "nothing_due"


@pytest.fixture
def work(monkeypatch: pytest.MonkeyPatch) -> _Work:
    done = _Work()

    async def nothing(*_args: Any) -> None:
        return None

    monkeypatch.setattr(speech_heal, "heal_agent", done)
    monkeypatch.setattr(speech_heal, "may_run", lambda _playbook: True)
    monkeypatch.setattr(speech_heal, "runs_our_call_rules", lambda _engine: True)
    monkeypatch.setattr(speech_heal, "_record_left_alone", nothing)
    monkeypatch.setattr(call_translation, "translate_call", done)

    async def claimed(*_args: Any) -> bool:
        return True

    monkeypatch.setattr(call_translation, "_claim_for_backfill", claimed)
    monkeypatch.setattr(call_translation, "_still_pending", claimed)
    return done


@pytest.fixture(autouse=True)
async def _clean() -> Any:
    queue = await get_queue()
    await queue.delete(turns.TURN_KEY)
    yield
    await queue.delete(turns.TURN_KEY)
    ids = [i.decode() for i in await queue.zrange(DEFAULT_QUEUE, 0, -1)]
    for job_id in (i for i in ids if ":turn:" in i):
        await queue.zrem(DEFAULT_QUEUE, job_id)
        await queue.delete(f"arq:job:{job_id}")


def _repair() -> dict[str, Any]:
    return {"tenant_id": str(uuid.uuid4()), "agent_id": str(uuid.uuid4())}


def _translation(payer: str) -> dict[str, Any]:
    return {"tenant_id": str(uuid.uuid4()), "call_id": str(uuid.uuid4()), "payer": payer}


async def _queued(thing: str) -> list[tuple[str, float]]:
    """(job id, when it runs) of what waits on the main worker's queue for this agent or call."""
    found = await (await get_queue()).zrange(DEFAULT_QUEUE, 0, -1, withscores=True)
    return [(i.decode(), score / 1000) for i, score in found if thing in i.decode()]


async def test_repairs_and_backfill_translations_run_one_at_a_time(work: _Work) -> None:
    repairs = [_repair() for _ in range(6)]
    calls = [_translation("platform") for _ in range(6)]
    answers = await asyncio.gather(
        *(speech_heal.heal_agent_speech({"job_try": 1}, p) for p in repairs),
        *(call_translation.translate_call_job({"job_try": 1}, p) for p in calls),
    )
    assert work.most == 1
    assert answers.count("waiting_for_a_turn") == len(answers) - work.runs


async def test_one_without_the_turn_is_queued_again_for_later(work: _Work) -> None:
    repair, call = _repair(), _translation("platform")
    async with turns.background_turn() as ours:
        assert ours
        assert await speech_heal.heal_agent_speech({"job_try": 1}, repair) == "waiting_for_a_turn"
        assert (
            await call_translation.translate_call_job({"job_try": 1}, call) == "waiting_for_a_turn"
        )
    assert work.runs == 0
    for thing in (repair["agent_id"], call["call_id"]):
        ((_job_id, due),) = await _queued(thing)
        assert due >= time.time() + turns.LOOK_AGAIN_S - 5
    # Its turn comes, and the work is done.
    assert await speech_heal.heal_agent_speech({"job_try": 1}, repair) == "nothing_due"


async def test_a_translation_somebody_asked_for_does_not_wait(work: _Work) -> None:
    async with turns.background_turn():
        for payer in ("client", "pipeline"):
            payload = _translation(payer)
            await call_translation.translate_call_job({"job_try": 1}, payload)
            assert await _queued(payload["call_id"]) == []
    assert work.runs == 2


async def test_a_backfill_translation_already_claimed_goes_on_at_its_retry(work: _Work) -> None:
    """Queued afresh it would find its own claim and leave the call `pending`."""
    payload = _translation("platform")
    async with turns.background_turn():
        await call_translation.translate_call_job({"job_try": 2}, payload)
    assert work.runs == 1


async def test_one_that_waited_long_enough_is_left_to_the_next_sweep(work: _Work) -> None:
    since = datetime.now(UTC) - turns.WAIT_AT_MOST
    waited = {turns.WAITING_SINCE: since.timestamp() - 1}
    repair = {**_repair(), **waited}
    async with turns.background_turn():
        assert await speech_heal.heal_agent_speech({"job_try": 1}, repair) == "skipped:next_hour"
    assert work.runs == 0
    assert await _queued(repair["agent_id"]) == []


async def test_the_turn_outlives_the_longest_job_and_frees_itself() -> None:
    assert turns.TURN_S > WORKER_JOB_TIMEOUT_S
    async with turns.background_turn() as ours:
        assert ours
        assert 0 < await (await get_queue()).ttl(turns.TURN_KEY) <= turns.TURN_S
    async with turns.background_turn() as ours:
        assert ours


def test_neither_job_is_on_the_queue_an_upload_waits_on() -> None:
    assert not {speech_heal.AGENT_JOB, call_translation.JOB_NAME} & BULK_JOBS
