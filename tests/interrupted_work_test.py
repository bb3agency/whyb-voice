"""A Pip job or teaching that a `job_timeout` overrun left in flight is ended as failed.

arq does not retry a run it timed out, so without the sweep the row stays `running` /
`sorting` for ever. The sweep must end only rows past `STALE_AFTER`, leave a live run
alone, and find the account from the outbox.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.copilot import jobs
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.first_run import service as first_run
from apps.api.teach import teaching
from apps.workers import interrupted_work
from apps.workers.settings import CRON_JOBS
from sqlalchemy import text
from tests.api_security_test import _make_tenant


def _user_of(token: str) -> UUID:
    return UUID(token.rsplit(":", 1)[1])


async def _running_job(tenant_id: UUID, user_id: UUID, *, age: timedelta) -> UUID:
    async with tenant_session(tenant_id) as session:
        job = await jobs.create_job(
            session, tenant_id=tenant_id, user_id=user_id, goal="tidy", screen_route="/c/x"
        )
        await jobs.claim_job(session, job_id=job.id)
        await session.execute(
            text("UPDATE copilot_jobs SET updated_at = :at WHERE id = :id"),
            {"at": datetime.now(UTC) - age, "id": job.id},
        )
    return job.id


async def _sorting_teaching(tenant_id: UUID, *, age: timedelta) -> UUID:
    async with tenant_session(tenant_id) as session:
        started = await teaching.start_teaching(
            session, tenant_id=tenant_id, input_kind="text", words="Open 9 to 9", requested_by=None
        )
        await session.execute(
            text("UPDATE kb_teachings SET status = 'sorting', updated_at = :at WHERE id = :id"),
            {"at": datetime.now(UTC) - age, "id": started.id},
        )
    return started.id


async def _row(tenant_id: UUID, table: str, row_id: UUID) -> tuple[Any, ...]:
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(f"SELECT status, error_code FROM {table} WHERE id = :id"), {"id": row_id}
            )
        ).one()
    return tuple(row)


async def test_the_outbox_names_the_account_that_queued_the_work() -> None:
    tenant_id, _slug, token = await _make_tenant()
    await _running_job(tenant_id, _user_of(token), age=timedelta(0))
    assert tenant_id in await interrupted_work.tenants_with_recent_work(datetime.now(UTC))


async def test_stale_work_is_ended_and_a_live_run_is_left_alone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _slug, token = await _make_tenant()
    user_id = _user_of(token)
    stale_job = await _running_job(tenant_id, user_id, age=timedelta(hours=1))
    live_job = await _running_job(tenant_id, user_id, age=timedelta(minutes=1))
    stale_teaching = await _sorting_teaching(tenant_id, age=timedelta(hours=1))
    live_teaching = await _sorting_teaching(tenant_id, age=timedelta(minutes=1))

    async def _only(_now: datetime) -> list[UUID]:
        return [tenant_id]

    monkeypatch.setattr(interrupted_work, "tenants_with_recent_work", _only)
    outcome = await interrupted_work.end_interrupted_work({})
    assert "jobs=1 teachings=1 failed=0" in outcome

    assert await _row(tenant_id, "copilot_jobs", stale_job) == (
        "failed",
        interrupted_work.INTERRUPTED_JOB_CODE,
    )
    assert (await _row(tenant_id, "copilot_jobs", live_job))[0] == "running"
    assert await _row(tenant_id, "kb_teachings", stale_teaching) == (
        "failed",
        interrupted_work.INTERRUPTED_TEACHING_CODE,
    )
    assert (await _row(tenant_id, "kb_teachings", live_teaching))[0] == "sorting"
    async with tenant_session(tenant_id) as session:
        ended = await jobs.read_job(session, job_id=stale_job, user_id=user_id)
    assert ended is not None and ended.result == interrupted_work.INTERRUPTED_JOB_RESULT

    # The freed slot is usable again: one live job plus one new one is the limit.
    async with tenant_session(tenant_id) as session:
        await jobs.create_job(
            session, tenant_id=tenant_id, user_id=user_id, goal="again", screen_route="/c/x"
        )


async def test_work_no_worker_ever_claimed_is_ended_and_what_waits_its_turn_is_not(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Two abandoned tasks held both of the person's places until they cancelled them."""
    tenant_id, _slug, token = await _make_tenant()
    user_id = _user_of(token)
    old, recent = timedelta(hours=7), timedelta(hours=2)
    ids: dict[tuple[str, timedelta], UUID] = {}
    async with tenant_session(tenant_id) as session:
        for age in (old, recent):
            job = await jobs.create_job(
                session, tenant_id=tenant_id, user_id=user_id, goal="tidy", screen_route="/c/x"
            )
            taught = await teaching.start_teaching(
                session, tenant_id=tenant_id, input_kind="text", words="Open 9", requested_by=None
            )
            for table, row_id in (("copilot_jobs", job.id), ("kb_teachings", taught.id)):
                ids[table, age] = row_id
                await session.execute(
                    text(f"UPDATE {table} SET updated_at = :at WHERE id = :id"),
                    {"at": datetime.now(UTC) - age, "id": row_id},
                )

    async def _only(_now: datetime) -> list[UUID]:
        return [tenant_id]

    monkeypatch.setattr(interrupted_work, "tenants_with_recent_work", _only)
    await interrupted_work.end_interrupted_work({})
    for table in ("copilot_jobs", "kb_teachings"):
        assert (await _row(tenant_id, table, ids[table, old]))[0] == "failed", table
        assert (await _row(tenant_id, table, ids[table, recent]))[0] == "queued", table
    async with tenant_session(tenant_id) as session:
        late = await jobs.claim_job(session, job_id=ids["copilot_jobs", old])
    assert late is None, "its message arriving after all starts nothing"


