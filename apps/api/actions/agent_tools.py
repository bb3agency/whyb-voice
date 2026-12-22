"""An agent's in-call actions, changed: the writes behind the Actions tab's buttons and Pip's
`agent_action_*` tools (D-700, D-893).

An action is set up once for the business (`actions/setups.py`, D-1155), an agent is allowed to
use it, and each campaign and line may switch it off or change it (`actions/jobs.py`, D-1178).
Every agent a change reaches is re-synced, and that covers its campaigns and lines.

Each function is the service step plus the re-sync of the live agent's vendor actions
(`reliability/engine_actions.sync_client_actions_now`), so a switched-off action leaves a live
agent in the same request whichever door changed it. The audit row stays with the caller:
the route writes its own, and Pip's framework writes the tool's.

View-as (D-587, D-700): an operator may set an action up and switch it off, never switch one
on, so an action an operator adds or edits is left off. `impersonating` carries that.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import jobs, service, setups
from apps.api.campaigns.job_ref import Job
from apps.api.core.errors import ProblemError
from apps.api.reliability.engine_actions import sync_client_actions_now


async def assert_agent(session: AsyncSession, agent_id: UUID) -> None:
    """The agent must belong to this tenant (RLS) and exist. A tool for an agent the caller
    cannot see is 404, indistinguishable from one that never existed."""
    row = (
        await session.execute(
            text("SELECT 1 FROM agents WHERE id = :id AND deleted_at IS NULL"), {"id": agent_id}
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Agent")


async def sync_agents(session: AsyncSession, agent_ids: Iterable[UUID]) -> None:
    """Every agent a change reached follows at once. One over its limit refuses the whole
    change, named, because the owner may be looking at a different agent's page."""
    for agent_id in agent_ids:
        try:
            await sync_client_actions_now(session, agent_id=agent_id)
        except ProblemError as refused:
            if refused.code != "client_actions_over_limit":
                raise
            name = (
                await session.execute(
                    text("SELECT name FROM agents WHERE id = :id"), {"id": agent_id}
                )
            ).scalar_one()
            raise ProblemError.business_rule(
                refused.code,
                f"{name}: {refused.detail}",
                remediation="Switch off an action that agent uses less, then try again.",
            ) from refused


async def save_setup(
    session: AsyncSession, *, setup_id: UUID, impersonating: bool, values: dict[str, Any]
) -> setups.Saved:
    """Change a shared set-up. Every live agent it reached follows in the same request."""
    saved = await setups.save(session, setup_id=setup_id, leave_off=impersonating, values=values)
    await sync_agents(session, saved.changed)
    return saved


async def start_using(
    session: AsyncSession, *, agent_id: UUID, setup_id: UUID, impersonating: bool
) -> service.LoadedTool:
    """One press on "Ready to switch on". Left off under view-as, as a new action is."""
    await assert_agent(session, agent_id)
    tool = await setups.use(
        session, agent_id=agent_id, setup_id=setup_id, enabled=not impersonating
    )
    if tool.enabled:
        await service.wake(session, agent_id=agent_id, keep=tool.id)
    await sync_agents(session, [agent_id])
    return tool


async def use_shared(
    session: AsyncSession, *, agent_id: UUID, tool_id: UUID, impersonating: bool
) -> service.LoadedTool:
    await assert_agent(session, agent_id)
    tool = await setups.use_shared(
        session, agent_id=agent_id, tool_id=tool_id, leave_off=impersonating
    )
    await sync_agents(session, [agent_id])
    return tool


async def set_every_agent(session: AsyncSession, *, setup_id: UUID, enabled: bool) -> setups.Spread:
    """The caller checks view-as may switch ON (`actions.switch_on`)."""
    spread = await setups.set_every_agent(session, setup_id=setup_id, enabled=enabled)
    await sync_agents(session, spread.changed)
    return spread


async def switch_action(
    session: AsyncSession, *, agent_id: UUID, tool_id: UUID, enabled: bool
) -> service.LoadedTool:
    """One action on or off. The caller checks view-as may switch ON (`actions.switch_on`)."""
    await assert_agent(session, agent_id)
    if enabled:
        wanted = await service.get_agent_tool(session, agent_id=agent_id, tool_id=tool_id)
        if wanted is not None:
            await setups.refuse_a_second(session, agent_id=agent_id, wanted=wanted)
    if not await service.set_enabled(session, agent_id=agent_id, tool_id=tool_id, enabled=enabled):
        raise ProblemError.not_found("Action")
    if enabled:
        await service.wake(session, agent_id=agent_id, keep=tool_id)
    await sync_client_actions_now(session, agent_id=agent_id)
    tool = await service.get_agent_tool(session, agent_id=agent_id, tool_id=tool_id)
    assert tool is not None
    return tool


async def switch_all(session: AsyncSession, *, agent_id: UUID, enabled: bool) -> None:
    """The agent's master "Enable actions" switch."""
    await assert_agent(session, agent_id)
    await service.set_actions_enabled(session, agent_id=agent_id, enabled=enabled)
    await sync_client_actions_now(session, agent_id=agent_id)


async def remove_action(session: AsyncSession, *, agent_id: UUID, tool_id: UUID) -> None:
    """This agent stops using it. The set-up stays, ready for any agent to use."""
    await assert_agent(session, agent_id)
    tool = await service.get_agent_tool(session, agent_id=agent_id, tool_id=tool_id)
    if tool is None or not await service.delete_tool(session, agent_id=agent_id, tool_id=tool_id):
        raise ProblemError.not_found("Action")
    await setups.forget_if_unusable(session, tool.setup_id)
    await sync_client_actions_now(session, agent_id=agent_id)


async def switch_on_job(
    session: AsyncSession, *, job: Job, tool_id: UUID, enabled: bool
) -> jobs.JobAction:
    """One action on or off for one campaign or line. The caller checks view-as may switch ON."""
    done = await jobs.switch(session, job=job, tool_id=tool_id, enabled=enabled)
    await sync_client_actions_now(session, agent_id=done.shared.agent_id)
    return done


async def change_on_job(
    session: AsyncSession,
    *,
    job: Job,
    tool_id: UUID,
    impersonating: bool,
    values: dict[str, Any] | None,
) -> jobs.JobAction:
    """This campaign's or line's own version of an action, or None to go back to the shared
    one. Left off after an operator's change, as a new action is."""
    done = (
        await jobs.use_shared(session, job=job, tool_id=tool_id, leave_off=impersonating)
        if values is None
        else await jobs.change(
            session, job=job, tool_id=tool_id, leave_off=impersonating, values=values
        )
    )
    await sync_client_actions_now(session, agent_id=done.shared.agent_id)
    return done


__all__ = [
    "assert_agent",
    "change_on_job",
    "remove_action",
    "save_setup",
    "set_every_agent",
    "start_using",
    "switch_action",
    "switch_all",
    "switch_on_job",
    "sync_agents",
    "use_shared",
]
