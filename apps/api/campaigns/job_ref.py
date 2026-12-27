"""Which campaign or inbound line something is about (D-1178).

Apart from `campaigns/notes.py`, which re-exports it, because the result fan-out
(`integrations/service.py`) and the call path need only this and not the script modules that
notes brings in.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError

JobKind = Literal["campaign", "line"]


def job_table(kind: JobKind) -> str:
    """The job's table, as a conditional of literals so `scripts/check_raw_sql.py` can read it."""
    return "campaigns" if kind == "campaign" else "inbound_lines"


@dataclass(frozen=True, slots=True)
class Job:
    kind: JobKind
    id: UUID

    @classmethod
    def of(cls, *, campaign_id: UUID | None, inbound_line_id: UUID | None) -> Job | None:
        """The job two nullable columns name, or None when neither does."""
        if campaign_id is not None:
            return cls("campaign", campaign_id)
        return None if inbound_line_id is None else cls("line", inbound_line_id)


def job_column(kind: JobKind) -> str:
    """The job's column in a table that holds one or the other."""
    return "campaign_id" if kind == "campaign" else "inbound_line_id"


#: The campaign a call was made for: its own `campaign_id`, else the campaign whose Test call
#: it was (`campaigns.test_call_ids`, see `CALL_JOB_JOINS`). The caller aliases `calls` as `c`.
CALL_CAMPAIGN_SQL: Final = (
    "COALESCE(c.campaign_id, (SELECT t.id FROM campaigns t WHERE c.campaign_id IS NULL "
    "AND c.id = ANY (t.test_call_ids) LIMIT 1))"
)


async def job_of_call(session: AsyncSession, call_id: UUID) -> Job | None:
    """The job a call did; None for a call with no job."""
    row = (
        await session.execute(
            text(f"SELECT {CALL_CAMPAIGN_SQL}, c.inbound_line_id FROM calls c WHERE c.id = :cid"),
            {"cid": call_id},
        )
    ).first()
    return None if row is None else Job.of(campaign_id=row[0], inbound_line_id=row[1])


async def agent_of_job(session: AsyncSession, job: Job) -> UUID:
    """The job's agent, with the job's row held: two saves on one job take turns, and an
    archived one takes none."""
    row = (
        await session.execute(
            text(
                f"SELECT agent_id FROM {job_table(job.kind)} "
                "WHERE id = :id AND archived_at IS NULL FOR NO KEY UPDATE"
            ),
            {"id": job.id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Campaign" if job.kind == "campaign" else "Inbound line")
    return UUID(str(row[0]))


__all__ = [
    "CALL_CAMPAIGN_SQL",
    "Job",
    "JobKind",
    "agent_of_job",
    "job_column",
    "job_of_call",
    "job_table",
]
