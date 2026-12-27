"""What travels through Redis to the workers is values, never something to import or call."""

from __future__ import annotations

import os
import pickle
import uuid
from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from enum import StrEnum
from pathlib import Path
from typing import Any

import pytest
from apps.api.core import queue
from apps.api.core.queue import read_message, write_message
from apps.workers.settings import BulkWorkerSettings, WorkerSettings
from arq.constants import job_key_prefix, result_key_prefix
from arq.jobs import SerializationError
from arq.worker import Worker, func, get_kwargs

_PLAIN: dict[str, Any] = {
    "ids": (uuid.uuid4(), "a", None, True),
    "money": Decimal("12.50"),
    "when": [datetime(2026, 12, 27, 9, tzinfo=UTC), date(2026, 12, 27), timedelta(seconds=5)],
    "bytes": b"\x00",
}


class _Runs:
    """A pickle that makes a file when it is read."""

    def __init__(self, path: Path) -> None:
        self.path = path

    def __reduce__(self) -> tuple[Any, ...]:
        return os.mkdir, (str(self.path),)


class _Named(StrEnum):
    one = "one"


def test_plain_values_arrive_as_they_were_sent() -> None:
    assert read_message(write_message(_PLAIN)) == _PLAIN
    # What a release before this one queued, and what one rolled back to will read.
    assert read_message(pickle.dumps(_PLAIN)) == _PLAIN
    assert pickle.loads(write_message(_PLAIN)) == _PLAIN


def test_a_message_that_would_run_something_is_refused_and_runs_nothing(tmp_path: Path) -> None:
    made = tmp_path / "made"
    with pytest.raises(pickle.UnpicklingError):
        read_message(pickle.dumps({"f": "job", "a": (_Runs(made),)}))
    assert not made.exists()


@pytest.mark.parametrize("settings", [WorkerSettings, BulkWorkerSettings])
def test_both_workers_read_and_write_plain_values(settings: type) -> None:
    taken = get_kwargs(settings)  # type: ignore[arg-type]
    assert taken["job_deserializer"] is read_message
    assert taken["job_serializer"] is write_message


@pytest.fixture
async def on_a_queue_of_its_own(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[str]:
    name = f"arq:test:{uuid.uuid4().hex}"
    monkeypatch.setattr(queue, "queue_for", lambda _job: name)
    await queue.close_queue()
    yield name
    pool = await queue.get_queue()
    await pool.delete(name)
    await queue.close_queue()


async def _run(name: str, job: Any) -> None:
    worker = Worker(
        functions=[func(job, name="job", max_tries=1)],
        queue_name=name,
        redis_settings=queue.redis_settings(),
        job_serializer=write_message,
        job_deserializer=read_message,
        burst=True,
        poll_delay=0.01,
        handle_signals=False,
    )
    try:
        await worker.main()
    finally:
        await worker.close()


async def test_a_planted_job_runs_nothing_and_the_next_one_runs(
    on_a_queue_of_its_own: str, tmp_path: Path
) -> None:
    made, ran = tmp_path / "made", []

    async def job(_ctx: dict[str, Any], payload: dict[str, Any]) -> None:
        ran.append(payload)

    pool = await queue.get_queue()
    planted, honest = uuid.uuid4().hex, uuid.uuid4().hex
    body = {"t": None, "f": "job", "a": (_Runs(made),), "k": {}, "et": 1}
    await pool.set(job_key_prefix + planted, pickle.dumps(body), ex=60)
    await pool.zadd(on_a_queue_of_its_own, {planted: 1})
    assert await queue.enqueue("job", {"n": 1}, job_id=honest) == honest

    await _run(on_a_queue_of_its_own, job)
    assert not made.exists()
    assert ran == [{"n": 1}]


async def test_a_job_that_failed_is_known_to_have_failed(on_a_queue_of_its_own: str) -> None:
    """Its exception is no plain value; that it failed is what `enqueue`'s callers ask."""

    async def job(_ctx: dict[str, Any]) -> None:
        raise RuntimeError("9876543210 could not be reached")

    job_id = uuid.uuid4().hex
    assert await queue.enqueue("job", job_id=job_id) == job_id
    await _run(on_a_queue_of_its_own, job)

    assert await queue.earlier_run_failed("job", job_id)
    kept = await (await queue.get_queue()).get(result_key_prefix + job_id)
    assert kept is not None and b"9876543210" not in kept


async def test_a_value_the_worker_would_refuse_is_refused_where_it_is_queued(
    on_a_queue_of_its_own: str,
) -> None:
    with pytest.raises(SerializationError):
        await queue.enqueue("job", {"kind": _Named.one})
