"""What one campaign or inbound line does with its agent's actions (D-1178).

Three levels, one question each. Integrations: is the account connected, and what is the shared
set-up. The agent: may it use this at all. The campaign or line: is it on here, and what is
different here (its own spreadsheet, calendar, message, amount, hours).

NO ROW MEANS ON, AS SHARED, so a new campaign or line works at once and no creation path has to
remember to write anything. What keeps a newly allowed action out of the campaigns and lines an
agent already has is a row that is off, written when the agent's switch goes on
(`service.set_enabled`).

A JOB KEEPS ONLY WHAT IT CHANGED (`own_settings`), laid over the agent's action on read. A later
edit to the shared set-up therefore reaches everything it left alone. Where the result would no
longer work, `keep_working` pins what the job was using before the edit.

A call that belongs to no campaign or line (one lead rung by hand, an agent's own test call) has
`job=None` and uses the agent's action as it stands.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass, replace
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import ActionToolSpec

from apps.api.actions import service
from apps.api.actions.service import LoadedTool
from apps.api.actions.settings import arguments, differences, settings_of
from apps.api.campaigns.job_ref import Job, JobKind, agent_of_job, job_column
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.base import uuid7

log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class JobAction:
    """One of the agent's actions as this job uses it: `tool` has the job's own settings in it,
    and its `enabled` is the agent's AND the job's."""

    tool: LoadedTool
    #: The agent's action, which the job's settings are laid over.
    shared: LoadedTool
    #: The job's own switch, whatever the agent's says.
    on_here: bool
    changed_here: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class JobUse:
    """A campaign or line that uses an action."""

    kind: JobKind
    id: UUID
    name: str


@dataclass(frozen=True, slots=True)
class _Row:
    enabled: bool
    own: tuple[str, ...]
    settings: dict[str, Any]
    credential_id: UUID | None


def _laid_over(tool: LoadedTool, row: _Row | None) -> LoadedTool:
    if row is None or not row.own:
        return tool
    base = settings_of(tool)
    mine = {
        **row.settings,
        "credential_id": None if row.credential_id is None else str(row.credential_id),
    }
    merged = {**base, **{k: mine[k] for k in row.own if k in mine}}
    return replace(tool, **arguments(merged, kind=tool.kind, name=tool.name))


def _joined(tool: LoadedTool, row: _Row | None) -> JobAction:
    on_here = row is None or row.enabled
    return JobAction(
        tool=replace(_laid_over(tool, row), enabled=tool.enabled and on_here),
        shared=tool,
        on_here=on_here,
        changed_here=() if row is None else row.own,
    )


# ---------------------------------------------------------------- reading ----


async def _rows(session: AsyncSession, job: Job) -> dict[UUID, _Row]:
    rows = await session.execute(
        text(
            "SELECT tool_id, enabled, own_settings, settings, credential_id FROM job_actions "
            f"WHERE {job_column(job.kind)} = :job"
        ),
        {"job": job.id},
    )
    return {r[0]: _Row(bool(r[1]), tuple(r[2] or ()), r[3] or {}, r[4]) for r in rows}


async def job_actions(session: AsyncSession, *, agent_id: UUID, job: Job) -> list[JobAction]:
    """Every action the agent has, as this job uses it."""
    rows = await _rows(session, job)
    tools = await service.list_tools(session, agent_id=agent_id)
    return [_joined(tool, rows.get(tool.id)) for tool in tools]


async def tools_for(session: AsyncSession, *, agent_id: UUID, job: Job | None) -> list[LoadedTool]:
    """The agent's actions as a call of this job, or of none, runs them."""
    if job is None:
        return await service.list_tools(session, agent_id=agent_id)
    return [a.tool for a in await job_actions(session, agent_id=agent_id, job=job)]


async def in_call_tools(
    session: AsyncSession, *, agent_id: UUID, job: Job | None
) -> list[LoadedTool]:
    """The during-call actions live on this job's calls: the set an engine registers, and the
    set an in-call door will execute from."""
    if not await service.actions_enabled(session, agent_id=agent_id):
        return []
    return [
        tool
        for tool in await tools_for(session, agent_id=agent_id, job=job)
        if tool.enabled and tool.trigger == "during_call"
    ]


