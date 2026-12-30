"""The script a live line or a going campaign says while its newest one was refused.

A Save is kept whatever the script checks find, and Put it live refuses a `block` finding
(`agents/script_gate`), so a holder on calls may hold a newer script that must not be on them. Its
engine agent is still written again by everything else that changes: its agent's voice, name or
settings, a notice, a deploy (`agents/live_apply`), the owner's test call. Each of those took the
saved script with it, and put on calls what the owner had just been told was not.

So they send the last version that went live instead, for as long as the newer one is refused and
that one is not. The holder's own stamp of when it last went live (`inbound_lines.published_at`,
`campaigns.engine_agent_at`) stays as it was then: it is what tells the two versions apart, and what
the line's "Last change not live" is read from.

A campaign that has ended gives its engine agent back and is lent one again for a call back it owes
(`campaigns/engine_agent.hold_for_direct_call`), so it has no such stamp: it says the newest version
that is not refused.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript

from apps.api.agents import script_checks
from apps.api.agents.script_heal import HolderKind, holder_lint_context

#: One read for the common answer: nothing was saved since it went live.
_LINE_SQL: Final = (
    "SELECT l.agent_id, l.script, l.published_at AS since, "
    "(SELECT v.script FROM script_versions v WHERE v.inbound_line_id = l.id "
    "AND v.created_at <= l.published_at ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS live "
    "FROM inbound_lines l WHERE l.id = :h AND l.engine_agent_ref IS NOT NULL "
    "AND EXISTS (SELECT 1 FROM script_versions n WHERE n.inbound_line_id = l.id "
    "AND n.created_at > l.published_at)"
)
_CAMPAIGN_SQL: Final = (
    "SELECT c.agent_id, c.script, c.engine_agent_at AS since, "
    "(SELECT v.script FROM script_versions v WHERE v.campaign_id = c.id "
    "AND v.created_at <= c.engine_agent_at ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS live "
    "FROM campaigns c WHERE c.id = :h AND c.engine_agent_ref IS NOT NULL "
    # As `service.CAMPAIGN_HOLDING_STATUSES`: a draft's engine agent rings its owner.
    "AND c.status IN ('running', 'paused') "
    "AND EXISTS (SELECT 1 FROM script_versions n WHERE n.campaign_id = c.id "
    "AND n.created_at > c.engine_agent_at)"
)


_ENDED_SQL: Final = (
    "SELECT agent_id, script FROM campaigns WHERE id = :h AND script IS NOT NULL "
    "AND status IN ('completed', 'cancelled')"
)
#: Bounded by `script_history.KEEP`.
_VERSIONS_SQL: Final = (
    "SELECT script, created_at FROM script_versions WHERE campaign_id = :h "
    "ORDER BY created_at DESC, id DESC"
)


async def _refused_by(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, agent_id: object
) -> Callable[[CallScript], bool]:
    lint = await holder_lint_context(session, kind, holder_id, UUID(str(agent_id)))
    return lambda script: bool(script_checks.blocking(script_checks.run(script, lint)))


async def _of_an_ended_campaign(
    session: AsyncSession, campaign_id: UUID
) -> tuple[CallScript, datetime] | None:
    row = (await session.execute(text(_ENDED_SQL), {"h": campaign_id})).first()
    if row is None:
        return None
    refused = await _refused_by(session, "campaign", campaign_id, row.agent_id)
    if not refused(CallScript.model_validate(row.script)):
        return None
    for version in (await session.execute(text(_VERSIONS_SQL), {"h": campaign_id})).all():
        earlier = CallScript.model_validate(version.script)
        if not refused(earlier):
            return earlier, version.created_at
    return None


async def _kept(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> tuple[CallScript, datetime] | None:
    sql = _CAMPAIGN_SQL if kind == "campaign" else _LINE_SQL
    row = (await session.execute(text(sql), {"h": holder_id})).first()
    if row is None:
        return await _of_an_ended_campaign(session, holder_id) if kind == "campaign" else None
    if not row.script or not row.live:
        return None
    refused = await _refused_by(session, kind, holder_id, row.agent_id)
    live = CallScript.model_validate(row.live)
    if not refused(CallScript.model_validate(row.script)) or refused(live):
        return None
    return live, row.since


async def kept_on_calls(
    session: AsyncSession, kind: HolderKind, holder_id: UUID
) -> CallScript | None:
    """The script to go on saying on calls, or None when the saved one is it."""
    kept = await _kept(session, kind, holder_id)
    return None if kept is None else kept[0]


_FILED_SQL: Final[dict[HolderKind, str]] = {
    "campaign": (
        "SELECT script, created_at FROM script_versions WHERE campaign_id = :h "
        "AND created_at <= :at ORDER BY created_at DESC, id DESC LIMIT 1"
    ),
    "line": (
        "SELECT script, created_at FROM script_versions WHERE inbound_line_id = :h "
        "AND created_at <= :at ORDER BY created_at DESC, id DESC LIMIT 1"
    ),
}


async def followed_at(
    session: AsyncSession, kind: HolderKind, holder_id: UUID, at: datetime
) -> CallScript | None:
    """The script a call that began `at` followed: the newest one saved by then, or, while that one
    is refused, the one kept on calls. None when the history does not reach back that far."""
    filed = (await session.execute(text(_FILED_SQL[kind]), {"h": holder_id, "at": at})).first()
    if filed is None:
        return None
    kept = await _kept(session, kind, holder_id)
    if kept is not None and filed.created_at > kept[1]:
        return kept[0]
    return CallScript.model_validate(filed.script)


async def names_follow(
    session: AsyncSession,
    kind: HolderKind,
    holder_id: UUID,
    *,
    tenant_id: UUID,
    old_name: str,
    new_name: str,
    business: str,
    reason: str,
) -> None:
    """Its agent's new name, or a new agent's, in the script kept on calls, as a version of its
    own: the calls say the name in the notices and in this script's opening. Before the saved
    script follows, whose own version is the newer one."""
    from apps.api.campaigns import agent_move, script_history

    kept = await _kept(session, kind, holder_id)
    if kept is None:
        return
    script, since = kept
    fresh = agent_move.follow_agent_name(
        script, old_name=old_name, new_name=new_name, business=business
    )
    if fresh is not None:
        await script_history.record(
            session,
            tenant_id=tenant_id,
            kind=kind,
            holder_id=holder_id,
            script=fresh,
            author="system",
            reason=reason,
            at=since,
        )


__all__ = ["followed_at", "kept_on_calls", "names_follow"]
