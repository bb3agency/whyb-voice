"""A campaign's or inbound line's Integrations section (D-1178).

What its agent may use, each with this job's own switch and settings, and where its results are
sent after each call. A new campaign or line has said nothing yet, so it shows the business's
shared set-up, already on.

`org:manage` on the writes, as on the agent's own Actions tab. Under view-as an operator may
change and switch off, never switch on (`actions.switch_on`); choosing where results go is the
owner's own act (`integrations/routes.EndpointOwner`).
"""

from __future__ import annotations

from typing import Annotated, Any, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.lead_fields import with_core

from apps.api.actions import agent_tools, jobs, service
from apps.api.actions.execution import CallFacts, execute_action
from apps.api.actions.routes import TestActionIn, TestActionOut, ToolFields, values_of
from apps.api.campaigns.job_ref import Job, JobKind, job_column
from apps.api.campaigns.notes import read_notes
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import assert_view_as_may, client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.crm.attention import StoppedAction, stopped_actions
from apps.api.db.base import uuid7
from apps.api.ingest.service import normalize_phone
from apps.api.integrations import job_destinations
from apps.api.integrations import service as integrations
from apps.api.integrations.service import HELD_SECRET_SQL
from apps.api.tenancy.own_words import words_here

router = APIRouter(prefix="/v1/job-integrations", tags=["actions"])
Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("org:read"))]
Writer = Annotated[Principal, Depends(requires("org:manage"))]
Owner = Annotated[Principal, Depends(requires("org:manage", realm="client"))]

#: What a call's row may hold beside the details it notes, under the heading a new sheet gives
#: it: the fields of `integrations.CALL_EVENT_COLUMNS` a person can read.
RESULT_COLUMNS: Final[tuple[tuple[str, str], ...]] = (
    ("business_outcome_label", "Result"),
    ("summary", "Summary"),
    ("sentiment", "Mood"),
    ("duration_s", "Seconds on call"),
    ("direction", "Direction"),
    ("call_id", "Call ID"),
    ("lead_id", "ID"),
)


#: The most destinations one page lists. What this job chose and what takes every call come
#: first, so a business with a spreadsheet per campaign never loses sight of either.
MAX_DESTINATIONS: Final = 200

#: The settings that name an account, and those that name what is opened with it.
_OWN_ACCOUNT: Final = frozenset({"credential_id", "config.message"})
_OWN_TARGET: Final = frozenset(
    {
        "config.spreadsheet_id",
        "config.worksheet",
        "config.calendar_id",
        "config.day_header",
        "config.time_header",
        "config.name_header",
        "config.phone_header",
    }
)


def _why_stopped(
    stopped: dict[tuple[UUID, UUID | None], StoppedAction], one: jobs.JobAction, job: Job
) -> StoppedAction | None:
    """Why this action cannot run on this job's calls. One with settings of its own is stopped
    by them, or by the shared account it still uses; never by a sheet or calendar it left."""
    own, shared = stopped.get((one.tool.id, job.id)), stopped.get((one.tool.id, None))
    if own is not None or not _OWN_ACCOUNT.isdisjoint(one.changed_here):
        return own
    if shared is not None and shared.href and not _OWN_TARGET.isdisjoint(one.changed_here):
        return None
    return shared


class JobActionOut(Strict):
    """One integration of the agent's, as this campaign or line uses it."""

    tool_id: UUID
    kind: str
    provider: str | None
    name: str
    description: str
    trigger: str
    pre_call_message: str | None
    credential_id: UUID | None
    params: list[dict[str, Any]]
    config: dict[str, Any]
    #: Runs on this job's calls: allowed for the agent and on here.
    enabled: bool
    #: False when the agent may not use it, whatever the switch here says.
    allowed: bool
    #: What this job changed, by setting; empty is "as shared".
    changed_here: list[str]
    #: Why it cannot run on a call now ("Google Calendar is not connected"), or null.
    stopped: str | None
    #: Where the spreadsheet, tab or calendar it lost is chosen again; null when it runs, or
    #: when its account is what stopped it.
    stopped_href: str | None = None


class ResultDestinationOut(Strict):
    """Somewhere this business's results are sent, and whether this job's are."""

    id: UUID
    kind: Literal["webhook", "google_sheets", "leadsquared"]
    #: The spreadsheet's id, or the address.
    url: str | None
    worksheet: str | None
    #: The spreadsheet's name, where it was given.
    name: str | None
    #: The account it is written with; null for a sheet or LeadSquared means that was
    #: disconnected, and nothing is written until it is connected again.
    credential_id: UUID | None
    events: list[str]
    enabled: bool
    #: False: only the campaigns and lines that chose it send to it.
    every_call: bool
    #: Another campaign or line sends to it too, so it is not this job's alone.
    shared: bool


