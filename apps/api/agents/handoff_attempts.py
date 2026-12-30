"""The client's record of a caller being put through on our own loop, and telling their people of it
as it happens (`handoff_attempts`, D-1380).

One row per call, whatever number of times the caller was put through in it: `rang_member_ids` is
everybody rung so far, `member_id` who took them, `urgent` whether any of it was urgent. How it
ended is settled with the call (`workers/handoff`).

`follow` is called with what is known of the present try after every word of it, and works out what
is new. What the team was told already is kept on the try itself, inside the call's sealed facts,
so a word that comes twice tells nobody twice.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.handoff import redacted_brief
from apps.api.agents.handoff_messages import tell_missed, tell_ringing, tell_taken
from apps.api.core.alerting import alert
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.engine.hand_over_try import HandOverTry


async def begin(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    call_id: UUID,
    ref: str,
    trying: HandOverTry,
    reason: str,
) -> UUID:
    """The call's record, made now or on an earlier try. Written before the phone company is asked;
    who rang and whether it was urgent on a later try are added once it has said yes (`follow`), so
    that a try it refuses leaves the earlier one's record as it was."""
    await session.execute(
        text(
            "INSERT INTO handoff_attempts (id, tenant_id, agent_id, source_execution_id, "
            "source_call_id, destination_e164, reason, urgent, started_at, created_at, updated_at) "
            "VALUES (:id, :tid, :aid, :ecid, (SELECT id FROM calls WHERE id = :cid), :to, :reason, "
            ":urgent, now(), now(), now()) "
            "ON CONFLICT (tenant_id, source_execution_id) DO NOTHING"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "aid": agent_id,
            "ecid": ref,
            "cid": call_id,
            "to": trying.people[0].to,
            "reason": redacted_brief(reason),
            "urgent": trying.urgent,
        },
    )
    held = await session.scalar(
        text("SELECT id FROM handoff_attempts WHERE source_execution_id = :ecid"), {"ecid": ref}
    )
    return UUID(str(held))


async def refused(
    session: AsyncSession, trying: HandOverTry, *, first: bool, reason: str = ""
) -> None:
    """The phone company would not put the caller through, so nobody was rung. An ordinary caller is
    offered something else by the agent, and a record of nothing is taken away. The people an urgent
    one is waiting for are told all the same."""
    if trying.attempt_id is None:
        return
    if trying.urgent:
        await session.execute(
            text(
                "UPDATE handoff_attempts SET urgent = true, reason = COALESCE(:reason, reason), "
                "updated_at = now() WHERE id = :id"
            ),
            {"id": trying.attempt_id, "reason": redacted_brief(reason)},
        )
        await _told(session, tell_missed, trying.attempt_id)
    elif first:
        await session.execute(
            text("DELETE FROM handoff_attempts WHERE id = :id AND outcome = 'started'"),
            {"id": trying.attempt_id},
        )


async def follow(session: AsyncSession, trying: HandOverTry, *, reason: str = "") -> HandOverTry:
    """Bring the record up to what is known, tell the people what is new to them, and return the
    try with that noted."""
    attempt_id = trying.attempt_id
    if attempt_id is None:
        return trying
    noted: dict[str, int | bool] = {}
    if len(trying.rang) > trying.told_ringing:
        await _rang(session, trying, reason)
        await _told(session, tell_ringing, attempt_id)
        noted["told_ringing"] = len(trying.rang)
    if (taker := trying.taken_by) is not None:
        await session.execute(
            text(
                "UPDATE handoff_attempts SET destination_e164 = :to, member_id = "
                "(SELECT id FROM agent_handoff_members WHERE id = :member), updated_at = now() "
                "WHERE id = :id"
            ),
            {"id": attempt_id, "to": taker.to, "member": taker.member_id},
        )
        if not trying.told_taken:
            await _told(session, tell_taken, attempt_id)
            noted["told_taken"] = True
    if not trying.told_missed and trying.missed(
        short_talk_s=get_settings().urgent_short_talk_seconds
    ):
        await _told(session, tell_missed, attempt_id)
        noted["told_missed"] = True
    return trying.model_copy(update=noted) if noted else trying


async def _rang(session: AsyncSession, trying: HandOverTry, reason: str) -> None:
    await session.execute(
        text(
            "UPDATE handoff_attempts SET urgent = urgent OR :urgent, "
            "reason = COALESCE(:reason, reason), "
            # Somebody taken off the list since is no longer anybody's id.
            "rang_member_ids = (SELECT coalesce(array_agg(DISTINCT m.id), '{}') "
            "FROM agent_handoff_members m WHERE m.id = ANY(rang_member_ids || :rang)), "
            "updated_at = now() WHERE id = :id"
        ),
        {
            "id": trying.attempt_id,
            "urgent": trying.urgent,
            "reason": redacted_brief(reason),
            "rang": [person.member_id for person in trying.rang if person.member_id is not None],
        },
    )


async def _told(
    session: AsyncSession,
    tell: Callable[..., Awaitable[None]],
    attempt_id: UUID,
) -> None:
    """In a savepoint of its own: a message that cannot be queued must not cost the caller their
    transfer, nor the call its settling."""
    try:
        async with session.begin_nested():
            await tell(session, attempt_id=attempt_id)
    except Exception as exc:
        alert(
            "CORE_LOGIC",
            "hand_over_team_untold",
            detail=f"the people a caller was put through to could not be told "
            f"({tell.__name__}: {type(exc).__name__}). The call itself went on.",
            episode="hand_over_team_untold",
            attempt_id=str(attempt_id),
        )


__all__ = ["begin", "follow", "refused"]
