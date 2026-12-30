"""Finish a client's slow in-call write after the agent has already moved on (D-700).

`actions/in_call.run_in_call_action` acknowledges a CRM push or a sheet row at once — the
caller does not need to hear the result — and enqueues this. It runs the SAME executor the
in-call door runs (`actions/execution.execute_action`, source `background`), so the action
behaves the same however it is reached.

THE CALLER'S NUMBER is not in the payload: it is read back from our `calls` row by the
engine's call id (`execution.caller_of_call`), which the in-call door made sure exists.

RETRIES. A transient failure (the vendor rate-limited us, timed out, or answered 5xx) is
retried with `arq.Retry` — a plain raise is terminal under arq — within a minute or so, and
after that every `AGAIN_EVERY` for a day (`_next_run`): the client's CRM may be away for an
hour, and nobody would go back for the callers of that hour. A day of failures alarms.
Both writes are safe to repeat: a sheet row is keyed by the call, a CRM record by the phone.
A refusal is not retried: it is the client's to fix. Their Needs-attention queue shows a lost or
refused account; a sheet that is gone or a renamed tab is in the action's own run log.

HARD RULE 6: ids, kinds and outcome codes only.
"""

from __future__ import annotations

from collections.abc import Awaitable
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.actions import in_call, whatsapp
from apps.api.actions.execution import (
    MESSAGES_THE_CALLER,
    CallFacts,
    ExecutionResult,
    caller_of_call,
    execute_action,
    failed_in_passing,
    may_have_acted,
)
from apps.api.actions.jobs import tool_for, tools_for
from apps.api.actions.schema import ParamSpec, lead_field_key
from apps.api.actions.service import LoadedTool, actions_enabled
from apps.api.campaigns.job_ref import Job, job_of_call
from apps.api.compliance.deletion import was_emptied
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_id_for, job_try
from apps.api.core.redis import get_redis
from apps.api.crm.note_language import callers_words
from apps.api.db.session import tenant_session

log = get_logger(__name__)

#: Its own spelling, which `scripts/check_job_wiring.py` reads.
CLIENT_ACTION_JOB: Final = "run_client_action"
assert CLIENT_ACTION_JOB == in_call.CLIENT_ACTION_JOB

#: Seconds before each retry, indexed by the attempt that just failed.
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (10.0, 60.0)
#: How often a write is tried once those are spent.
AGAIN_EVERY: Final = timedelta(minutes=15)
#: How long after the first failure a write or a message may still go: one night's wait fits, two
#: do not.
TOO_OLD: Final = timedelta(hours=24)


def _job_of(named: Any) -> Job | None:
    """The campaign or line a queued action ran for. One the release before D-1178 queued
    names none."""
    if not isinstance(named, dict):
        return None
    return Job("campaign" if named["kind"] == "campaign" else "line", UUID(str(named["id"])))


def _too_old(payload: dict[str, Any], now: datetime) -> bool:
    since = payload.get("since")
    return since is not None and now - datetime.fromisoformat(str(since)) > TOO_OLD


def _next_run(payload: dict[str, Any]) -> tuple[dict[str, Any], datetime] | None:
    """What to queue once more, and for when; None when it has been tried for a day."""
    now = datetime.now(UTC)
    if _too_old(payload, now):
        return None
    return {**payload, "since": payload.get("since") or now.isoformat()}, now + AGAIN_EVERY


async def _kept(queued: Awaitable[str | None]) -> bool:
    """False when the queue does not take it: then the failure is somebody's to look at."""
    try:
        await queued
    except (RedisError, OSError) as exc:
        log.warning("client_action_not_kept", extra={"error": type(exc).__name__})
        return False
    return True


async def _erased_since(session: AsyncSession, payload: dict[str, Any], call_id: Any) -> bool:
    """A job that waited still holds what the caller said, where an erasure cannot delete it, and
    its certificate says that nothing waiting is sent (`outbound_webhooks` has the same rule)."""
    return (
        payload.get("since") is not None
        and call_id is not None
        and await was_emptied(session, kind="call", record_id=str(call_id))
    )


