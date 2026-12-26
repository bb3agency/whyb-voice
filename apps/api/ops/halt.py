"""The recall arm of the big red switch, shared by the button and the admin assistant.

`ops/routes.py::set_platform` and the admin assistant's `platform_halt_outbound` action
both throw the same switch, and both must pull back the dials the voice platform is
already holding (D-432). One function, so the two cannot come to disagree about whether a
halt recalls.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final

from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.core.redis import get_redis
from apps.api.db.base import uuid7

log = get_logger(__name__)

#: The worker job that pulls queued dials back after a halt (`apps/workers/dial_recall`).
DIAL_RECALL_JOB: Final = "recall_queued_dials"

#: The newest recall. A recall of many dials is a chain of runs, and only the newest goes on
#: (`is_newest`): the switch pressed twice must not have two chains asking for the same dials,
#: and the later one is kept because it also sees what was dialled since the first one looked.
#: Written once that recall is queued, never before: the older one may only stop for one that
#: will run. A recall's id is a uuid7, so the newer of two is the greater.
_NEWEST_KEY: Final = "whyb:dial-recall:newest"
_NEWEST_TTL_S: Final = 24 * 3600


async def queue_dial_recall() -> None:
    """Enqueue a recall of every dial the phone system holds. NEVER RAISES.

    ENQUEUED DIRECTLY RATHER THAN THROUGH THE OUTBOX: the halt itself is written on its own
    connection and has already committed by the time this runs, so there is no shared fate
    for the outbox to preserve, and its dispatch tick would be seconds of ringing bought for
    nothing. A failure is alarmed, never raised — the halt has landed and is what matters,
    and refusing now would tell an operator the switch did not throw when it did.
    `dial_recall_not_queued` is the row in `runbooks/alarm-index.md`.
    """
    recall = uuid7().hex
    if not await go_on_with_recall({"recall": recall}):
        return
    try:
        await get_redis().set(_NEWEST_KEY, recall, ex=_NEWEST_TTL_S)
    except Exception as exc:
        # An older recall may then go on beside this one: dials asked twice, none left out.
        log.warning("dial_recall_not_marked_newest", extra={"error": type(exc).__name__})


async def go_on_with_recall(payload: Mapping[str, Any]) -> bool:
    """Queue one run of a recall: its first, or the one after a run that did not reach every
    dial. False when it could not be. Never raises, for `queue_dial_recall`'s reason."""
    try:
        await enqueue(DIAL_RECALL_JOB, dict(payload))
    except Exception as exc:
        alert(
            "CORE_LOGIC",
            "dial_recall_not_queued",
            detail=(
                f"outbound was halted but the recall job could not be queued "
                f"({exc.__class__.__name__}); dials already accepted by the voice "
                "platform will ring unless the halt is re-posted"
            ),
        )
        return False
    return True


async def is_newest(recall: str | None) -> bool:
    """Whether nobody has asked for a recall since this one. True when it cannot be told: a dial
    asked twice is better than one nobody asks about."""
    if recall is None:
        return True
    try:
        newest = await get_redis().get(_NEWEST_KEY)
    except Exception as exc:
        log.warning("dial_recall_newest_unread", extra={"error": type(exc).__name__})
        return True
    return newest is None or str(newest) <= recall


__all__ = ["DIAL_RECALL_JOB", "go_on_with_recall", "is_newest", "queue_dial_recall"]
