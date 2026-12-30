"""An action is set up once for the business, and its agents use it (D-1155).

`action_setups` holds what the owner set up. `action_tools` holds one row per agent that uses
it, with every value in it: that row is what publishing, the in-call door, the background job,
Follow-ups and the run log read. This module is the one writer that keeps the two the same.

THE AGENT'S ROW HOLDS VALUES, NOT A REFERENCE RESOLVED ON READ. A call never pays a join or a
merge, and the release before this one runs on the same rows after a rollback. What it costs is
a copy to keep in step, which is why every edit comes through `save`.

AN AGENT ONLY ALLOWS (D-1178). What differs belongs to a campaign or line (`actions/jobs.py`).
An agent that was given settings of its own before that keeps them, named in `own_settings`
(`settings.settings_of`'s names), until its owner presses "Use the shared one"; nothing gives an
agent new ones, except an edit it could not take. The name on calls is not a setting: it is
unique per agent, so two agents may need two names for one set-up.

WHAT IS NEVER SPREAD. A WhatsApp, a payment link, and a client's own address that is POSTed to
are switched on agent by agent (`may_be_for_every_agent`). We cannot see what a POST does at
the other end, so it is treated as one that messages or charges; a GET only reads.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import jobs, service
from apps.api.actions.models import PER_AGENT_KINDS
from apps.api.actions.service import LoadedTool
from apps.api.actions.settings import arguments, differences, settings_of
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.base import uuid7

if TYPE_CHECKING:
    from apps.api.whatsapp.caller_messages import CallerMessage

log = get_logger(__name__)

#: Jobs one agent does one way: a second calendar or a second look-up beside the first would
#: give the model two tools for the same thing.
_ONE_PER_AGENT: Final = frozenset({"calendar", "caller_lookup"})


@dataclass(frozen=True, slots=True)
class Setup:
    id: UUID
    tenant_id: UUID
    kind: str
    provider: str | None
    name: str
    description: str
    trigger: str
    pre_call_message: str | None
    credential_id: UUID | None
    config: dict[str, Any]
    params: list[dict[str, Any]]
    every_agent: bool


@dataclass(frozen=True, slots=True)
class Use:
    """One live agent holding a set-up; `enabled` when it may use it on calls."""

    agent_id: UUID
    agent_name: str
    tool_id: UUID
    enabled: bool


@dataclass(frozen=True, slots=True)
class Saved:
    """What a change to a shared set-up did: the agents whose live actions changed, and by name
    the ones that kept what they had or were switched off by it."""

    setup: Setup
    changed: tuple[UUID, ...]
    kept: tuple[str, ...] = ()
    switched_off: tuple[str, ...] = ()


@dataclass(slots=True)
class Spread:
    """What "All my agents" did, by name; `changed` is the agents to bring up to date."""

    changed: list[UUID] = field(default_factory=list)
    #: Already does this job with its own set-up, so it was left alone.
    has_own: list[str] = field(default_factory=list)
    #: Cannot use it (it does not note a detail the action sends), or has actions turned off.
    left: list[str] = field(default_factory=list)


# ---------------------------------------------------------------- reading ----

_COLUMNS: Final = (
    "id, tenant_id, kind, provider, name, description, trigger, pre_call_message, "
    "credential_id, config, params, every_agent"
)


def _setup(r: Any) -> Setup:
    return Setup(
        id=r[0],
        tenant_id=r[1],
        kind=str(r[2]),
        provider=r[3],
        name=str(r[4]),
        description=str(r[5]),
        trigger=str(r[6]),
        pre_call_message=r[7],
        credential_id=r[8],
        config=r[9] or {},
        params=list(r[10] or []),
        every_agent=bool(r[11]),
    )


async def list_setups(session: AsyncSession) -> list[Setup]:
    rows = await session.execute(
        text(f"SELECT {_COLUMNS} FROM action_setups ORDER BY created_at, id")
    )
    return [_setup(r) for r in rows]


async def _locked(session: AsyncSession, setup_id: UUID) -> Setup:
    """The set-up, held until commit: an edit for all agents and an agent starting to use it
    take turns, so no agent is left with the values before the edit."""
    row = (
        await session.execute(
            text(f"SELECT {_COLUMNS} FROM action_setups WHERE id = :id FOR UPDATE"),
            {"id": setup_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Set-up")
    return _setup(row)


async def live_uses(session: AsyncSession) -> dict[UUID, list[Use]]:
    """Every set-up's live agents, by set-up. One its owner deleted, which archives it, is not
    one of them."""
    rows = await session.execute(
        text(
            "SELECT t.setup_id, a.id, a.name, t.id, t.enabled AND a.api_actions_enabled "
            "FROM action_tools t JOIN agents a ON a.id = t.agent_id "
            "WHERE a.deleted_at IS NULL AND a.archived_at IS NULL AND t.setup_id IS NOT NULL "
            "ORDER BY a.created_at, a.id"
        )
    )
    uses: dict[UUID, list[Use]] = {}
    for r in rows:
        uses.setdefault(r[0], []).append(Use(r[1], str(r[2]), r[3], bool(r[4])))
    return uses


def may_be_for_every_agent(kind: str, config: Mapping[str, Any]) -> bool:
    """May an owner switch this on for all agents at once, and for new ones? The module
    docstring says why a POST to the client's own address may not."""
    if kind in PER_AGENT_KINDS:
        return False
    return kind != "custom_api" or config.get("method") == "GET"