async def run_client_action(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    tool_id = UUID(str(payload["tool_id"]))
    call_ref = str(payload.get("call_ref") or "")
    raw_args = payload.get("args")
    args: dict[str, Any] = dict(raw_args) if isinstance(raw_args, dict) else {}
    attempt = job_try(ctx)
    ids = {"tenant_id": str(tenant_id), "tool_id": str(tool_id)}
    async with tenant_session(tenant_id) as session:
        tool = await tool_for(session, tool_id=tool_id, job=_job_of(payload.get("job")))
        if tool is None:
            log.info("client_action_background_tool_gone", extra=ids)
            return "tool_gone"
        call_id = await session.scalar(
            text("SELECT id FROM calls WHERE engine_call_id = :ref"), {"ref": call_ref}
        )
        if await _erased_since(session, payload, call_id):
            return "person_erased"
        facts = await caller_of_call(session, engine_call_id=call_ref) or CallFacts(
            call_ref=call_ref, caller_e164=None
        )
        result = await execute_action(
            session, tool=tool, received=args, source="background", call=facts
        )
    if result.ok:
        return result.status
    if failed_in_passing(result.status, result.payload):
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
        if again := _next_run(payload):
            waiting, at = again
            job_id = job_id_for(CLIENT_ACTION_JOB, call_ref, str(tool_id), at.isoformat())
            if await _kept(enqueue(CLIENT_ACTION_JOB, waiting, job_id=job_id, _defer_until=at)):
                return "later"
        alert(
            "WORKER_TERMINAL",
            "client_action_not_completed",
            detail=(
                f"a client's in-call {tool.kind} write failed for a day "
                f"(last outcome {result.status}); the caller was told it was noted. Check the "
                "client's connection on their Connections screen."
            ),
            **ids,
        )
    log.info("client_action_background_refused", extra={**ids, "status": result.status})
    return result.status


#: The ARQ job that runs an agent's after-call actions for one finished call.
AFTER_CALL_ACTIONS_JOB: Final = "run_after_call_actions"


async def _reading_owed(session: AsyncSession, call_id: UUID) -> bool:
    """Is this call's details reading failed and still to be tried again?"""
    from apps.workers.extraction import MODEL_FAILURE
    from apps.workers.extraction_reread import REREAD_FINISHED_SQL

    return bool(
        (
            await session.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM call_extractions e WHERE e.call_id = :cid "
                    f"AND (e.errors ->> :failed) IS NOT NULL AND NOT {REREAD_FINISHED_SQL})"
                ),
                {"cid": call_id, "failed": MODEL_FAILURE},
            )
        ).scalar()
    )


def _says_what_was_read(tool: LoadedTool) -> bool:
    """Does this action carry anything the reading captured?"""
    return any(
        spec.source == "ai" or lead_field_key(spec.lead_var) is not None
        for spec in (ParamSpec.model_validate(raw) for raw in tool.params)
    )


async def run_after_call_actions(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Every switched-on AFTER-call action of the call's agent, once, when the post-call
    pipeline has finished (a thank-you WhatsApp with a booking link, a CRM record, a sheet
    row). The values an action collects are read from the call's extraction by name, so an
    action asking for `name` gets the extracted `name`; the caller's number is the call
    row's. Queued through the outbox, once per call (`pipeline._post_call_stages`).

    A transient failure retries the job on `RETRY_BACKOFF_S`, and the re-run skips every
    action already finished for this call (a Redis marker per call and action), so a
    thank-you message that went out is not sent again. Nor is one whose answer was lost: it
    may have gone out, so it is alarmed instead. A refusal is not retried, except a message the
    clock, a halt or a maintenance drain refused: the job is queued again for when it may go
    (`_goes_later`), as a Follow-up's message is."""
    tenant_id = UUID(str(payload["tenant_id"]))
    call_id = UUID(str(payload["call_id"]))
    attempt = job_try(ctx)
    ran: list[str] = []
    retry_kinds: list[str] = []
    unanswered: list[str] = []
    unmarked = False
    later: datetime | None = None
    # The call and the actions are read in one short transaction, and each action then runs
    # in its own: an action waits on a vendor (a WhatsApp send, a CRM write), and one
    # transaction around them all would hold a pooled connection, and the row locks taken
    # along the way, for the sum of every vendor's latency.
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT c.agent_id, c.engine_call_id, c.direction, c.from_e164, c.to_e164, "
                    "e.data, c.caller_id_hidden, p.phone_e164, "
                    "c.forwarding_test_id IS NOT NULL, e.data_said FROM calls c "
                    "LEFT JOIN call_extractions e ON e.call_id = c.id "
                    "LEFT JOIN leads p ON p.id = c.lead_id "
                    "WHERE c.id = :cid"
                ),
                {"cid": call_id},
            )
        ).first()
        if row is None or not await actions_enabled(session, agent_id=UUID(str(row[0]))):
            return "none"
        if await _erased_since(session, payload, call_id):
            return "person_erased"
        if row[8]:
            # Our own check that a forwarded number reaches the agent: nobody called.
            return "forwarding_test"
        # As the campaign or line of the call uses them (D-1178).
        job = await job_of_call(session, call_id)
        tools = [
            tool
            for tool in await tools_for(session, agent_id=UUID(str(row[0])), job=job)
            if tool.enabled and tool.trigger == "after_call"
        ]
        # A call whose reading failed is read again for a day (`workers/extraction_reread`),
        # which queues this job once more: an action that carries its details waits for that
        # rather than send or save them blank.
        if not payload.get("read") and tools and await _reading_owed(session, call_id):
            tools = [tool for tool in tools if not _says_what_was_read(tool)]
    # A forwarded call that showed the business's own number is filed under the call-back
    # number the caller gave, or under nobody (D-746).
    caller = row[4] if row[2] == "outbound" else row[7] if row[6] else row[3]
    # `call_id` lets a CRM push note the call's summary on the record it saved.
    facts = CallFacts(
        call_ref=row[1] or str(call_id), caller_e164=caller, direction=row[2], call_id=call_id
    )
    for tool in tools:
        if await _after_call_done(call_id, tool.id):
            continue
        # A message to the caller says their own words; every other action sends the account's.
        extracted = callers_words(row[5], row[9] if tool.kind in MESSAGES_THE_CALLER else None)
        received = {k: v for k, v in extracted.items() if isinstance(v, str | int | float | bool)}
        async with tenant_session(tenant_id) as session:
            result = await execute_action(
                session, tool=tool, received=received, source="after_call", call=facts
            )
        ran.append(result.status)
        lost = may_have_acted(tool, result.status)
        if lost:
            unanswered.append(f"{tool.kind}:{result.status}")
        due = _goes_later(payload, result)
        if due is not None:
            later = due if later is None else min(later, due)
        elif not lost and not result.ok and failed_in_passing(result.status, result.payload):
            retry_kinds.append(f"{tool.kind}:{result.status}")
        elif not await _mark_after_call_done(call_id, tool.id):
            unmarked = True
    ids = {"tenant_id": str(tenant_id), "call_id": str(call_id)}
    log.info("after_call_actions_ran", extra={**ids, "count": len(ran)})
    if unanswered:
        alert(
            "WORKER_TERMINAL",
            "client_action_not_completed",
            detail=(
                f"{len(unanswered)} after-call action(s) of a client's agent got no answer "
                f"({', '.join(unanswered)}). Each may have gone through, so it is not sent "
                "again. Check it in the client's connected account."
            ),
            **ids,
        )
    if later is not None:
        if unmarked:
            # The run in the morning could not tell what already went out.
            retry_kinds.append("whatsapp:blocked")
        else:
            await enqueue(
                AFTER_CALL_ACTIONS_JOB,
                {**payload, "since": payload.get("since") or datetime.now(UTC).isoformat()},
                job_id=job_id_for(AFTER_CALL_ACTIONS_JOB, str(call_id), later.isoformat()),
                _defer_until=later,
            )
    if retry_kinds:
        # Only when every finished action is recorded as done: otherwise a re-run would
        # send a thank-you message or a record a second time.
        if attempt < WORKER_MAX_TRIES and not unmarked:
            raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
        if later is not None and not unmarked:
            return ",".join(ran)  # the run queued above tries these too
        if not unmarked and (again := _next_run(payload)):
            waiting, at = again
            job_id = job_id_for(AFTER_CALL_ACTIONS_JOB, str(call_id), at.isoformat())
            if await _kept(
                enqueue(AFTER_CALL_ACTIONS_JOB, waiting, job_id=job_id, _defer_until=at)
            ):
                return ",".join(ran)
        alert(
            "WORKER_TERMINAL",
            "client_action_not_completed",
            detail=(
                f"{len(retry_kinds)} after-call action(s) of a client's agent failed on "
                f"attempt {attempt} ({', '.join(retry_kinds)}) and will not be tried again. "
                "Check the client's connection on their Connections screen."
            ),
            **ids,
        )
    return ",".join(ran) or "none"


