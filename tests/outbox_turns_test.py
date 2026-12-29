"""One client's bulk change does not make everybody else's messages wait behind it."""

from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from uuid import UUID

import pytest
from apps.api.db.base import uuid7
from apps.api.db.session import untenanted_session
from apps.api.ops.outbox_view import STALLED_AFTER, read_outbox_backlog
from apps.api.reliability import service as rel
from sqlalchemy import text

RUN = uuid.uuid4().hex[:12]
CRM, CODE = f"turns_crm_{RUN}", f"turns_code_{RUN}"
JOBS = [CRM, CODE]
BUSY, OTHER = str(uuid.uuid4()), str(uuid.uuid4())


@pytest.fixture(autouse=True)
async def _own_rows() -> AsyncIterator[None]:
    yield
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM outbox_messages WHERE job = ANY(CAST(:jobs AS text[]))"),
            {"jobs": JOBS},
        )


async def _queue(job: str, client: str | None, *, count: int, ago_s: int) -> list[UUID]:
    ids = [uuid7() for _ in range(count)]
    payload = {} if client is None else {"tenant_id": client}
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO outbox_messages (id, job, payload, status, created_at) "
                "SELECT id, :job, CAST(:payload AS jsonb), 'pending', "
                "now() - make_interval(secs => :ago) + n * interval '1 millisecond' "
                "FROM unnest(CAST(:ids AS uuid[])) WITH ORDINALITY AS t(id, n)"
            ),
            {"ids": ids, "job": job, "payload": json.dumps(payload), "ago": ago_s},
        )
    return ids


async def _tick() -> list[UUID]:
    """One dispatch: what it claims is published, as `dispatch_outbox` does it."""
    async with untenanted_session() as session:
        claimed = [m.id for m in await rel.claim_outbox_batch(session, jobs=JOBS)]
        for message_id in claimed:
            await rel.mark_outbox_published(session, message_id=message_id, job_id="x")
    return claimed


async def _run(ids: list[UUID], job: str) -> None:
    async with untenanted_session() as session:
        for message_id in ids:
            await rel.mark_outbox_consumed(session, message_id=message_id, job=job)


async def test_a_code_and_another_clients_lead_go_in_the_first_round() -> None:
    bulk = await _queue(CRM, BUSY, count=500, ago_s=60)
    lead = await _queue(CRM, OTHER, count=1, ago_s=1)
    code = await _queue(CODE, None, count=1, ago_s=1)
    first = await _tick()
    assert set(lead + code) <= set(first)
    # Its own go in their order.
    assert {m for m in first if m in set(bulk)} == set(bulk[: rel.OUTBOX_CLIENT_SHARE])


async def test_one_client_never_has_more_than_its_share_with_the_worker() -> None:
    bulk = await _queue(CRM, BUSY, count=60, ago_s=60)
    share = rel.OUTBOX_CLIENT_SHARE
    assert len(await _tick()) == share
    assert await _tick() == [], "its first ones are still with the worker"
    await _run(bulk[:5], CRM)
    assert set(await _tick()) == set(bulk[share : share + 5])


async def test_one_clients_many_documents_do_not_fill_the_slow_queue(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The slow worker runs one job at a time, so whatever one client has with it is what everybody
    else's document waits behind."""
    monkeypatch.setattr(rel, "BULK_JOBS", frozenset({CRM}))
    files = await _queue(CRM, BUSY, count=30, ago_s=60)
    share = rel.OUTBOX_CLIENT_SLOW_SHARE
    assert share * 75 < rel.OUTBOX_WITH_WORKER.total_seconds(), "counted until they are read"
    assert set(await _tick()) == set(files[:share])
    theirs = await _queue(CRM, OTHER, count=1, ago_s=1)
    assert await _tick() == theirs
    await _run(files[:1], CRM)
    assert await _tick() == files[share : share + 1]


async def test_one_clients_photographed_lists_leave_the_everyday_worker_free(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.campaigns.lists import READ_JOB
    from apps.api.core.queue import DEFAULT_QUEUE, queue_for

    assert queue_for(READ_JOB) == DEFAULT_QUEUE, "its owner is waiting on the screen"
    assert READ_JOB in rel._SLOW_AT_TIMES
    monkeypatch.setattr(rel, "_SLOW_AT_TIMES", frozenset({CRM}))
    lists = await _queue(CRM, BUSY, count=30, ago_s=60)
    assert set(await _tick()) == set(lists[: rel.OUTBOX_CLIENT_SLOW_SHARE])


async def test_runs_that_failed_for_good_do_not_hold_the_client_back_for_long() -> None:
    bulk = await _queue(CRM, BUSY, count=40, ago_s=60)
    await _tick()
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE outbox_messages SET consume_by = consume_by - :past WHERE job = :job"),
            {"past": rel.OUTBOX_WITH_WORKER, "job": CRM},
        )
    assert set(await _tick()) == set(bulk[rel.OUTBOX_CLIENT_SHARE :])


async def test_messages_that_name_no_client_are_not_held_to_a_share() -> None:
    await _queue(CODE, None, count=45, ago_s=60)
    assert len(await _tick()) == 45


async def _stalled() -> tuple[int, int]:
    async with untenanted_session() as session:
        backlog = await read_outbox_backlog(session)
    return backlog.stalled, backlog.stuck


async def test_a_message_waiting_for_its_clients_turn_is_not_called_stuck() -> None:
    """A thousand posts to a CRM that takes ten seconds each go out for over half an hour; the
    console said the worker may be stopped."""
    before = await _stalled()
    ago = int(STALLED_AFTER.total_seconds()) + 60
    await _queue(CRM, BUSY, count=30, ago_s=ago)
    await _tick()
    assert await _stalled() == before, "its first ones are with the worker, so it is moving"
    # Another client's waits with nothing of its own at work: that queue is not moving.
    await _queue(CRM, OTHER, count=2, ago_s=ago)
    stalled, stuck = await _stalled()
    assert (stalled - before[0], stuck - before[1]) == (2, 2)
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE outbox_messages SET consume_by = consume_by - :past WHERE job = :job"),
            {"past": rel.OUTBOX_WITH_WORKER, "job": CRM},
        )
    assert (await _stalled())[0] - before[0] == 12, "the worker stopped: all of them are stuck"