class ColumnOut(Strict):
    field: str
    heading: str


class JobIntegrationsOut(Strict):
    agent_id: UUID
    agent_name: str
    actions: list[JobActionOut]
    results: list[ResultDestinationOut]
    #: What a row of this job's results can hold: the details it notes, then the call's own.
    columns: list[ColumnOut]


class SwitchIn(Strict):
    enabled: bool


def _action_out(one: jobs.JobAction, *, allowed: bool, why: StoppedAction | None) -> JobActionOut:
    tool = one.tool
    return JobActionOut(
        tool_id=tool.id,
        kind=tool.kind,
        provider=tool.provider,
        name=tool.name,
        description=tool.description,
        trigger=tool.trigger,
        pre_call_message=tool.pre_call_message,
        credential_id=tool.credential_id,
        params=tool.params,
        config=tool.config,
        enabled=allowed and tool.enabled,
        allowed=allowed and one.shared.enabled,
        changed_here=list(one.changed_here),
        stopped=None if why is None else why.title,
        stopped_href=None if why is None else why.href,
    )


async def _results(session: AsyncSession, job: Job) -> list[ResultDestinationOut]:
    rows = (
        await session.execute(
            text(
                "SELECT id, kind, url, mapping, held_secret, events, every_call FROM ("
                f"SELECT outbound_webhooks.*, {HELD_SECRET_SQL} AS held_secret, "
                "EXISTS (SELECT 1 FROM job_destinations d "
                "WHERE d.endpoint_id = outbound_webhooks.id "
                f"AND d.{job_column(job.kind)} = :job AND d.enabled) AS chosen "
                "FROM outbound_webhooks WHERE active "
                "ORDER BY chosen DESC, every_call DESC, created_at DESC, id LIMIT :most"
                ") held ORDER BY created_at, id"
            ),
            {"job": job.id, "most": MAX_DESTINATIONS},
        )
    ).all()
    for_whom = await job_destinations.choices(
        session, every_call={r[0]: bool(r[6]) for r in rows}, jobs=[job]
    )
    others = {
        endpoint_id
        for endpoint_id, users in (await job_destinations.chosen_by(session)).items()
        if any((kind, job_id) != (job.kind, job.id) for kind, job_id, _ in users)
    }
    return [
        ResultDestinationOut(
            id=r[0],
            kind=r[1],
            url=r[2],
            worksheet=integrations.sheet_worksheet(r[3] or {})
            if r[1] == integrations.SHEET_KIND
            else None,
            name=integrations.sheet_name(r[3] or {}),
            # A sheet and LeadSquared keep their connection's id there; a webhook its secret.
            credential_id=UUID(r[4]) if r[1] != integrations.WEBHOOK_KIND and r[4] else None,
            events=list(r[5] or []),
            enabled=for_whom.takes(r[0], job),
            every_call=bool(r[6]),
            shared=bool(r[6]) or r[0] in others,
        )
        for r in rows
    ]


async def _read(session: AsyncSession, job: Job) -> JobIntegrationsOut:
    notes = await read_notes(session, job.kind, job.id)
    allowed = await service.actions_enabled(session, agent_id=notes.agent_id)
    stopped = await stopped_actions(session)
    person = (await words_here(session)).person
    headings = {**dict(RESULT_COLUMNS), "lead_id": integrations.person_id_heading(person)}
    return JobIntegrationsOut(
        agent_id=notes.agent_id,
        agent_name=notes.agent_name,
        actions=[
            _action_out(
                one,
                allowed=allowed,
                why=_why_stopped(stopped, one, job),
            )
            for one in await jobs.job_actions(session, agent_id=notes.agent_id, job=job)
        ],
        results=await _results(session, job),
        columns=[
            *(
                ColumnOut(field=f"{integrations.FIELDS_KEY}.{f.key}", heading=f.label)
                for f in with_core(notes.fields)
            ),
            *(ColumnOut(field=field, heading=heading) for field, heading in headings.items()),
        ],
    )


async def _audit(
    session: AsyncSession,
    principal: Principal,
    request: Request,
    *,
    action: str,
    job: Job,
    summary: dict[str, Any],
) -> None:
    await write_audit(
        session,
        action=action,
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="campaign" if job.kind == "campaign" else "inbound_line",
        object_id=str(job.id),
        ip=client_request_ip(request),
        summary=summary,
    )


@router.get(
    "/{kind}/{job_id}",
    response_model=JobIntegrationsOut,
    openapi_extra=permission_meta("org:read"),
    summary="What a campaign or line uses during its calls, and where its results go",
)
async def read_job_integrations(
    kind: JobKind, job_id: UUID, session: Session, _: Reader
) -> JobIntegrationsOut:
    return await _read(session, Job(kind, job_id))


