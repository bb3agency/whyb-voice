"""Ends Pip background jobs, teach-box teachings, spoken pieces of the first run's brief, a
campaign's lists still being read (with their files), knowledge readings ("Read it again",
`kb_uploads.read_state = 'reading'`) and websites being read (`kb_sites.state`) that a worker
abandoned mid-run.

Both workers claim a row by moving it out of `queued` (`copilot/jobs.claim_job`,
`kb_teach.run_kb_teaching`). A redeploy cancels the attempt and arq retries it, and the
retry takes its own row back. A run that overruns `WorkerSettings.job_timeout` is
different: arq finishes it with `TimeoutError` and never retries it, so the row would stay
`running` (a job, holding one of the person's `MAX_ACTIVE_JOBS_PER_USER` slots) or
`reading`/`sorting` (a teaching the teach box shows as in progress) for ever.

FAILED, NOT RE-QUEUED. Both job types run well inside `job_timeout` by design
(`copilot/service.job_limits` stops a job first), so a row this finds is one whose run
hung on a provider or the database. Re-queuing it buys the same hang again, at the
client's AI cost, with nobody watching. A failed row says what happened and the person
starts it again with one request, which is also what they would do after any other
failure.

A JOB OR TEACHING STILL `queued` LONG AFTER IT WAS ASKED FOR is ended the same way: its worker
died before claiming the row, or its message was given up on, and a queued job holds one of
the person's slots too. If its message does arrive later, the claim finds the row ended and
does nothing.

WHERE THE TENANTS COME FROM. Both tables are FORCE-RLS'd with no untenanted read, and a
walk over every organization costs a session per account every tick to find, almost
always, nothing. Every job and teaching is queued through the outbox with its tenant id in
the payload (`copilot/jobs.create_job`, `teach/teaching.start_teaching`), so the outbox
rows of the last `TENANT_LOOKBACK` name every account that could hold a stuck row: a run
starts minutes after its message and a stuck row is found on the next tick.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.campaigns.lists import GIVEN_UP_DETAIL
from apps.api.campaigns.lists import READ_JOB as READ_LIST_JOB
from apps.api.copilot.identity import ASSISTANT_NAME
from apps.api.copilot.jobs import COPILOT_JOB
from apps.api.core.logging import get_logger
from apps.api.db.result import rowcount_of
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.first_run.service import HEAR_JOB
from apps.api.kb.reading import READ_KB_UPLOAD_JOB
from apps.api.kb.sites import READ_KB_SITE_JOB
from apps.api.kb.uploads import drop_stored_files
from apps.api.teach.teaching import TEACH_JOB, drop_voice_note
from apps.workers.kb_read import SETTLE_STALE_READS_SQL
from apps.workers.kb_site import SETTLE_STALE_SITES_SQL, SETTLE_WORDS

log = get_logger(__name__)

#: The ARQ name, spelled in this file for `scripts/check_job_wiring.py`.
JOB_NAME: Final = "end_interrupted_work"

#: Minutes past the hour the sweep runs.
SWEEP_MINUTES: Final = frozenset({19, 49})

#: How long a row may sit in flight before it is called interrupted. Three times
#: `WorkerSettings.job_timeout` (300 s): no live run can still hold it, and a retry after a
#: redeploy has long since taken it back.
STALE_AFTER: Final = timedelta(minutes=15)

#: How long a row may wait to be claimed. A message normally runs within seconds; this is
#: longer than any backlog after an outage of the queue, whose work still runs late.
UNCLAIMED_AFTER: Final = timedelta(hours=6)

#: How far back the outbox is read for tenants. Far longer than the gap between a message
#: and its run, and far shorter than the outbox's 90-day prune floor.
TENANT_LOOKBACK: Final = timedelta(days=2)

#: The most accounts one tick visits; the rest are visited on the next tick.
MAX_TENANTS_PER_TICK: Final = 200

#: `copilot_jobs.error_code` and `kb_teachings.error_code` for a row ended here.
INTERRUPTED_JOB_CODE: Final = "copilot_job_interrupted"
INTERRUPTED_TEACHING_CODE: Final = "interrupted"

#: What the person reads on the job card.
INTERRUPTED_JOB_RESULT: Final = (
    "This task stopped before it finished and will not continue. "
    f"Ask {ASSISTANT_NAME} again to start it fresh."
)

#: `ORDER BY random()` so that past the ceiling no account is skipped on every tick.
_TENANTS_SQL: Final = """
SELECT tenant_id FROM (
  SELECT DISTINCT (payload->>'tenant_id')::uuid AS tenant_id
  FROM outbox_messages
  WHERE job = ANY(:jobs) AND created_at > :since
) recent
ORDER BY random()
LIMIT :limit
"""

_END_JOBS_SQL: Final = """
UPDATE copilot_jobs SET status = 'failed', result = :result, error_code = :code,
       finished_at = now(), updated_at = now()
WHERE (status = 'running' AND updated_at < :cutoff)
   OR (status = 'queued' AND updated_at < :unclaimed)
"""

_END_TEACHINGS_SQL: Final = """
UPDATE kb_teachings SET status = 'failed', error_code = :code, completed_at = now(),
       updated_at = now()
WHERE (status IN ('reading', 'sorting') AND updated_at < :cutoff)
   OR (status = 'queued' AND updated_at < :unclaimed)
RETURNING id, object_key
"""

#: A spoken piece of the brief nobody will hear any more, and one whose sound the store refused to
#: delete when it was heard (its row goes on naming it). The key is cleared as the deletion is
#: queued, so the next tick does not ask again.
_END_RECORDINGS_SQL: Final = """
UPDATE first_run_recordings r SET
       status = CASE WHEN old.status IN ('queued', 'hearing') THEN 'failed' ELSE old.status END,
       error_code = CASE WHEN old.status IN ('queued', 'hearing') THEN 'crashed'
                         ELSE old.error_code END,
       object_key = NULL, updated_at = now()