def offerable(kind: str, trigger: str, config: Mapping[str, Any]) -> bool:
    """May another agent start using it? Not the older after-call and sheet-writing ones,
    whose work has moved (D-966): they run where they are until their owner stops them."""
    return trigger == "during_call" and not (
        kind == "sheets" and config.get("operation") == "record"
    )


# ------------------------------------------------------- settings, compared ----


def alike(one: Setup, other: Setup) -> bool:
    """Do the two do exactly the same thing? Their names on calls may differ."""
    return one.kind == other.kind and settings_of(one) == settings_of(other)


# ---------------------------------------------------------------- writing ----


async def ensure_setup(session: AsyncSession, tool: LoadedTool) -> Setup:
    """The set-up behind an agent's action, locked. One the release before D-1155 wrote has
    none and is given its own."""
    if tool.setup_id is not None:
        return await _locked(session, tool.setup_id)
    setup_id = await service.insert_setup(session, tool_id=tool.id, tenant_id=tool.tenant_id)
    await _link(session, tool.id, setup_id=setup_id, own=())
    return await _locked(session, setup_id)


async def _link(
    session: AsyncSession, tool_id: UUID, *, setup_id: UUID, own: Sequence[str]
) -> None:
    await session.execute(
        text("UPDATE action_tools SET setup_id = :sid, own_settings = :own WHERE id = :id"),
        {"sid": setup_id, "own": list(own), "id": tool_id},
    )


async def _reread(session: AsyncSession, tool_id: UUID) -> LoadedTool:
    tool = await service.get_tool(session, tool_id=tool_id)
    assert tool is not None
    return tool


async def _names_on(session: AsyncSession, agent_id: UUID) -> set[str]:
    rows = await session.execute(
        text("SELECT name FROM action_tools WHERE agent_id = :aid"), {"aid": agent_id}
    )
    return {str(r[0]) for r in rows}


def _free_name(wanted: str, taken: set[str]) -> str:
    if wanted not in taken:
        return wanted
    n = 2
    while (name := f"{wanted[: 39 - len(str(n))]}_{n}") in taken:
        n += 1
    return name


async def create(session: AsyncSession, *, tenant_id: UUID, values: dict[str, Any]) -> Setup:
    """Set an action up for the business. No agent uses it until one is allowed to."""
    params, config = await service.assert_usable(session, agent_id=None, previous=None, **values)
    await service.room_for_a_setup(session, tenant_id=tenant_id)
    setup_id = uuid7()
    await service.write_setup(
        session,
        setup_id=setup_id,
        tenant_id=tenant_id,
        **{**values, "params": params, "config": config},
    )
    return await _locked(session, setup_id)


