"""Which destinations one campaign's or line's results go to (D-1178).

A destination is for every call of the business (`outbound_webhooks.every_call`), or only for
the campaigns and lines that chose it. A `job_destinations` row is one job's own answer and
wins over that. An event that belongs to no job (a lead from a form, a call made by hand) goes
only to the destinations for every call.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.job_ref import CALL_CAMPAIGN_SQL, Job, agent_of_job, job_column
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7

#: `Choices.takes` for a stored call, in SQL: is the destination `w` told about the call `c`?
TAKES_CALL_SQL: Final = (
    "COALESCE((SELECT d.enabled FROM job_destinations d WHERE d.endpoint_id = w.id "
    f"AND CASE WHEN {CALL_CAMPAIGN_SQL} IS NULL THEN d.inbound_line_id = c.inbound_line_id "
    f"ELSE d.campaign_id = {CALL_CAMPAIGN_SQL} END), w.every_call)"
)


@dataclass(frozen=True, slots=True)
class Choices:
    """Who a set of destinations is for, read once for a whole fan-out."""

    every_call: Mapping[UUID, bool]
    chosen: Mapping[tuple[UUID, Job], bool]

    def takes(self, endpoint_id: UUID, job: Job | None) -> bool:
        for_all = self.every_call[endpoint_id]
        return for_all if job is None else self.chosen.get((endpoint_id, job), for_all)


async def choices(
    session: AsyncSession, *, every_call: Mapping[UUID, bool], jobs: Collection[Job]
) -> Choices:
    if not jobs or not every_call:
        return Choices(every_call, {})
    rows = await session.execute(
        text(
            "SELECT endpoint_id, campaign_id, inbound_line_id, enabled FROM job_destinations "
            "WHERE endpoint_id = ANY(:endpoints) "
            "AND (campaign_id = ANY(:jobs) OR inbound_line_id = ANY(:jobs))"
        ),
        {"endpoints": list(every_call), "jobs": [job.id for job in jobs]},
    )
    chosen: dict[tuple[UUID, Job], bool] = {}
    for endpoint_id, campaign_id, line_id, enabled in rows:
        job = Job.of(campaign_id=campaign_id, inbound_line_id=line_id)
        assert job is not None
        chosen[(endpoint_id, job)] = bool(enabled)
    return Choices(every_call, chosen)


def _id(data: Mapping[str, Any], key: str) -> UUID | None:
    """None for an id that is not one of ours: a test delivery's sample names no real call."""
    try:
        return UUID(str(data.get(key)))
    except ValueError:
        return None


async def jobs_of(session: AsyncSession, rows: Sequence[Mapping[str, Any]]) -> list[Job | None]:
    """The job each event is about: the campaign or line it names, else its call's, else the
    job of its lead's latest call."""
    named = [
        Job.of(campaign_id=_id(d, "campaign_id"), inbound_line_id=_id(d, "inbound_line_id"))
        for d in rows
    ]
    unnamed = [d for d, job in zip(rows, named, strict=True) if job is None]
    calls = {c for d in unnamed if (c := _id(d, "call_id")) is not None}
    leads = {
        lead
        for d in unnamed
        if _id(d, "call_id") is None and (lead := _id(d, "lead_id")) is not None
    }
    by_call: dict[UUID, Job | None] = {}
    by_lead: dict[UUID, Job | None] = {}
    if calls:
        found = await session.execute(
            text(
                f"SELECT c.id, {CALL_CAMPAIGN_SQL}, c.inbound_line_id FROM calls c "
                "WHERE c.id = ANY(:ids)"
            ),
            {"ids": list(calls)},
        )
        by_call = {r[0]: Job.of(campaign_id=r[1], inbound_line_id=r[2]) for r in found}
    if leads:
        found = await session.execute(
            text(
                f"SELECT DISTINCT ON (c.lead_id) c.lead_id, {CALL_CAMPAIGN_SQL}, "
                "c.inbound_line_id FROM calls c WHERE c.lead_id = ANY(:ids) "
                "ORDER BY c.lead_id, c.created_at DESC, c.id DESC"
            ),
            {"ids": list(leads)},
        )
        by_lead = {r[0]: Job.of(campaign_id=r[1], inbound_line_id=r[2]) for r in found}

    def job_of(data: Mapping[str, Any]) -> Job | None:
        call = _id(data, "call_id")
        if call is not None:
            return by_call.get(call)
        lead = _id(data, "lead_id")
        return None if lead is None else by_lead.get(lead)

    return [job or job_of(d) for d, job in zip(rows, named, strict=True)]


async def choose(session: AsyncSession, *, job: Job, endpoint_id: UUID, enabled: bool) -> None:
    """This job sends its results there, or does not, whatever the destination is for."""
    await agent_of_job(session, job)
    found = (
        await session.execute(
            text("SELECT tenant_id, active FROM outbound_webhooks WHERE id = :id FOR UPDATE"),
            {"id": endpoint_id},
        )
    ).first()
    if found is None:
        raise ProblemError.not_found("Destination")
    if enabled and not found[1]:
        raise ProblemError.business_rule(
            "endpoint_inactive",
            "That destination is switched off for the whole business.",
            remediation="Add it again on the Integrations page, then choose it here.",
        )
    column = job_column(job.kind)
    await session.execute(
        text(
            f"INSERT INTO job_destinations (id, tenant_id, endpoint_id, {column}, enabled) "
            "VALUES (:id, :tid, :endpoint, :job, :on) "
            f"ON CONFLICT ({column}, endpoint_id) WHERE {column} IS NOT NULL "
            "DO UPDATE SET enabled = EXCLUDED.enabled, updated_at = now()"
        ),
        {
            "id": uuid7(),
            "tid": found[0],
            "endpoint": endpoint_id,
            "job": job.id,
            "on": enabled,
        },
    )


async def set_every_call(session: AsyncSession, *, endpoint_id: UUID, every_call: bool) -> None:
    """For every call, or only the campaigns and lines that chose it. What each chose stays."""
    done = await session.execute(
        text(
            "UPDATE outbound_webhooks SET every_call = :every, updated_at = now() "
            "WHERE id = :id AND active RETURNING id"
        ),
        {"every": every_call, "id": endpoint_id},
    )
    if done.first() is None:
        raise ProblemError.not_found("Destination")


async def chosen_by(session: AsyncSession) -> dict[UUID, list[tuple[str, UUID, str]]]:
    """The open campaigns and lines that chose each destination themselves, `(kind, id, name)`."""
    rows = await session.execute(
        text(
            "SELECT d.endpoint_id, 'campaign', c.id, c.name FROM job_destinations d "
            "JOIN campaigns c ON c.id = d.campaign_id "
            "WHERE d.enabled AND c.archived_at IS NULL "
            "UNION ALL SELECT d.endpoint_id, 'line', l.id, l.name FROM job_destinations d "
            "JOIN inbound_lines l ON l.id = d.inbound_line_id "
            "WHERE d.enabled AND l.archived_at IS NULL ORDER BY 4, 3"
        )
    )
    out: dict[UUID, list[tuple[str, UUID, str]]] = {}
    for endpoint_id, kind, job_id, name in rows:
        out.setdefault(endpoint_id, []).append((str(kind), job_id, str(name)))
    return out


__all__ = [
    "TAKES_CALL_SQL",
    "Choices",
    "choices",
    "choose",
    "chosen_by",
    "jobs_of",
    "set_every_call",
]
