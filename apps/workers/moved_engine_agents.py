"""Deleting the vendor agent an agent, line, campaign or test copy no longer uses.

Owed through the outbox by every path that gives an engine agent back: a publish that recreated
an agent, a campaign or draft line's test holder returned, an idle test copy, and an erased
account (`account_erased`), whose rows still name its agents. The job runs only after the owing
transaction committed, so a live agent is never stranded, and it waits while the old agent still
has a call connected. The agent's calls are ours and stay.

An agent of a retired engine (`engine_scope.is_retired_handle`) is closed in our records only:
nothing can be asked to delete it.

Ids and counts in every log line and alarm (hard rule 6).
"""

from __future__ import annotations

from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared.backoff import jittered_delay_s, ladder_delay_s

from apps.api.agents.service import retire_in_call_actions
from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.db.session import tenant_session
from apps.api.engine import engine_for
from apps.api.reliability.engine_actions import call_connected_on

log = get_logger(__name__)

_RETRY_AFTER_S: Final = (60.0, 600.0)
_LIVE_CALL_RETRY_S: Final = 300.0

#: Something still naming the vendor agent this job was told to delete: a publish after the
#: give-back made a holder again and the engine found this same agent by its name tag (D-1003,
#: D-1018). A line or campaign not archived, an agent, or a test copy. Every path giving back a
#: copy removes the copy row before owing this job, and a publish that recreates an agent moves
#: its handle first, so a row naming the ref is a holder made again.
_HELD_AGAIN_SQL: Final = (
    "SELECT EXISTS (SELECT 1 FROM inbound_lines WHERE engine_agent_ref = :ref "
    "AND archived_at IS NULL) "
    "OR EXISTS (SELECT 1 FROM campaigns WHERE engine_agent_ref = :ref AND archived_at IS NULL) "
    "OR EXISTS (SELECT 1 FROM agents WHERE engine_agent_ref = :ref AND deleted_at IS NULL) "
    "OR EXISTS (SELECT 1 FROM agent_test_copies WHERE engine_agent_ref = :ref)"
)


def _retry_or_give_up(exc: Exception, attempt: int) -> None:
    permanent = isinstance(exc, ProblemError) and exc.kind in ("validation", "business_rule")
    if not permanent and attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt)) from exc


async def _close_in_our_records(tenant_id: UUID, *, engine: str | None, old_ref: str) -> None:
    """The route stops answering and a test copy's row is released; the next test call makes
    another."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE engine_agent_routes SET active = false, updated_at = now() "
                "WHERE engine_agent_ref = :ref AND (CAST(:engine AS text) IS NULL "
                "OR engine = :engine)"
            ),
            {"engine": engine, "ref": old_ref},
        )
        await session.execute(
            text("DELETE FROM agent_test_copies WHERE engine_agent_ref = :ref"), {"ref": old_ref}
        )


async def retire_moved_engine_agent(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Delete the vendor agent `old_ref` once nothing of ours uses it and no call needs it."""
    tenant_id = UUID(str(payload["tenant_id"]))
    agent_id = UUID(str(payload["agent_id"]))
    old_ref = str(payload["old_ref"])
    account_erased = bool(payload.get("account_erased"))
    engine = engine_for(old_ref)
    attempt = job_try(ctx)
    async with tenant_session(tenant_id) as session:
        held = (
            not account_erased
            and (await session.execute(text(_HELD_AGAIN_SQL), {"ref": old_ref})).scalar()
        )
    if held:
        log.info("engine_agent_retire_skipped_held_again", extra={"agent_id": str(agent_id)})
        return "held_again"
    if engine is None:
        await _close_in_our_records(tenant_id, engine=None, old_ref=old_ref)
        log.info("engine_agent_closed_on_retired_engine", extra={"agent_id": str(agent_id)})
        return "engine_retired"
    try:
        if await call_connected_on(engine=engine.name, engine_agent_ref=old_ref):
            if attempt < WORKER_MAX_TRIES:
                raise Retry(defer=jittered_delay_s(_LIVE_CALL_RETRY_S, floor_s=_LIVE_CALL_RETRY_S))
            alert(
                "WORKER_TERMINAL",
                "engine_agent_retire_failed",
                detail=(
                    "a voice platform agent no longer in use still had a call on it after every "
                    "retry, so it was left standing. It answers nothing new; delete it in the "
                    "voice platform's console once the call ends."
                ),
                agent_id=str(agent_id),
            )
            return "left_live"
        await retire_in_call_actions(agent_id=agent_id, ref=old_ref)
        await engine.delete_agent(old_ref)
    except Retry:
        raise
    except Exception as exc:
        _retry_or_give_up(exc, attempt)
        alert(
            "WORKER_TERMINAL",
            "engine_agent_retire_failed",
            detail=(
                "a voice platform agent no longer in use could not be deleted "
                f"({type(exc).__name__}). It answers nothing new; delete it in the voice "
                "platform's console."
            ),
            agent_id=str(agent_id),
        )
        raise
    await _close_in_our_records(tenant_id, engine=engine.name, old_ref=old_ref)
    log.info("engine_agent_retired_after_move", extra={"agent_id": str(agent_id)})
    return "retired"


__all__ = ["retire_moved_engine_agent"]