async def save(
    session: AsyncSession, *, setup_id: UUID, leave_off: bool, values: dict[str, Any]
) -> Saved:
    """Change the shared set-up. It reaches every agent, campaign and line that uses it, less
    what each changed for itself.

    An operator's edit switches the action off for every agent that has it, and takes back
    "every agent" (D-587): otherwise view-as could re-point a live action, its address and the
    key sent with it, without the owner ever switching that configuration on."""
    was = await _locked(session, setup_id)
    if values["kind"] != was.kind:
        raise ProblemError.business_rule(
            "action_kind_fixed",
            "A set-up cannot become a different kind of action.",
            remediation="Add the new one, then delete this one.",
        )
    params, config = await service.assert_usable(session, agent_id=None, previous=was, **values)
    await service.write_setup(
        session,
        setup_id=setup_id,
        tenant_id=was.tenant_id,
        **{**values, "params": params, "config": config},
    )
    now = await _locked(session, setup_id)
    spreads = may_be_for_every_agent(now.kind, now.config)
    if was.every_agent and (leave_off or not spreads):
        await session.execute(
            text("UPDATE action_setups SET every_agent = false WHERE id = :id"), {"id": setup_id}
        )
        now = await _locked(session, setup_id)
    # A look-up that now posts is a different thing to have on: each agent's owner switches it
    # on again, as they would have had to.
    became_per_agent = may_be_for_every_agent(was.kind, was.config) and not spreads
    names = {u.tool_id: u.agent_name for u in (await live_uses(session)).get(setup_id, [])}
    changed, kept, switched_off = list[UUID](), list[str](), list[str]()
    for tool in await _tools_of(session, setup_id):
        # A deleted agent's copy follows too, in case it is restored; only live ones are told.
        outcome = await _follow(session, tool, was=was, now=now)
        off = tool.enabled and outcome == "changed" and (leave_off or became_per_agent)
        if off:
            await service.set_enabled(
                session, agent_id=tool.agent_id, tool_id=tool.id, enabled=False
            )
        name = names.get(tool.id)
        if name is None:
            continue
        if outcome == "changed":
            changed.append(tool.agent_id)
        elif outcome == "kept":
            kept.append(name)
        if off:
            switched_off.append(name)
    return Saved(now, tuple(changed), kept=tuple(kept), switched_off=tuple(switched_off))


async def _tools_of(session: AsyncSession, setup_id: UUID) -> list[LoadedTool]:
    rows = await session.execute(
        text("SELECT id FROM action_tools WHERE setup_id = :sid ORDER BY created_at, id"),
        {"sid": setup_id},
    )
    return [await _reread(session, r[0]) for r in rows.all()]


async def _follow(
    session: AsyncSession, tool: LoadedTool, *, was: Setup, now: Setup
) -> Literal["same", "changed", "kept"]:
    """Bring another agent's copy up to an edited set-up, less the settings it keeps.

    One the result would not work on (it does not note a detail the action now sends, or its
    own setting no longer fits) keeps exactly what it had, as its own: an edit made on one
    agent's page must not break another agent's calls."""
    mine, shared = settings_of(tool), settings_of(now)
    merged = {**shared, **{k: mine[k] for k in tool.own_settings if k in mine}}
    name = tool.name
    if tool.name == was.name and now.name != was.name:
        name = _free_name(now.name, await _names_on(session, tool.agent_id) - {tool.name})
    if merged == mine and name == tool.name:
        return "same"
    try:
        updated = await service.update_tool(
            session,
            tool_id=tool.id,
            vet_urls=False,
            **arguments(merged, kind=now.kind, name=name),
        )
    except ProblemError as refused:
        log.info(
            "action_setup_edit_not_taken",
            extra={"agent_id": str(tool.agent_id), "tool_id": str(tool.id), "code": refused.code},
        )
        await _link(session, tool.id, setup_id=now.id, own=differences(mine, shared))
        return "kept"
    await jobs.keep_working(session, was=tool, now=updated)
    await _link(session, tool.id, setup_id=now.id, own=differences(settings_of(updated), shared))
    return "changed"


async def use_shared(
    session: AsyncSession, *, agent_id: UUID, tool_id: UUID, leave_off: bool
) -> LoadedTool:
    """ "Use the shared one": this agent drops the settings it kept for itself."""
    tool = await service.get_agent_tool(session, agent_id=agent_id, tool_id=tool_id)
    if tool is None:
        raise ProblemError.not_found("Action")
    setup = await ensure_setup(session, tool)
    updated = await service.update_tool(
        session,
        tool_id=tool_id,
        **arguments(settings_of(setup), kind=setup.kind, name=tool.name),
    )
    await jobs.keep_working(session, was=tool, now=updated)
    await _link(session, tool_id, setup_id=setup.id, own=())
    if leave_off and tool.enabled:
        await service.set_enabled(session, agent_id=agent_id, tool_id=tool_id, enabled=False)
    return await _reread(session, tool_id)