def _goes_later(payload: dict[str, Any], result: ExecutionResult) -> datetime | None:
    """When a message that was refused before anything was sent may go, while it is still worth
    sending; None for every other outcome."""
    if result.status != "blocked":
        return None
    now = datetime.now(UTC)
    if _too_old(payload, now):
        return None
    return whatsapp.goes_later_at(result.payload.get("error"), now)


def _after_call_done_ttl() -> timedelta:
    """How long an after-call action is remembered as done for its call: past the last time the
    call may be read again, which runs the job once more (`_reading_owed`), with a day for the
    sweep and the retry ladder behind it."""
    from apps.workers.extraction_reread import PROVIDER_WINDOW, REREAD_WINDOW

    return max(PROVIDER_WINDOW, REREAD_WINDOW) + timedelta(days=1)


def _after_call_done_key(call_id: UUID, tool_id: UUID) -> str:
    return f"after_call:done:{call_id}:{tool_id}"


async def _after_call_done(call_id: UUID, tool_id: UUID) -> bool:
    """True when this action already finished for this call. Unreadable reads as not done:
    on the first run nothing can be marked yet, and a re-run is only scheduled when every
    finished action was marked (`run_after_call_actions`)."""
    try:
        return bool(await get_redis().exists(_after_call_done_key(call_id, tool_id)))
    except Exception as exc:
        log.warning("after_call_done_unreadable", extra={"error": type(exc).__name__})
        return False


async def _mark_after_call_done(call_id: UUID, tool_id: UUID) -> bool:
    try:
        await get_redis().set(
            _after_call_done_key(call_id, tool_id), "1", ex=_after_call_done_ttl()
        )
    except Exception as exc:
        log.warning("after_call_done_unsaved", extra={"error": type(exc).__name__})
        return False
    return True


__all__ = [
    "AFTER_CALL_ACTIONS_JOB",
    "RETRY_BACKOFF_S",
    "run_after_call_actions",
    "run_client_action",
]