def test_the_sweep_is_registered_and_outlives_the_job_timeout() -> None:
    from apps.workers.settings import WorkerSettings

    assert f"cron:{interrupted_work.JOB_NAME}" in {job.name for job in CRON_JOBS}
    assert interrupted_work.STALE_AFTER.total_seconds() > WorkerSettings.job_timeout


async def test_an_abandoned_voice_note_takes_its_sound_with_it() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        started = await teaching.start_teaching(
            session,
            tenant_id=tenant_id,
            input_kind="voice",
            words=None,
            object_key="kb-uploads/x/y/teach.webm",
            requested_by=None,
        )
        await session.execute(
            text("UPDATE kb_teachings SET status = 'reading', updated_at = :at WHERE id = :id"),
            {"at": datetime.now(UTC) - timedelta(hours=1), "id": started.id},
        )

    await interrupted_work.end_interrupted_work({})

    async with tenant_session(tenant_id) as session:
        queued = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = 'delete_kb_upload_objects' "
                "AND payload->>'upload_id' = :u"
            ),
            {"u": str(started.id)},
        )
    assert queued == 1


async def _recording(tenant_id: UUID, *, status: str, age: timedelta) -> UUID:
    """One spoken piece of the first run's brief, `age` after its row last moved."""
    recording_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await first_run.start_recording(
            session,
            tenant_id=tenant_id,
            recording_id=recording_id,
            language="te-IN",
            object_key=f"kb-uploads/{tenant_id}/{recording_id}/brief.webm",
            content_type="audio/webm",
        )
        await session.execute(
            text("UPDATE first_run_recordings SET status = :s, updated_at = :at WHERE id = :id"),
            {"s": status, "at": datetime.now(UTC) - age, "id": recording_id},
        )
    return recording_id