def _same_job(tool: LoadedTool, setup: Setup | LoadedTool) -> bool:
    return tool.kind == setup.kind and tool.config.get("operation") == setup.config.get("operation")


async def refuse_a_second(
    session: AsyncSession, *, agent_id: UUID, wanted: Setup | LoadedTool
) -> None:
    """A call books in one calendar and looks callers up in one place, so an agent has one of
    each switched on. One switched off is kept, with its settings, and is in nobody's way; nor
    are any while the agent's actions are off (`service.wake` switches those off by name)."""
    if wanted.kind not in _ONE_PER_AGENT or not await service.actions_enabled(
        session, agent_id=agent_id
    ):
        return
    tools = await service.list_tools(session, agent_id=agent_id)
    if any(t.enabled and t.id != wanted.id and _same_job(t, wanted) for t in tools):
        raise ProblemError.business_rule(
            "action_already_on_agent",
            "This agent already does this with another one.",
            remediation="Switch that one off first, then switch this one on.",
        )


async def use(
    session: AsyncSession, *, agent_id: UUID, setup_id: UUID, enabled: bool
) -> LoadedTool:
    """This agent starts using a set-up the business already has."""
    setup = await _locked(session, setup_id)
    tools = await service.list_tools(session, agent_id=agent_id)
    held = next((t for t in tools if t.setup_id == setup_id), None)
    if held is not None:
        # Pressed twice, or in two tabs: the same answer as the first press.
        if enabled and not held.enabled:
            await refuse_a_second(session, agent_id=agent_id, wanted=held)
            await service.set_enabled(session, agent_id=agent_id, tool_id=held.id, enabled=True)
        return await _reread(session, held.id)
    await refuse_a_second(session, agent_id=agent_id, wanted=setup)
    return await service.create_tool(
        session,
        tenant_id=setup.tenant_id,
        agent_id=agent_id,
        enabled=enabled,
        setup_id=setup.id,
        **arguments(
            settings_of(setup),
            kind=setup.kind,
            name=_free_name(setup.name, {t.name for t in tools}),
        ),
    )


async def set_every_agent(session: AsyncSession, *, setup_id: UUID, enabled: bool) -> Spread:
    """Make a set-up one for every agent, the ones there are and the ones to come, or stop
    giving it to new ones. Stopping takes it from nobody: each agent has its own switch."""
    setup = await _locked(session, setup_id)
    if enabled and not (
        may_be_for_every_agent(setup.kind, setup.config)
        and offerable(setup.kind, setup.trigger, setup.config)
    ):
        raise ProblemError.business_rule(
            "action_chosen_per_agent",
            "This can message customers, ask for money or change something in your own system, "
            "so each agent is chosen one by one.",
            remediation="Switch it on from each agent's own page.",
        )
    await session.execute(
        text("UPDATE action_setups SET every_agent = :on, updated_at = now() WHERE id = :id"),
        {"on": enabled, "id": setup_id},
    )
    spread = Spread()
    if not enabled:
        return spread
    agents = await session.execute(
        text(
            "SELECT id, name, api_actions_enabled FROM agents "
            "WHERE deleted_at IS NULL AND archived_at IS NULL ORDER BY created_at, id"
        )
    )
    for agent_id, name, master in agents.all():
        tools = await service.list_tools(session, agent_id=agent_id)
        held = next((t for t in tools if t.setup_id == setup_id), None)
        if held is None and any(_same_job(t, setup) for t in tools if t.kind != "custom_api"):
            spread.has_own.append(str(name))
            continue
        if not master and any(t.enabled for t in tools if t is not held):
            # Its owner turned actions off with others still set on: switching those back on
            # is not what was pressed.
            spread.left.append(str(name))
            continue
        if held is None or not held.enabled:
            try:
                await use(session, agent_id=agent_id, setup_id=setup_id, enabled=True)
            except ProblemError as refused:
                log.info(
                    "action_setup_not_taken",
                    extra={"agent_id": str(agent_id), "code": refused.code},
                )
                spread.left.append(str(name))
                continue
        elif master:
            continue
        if not master:
            await service.set_actions_enabled(session, agent_id=agent_id, enabled=True)
        spread.changed.append(agent_id)
    return spread


