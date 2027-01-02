"""Each agent's own call outcomes, as the What is noted screen reads and changes them (D-836).

    GET  /v1/call-outcomes                      every open campaign and line, with its outcomes
    GET  /v1/call-outcomes/{kind}/{job_id}        one of them, past the end of that list too
    PUT  /v1/call-outcomes/{kind}/{job_id}        replace one job's outcomes (owner)
    POST /v1/call-outcomes/{kind}/{job_id}/draft  "Write them for me" (owner)

The draft is queued once per agent by its publish or its first call
(`agents/call_outcomes.queue_draft`), and again on the owner's request when it never ran, failed,
was skipped or died running (`request_draft`, D-841).
"""

from __future__ import annotations

from typing import Annotated, Final, Literal, cast
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.business_outcomes import (
    CONDITION_MAX,
    LABEL_MAX,
    MAX_BUSINESS_OUTCOMES,
    MEANING_MAX,
    BusinessOutcome,
    LeadMove,
)

from apps.api.agents import call_outcomes as service
from apps.api.agents.lead_fields import MAX_JOBS
from apps.api.billing.ai_quota import require_ai_assist
from apps.api.billing.trials import trial_billing_active
from apps.api.campaigns.job_ref import Job, JobKind
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import assert_view_as_may, client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta

router = APIRouter(prefix="/v1/call-outcomes", tags=["agents"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("org:read"))]
Owner = Annotated[Principal, Depends(requires("org:manage"))]

#: `agents.models.BUSINESS_OUTCOMES_DRAFT_STATES`, which the column's CHECK holds.
DraftState = Literal["queued", "running", "done", "failed", "skipped"]


#: What the audit log calls each kind of job.
_AUDITED: Final[dict[JobKind, str]] = {"campaign": "campaign", "line": "inbound_line"}


class _Out(BaseModel):
    model_config = ConfigDict(extra="forbid")


class CallOutcomeOut(_Out):
    key: str
    label: str
    meaning: str
    #: What the caller says or does that makes a call this outcome; "" when unset.
    counts_when: str
    #: The nearest case that is not this outcome; "" when unset.
    not_when: str
    #: How far a call with this outcome moves its lead: contacted, interested or hot.
    lead_status: LeadMove


class CallOutcomesJobOut(_Out):
    kind: JobKind
    id: UUID
    name: str
    agent_id: UUID
    agent_name: str
    outcomes: list[CallOutcomeOut] = Field(max_length=MAX_BUSINESS_OUTCOMES)
    #: True while its calls read the neutral starting set: nothing drafted or saved yet.
    starting: bool
    #: The one AI draft's state; None when none was ever queued.
    draft: DraftState | None
    #: Sent back with a save, so a list changed meanwhile is refused.
    digest: str


class CallOutcomesOut(_Out):
    max_outcomes: int
    jobs: list[CallOutcomesJobOut] = Field(max_length=MAX_JOBS)
    #: It holds all it can, so an older campaign or line may be missing: each is read by itself.
    full: bool


class CallOutcomeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: The key of an outcome the job already has; omit for a new one.
    key: str | None = Field(default=None, max_length=40)
    label: str = Field(min_length=1, max_length=LABEL_MAX)
    meaning: str = Field(default="", max_length=MEANING_MAX)
    counts_when: str = Field(default="", max_length=CONDITION_MAX)
    not_when: str = Field(default="", max_length=CONDITION_MAX)
    lead_status: LeadMove = "contacted"


class CallOutcomesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    outcomes: list[CallOutcomeIn] = Field(max_length=MAX_BUSINESS_OUTCOMES)
    #: The `digest` of the list the editor was showing. Sent, a save over a list changed since
    #: is refused rather than dropping the other change, because the body is the whole list.
    expected_digest: str | None = Field(default=None, max_length=64)


def _outcome_out(o: BusinessOutcome) -> CallOutcomeOut:
    return CallOutcomeOut(
        key=o.key,
        label=o.label,
        meaning=o.meaning,
        counts_when=o.counts_when,
        not_when=o.not_when,
        lead_status=o.lead_status,
    )


def _job_out(row: dict[str, object]) -> CallOutcomesJobOut:
    return CallOutcomesJobOut(
        kind=cast(JobKind, row["kind"]),
        id=cast(UUID, row["id"]),
        name=str(row["name"]),
        agent_id=cast(UUID, row["agent_id"]),
        agent_name=str(row["agent_name"]),
        outcomes=[_outcome_out(o) for o in cast(list[BusinessOutcome], row["outcomes"])],
        starting=bool(row["starting"]),
        draft=cast(DraftState | None, row["draft"]),
        digest=str(row["digest"]),
    )