@router.put(
    "/{kind}/{job_id}/actions/{tool_id}/enabled",
    response_model=JobIntegrationsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Use an integration on this campaign's or line's calls, or stop",
)
async def switch_job_action(
    kind: JobKind,
    job_id: UUID,
    tool_id: UUID,
    payload: SwitchIn,
    session: Session,
    request: Request,
    principal: Writer,
) -> JobIntegrationsOut:
    if payload.enabled:
        assert_view_as_may(principal, "actions.switch_on")
    job = Job(kind, job_id)
    await agent_tools.switch_on_job(session, job=job, tool_id=tool_id, enabled=payload.enabled)
    await _audit(
        session,
        principal,
        request,
        action="job_action.enabled" if payload.enabled else "job_action.disabled",
        job=job,
        summary={"action_tool_id": str(tool_id)},
    )
    return await _read(session, job)


@router.put(
    "/{kind}/{job_id}/actions/{tool_id}",
    response_model=JobIntegrationsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Set an integration differently for this campaign or line",
)
async def change_job_action(
    kind: JobKind,
    job_id: UUID,
    tool_id: UUID,
    payload: ToolFields,
    session: Session,
    request: Request,
    principal: Writer,
) -> JobIntegrationsOut:
    job = Job(kind, job_id)
    changed = await agent_tools.change_on_job(
        session,
        job=job,
        tool_id=tool_id,
        impersonating=principal.impersonating,
        values=values_of(payload),
    )
    await _audit(
        session,
        principal,
        request,
        action="job_action.changed",
        job=job,
        summary={
            "action_tool_id": str(tool_id),
            "changed": ",".join(changed.changed_here),
            "enabled": str(changed.on_here),
        },
    )
    return await _read(session, job)


@router.post(
    "/{kind}/{job_id}/actions/{tool_id}/use-shared",
    response_model=JobIntegrationsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Go back to the shared settings",
)
async def job_action_use_shared(
    kind: JobKind,
    job_id: UUID,
    tool_id: UUID,
    session: Session,
    request: Request,
    principal: Writer,
) -> JobIntegrationsOut:
    job = Job(kind, job_id)
    await agent_tools.change_on_job(
        session, job=job, tool_id=tool_id, impersonating=principal.impersonating, values=None
    )
    await _audit(
        session,
        principal,
        request,
        action="job_action.shared_settings",
        job=job,
        summary={"action_tool_id": str(tool_id)},
    )
    return await _read(session, job)


@router.post(
    "/{kind}/{job_id}/actions/{tool_id}/test",
    response_model=TestActionOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Run it once for real, as this campaign or line set it up",
)
async def test_job_action(
    kind: JobKind,
    job_id: UUID,
    tool_id: UUID,
    payload: TestActionIn,
    session: Session,
    principal: Writer,
) -> TestActionOut:
    """`actions/routes.test_action` for one job, held to the same view-as rule: a stored key
    goes nowhere the owner has not switched on."""
    job = Job(kind, job_id)
    notes = await read_notes(session, kind, job_id)
    held = await jobs.job_actions(session, agent_id=notes.agent_id, job=job)
    one = next((a for a in held if a.tool.id == tool_id), None)
    if one is None:
        raise ProblemError.not_found("Action")
    if one.tool.credential_id is not None and not one.tool.enabled:
        assert_view_as_may(principal, "actions.test_unapproved")
    result = await execute_action(
        session,
        tool=one.tool,
        received=payload.values,
        source="test",
        call=CallFacts(
            call_ref=f"test-{uuid7()}",
            caller_e164=normalize_phone(payload.test_phone or "") or payload.test_phone,
            direction="test",
            job_id=job_id,
        ),
    )
    return TestActionOut(ok=result.ok, status=result.status, payload=result.payload)


@router.put(
    "/{kind}/{job_id}/results/{endpoint_id}",
    response_model=JobIntegrationsOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Send this campaign's or line's results there, or stop",
)
async def choose_result_destination(
    kind: JobKind,
    job_id: UUID,
    endpoint_id: UUID,
    payload: SwitchIn,
    session: Session,
    request: Request,
    principal: Owner,
) -> JobIntegrationsOut:
    job = Job(kind, job_id)
    await job_destinations.choose(
        session, job=job, endpoint_id=endpoint_id, enabled=payload.enabled
    )
    await _audit(
        session,
        principal,
        request,
        action="job_destination.on" if payload.enabled else "job_destination.off",
        job=job,
        summary={"endpoint_id": str(endpoint_id)},
    )
    return await _read(session, job)


__all__ = ["router"]