async def give_to_new_agent(session: AsyncSession, *, agent_id: UUID) -> int:
    """A new agent starts with the set-ups its owner made for every agent. One it cannot take
    is left for the owner to add: creating an agent never fails over an action."""
    rows = await session.execute(
        text("SELECT id FROM action_setups WHERE every_agent ORDER BY created_at, id")
    )
    given = 0
    for (setup_id,) in rows.all():
        try:
            await use(session, agent_id=agent_id, setup_id=setup_id, enabled=True)
            given += 1
        except ProblemError as refused:
            log.warning(
                "action_setup_not_given",
                extra={
                    "agent_id": str(agent_id),
                    "setup_id": str(setup_id),
                    "code": refused.code,
                },
            )
    if given:
        await service.set_actions_enabled(session, agent_id=agent_id, enabled=True)
    return given


async def merge(session: AsyncSession, *, setup_id: UUID, into: UUID) -> Setup:
    """Two set-ups that are the same become one, when the owner says so. The agents of the first
    move to the second; nothing about what they do changes."""
    # In one order whichever was pressed, so two presses cannot each hold the other's.
    held = {i: await _locked(session, i) for i in sorted({setup_id, into}, key=str)}
    mine, other = held[setup_id], held[into]
    tools = await _tools_of(session, setup_id)
    already = {t.agent_id for t in await _tools_of(session, into)}
    if setup_id == into or not alike(mine, other) or any(t.agent_id in already for t in tools):
        raise ProblemError.business_rule(
            "action_setups_differ",
            "The two are no longer the same, so they were not joined.",
            remediation="Open each one to see what is different.",
        )
    for tool in tools:
        await _link(session, tool.id, setup_id=into, own=tool.own_settings)
    if mine.every_agent and not other.every_agent:
        await session.execute(
            text("UPDATE action_setups SET every_agent = true WHERE id = :id"), {"id": into}
        )
    await session.execute(text("DELETE FROM action_setups WHERE id = :id"), {"id": setup_id})
    return await _locked(session, into)


async def forget_if_unusable(session: AsyncSession, setup_id: UUID | None) -> None:
    """After an agent's last use of it is removed, a set-up no agent may start using goes too:
    it could never be shown again."""
    if setup_id is None:
        return
    setup = await _locked(session, setup_id)
    if not offerable(setup.kind, setup.trigger, setup.config) and not await _tools_of(
        session, setup_id
    ):
        await session.execute(text("DELETE FROM action_setups WHERE id = :id"), {"id": setup_id})


async def forget(session: AsyncSession, *, setup_id: UUID) -> Setup:
    """Delete a set-up no agent has switched on, with the settings kept for those that had and
    for deleted ones, which would otherwise bring it back when restored."""
    setup = await _locked(session, setup_id)
    users = [u for u in (await live_uses(session)).get(setup_id, []) if u.enabled]
    if users:
        raise ProblemError.business_rule(
            "action_setup_in_use",
            f"{names_of([u.agent_name for u in users])} still "
            f"{'uses' if len(users) == 1 else 'use'} this.",
            remediation="Switch it off for each agent first.",
        )
    for tool in await _tools_of(session, setup_id):
        await service.delete_tool(session, agent_id=tool.agent_id, tool_id=tool.id)
    await session.execute(text("DELETE FROM action_setups WHERE id = :id"), {"id": setup_id})
    return setup


@dataclass(frozen=True, slots=True)
class CredentialUsage:
    credential_id: UUID
    agents: tuple[tuple[UUID, str], ...]
    actions: tuple[str, ...]
    sheets: int
    caller_messages: tuple[CallerMessage, ...] = ()
    #: Team WhatsApp numbers told of calls through it ("Tell my team").
    team_numbers: int = 0
    #: Live Follow-ups that send one of its messages.
    follow_ups: int = 0
    #: The business's bookings are kept in it (`appointments/calendar_sync`).
    bookings: bool = False