@router.get(
    "",
    response_model=CallOutcomesOut,
    openapi_extra=permission_meta("org:read"),
    summary="How each campaign's and line's calls can end",
)
async def get_call_outcomes(session: Session, principal: Reader) -> CallOutcomesOut:
    assert principal.tenant_id is not None
    rows = await service.jobs_with_outcomes(session)
    return CallOutcomesOut(
        max_outcomes=MAX_BUSINESS_OUTCOMES,
        jobs=[_job_out(r) for r in rows],
        full=len(rows) >= service.MAX_JOBS,
    )


@router.get(
    "/{kind}/{job_id}",
    response_model=CallOutcomesJobOut,
    openapi_extra=permission_meta("org:read"),
    summary="How one campaign's or line's calls can end",
    description="One job of the list above, which stops at the newest ones. 404 once archived.",
)
async def get_job_call_outcomes(
    kind: JobKind, job_id: UUID, session: Session, _: Reader
) -> CallOutcomesJobOut:
    return _job_out(await service.job_with_outcomes(session, Job(kind, job_id)))


@router.put(
    "/{kind}/{job_id}",
    response_model=CallOutcomesJobOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Replace how one campaign's or line's calls can end",
    description=(
        "Calls already read keep the outcome and name they were given; the next call is read "
        "against this list. A saved list is never replaced by the AI draft. Refused (409) when "
        "the list changed since `expected_digest` was read."
    ),
)
async def put_call_outcomes(
    kind: JobKind,
    job_id: UUID,
    payload: CallOutcomesIn,
    session: Session,
    principal: Owner,
    request: Request,
) -> CallOutcomesJobOut:
    assert principal.tenant_id is not None
    saved = await service.save_outcomes(
        session,
        job=Job(kind, job_id),
        items=[
            service.OutcomeDraft(
                key=i.key,
                label=i.label,
                meaning=i.meaning,
                lead_status=i.lead_status,
                counts_when=i.counts_when,
                not_when=i.not_when,
            )
            for i in payload.outcomes
        ],
        expected_digest=payload.expected_digest,
    )
    await write_audit(
        session,
        action="job.call_outcomes_saved",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type=_AUDITED[kind],
        object_id=str(job_id),
        ip=client_request_ip(request),
        summary={"keys": [o.key for o in saved]},
    )
    return _job_out(await service.job_with_outcomes(session, Job(kind, job_id)))


@router.post(
    "/{kind}/{job_id}/draft",
    response_model=CallOutcomesJobOut,
    status_code=202,
    openapi_extra=permission_meta("org:manage"),
    summary="Ask AI to write how one campaign's or line's calls can end",
    description=(
        "Queues the AI draft for a job with no outcomes of its own whose draft never ran, "
        "could not be written or was skipped. On a paying account it uses the monthly AI "
        "allowance; on a trial it is free. A list the owner saves meanwhile is never replaced."
    ),
)
async def draft_call_outcomes(
    kind: JobKind,
    job_id: UUID,
    session: Session,
    principal: Owner,
    request: Request,
) -> CallOutcomesJobOut:
    assert principal.tenant_id is not None
    current = await service.job_with_outcomes(session, Job(kind, job_id))
    if current["draft"] in ("queued", "running"):
        return _job_out(current)
    if not current["starting"]:
        raise ProblemError.conflict(
            "call_outcomes_already_written",
            "These calls already have outcomes of their own.",
            remediation="Change them here: the AI draft writes only where there are none.",
        )
    if not await trial_billing_active(session, tenant_id=principal.tenant_id):
        # The draft spends this account's AI allowance (D-827), so it is refused up front
        # rather than queued only to be skipped by the worker.
        assert_view_as_may(principal, "billing.ai_assist")
        await require_ai_assist(session, tenant_id=principal.tenant_id)
    if await service.request_draft(session, tenant_id=principal.tenant_id, job=Job(kind, job_id)):
        await write_audit(
            session,
            action="job.call_outcomes_draft_requested",
            actor=principal,
            tenant_id=principal.tenant_id,
            object_type=_AUDITED[kind],
            object_id=str(job_id),
            ip=client_request_ip(request),
        )
    return _job_out(await service.job_with_outcomes(session, Job(kind, job_id)))