FROM first_run_recordings old
WHERE old.id = r.id
  AND ((r.status = 'queued' AND r.updated_at < :unclaimed)
       OR (r.status = 'hearing' AND r.updated_at < :cutoff)
       OR (r.status IN ('heard', 'failed') AND r.object_key IS NOT NULL
           AND r.updated_at < :cutoff))
RETURNING r.id, old.object_key IS NOT NULL, old.status IN ('queued', 'hearing')
"""


#: A list whose job was lost. Its owner reads so already (`lists.READING_GIVEN_UP`); what is left
#: is the file, somebody's whole customer list, which only the job that is gone would delete.
_END_LISTS_SQL: Final = """
UPDATE contact_lists SET state = 'failed', detail = :detail, updated_at = now()
WHERE state = 'reading' AND updated_at < :unclaimed
RETURNING id
"""


async def tenants_with_recent_work(now: datetime) -> list[UUID]:
    """Accounts that queued such work inside `TENANT_LOOKBACK`.

    A function so a test can drive the tick over a known list: the lane database holds
    other suites' tenants, and the per-tick ceiling could skip the one under test.
    """
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(_TENANTS_SQL),
                {
                    "jobs": [
                        COPILOT_JOB,
                        TEACH_JOB,
                        READ_KB_UPLOAD_JOB,
                        READ_KB_SITE_JOB,
                        HEAR_JOB,
                        READ_LIST_JOB,
                    ],
                    "since": now - TENANT_LOOKBACK,
                    "limit": MAX_TENANTS_PER_TICK,
                },
            )
        ).all()
    return [UUID(str(row[0])) for row in rows if row[0] is not None]


async def end_interrupted_work(ctx: dict[str, Any]) -> str:
    """Fail what was left in flight past `STALE_AFTER`. Returns counts."""
    del ctx
    now = datetime.now(UTC)
    cutoff = now - STALE_AFTER
    unclaimed = now - UNCLAIMED_AFTER
    tenants = await tenants_with_recent_work(now)
    jobs_ended = teachings_ended = readings_ended = recordings_ended = lists_ended = failed = 0
    for tenant_id in tenants:
        # One account's lock timeout must not leave every account after it stuck; the
        # failed account is tried again on the next tick.
        try:
            async with tenant_session(tenant_id) as session:
                jobs_ended += rowcount_of(
                    await session.execute(
                        text(_END_JOBS_SQL),
                        {
                            "result": INTERRUPTED_JOB_RESULT,
                            "code": INTERRUPTED_JOB_CODE,
                            "cutoff": cutoff,
                            "unclaimed": unclaimed,
                        },
                    )
                )
                ended = (
                    await session.execute(
                        text(_END_TEACHINGS_SQL),
                        {
                            "code": INTERRUPTED_TEACHING_CODE,
                            "cutoff": cutoff,
                            "unclaimed": unclaimed,
                        },
                    )
                ).all()
                teachings_ended += len(ended)
                for teaching_id, object_key in ended:
                    if object_key is not None:
                        await drop_voice_note(session, tenant_id=tenant_id, teaching_id=teaching_id)
                recordings = (
                    await session.execute(
                        text(_END_RECORDINGS_SQL), {"cutoff": cutoff, "unclaimed": unclaimed}
                    )
                ).all()
                for recording_id, has_sound, unfinished in recordings:
                    recordings_ended += bool(unfinished)
                    if has_sound:
                        await drop_stored_files(
                            session, tenant_id=tenant_id, upload_id=recording_id
                        )
                unread_lists = (
                    await session.scalars(
                        text(_END_LISTS_SQL), {"detail": GIVEN_UP_DETAIL, "unclaimed": unclaimed}
                    )
                ).all()
                lists_ended += len(unread_lists)
                for list_id in unread_lists:
                    await drop_stored_files(session, tenant_id=tenant_id, upload_id=list_id)
                readings_ended += rowcount_of(
                    await session.execute(text(SETTLE_STALE_READS_SQL), {"cutoff": cutoff})
                )
                readings_ended += rowcount_of(
                    await session.execute(
                        text(SETTLE_STALE_SITES_SQL), {"cutoff": cutoff, **SETTLE_WORDS}
                    )
                )
        except Exception as failure:
            failed += 1
            log.warning(
                "copilot_work_interrupted_sweep_failed",
                extra={"tenant_id": str(tenant_id), "error": type(failure).__name__},
            )
    if jobs_ended or teachings_ended or readings_ended or recordings_ended or lists_ended:
        # An operator signal, not a page: each row is one person's request that a hung
        # provider or database call swallowed, and the person has been told on the row.
        log.warning(
            "copilot_work_interrupted",
            extra={
                "jobs": jobs_ended,
                "teachings": teachings_ended,
                "readings": readings_ended,
                "recordings": recordings_ended,
                "lists": lists_ended,
            },
        )
    return (
        f"tenants={len(tenants)} jobs={jobs_ended} teachings={teachings_ended} "
        f"failed={failed} readings={readings_ended} recordings={recordings_ended} "
        f"lists={lists_ended}"
    )


__all__ = [
    "INTERRUPTED_JOB_CODE",
    "INTERRUPTED_JOB_RESULT",
    "INTERRUPTED_TEACHING_CODE",
    "JOB_NAME",
    "STALE_AFTER",
    "SWEEP_MINUTES",
    "UNCLAIMED_AFTER",
    "end_interrupted_work",
]
