"""Alarm on a job that ends by raising without having reported anything.

arq 0.28 retries a job only for `Retry`, `RetryJob` or `CancelledError`; any other
exception sets `finish=True` and the job leaves the queue after that one attempt
(`arq/worker.py`, `run_job`). Its only trace was arq's own "job failed" warning, which
`settings._ArqTerminalFailureAlerter` turns into an alarm for `TimeoutError` alone,
because most jobs that fail on purpose call `alert()` first and a second alarm from the
handler would page twice for one failure.

That left the jobs that raise WITHOUT alerting — a database error mid-run, a refusal
type nobody wrapped (`kb_read.RedeliveryIncompleteError`) — finished, unreported and
indistinguishable from success on every screen. This wrapper closes it from the job
side, where the difference is knowable: it runs the job inside `alerting.alert_scope`
and, when the job raises anything arq will not retry and no `alert()` fired inside it,
raises one `job_failed_unreported` naming the job and the exception class. It re-raises,
so arq's own bookkeeping is unchanged.

One failure is tried again instead: the database or Redis could not be reached
(`_never_connected`). A database restarting takes seconds, as does a release that starts four
processes at once, and a job begun in them was thrown away with whatever it was to write, a note a
caller was told had been taken among it. A connection cut in the middle of a
statement or at a commit is not tried again here: what the job had already asked of somebody else
may have been done.

`TimeoutError` is left to the log handler (`job_killed_at_timeout`), which sees the
cancellation this wrapper cannot outlive.
"""

from __future__ import annotations

import functools
from collections.abc import Awaitable, Callable
from typing import Any, Final, cast
from uuid import UUID

from arq import Retry
from arq.worker import RetryJob
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from whyb_shared.backoff import ladder_delay_s

from apps.api.core.alerting import alert, alert_scope
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.redis import RedisNotAskedError
from apps.api.db.session import untenanted_session
from apps.api.reliability.service import mark_inbox_failed

log = get_logger(__name__)

#: Exceptions arq retries, or that another path already reports.
_NOT_TERMINAL_HERE: Final = (Retry, RetryJob, TimeoutError)

ALARM_CODE: Final = "job_failed_unreported"
#: Attribute set on a wrapped job, so registration can be checked from outside.
MARK: Final = "alerts_unreported_failure"

_BACK_S: Final = (20.0, 120.0)


def _never_connected(exc: BaseException) -> bool:
    """Redis was not asked, or a session was never opened: no free connection, or a server that
    refused one. SQLAlchemy names no statement for it, and marks a connection lost later as
    invalidated."""
    return isinstance(exc, PoolTimeoutError | RedisNotAskedError) or (
        isinstance(exc, OperationalError)
        and exc.statement is None
        and not exc.connection_invalidated
    )


def alert_unreported_failure[Job: Callable[..., Awaitable[Any]]](
    job: Job, *, tries: int = WORKER_MAX_TRIES
) -> Job:
    """Wrap an arq job so a terminal exception with no `alert()` behind it alarms once. `tries` is
    how many times arq runs it, so the last of them alarms too."""
    name = getattr(job, "__name__", "job")

    @functools.wraps(job)
    async def run(ctx: dict[str, Any], *args: Any, **kwargs: Any) -> Any:
        with alert_scope() as raised:
            try:
                return await job(ctx, *args, **kwargs)
            except _NOT_TERMINAL_HERE:
                raise
            except Exception as exc:
                if not raised and _never_connected(exc) and (attempt := job_try(ctx)) < tries:
                    log.warning(
                        "job_redis_away"
                        if isinstance(exc, RedisNotAskedError)
                        else "job_database_away",
                        extra={"job": name, "attempt": attempt},
                    )
                    raise Retry(defer=ladder_delay_s(_BACK_S, attempt)) from exc
                if not raised:
                    alert(
                        "WORKER_TERMINAL",
                        ALARM_CODE,
                        detail=(
                            f"{name} raised {type(exc).__name__} and arq does not retry it; "
                            "the job is finished without having reported why"
                        ),
                        # One episode per job: two different jobs failing are two
                        # conditions, and the registered job names are a closed set.
                        episode=name,
                    )
                raise

    # Carried up through `traced_job`'s `functools.wraps` (it copies `__dict__`), so the
    # registration test can read it off the outermost callable arq holds.
    setattr(run, MARK, True)
    return cast(Job, run)


async def note_inbox_failed(inbox_row_id: Any, exc: BaseException) -> None:
    """Mark the job's inbox row failed, so the event can be claimed again. Never raises: the
    database being down is the commonest reason the job failed at all, and an error from here
    would take the place of the `Retry` the job was about to ask for."""
    if not inbox_row_id:
        return
    try:
        async with untenanted_session() as session:
            await mark_inbox_failed(
                session, row_id=UUID(str(inbox_row_id)), error=type(exc).__name__
            )
    except Exception as unmarked:
        log.warning("inbox_row_unmarked", extra={"error": type(unmarked).__name__})


__all__ = ["ALARM_CODE", "MARK", "alert_unreported_failure", "note_inbox_failed"]