async def credential_usage(session: AsyncSession) -> list[CredentialUsage]:
    """What uses each connected account, for "Used by" and for the question before one is
    removed. A payment link uses two: the payment account and the WhatsApp it goes out on. The
    messages to callers that go out on an account now are counted too, as are the team's own
    WhatsApp alerts, the Follow-ups that send from it and the bookings kept in a calendar: no agent
    has a part in them, and they stop with it."""
    # Here, because `whatsapp.caller_messages` reaches back into the actions package.
    from apps.api.whatsapp.caller_messages import going_through

    rows = await session.execute(
        text(
            "SELECT c.id, a.id, a.name, t.name FROM integration_credentials c "
            "JOIN action_tools t ON t.credential_id = c.id "
            "OR t.config -> 'message' ->> 'credential_id' = c.id::text "
            # An account only a campaign or line chose for itself (D-1178).
            "OR EXISTS (SELECT 1 FROM job_actions j WHERE j.tool_id = t.id AND "
            "(j.credential_id = c.id "
            "OR j.settings -> 'config.message' ->> 'credential_id' = c.id::text)) "
            "JOIN agents a ON a.id = t.agent_id AND a.deleted_at IS NULL AND a.archived_at IS NULL "
            "ORDER BY c.created_at, c.id, a.created_at, a.id, t.created_at"
        )
    )
    agents: dict[UUID, dict[UUID, str]] = {}
    actions: dict[UUID, dict[str, None]] = {}
    for credential_id, agent_id, agent_name, action in rows:
        agents.setdefault(credential_id, {})[agent_id] = str(agent_name)
        actions.setdefault(credential_id, {})[str(action)] = None
    sheets = {
        r[0]: int(r[1])
        for r in await session.execute(
            text(
                "SELECT c.id, count(*) FROM integration_credentials c JOIN outbound_webhooks w "
                "ON w.secret_ref = c.id::text WHERE w.kind = 'google_sheets' AND w.active "
                "GROUP BY c.id"
            )
        )
    }
    messages = await going_through(session)
    team = {
        r[0]: int(r[1])
        for r in await session.execute(
            text(
                "SELECT whatsapp_credential_id, count(*) FROM team_alert_contacts "
                "WHERE whatsapp_credential_id IS NOT NULL AND removed_at IS NULL "
                "AND verified_at IS NOT NULL GROUP BY 1"
            )
        )
    }
    follow_ups = {
        r[0]: int(r[1])
        for r in await session.execute(
            text(
                "SELECT a.credential_id, count(DISTINCT f.id) FROM follow_ups f "
                "JOIN follow_up_versions v ON v.id = f.live_version_id "
                "JOIN whatsapp_templates t ON v.steps::text LIKE '%' || t.id::text || '%' "
                "JOIN whatsapp_accounts a ON a.id = t.account_id "
                "WHERE f.status = 'live' AND a.credential_id IS NOT NULL GROUP BY 1"
            )
        )
    }
    bookings = {
        r[0]: True
        for r in await session.execute(
            text(
                "SELECT credential_id FROM appointment_settings WHERE credential_id IS NOT NULL "
                "UNION SELECT credential_id FROM appointments WHERE credential_id IS NOT NULL "
                "AND starts_at > now() AND state <> 'cancelled'"
            )
        )
    }
    used = (agents, sheets, messages, team, follow_ups, bookings)
    return [
        CredentialUsage(
            credential_id=c,
            agents=tuple(agents.get(c, {}).items()),
            actions=tuple(actions.get(c, {})),
            sheets=sheets.get(c, 0),
            caller_messages=tuple(messages.get(c, ())),
            team_numbers=team.get(c, 0),
            follow_ups=follow_ups.get(c, 0),
            bookings=c in bookings,
        )
        for c in dict.fromkeys(credential for by in used for credential in by)
    ]


def names_of(names: Sequence[str]) -> str:
    """ "Varsha", "Varsha and Kiran", "Varsha, Kiran and 3 more"."""
    if len(names) <= 1:
        return "".join(names)
    if len(names) <= 3:
        return f"{', '.join(names[:-1])} and {names[-1]}"
    return f"{names[0]}, {names[1]} and {len(names) - 2} more"


__all__ = [
    "CredentialUsage",
    "Saved",
    "Setup",
    "Spread",
    "Use",
    "alike",
    "create",
    "credential_usage",
    "ensure_setup",
    "forget",
    "forget_if_unusable",
    "give_to_new_agent",
    "list_setups",
    "live_uses",
    "may_be_for_every_agent",
    "merge",
    "names_of",
    "offerable",
    "refuse_a_second",
    "save",
    "set_every_agent",
    "use",
    "use_shared",
]