async def in_call_tool(
    session: AsyncSession, *, agent_id: UUID, job: Job | None, name: str
) -> LoadedTool | None:
    """One live during-call action by its name, or None. One switched off anywhere is not
    callable even if a stale vendor registration still points at it."""
    tools = await in_call_tools(session, agent_id=agent_id, job=job)
    return next((t for t in tools if t.name == name), None)


async def tool_for(session: AsyncSession, *, tool_id: UUID, job: Job | None) -> LoadedTool | None:
    """One action by id with the job's settings in it, for a job queued during the call."""
    tool = await service.get_tool(session, tool_id=tool_id)
    if tool is None or job is None:
        return tool
    return _laid_over(tool, (await _rows(session, job)).get(tool_id))


async def declare(
    session: AsyncSession, *, agent_id: UUID, job: Job | None
) -> tuple[ActionToolSpec, ...]:
    """The during-call tools to declare to the engine at publish, or empty."""
    return tuple(
        service.to_spec(tool) for tool in await in_call_tools(session, agent_id=agent_id, job=job)
    )


async def used_in(session: AsyncSession, *, agent_id: UUID) -> dict[UUID, list[JobUse]]:
    """The campaigns and lines that use each of an agent's actions, for the question before one
    is switched off. One that is over or archived makes no more calls and is not named."""
    rows = await session.execute(
        text(
            "SELECT t.id, 'campaign', c.id, c.name, c.created_at FROM campaigns c "
            "JOIN action_tools t ON t.agent_id = c.agent_id "
            "LEFT JOIN job_actions j ON j.tool_id = t.id AND j.campaign_id = c.id "
            "WHERE c.agent_id = :agent AND c.archived_at IS NULL AND "
            "c.status NOT IN ('completed', 'cancelled') AND COALESCE(j.enabled, true) "
            "UNION ALL "
            "SELECT t.id, 'line', l.id, l.name, l.created_at FROM inbound_lines l "
            "JOIN action_tools t ON t.agent_id = l.agent_id "
            "LEFT JOIN job_actions j ON j.tool_id = t.id AND j.inbound_line_id = l.id "
            "WHERE l.agent_id = :agent AND l.archived_at IS NULL AND COALESCE(j.enabled, true) "
            "ORDER BY 5, 3"
        ),
        {"agent": agent_id},
    )
    out: dict[UUID, list[JobUse]] = {}
    for tool_id, kind, job_id, name, _ in rows:
        out.setdefault(tool_id, []).append(
            JobUse("campaign" if kind == "campaign" else "line", job_id, str(name))
        )
    return out


# ---------------------------------------------------------------- writing ----


async def _write(
    session: AsyncSession,
    job: Job,
    tool: LoadedTool,
    *,
    enabled: bool,
    own: Sequence[str],
    values: dict[str, Any],
) -> None:
    credential = values.get("credential_id") if "credential_id" in own else None
    column = job_column(job.kind)
    await session.execute(
        text(
            f"INSERT INTO job_actions (id, tenant_id, tool_id, {column}, enabled, "
            "own_settings, settings, credential_id) VALUES (:id, :tid, :tool, :job, :on, :own, "
            "CAST(:settings AS jsonb), :cred) "
            f"ON CONFLICT ({column}, tool_id) WHERE {column} IS NOT NULL DO UPDATE SET "
            "enabled = EXCLUDED.enabled, own_settings = EXCLUDED.own_settings, "
            "settings = EXCLUDED.settings, credential_id = EXCLUDED.credential_id, "
            "updated_at = now()"
        ),
        {
            "id": uuid7(),
            "tid": tool.tenant_id,
            "tool": tool.id,
            "job": job.id,
            "on": enabled,
            "own": list(own),
            "settings": json.dumps({k: values[k] for k in own if k != "credential_id"}),
            "cred": credential,
        },
    )
    await _name_what_is_off(session, job)


