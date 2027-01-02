"""How a job's calls can end (D-836, D-1226): read, written by the owner, drafted once by AI.

The list belongs to the campaign or Inbound line the calls are for, never to the agent: one
agent takes calls of any kind, and "Wants to buy" says nothing about a payment reminder
(founder, 26 Dec 2026). It is kept on the job (`campaigns.business_outcomes`,
`inbound_lines.business_outcomes`) rather than in a table of its own: it is read whole every
time (the extraction prompt, the editor), there are at most `MAX_BUSINESS_OUTCOMES`, and a call
keeps the label it was given (`calls.business_outcome_label`), so an edit here never needs to
reach back into history.

`agents.business_outcomes` is where the lists stood before D-1226. Nothing writes it; it is
read only for a call of no job (an agent's own test call), and a later release drops it.

The AI draft happens once per job (`business_outcomes_draft`, compare-and-swap from NULL),
queued when the job's script is saved and, for a job saved before that, by its next call
(`workers/pipeline`). A person's list always wins: the draft writes only where
`business_outcomes` is still NULL.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Final
from uuid import UUID

from pydantic import ValidationError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.business_outcomes import (
    PAST_STARTING_OUTCOMES,
    STARTING_OUTCOMES,
    BusinessOutcome,
    LeadMove,
    outcome_key,
    outcome_problems,
)

from apps.api.agents.lead_fields import MAX_JOBS
from apps.api.campaigns.job_ref import CALL_CAMPAIGN_SQL, Job, JobKind, job_of_call, job_table
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.edit_digest import assert_not_changed, digest_of
from apps.api.core.errors import ProblemError
from apps.api.reliability.service import enqueue_outbox

#: The ARQ job that drafts them (`apps/workers/business_outcomes_draft.JOB_NAME`).
DRAFT_JOB: Final = "draft_business_outcomes"

#: The list a stored call was read against, where `calls` is aliased `c` and its agent `a`, by
#: `outcomes_for_call`'s rule: a call of a job never reads the agent's old list, not even while
#: the job has none (NULL, the starting set), because the same key may move a lead further there.
CALL_OUTCOMES_SQL: Final = (
    f"CASE WHEN {CALL_CAMPAIGN_SQL} IS NOT NULL THEN "
    "(SELECT oc.business_outcomes FROM campaigns oc "
    f"WHERE oc.id = {CALL_CAMPAIGN_SQL}) "
    "WHEN c.inbound_line_id IS NOT NULL THEN "
    "(SELECT ol.business_outcomes FROM inbound_lines ol WHERE ol.id = c.inbound_line_id) "
    "ELSE a.business_outcomes END"
)


def _noun(kind: JobKind) -> str:
    return "Campaign" if kind == "campaign" else "Inbound line"


def stored_outcomes(raw: object) -> list[BusinessOutcome] | None:
    """A stored `business_outcomes` as outcomes; None when the job has none of its own.

    An item that no longer validates is dropped rather than failing every call of the job:
    the CHECK bounds the array, not each item's shape.
    """
    if not isinstance(raw, list):
        return None
    out: list[BusinessOutcome] = []
    for item in raw:
        try:
            out.append(BusinessOutcome.model_validate(item))
        except ValidationError:
            continue
    return out


def outcomes_in_use(raw: object) -> tuple[list[BusinessOutcome], bool]:
    """What the extraction offers for this job, and whether it is the starting set."""
    own = stored_outcomes(raw)
    if own is None:
        return list(STARTING_OUTCOMES), True
    return own, False


def outcome_lead_move(raw: object, key: str | None) -> LeadMove | None:
    """How far the business outcome a call was read as moves a lead; None when it has none.

    Read from the job's list as it stands, not stored on the call: the call keeps only the
    key and the label it was given. A key the list no longer has is looked up in
    `STARTING_OUTCOMES` (and the earlier starting set), because a call read before the
    job's draft landed carries one of those keys and the draft replaced the list under it.
    A key on none of the lists is None, never a guess.
    """
    if not key:
        return None
    for outcome in (*outcomes_in_use(raw)[0], *STARTING_OUTCOMES, *PAST_STARTING_OUTCOMES):
        if outcome.key == key:
            return outcome.lead_status
    return None


@dataclass(frozen=True, slots=True)
class OutcomeDraft:
    """One outcome as an owner sends it: `key` names one already on the job, or None."""

    key: str | None
    label: str
    meaning: str
    lead_status: LeadMove
    counts_when: str = ""
    not_when: str = ""


def _invalid(code: str, detail: str) -> ProblemError:
    return ProblemError(
        kind="validation",
        code=code,
        title="These outcomes cannot be saved",
        detail=detail,
        remediation=(
            "Give each outcome a short, different name and choose how far it moves the person."
        ),
    )


def with_keys(
    items: Sequence[OutcomeDraft], *, current: Sequence[BusinessOutcome]
) -> list[BusinessOutcome]:
    """The owner's list as outcomes. A known key is kept, so past calls still name it; a new
    or unknown one gets a key from its label. Raises a 422 the owner can act on."""
    known = {o.key for o in current}
    taken = {i.key for i in items if i.key in known}
    out: list[BusinessOutcome] = []
    for item in items:
        key = item.key if item.key in known else outcome_key(item.label, taken)
        if key is None:
            raise _invalid(
                "call_outcome_label_invalid",
                "Each outcome needs a name with at least one letter.",
            )
        taken.add(key)
        try:
            out.append(
                BusinessOutcome(
                    key=key,
                    label=item.label,
                    meaning=item.meaning,
                    counts_when=item.counts_when,
                    not_when=item.not_when,
                    lead_status=item.lead_status,
                )
            )
        except ValidationError as exc:
            raise _invalid(
                "call_outcome_invalid",
                "One of the outcomes could not be saved: check its name and meaning.",
            ) from exc
    problems = outcome_problems(out)
    if problems:
        raise _invalid("call_outcomes_invalid", " ".join(problems))
    return out


#: How long a draft may say `running` before it is taken for dead. One run is one model call
#: under `business_outcomes_draft.DRAFT_TIMEOUT_S` inside the worker's five-minute job limit;
#: a worker killed or timed out mid-run (`asyncio` cancellation is not an `Exception`, so the
#: run's own `failed` write never happens) leaves the state at `running` with nothing left to
#: finish it. Read from `business_outcomes_draft_at`, which each move of the state stamps
#: (a campaign's `updated_at` moves with every call it makes). `queued` ages out the
#: same way: a run that died before its claim (a failed first statement, its tries spent)
#: left the state at `queued`, which "Write them for me" refused for good. The worker's
#: claim is a compare-and-swap from `queued`, so a late first run and a re-asked one cannot
#: both draft.
DRAFT_STALE_MINUTES: Final = 15

#: A draft whose run died: reported as `failed` and may be asked for again.
_DRAFT_DEAD_SQL: Final = (
    "(j.business_outcomes_draft IN ('queued', 'running') "
    "AND j.business_outcomes_draft_at < now() - make_interval(mins => :stale_minutes))"
)


#: The columns `_job_row` reads, of `j` (the campaign or line) and `a` (its agent).
_JOB_COLUMNS: Final = (
    "j.id, j.name, a.id AS agent_id, a.name AS agent_name, j.business_outcomes, "
    f"CASE WHEN {_DRAFT_DEAD_SQL} THEN 'failed' ELSE j.business_outcomes_draft END AS draft, "
    "j.created_at"
)
_CAMPAIGNS_SQL: Final = (
    f"SELECT 'campaign' AS kind, {_JOB_COLUMNS} FROM campaigns j "
    "JOIN agents a ON a.id = j.agent_id WHERE j.archived_at IS NULL"
)
_LINES_SQL: Final = (
    f"SELECT 'line' AS kind, {_JOB_COLUMNS} FROM inbound_lines j "
    "JOIN agents a ON a.id = j.agent_id WHERE j.archived_at IS NULL"
)


def _job_row(r: Any) -> dict[str, Any]:
    outcomes, starting = outcomes_in_use(r.business_outcomes)
    return {
        "kind": str(r.kind),
        "id": UUID(str(r.id)),
        "name": str(r.name),
        "agent_id": UUID(str(r.agent_id)),
        "agent_name": str(r.agent_name),
        "outcomes": outcomes,
        "starting": starting,
        "draft": None if r.draft is None else str(r.draft),
        # As stored: no list yet (None) and an owner's empty one are two states, because
        # calls read the starting set only in the first.
        "digest": digest_of(r.business_outcomes),
    }


async def jobs_with_outcomes(session: AsyncSession) -> list[dict[str, Any]]:
    """Every open campaign and Inbound line, newest first, with what its calls can come to."""
    rows = (
        await session.execute(
            text(
                f"{_CAMPAIGNS_SQL} UNION ALL {_LINES_SQL} ORDER BY created_at DESC, id LIMIT :limit"
            ),
            {"limit": MAX_JOBS, "stale_minutes": DRAFT_STALE_MINUTES},
        )
    ).all()
    return [_job_row(r) for r in rows]


async def job_with_outcomes(session: AsyncSession, job: Job) -> dict[str, Any]:
    """One job's row, as `jobs_with_outcomes` renders it; 404 when not in reach."""
    jobs = _CAMPAIGNS_SQL if job.kind == "campaign" else _LINES_SQL
    row = (
        await session.execute(
            text(f"{jobs} AND j.id = :jid"),
            {"jid": job.id, "stale_minutes": DRAFT_STALE_MINUTES},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found(_noun(job.kind))
    return _job_row(row)


async def outcomes_of_job(session: AsyncSession, job: Job) -> list[BusinessOutcome]:
    """What this job's calls are read against now; 404 for a job not in reach."""
    row = (
        await session.execute(
            text(f"SELECT business_outcomes FROM {job_table(job.kind)} WHERE id = :jid"),
            {"jid": job.id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found(_noun(job.kind))
    return outcomes_in_use(row[0])[0]


async def outcomes_for_call(
    session: AsyncSession, *, tenant_id: UUID, call_id: UUID
) -> list[BusinessOutcome]:
    """What a call is read against: its campaign's or line's list, and its draft queued when it
    has neither a list nor a draft yet. A call of no job reads what its agent's list was."""
    job = await job_of_call(session, call_id)
    if job is not None:
        await queue_draft(session, tenant_id=tenant_id, job=job)
        return await outcomes_of_job(session, job)
    raw = (
        await session.execute(
            text(
                "SELECT a.business_outcomes FROM calls c JOIN agents a ON a.id = c.agent_id "
                "WHERE c.id = :cid"
            ),
            {"cid": call_id},
        )
    ).scalar()
    return outcomes_in_use(raw)[0]


async def account_outcomes(session: AsyncSession, *, limit: int) -> list[object]:
    """The lists the account's open jobs hold, as stored, newest job first. A job still on the
    starting set is left out: those are the platform's words, not the business's."""
    rows = await session.execute(
        text(
            "SELECT business_outcomes FROM (SELECT business_outcomes, created_at, id "
            "FROM campaigns WHERE archived_at IS NULL AND business_outcomes IS NOT NULL "
            "UNION ALL SELECT business_outcomes, created_at, id FROM inbound_lines "
            "WHERE archived_at IS NULL AND business_outcomes IS NOT NULL) j "
            "ORDER BY created_at DESC, id LIMIT :n"
        ),
        {"n": limit},
    )
    return list(rows.scalars())


async def save_outcomes(
    session: AsyncSession,
    *,
    job: Job,
    items: Sequence[OutcomeDraft],
    expected_digest: str | None,
) -> list[BusinessOutcome]:
    """Replace one job's outcomes with the owner's list. 404 for a job not in reach;
    refused when the list changed since the editor read it (`expected_digest`), the AI draft
    landing on it included (`campaigns/notes.save_notes`' rule)."""
    row = (
        await session.execute(
            text(
                f"SELECT business_outcomes FROM {job_table(job.kind)} "
                "WHERE id = :jid AND archived_at IS NULL FOR NO KEY UPDATE"
            ),
            {"jid": job.id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found(_noun(job.kind))
    outcomes = with_keys(items, current=stored_outcomes(row[0]) or list(STARTING_OUTCOMES))
    wanted = [o.model_dump() for o in outcomes]
    if wanted == row[0]:
        return outcomes
    assert_not_changed(
        row[0],
        wanted,
        expected_digest,
        code="call_outcomes_changed_elsewhere",
        detail="Someone else changed how these calls end while you were editing.",
    )
    await session.execute(
        text(
            f"UPDATE {job_table(job.kind)} SET business_outcomes = CAST(:outcomes AS jsonb), "
            "updated_at = now() WHERE id = :jid"
        ),
        {"jid": job.id, "outcomes": dump_outcomes(outcomes)},
    )
    return outcomes


def dump_outcomes(outcomes: Sequence[BusinessOutcome]) -> str:
    return json.dumps([o.model_dump() for o in outcomes])


async def queue_draft(session: AsyncSession, *, tenant_id: UUID, job: Job) -> bool:
    """Queue the job's one AI draft in the caller's transaction; False when it was queued
    before or the job already has outcomes of its own. Compare-and-swap from NULL, so two
    callers racing queue it once.

    Its callers are a saved script and a call, neither of which asks for a draft, and the
    draft sends the business's words and the job's script to a model. So it is queued only once
    Pip is on for the account; until then the starting outcomes serve, the column stays NULL,
    and the first call after Pip is on queues it. "Write them for me" (`request_draft`) is
    the owner asking, and is not gated here."""
    waiting = (
        await session.execute(
            text(
                f"SELECT 1 FROM {job_table(job.kind)} WHERE id = :jid AND archived_at IS NULL "
                "AND business_outcomes IS NULL AND business_outcomes_draft IS NULL"
            ),
            {"jid": job.id},
        )
    ).first()
    if waiting is None or not await account_content_may_reach_models(session, tenant_id=tenant_id):
        return False
    return await _queue(
        session, tenant_id=tenant_id, job=job, states_sql="j.business_outcomes_draft IS NULL"
    )


async def request_draft(session: AsyncSession, *, tenant_id: UUID, job: Job) -> bool:
    """The owner's "Write them for me": queue the draft again for a job with no outcomes of
    its own whose draft never ran, failed, was skipped, or died running. False when one is
    already queued or running, or the job has its own list."""
    return await _queue(
        session,
        tenant_id=tenant_id,
        job=job,
        states_sql=(
            "(j.business_outcomes_draft IS NULL "
            "OR j.business_outcomes_draft IN ('failed', 'skipped') "
            f"OR {_DRAFT_DEAD_SQL})"
        ),
    )


async def _queue(session: AsyncSession, *, tenant_id: UUID, job: Job, states_sql: str) -> bool:
    claimed = (
        await session.execute(
            text(
                f"UPDATE {job_table(job.kind)} j SET business_outcomes_draft = 'queued', "
                f"business_outcomes_draft_at = now() WHERE j.id = :jid AND {states_sql} "
                "AND j.business_outcomes IS NULL AND j.archived_at IS NULL RETURNING j.id"
            ),
            {"jid": job.id, "stale_minutes": DRAFT_STALE_MINUTES},
        )
    ).first()
    if claimed is None:
        return False
    await enqueue_outbox(
        session,
        job=DRAFT_JOB,
        payload={"tenant_id": str(tenant_id), "kind": job.kind, "job_id": str(job.id)},
    )
    return True


__all__ = [
    "CALL_OUTCOMES_SQL",
    "DRAFT_JOB",
    "DRAFT_STALE_MINUTES",
    "MAX_JOBS",
    "OutcomeDraft",
    "account_outcomes",
    "dump_outcomes",
    "job_with_outcomes",
    "jobs_with_outcomes",
    "outcomes_for_call",
    "outcomes_in_use",
    "outcomes_of_job",
    "queue_draft",
    "request_draft",
    "save_outcomes",
    "stored_outcomes",
    "with_keys",
]
