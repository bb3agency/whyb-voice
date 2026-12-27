"""The outbox is read when something is put in it, not only on the next ten-second tick.

A side effect is written as a row in the caller's transaction and published by
`workers/dispatcher.dispatch_outbox`, so it left up to ten seconds after the commit, five on
average, and a job that queues a job paid that again: a sign-in code, a hot lead's message, a
script the AI was asked to write. Here the commit itself queues one run of that same function.

THE TICK STAYS, AND IT IS WHAT IS RELIED ON. A wake is a hint: Redis may be down, the process may
die between the commit and the enqueue, and a wake that finds the last one still queued or running
is refused. Whatever it misses, the tick publishes, as it always did.

One id for every wake, so a burst of commits queues one run and not one each. The runs are safe
beside the tick's: each claims its rows with a lease (`service.claim_outbox_batch`).

INSTALLED BY THE API AND THE WORKERS, as `live/capture` is and for its reason: voice-runtime writes
on a 500 ms path and must not gain a Redis round trip there (hard rule 3).
"""

from __future__ import annotations

import asyncio
from typing import Any, Final

from sqlalchemy import event
from sqlalchemy.orm import Session, SessionTransaction

from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue

log = get_logger(__name__)

#: `workers/dispatcher.dispatch_outbox`, as `workers/settings.FUNCTIONS` registers it.
DISPATCH_JOB: Final = "dispatch_outbox"
WAKE_JOB_ID: Final = "outbox:wake"
_WRITTEN: Final = "whyb_outbox_written"

_in_flight: set[asyncio.Task[None]] = set()


def note_written(info: dict[Any, Any]) -> None:
    """This transaction (`session.info`) holds a new message."""
    info[_WRITTEN] = True


async def _wake() -> None:
    try:
        await enqueue(DISPATCH_JOB, job_id=WAKE_JOB_ID)
    except Exception as exc:
        log.info("outbox_wake_missed", extra={"error": type(exc).__name__})


def _after_commit(session: Session) -> None:
    if not session.info.pop(_WRITTEN, False):
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    task = loop.create_task(_wake())
    _in_flight.add(task)
    task.add_done_callback(_in_flight.discard)


def _after_soft_rollback(session: Session, previous: SessionTransaction) -> None:
    if previous.parent is None:
        session.info.pop(_WRITTEN, None)


def install_outbox_wake() -> None:
    """Attach the wake to this process's sessions. Idempotent."""
    if not event.contains(Session, "after_commit", _after_commit):
        event.listen(Session, "after_commit", _after_commit)
        event.listen(Session, "after_soft_rollback", _after_soft_rollback)


def remove_outbox_wake() -> None:
    """At shutdown, before the queue closes: what the last commits wrote is the tick's."""
    if event.contains(Session, "after_commit", _after_commit):
        event.remove(Session, "after_commit", _after_commit)
        event.remove(Session, "after_soft_rollback", _after_soft_rollback)


__all__ = [
    "DISPATCH_JOB",
    "WAKE_JOB_ID",
    "install_outbox_wake",
    "note_written",
    "remove_outbox_wake",
]