async def _name_what_is_off(session: AsyncSession, job: Job) -> None:
    """The release before this one reads the names; it must still honour them after a rollback."""
    if job.kind != "line":
        return
    await session.execute(
        text(
            "UPDATE inbound_lines SET updated_at = now(), actions_off = ARRAY("
            "SELECT t.name FROM job_actions j JOIN action_tools t ON t.id = j.tool_id "
            "WHERE j.inbound_line_id = :line AND NOT j.enabled ORDER BY t.name) "
            "WHERE id = :line"
        ),
        {"line": job.id},
    )


async def _held(session: AsyncSession, job: Job, tool_id: UUID) -> tuple[LoadedTool, _Row | None]:
    agent_id = await agent_of_job(session, job)
    tool = await service.get_agent_tool(session, agent_id=agent_id, tool_id=tool_id)
    if tool is None:
        raise ProblemError.not_found("Action")
    return tool, (await _rows(session, job)).get(tool_id)


async def switch(session: AsyncSession, *, job: Job, tool_id: UUID, enabled: bool) -> JobAction:
    """On or off for this campaign or line. Its own settings are kept either way."""
    tool, row = await _held(session, job, tool_id)
    if enabled and not (
        tool.enabled and await service.actions_enabled(session, agent_id=tool.agent_id)
    ):
        raise ProblemError.business_rule(
            "action_not_allowed_for_agent",
            "This agent is not allowed to use that yet.",
            remediation="Switch it on under Actions on the agent's page, then choose it here.",
        )
    own = () if row is None else row.own
    laid = settings_of(_laid_over(tool, row))
    await _write(session, job, tool, enabled=enabled, own=own, values=laid)
    return _joined(tool, (await _rows(session, job))[tool_id])


async def change(
    session: AsyncSession, *, job: Job, tool_id: UUID, leave_off: bool, values: dict[str, Any]
) -> JobAction:
    """Save this campaign's or line's own version. Only what differs from the shared set-up is
    kept as its own. `leave_off` is an operator's edit (D-587): the owner switches it on."""
    tool, row = await _held(session, job, tool_id)
    # What it is, when it runs and its name on calls are the agent's.
    values = {**values, "kind": tool.kind, "name": tool.name, "trigger": tool.trigger}
    await service.assert_usable(session, agent_id=tool.agent_id, previous=tool, **values)
    wanted = settings_of(replace(tool, **values))
    await _write(
        session,
        job,
        tool,
        enabled=(row is None or row.enabled) and not leave_off,
        own=differences(wanted, settings_of(tool)),
        values=wanted,
    )
    return _joined(tool, (await _rows(session, job))[tool_id])


async def use_shared(
    session: AsyncSession, *, job: Job, tool_id: UUID, leave_off: bool
) -> JobAction:
    """Back to the shared set-up: everything this campaign or line changed is dropped."""
    tool, row = await _held(session, job, tool_id)
    on = (row is None or row.enabled) and not leave_off
    await _write(session, job, tool, enabled=on, own=(), values={})
    return _joined(tool, (await _rows(session, job))[tool_id])


async def keep_working(session: AsyncSession, *, was: LoadedTool, now: LoadedTool) -> None:
    """After an agent's action changed: a job whose own settings no longer fit the new one keeps
    exactly what its calls were using. An edit to the shared set-up must not break a campaign."""
    rows = await session.execute(
        text(
            "SELECT campaign_id, inbound_line_id, enabled, own_settings, settings, credential_id "
            "FROM job_actions WHERE tool_id = :tool AND own_settings <> '{}' FOR UPDATE"
        ),
        {"tool": now.id},
    )
    for r in rows.all():
        job = Job.of(campaign_id=r[0], inbound_line_id=r[1])
        assert job is not None
        row = _Row(bool(r[2]), tuple(r[3]), r[4] or {}, r[5])
        after = _laid_over(now, row)
        try:
            await service.assert_usable(
                session,
                agent_id=now.agent_id,
                previous=now,
                vet_urls=False,
                **arguments(settings_of(after), kind=now.kind, name=now.name),
            )
            own = [k for k in row.own if settings_of(after).get(k) != settings_of(now).get(k)]
            kept = settings_of(after)
        except ProblemError as refused:
            log.info(
                "job_action_kept_its_settings",
                extra={"tool_id": str(now.id), "job_id": str(job.id), "code": refused.code},
            )
            kept = settings_of(_laid_over(was, row))
            own = differences(kept, settings_of(now))
        await _write(session, job, now, enabled=row.enabled, own=own, values=kept)


