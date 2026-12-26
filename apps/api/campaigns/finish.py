"""When a campaign will be over, as its page says it (D-1210).

A worker works it out (`workers/campaign_finish`): every few minutes while the campaign calls, and
when the page of one not started asks. This reads what was last worked out; nothing is simulated
in a request.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Literal, cast
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.finish_shapes import FinishSource
from apps.api.core.queue import enqueue, job_id_for

FinishState = Literal["ready", "learning", "paused", "done"]

#: `workers/campaign_finish.estimate_campaign_finish`.
ESTIMATE_JOB: Final = "estimate_campaign_finish"

_NEWEST_SQL: Final = text(
    "SELECT state, finish_at, finish_from, finish_to, based_on, calls_used, finished_at "
    "FROM campaign_finishes WHERE campaign_id = :cid ORDER BY made_at DESC LIMIT 1"
)


@dataclass(frozen=True, slots=True)
class CampaignEnd:
    """`at`, `early` and `late` are instants, None unless `state` is `ready` (or, for `at`,
    `done` with the end known)."""

    state: FinishState
    at: datetime | None = None
    early: datetime | None = None
    late: datetime | None = None
    based_on: FinishSource | None = None
    calls_used: int = 0

    def as_out(self) -> dict[str, Any]:
        return {
            "state": self.state,
            "at": self.at,
            "from": self.early,
            "to": self.late,
            "based_on": self.based_on,
            "calls_used": self.calls_used,
        }


async def read_finish(session: AsyncSession, *, campaign_id: UUID, status: str) -> CampaignEnd:
    row = (await session.execute(_NEWEST_SQL, {"cid": campaign_id})).first()
    if status in ("completed", "cancelled"):
        return CampaignEnd("done", at=None if row is None else row.finished_at)
    if status == "paused":
        return CampaignEnd("paused")
    if row is None or row.state != "ready" or row.finished_at is not None:
        # `finished_at`: a repeat between two runs. The next run's finish is not known yet.
        return CampaignEnd("learning", calls_used=0 if row is None else int(row.calls_used))
    return CampaignEnd(
        "ready",
        at=row.finish_at,
        early=row.finish_from,
        late=row.finish_to,
        based_on=cast("FinishSource", row.based_on),
        calls_used=int(row.calls_used),
    )


async def ask_for_finish(*, tenant_id: UUID, campaign_id: UUID) -> None:
    """Have it worked out now. Asked again while one is waiting, it is the same one."""
    await enqueue(
        ESTIMATE_JOB,
        {"tenant_id": str(tenant_id), "campaign_id": str(campaign_id)},
        job_id=job_id_for(ESTIMATE_JOB, str(campaign_id)),
    )


__all__ = [
    "ESTIMATE_JOB",
    "CampaignEnd",
    "FinishState",
    "ask_for_finish",
    "read_finish",
]
