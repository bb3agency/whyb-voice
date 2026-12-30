"""An agent's in-call actions that did not answer, asked again before anybody is told (D-1347).

The drift sweep asks each live agent's actions at our public address, the whole way a request
takes during a call. One request that fails says nothing about the next: a release swaps the api,
Cloudflare drops a connection. So a failure is asked again every `AGAIN_AFTER`, and it is an alarm
once it has gone on for `Settings.agent_actions_away_minutes`.

A chain of deferred jobs and not a wait inside the sweep, which has a budget for its whole batch.
"""

from __future__ import annotations

import time
from datetime import timedelta
from typing import Any, Final
from uuid import UUID

from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.core.settings import get_settings
from apps.api.reliability.engine_actions import not_reached, probe_agent_actions

log = get_logger(__name__)

JOB_NAME: Final = "ask_agent_actions_again"
#: Apart enough that a slow minute is over by the next, and often enough that the shortest wait an
#: operator may set (2 minutes) still asks twice.
AGAIN_AFTER: Final = timedelta(minutes=2)


async def ask_again(*, tenant_id: UUID, agent_id: UUID, engine: str, engine_agent_ref: str) -> None:
    """An agent's actions did not answer just now: ask them again soon."""
    await _queue(
        {
            "tenant_id": str(tenant_id),
            "agent_id": str(agent_id),
            "engine": engine,
            "engine_agent_ref": engine_agent_ref,
            "away_since": time.time(),
            "round": 1,
        }
    )


async def _queue(payload: dict[str, Any]) -> None:
    await enqueue(
        JOB_NAME,
        payload,
        # `away_since` as well as the round: arq keeps a finished job's id for a while, and the
        # next outage of the same agent must be asked about too.
        job_id=job_id_for(
            JOB_NAME,
            payload["engine_agent_ref"],
            str(int(payload["away_since"])),
            str(payload["round"]),
        ),
        _defer_by=AGAIN_AFTER,
    )


async def ask_agent_actions_again(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    del ctx
    engine, ref = str(payload["engine"]), str(payload["engine_agent_ref"])
    ids = {"agent_id": str(payload["agent_id"]), "tenant_id": str(payload["tenant_id"])}
    try:
        wrong = not_reached(await probe_agent_actions(engine=engine, engine_agent_ref=ref))
    except ProblemError as exc:
        # The agent is no longer there to ask, or the platform holding it did not say what it has.
        # Neither is a sign that our own address is away; the next sweep asks again.
        log.info("engine_actions_not_asked_again", extra={**ids, "reason": exc.code})
        return "not_asked"
    minutes = (time.time() - float(payload["away_since"])) / 60
    if wrong is None:
        log.info("engine_actions_answered_again", extra={**ids, "minutes": round(minutes, 1)})
        return "answered"
    log.warning("engine_actions_still_away", extra={**ids, "wrong": wrong})
    if minutes < get_settings().agent_actions_away_minutes:
        await _queue({**payload, "round": int(payload["round"]) + 1})
        return "still_away"
    alert(
        "WORKER_STALL",
        "engine_actions_unreachable",
        detail=(
            f"engine={engine}: this live agent's in-call actions have not answered at our public "
            f"address for {minutes:.0f} minutes, so callers cannot opt out or book a call-back "
            f"mid-call. The last answer: {wrong}."
        ),
        **ids,
    )
    return "told"


__all__ = ["AGAIN_AFTER", "JOB_NAME", "ask_again", "ask_agent_actions_again"]