async def follow_agent(
    session: AsyncSession, *, job: Job, from_agent: UUID, to_agent: UUID
) -> None:
    """A campaign or line given another agent keeps what it chose for itself: its switch and its
    own settings move to the new agent's action of the same shared set-up. Without this a line's
    own calendar silently became the shared one, and what it had switched off came back on. The
    old agent's rows stay, for a move that is put back."""
    pairs = (
        "FROM action_tools o JOIN action_tools n ON n.setup_id = o.setup_id "
        f"LEFT JOIN job_actions j ON j.tool_id = o.id AND j.{job_column(job.kind)} = :job "
        "WHERE o.agent_id = :old AND n.agent_id = :new AND (o.enabled OR j.id IS NOT NULL)"
    )
    params = {"job": job.id, "old": from_agent, "new": to_agent}
    # What it chose the last time it was with the new agent is older than what it uses now.
    await session.execute(
        text(
            f"DELETE FROM job_actions WHERE {job_column(job.kind)} = :job "
            f"AND tool_id IN (SELECT n.id {pairs})"
        ),
        params,
    )
    await session.execute(
        text(
            f"INSERT INTO job_actions (id, tenant_id, tool_id, {job_column(job.kind)}, enabled, "
            "own_settings, settings, credential_id) SELECT gen_random_uuid(), j.tenant_id, n.id, "
            f":job, j.enabled, j.own_settings, j.settings, j.credential_id {pairs} "
            "AND j.id IS NOT NULL"
        ),
        params,
    )
    await _name_what_is_off(session, job)


async def own_versions(session: AsyncSession, *, kind: str) -> list[tuple[Job, JobAction]]:
    """Every campaign's and line's own version of an action of this kind."""
    rows = await session.execute(
        text(
            "SELECT j.campaign_id, j.inbound_line_id, j.tool_id, j.enabled, j.own_settings, "
            "j.settings, j.credential_id FROM job_actions j "
            "JOIN action_tools t ON t.id = j.tool_id AND t.kind = :kind "
            "WHERE j.own_settings <> '{}' ORDER BY j.id FOR UPDATE OF j"
        ),
        {"kind": kind},
    )
    out: list[tuple[Job, JobAction]] = []
    for r in rows.all():
        job = Job.of(campaign_id=r[0], inbound_line_id=r[1])
        tool = await service.get_tool(session, tool_id=r[2])
        if job is not None and tool is not None:
            row = _Row(bool(r[3]), tuple(r[4]), r[5] or {}, r[6])
            out.append((job, _joined(tool, row)))
    return out


async def keep_as(
    session: AsyncSession,
    *,
    job: Job,
    was: JobAction,
    config: dict[str, Any],
    params: list[dict[str, Any]],
) -> None:
    """Leave a job's version with these settings, whatever its agent's action says by now."""
    now = await service.get_tool(session, tool_id=was.tool.id)
    if now is None:
        return
    wanted = settings_of(replace(was.tool, config=config, params=params))
    own = differences(wanted, settings_of(now))
    await _write(session, job, now, enabled=was.on_here, own=own, values=wanted)


__all__ = [
    "Job",
    "JobAction",
    "JobUse",
    "change",
    "declare",
    "follow_agent",
    "in_call_tool",
    "in_call_tools",
    "job_actions",
    "keep_as",
    "keep_working",
    "own_versions",
    "switch",
    "tool_for",
    "tools_for",
    "use_shared",
    "used_in",
]
