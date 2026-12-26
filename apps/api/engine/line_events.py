"""A line has freed, or the phone company refused one: what every path that learns of either calls
(D-1210).

Nothing here says how many lines are free. A call that ends frees its own by its row, whoever wrote
that and however often it is written, and the pass this asks for counts the rows again
(`engine/line_pool`). So a hang-up told twice, late, or after the sweep had closed the call frees
nothing twice, and asks at most for one more look.
"""

from __future__ import annotations

import math
from datetime import UTC, datetime
from typing import Final

from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.db.session import untenanted_session
from apps.api.engine.line_capacity import PAUSE, note_lines_refused
from apps.api.engine.line_pool import phone_lines_on

log = get_logger(__name__)

#: `workers/line_refill.refill_call_lines`.
REFILL_JOB: Final = "refill_call_lines"


async def ask_for_refill(*, after_s: float = 0.0) -> None:
    """Have the next calls placed within about a second, or `after_s` from now. Never raises: the
    tick every thirty seconds is what is left if this is lost.

    One job for each whole second, run at that second's end: every line that frees within it is seen
    by that one pass, and none is missed, because the job for a second has not begun while the
    second goes on."""
    at = math.floor(datetime.now(UTC).timestamp() + after_s) + 1
    try:
        await enqueue(
            REFILL_JOB,
            job_id=job_id_for(REFILL_JOB, str(at)),
            _defer_until=datetime.fromtimestamp(at, UTC),
        )
    except Exception as exc:
        log.warning("call_lines_refill_unasked", extra={"error": type(exc).__name__})


async def lines_refused(*, about_account: bool = True) -> None:
    """The phone company refused a dial of ours because its lines were full: no dial goes out for a
    moment, and its limit is learnt (`engine/line_capacity`). Asked after the refused call's row is
    closed, so it is not among the lines counted. Never raises: the refusal itself is the caller's
    to answer."""
    try:
        async with untenanted_session() as session:
            counted = await phone_lines_on(session)
        await note_lines_refused(counted=counted, about_account=about_account)
    except Exception as exc:
        log.warning("carrier_refusal_unnoted", extra={"error": type(exc).__name__})
    await ask_for_refill(after_s=PAUSE.total_seconds())


__all__ = ["REFILL_JOB", "ask_for_refill", "lines_refused"]