async def _sound_dropped(tenant_id: UUID, recording_id: UUID) -> tuple[int, bool]:
    """How many times its files were queued to be deleted, and whether its row names them."""
    async with tenant_session(tenant_id) as session:
        queued = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = 'delete_kb_upload_objects' "
                "AND payload->>'upload_id' = :u"
            ),
            {"u": str(recording_id)},
        )
        named = await session.scalar(
            text("SELECT object_key IS NOT NULL FROM first_run_recordings WHERE id = :id"),
            {"id": recording_id},
        )
    return int(queued or 0), bool(named)


async def test_a_spoken_brief_nobody_will_hear_is_ended_and_its_sound_deleted() -> None:
    """The owner's voice stayed until the account was erased: only a run that ended by itself
    deleted it."""
    tenant_id, _slug, _token = await _make_tenant()
    crashed = await _recording(tenant_id, status="hearing", age=timedelta(hours=1))
    unheard = await _recording(tenant_id, status="queued", age=timedelta(hours=7))
    assert tenant_id in await interrupted_work.tenants_with_recent_work(datetime.now(UTC))

    for _ in range(2):
        await interrupted_work.end_interrupted_work({})

    for recording_id in (crashed, unheard):
        assert await _row(tenant_id, "first_run_recordings", recording_id) == ("failed", "crashed")
        assert await _sound_dropped(tenant_id, recording_id) == (1, False)


async def test_a_sound_the_store_would_not_delete_is_asked_for_again() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    heard = await _recording(tenant_id, status="heard", age=timedelta(hours=1))
    waiting = await _recording(tenant_id, status="queued", age=timedelta(hours=1))
    being_heard = await _recording(tenant_id, status="hearing", age=timedelta(minutes=1))

    await interrupted_work.end_interrupted_work({})

    assert (await _row(tenant_id, "first_run_recordings", heard))[0] == "heard"
    assert await _sound_dropped(tenant_id, heard) == (1, False)
    for recording_id, status in ((waiting, "queued"), (being_heard, "hearing")):
        assert (await _row(tenant_id, "first_run_recordings", recording_id))[0] == status
        assert await _sound_dropped(tenant_id, recording_id) == (0, True)


async def test_a_list_whose_job_was_lost_is_ended_and_its_file_deleted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: the file a client gave a campaign, with everybody's number in it, is kept after
    the job that reads and deletes it was lost."""
    from apps.api.campaigns import lists
    from apps.api.kb.uploads import DELETE_KB_UPLOAD_OBJECTS_JOB
    from tests.campaign_controls_test import _account, _campaign

    account = await _account()
    campaign = await _campaign(account)
    async with tenant_session(account.tenant_id) as session:
        lost, waiting = [
            await lists.begin(
                session,
                tenant_id=account.tenant_id,
                campaign_id=campaign,
                name="people.xlsx",
                source="file",
            )
            for _ in range(2)
        ]
        await session.execute(
            text("UPDATE contact_lists SET updated_at = :at WHERE id = :id"),
            {"at": datetime.now(UTC) - timedelta(hours=7), "id": lost},
        )
        await lists.queue_reading(
            session, tenant_id=account.tenant_id, list_id=lost, files=[("key", "xlsx")]
        )
    assert account.tenant_id in await interrupted_work.tenants_with_recent_work(datetime.now(UTC))

    async def _only(_now: datetime) -> list[UUID]:
        return [account.tenant_id]

    monkeypatch.setattr(interrupted_work, "tenants_with_recent_work", _only)
    assert "lists=1" in await interrupted_work.end_interrupted_work({})
    async with tenant_session(account.tenant_id) as session:
        states = dict((await session.execute(text("SELECT id, state FROM contact_lists"))).all())
        dropped = (
            await session.scalars(
                text(
                    "SELECT payload->>'upload_id' FROM outbox_messages WHERE job = :job "
                    "AND payload->>'tenant_id' = :tid"
                ),
                {"job": DELETE_KB_UPLOAD_OBJECTS_JOB, "tid": str(account.tenant_id)},
            )
        ).all()
    assert states == {lost: "failed", waiting: "reading"}
    assert dropped == [str(lost)]
