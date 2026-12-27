"""The big red switch reaches the dials the carrier is already holding.

WHY THIS JOB EXISTS (D-432, closing the halt half of D-428). `outbound_halted` stops this
platform PLACING dials; it does nothing about a dial the engine has already accepted and is
still ringing. An operator throwing the switch
at 20:55 IST must not leave those phones ringing past 21:00, so this job asks the engine to
end every outbound dial that is still `queued` or `ringing` (migration b7e4c0a63f29 widened
the scan to `ringing`).

WHAT IT DOES NOT DO. A call somebody has answered (`in_progress`) is a conversation, and the
halt does not hang up on a person who is talking: it stops new dials and recalls unanswered
ones. A dial answered between the scan and the stop runs to its end.

IT READS THE ENGINE'S VERDICT (D-509). `end_call` returns a `RecallOutcome`, and only
`PREVENTED` is counted as stopped. An engine that cannot prove the phone did not ring
answers `UNKNOWN`, and those dials are reported as "ended, not proven unrung", which is the
direction to be wrong in mid-incident.
Nothing here retries and nothing fails the halt because a stop failed: the halt is
best-effort by decision (D-428). `dnc_recall` reads the same verdict.

WHY IT IS FIRED BY THE HALT RATHER THAN CRONNED. The condition is a transition, not a
state: dials are only ever illegitimately in flight *because* somebody just halted, and a
cron would be a fleet-wide scan every N minutes for a thing that is almost never true.
`ops/routes.set_platform` enqueues it on the `false -> true` edge; the job re-reads the
halt before it stops anything, because an operator who halted and released inside the
job's queue latency must not have their campaign torn down behind them.

WHAT IT WRITES. Every dial it stopped gets `calls.recall_requested_at` (migration
d5c81f30ab47: the stamp keeps a second halt from re-stopping every dial it already stopped
and then alarming about it). Only a dial the engine says it caught before ringing
(`PREVENTED`, the vendor's own adjudication) is also closed as never connected, with its
campaign contact and call-back handed back without spending an attempt (`close_called_off_dial`,
D-812). Any other verdict leaves the status to the engine's own report, because the phone
may have rung.

HARD RULE 6. Every id here is a call row id, a tenant id, or the vendor's opaque
execution handle. No number and no transcript reaches this module.
"""

from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import Mapping
from dataclasses import asdict, dataclass, field
from datetime import timedelta
from typing import Any, Literal, NamedTuple, Protocol, runtime_checkable
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import jittered_delay_s
from whyb_shared.engine import RecallOutcome, VoiceEngine
from whyb_shared.engine_scope import engine_of_handle

from apps.api.callbacks import service as callbacks
from apps.api.compliance.service import BIG_RED_SWITCH_REASON, BIG_RED_SWITCH_RULE
from apps.api.core.alerting import alert
from apps.api.core.loadshed import get_platform_status
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import acting_engine_name, engine_named, get_engine
from apps.api.ops.halt import go_on_with_recall, is_newest
from apps.workers.campaign_dispatch import settle_recalled_contact
from apps.workers.fleet_walk import WalkBudget

log = get_logger(__name__)

#: How many queued dials one run will try to pull back.
#:
#: A COUNT rather than the time budget `dispatcher.ERASURE_PROBE_BUDGET` uses, and the
#: distinction is `pipeline.OUTSTANDING_PROBE_BUDGET`'s: the cost per item here is one
#: VENDOR REQUEST, which is roughly fixed, so a count is a faithful proxy for wall clock.
#: 500 stops a second each, `RECALLS_AT_ONCE` at a time, is about a minute, comfortably inside
#: `WorkerSettings.job_timeout` (300s) with room for the scan and the alert.
#:
#: It is also far above any real backlog: unanswered dials are bounded by the outbound line
#: pool (`engine/dial_lines.outbound_line_pool`), so a fleet that reaches this cap is one
#: whose numbers nobody here has seen. A run that hits it queues the next one.
RECALL_SCAN_LIMIT = 500

#: How many dials are asked about at a time. A stop is two or three requests to the phone company
#: and one still being placed is waited for, so one after another the last of fifty phones would
#: have rung out before its turn. Well under Plivo's 300 requests in five seconds
#: (https://www.plivo.com/docs/voice/concepts/account-limits.md, read 27 Dec 2026) and under the
#: worker's own database connections.
RECALLS_AT_ONCE = 8

#: How long one run may go on asking. The count above is sized on a phone system that answers;
#: one that does not takes its whole timeout for each dial, and past `job_timeout` arq ends the
#: run with nobody left to ask for the rest. The next run takes them up.
RECALL_RUN = timedelta(seconds=180)

#: How many call ids an alert body names before it stops listing them: an alert naming
#: forty uuids is one nobody reads.
_ALERT_ID_LIMIT = 5


class QueuedDial(NamedTuple):
    """One dial the vendor is holding, as the scan sees it."""

    tenant_id: UUID
    call_id: UUID
    engine_call_id: str


async def _queued_dials(limit: int) -> list[QueuedDial]:
    """Every outbound dial still `queued` or `ringing` at the carrier, across the fleet.

    `queued_dial_scan()` is SECURITY INVOKER and loops the tenants with the GUC set to
    each in turn — `dispatch_scan`'s construction (a8d4f21c9b06), taken rather than
    re-invented, because `calls` is FORCE-RLS'd and the obvious untenanted probe returns
    zero rows for every tenant and reads exactly like an empty queue.
    """
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT scanned_tenant_id, call_id, engine_call_id "
                    "FROM queued_dial_scan(:limit)"
                ),
                {"limit": limit},
            )
        ).all()
    return [QueuedDial(UUID(str(r[0])), UUID(str(r[1])), str(r[2])) for r in rows]


#: A booked dial the platform confirmed it cancelled before ringing ends as a call that
#: never connected: `failed`, the status the adapter gives the platform's own `cancelled`
#: (the adapter's status map). Left `queued`, it read as a call that may yet connect,
#: so `engine_content._READY_SQL` held an erasure's content deletion and contact DELETE
#: (D-810) for up to 90 days. The status guard is the CAS: an ingest that settled the row
#: first wins, and a later webhook cannot reopen a terminal row
#: (`pipeline._upsert_call_row`).
_SETTLE_CALLED_OFF_SQL = (
    "UPDATE calls SET status = 'failed', ended_at = COALESCE(ended_at, now()), "
    "updated_at = now() WHERE id = :id AND status IN ('queued', 'ringing') RETURNING id"
)


async def close_called_off_dial(
    session: AsyncSession, call_id: UUID, *, person_reason: str | None
) -> bool:
    """Close a dial the platform stopped before it rang, and settle what it was dialled for.

    One writer for every recall (the halt, a suppression, an erasure), so the call, its
    campaign contact and its call-back are settled together, in the caller's transaction
    with the recall stamp. `person_reason` is set when the stop was about the person (a
    suppression, a withdrawn consent, an erasure: never dial again) and is the sentence the
    client reads on the call-back it calls off; None is the halt, which is about us, so the
    contact and the call-back go back to waiting with the attempt refunded. Only a call this
    closed is followed through: a call the engine settled first did reach the network, and
    its own outcome already drives the ladder and `callbacks.settle_dialled`.
    """
    closed = (await session.execute(text(_SETTLE_CALLED_OFF_SQL), {"id": call_id})).first()
    if closed is None:
        return False
    await settle_recalled_contact(
        session, call_id=call_id, rule=None if person_reason is not None else BIG_RED_SWITCH_RULE
    )
    if person_reason is None:
        await callbacks.defer_recalled(
            session, call_id=call_id, rule=BIG_RED_SWITCH_RULE, reason=BIG_RED_SWITCH_REASON
        )
    else:
        await callbacks.cancel_recalled(session, call_id=call_id, reason=person_reason)
    return True


async def _stamp_recalled(
    tenant_id: UUID, call_ids: list[UUID], *, called_off_unrung: bool = False
) -> None:
    """Record that the vendor accepted a stop for these dials.

    Written per tenant under that tenant's own policies rather than untenanted, for hard
    rule 1's reason: there is no platform-wide write to `calls` in this tree and this is
    not the place to invent the first one. `called_off_unrung` (a `PREVENTED` verdict)
    closes the dials in the same transaction: a re-run skips stamped dials, so a stamp
    committed alone would leave the row `queued` for good.
    """
    if not call_ids:
        return
    async with tenant_session(tenant_id) as session:
        if called_off_unrung:
            for call_id in call_ids:
                await close_called_off_dial(session, call_id, person_reason=None)
        await session.execute(
            text(
                "UPDATE calls SET recall_requested_at = now(), updated_at = now() "
                "WHERE id = ANY(:ids) AND recall_requested_at IS NULL"
            ),
            {"ids": call_ids},
        )


def engine_of_dial(dial: QueuedDial, engine: VoiceEngine) -> VoiceEngine | None:
    """The engine that holds this dial: `engine`, or another one calls are still going out on
    after a switch (D-1097). A halt must reach both. None for a dial of a retired engine
    (`engine_scope.is_retired_handle`): nothing can be asked to stop it."""
    issuer = engine_of_handle(dial.engine_call_id, selected=get_settings().engine)
    if issuer is None:
        return None
    return engine if issuer == acting_engine_name() else engine_named(issuer)


@runtime_checkable
class _EndsEachCallOnItsOwnLine(Protocol):
    async def can_end_call(self, call_id: str) -> bool: ...


async def can_be_asked(holder: VoiceEngine, dial: QueuedDial) -> bool:
    """Whether `holder` has what it needs to stop this dial. An engine whose dials each go out on
    their own carrier answers per dial: `holds_credentials` names the keys for placing a NEW call,
    which a dial already ringing does not need."""
    if isinstance(holder, _EndsEachCallOnItsOwnLine):
        return await holder.can_end_call(dial.engine_call_id)
    return holder.holds_credentials()


@dataclass
class _Recall:
    """One recall, carried from run to run in the job's payload until every dial was asked."""

    recall: str | None = None
    #: Asked about and still in the scan, because nothing was stopped: read past from now on, or
    #: a run full of them would ask for the same ones for ever and never reach the rest.
    passed: set[str] = field(default_factory=set)
    #: Answered, and NOT proven stopped: `ALREADY_RUNNING` (it rang) and `UNKNOWN` (the vendor
    #: said nothing about what it caught — silence is not a denial that the phone rang).
    #: Together because the distinction that matters to an operator mid-incident is binary: is
    #: this line quiet, or might it not be. `dnc_recall` folds the same two for the same reason.
    still_live: list[str] = field(default_factory=list)
    #: The stop was refused, or nobody answered it.
    unreachable: list[str] = field(default_factory=list)
    #: Dials held by an engine with no key here, by engine. Decided per dial, not by the
    #: selected engine: after a switch the old engine's dials may be stoppable when the new
    #: one's are not, or the other way round (D-1097).
    uncredentialed: dict[str, list[str]] = field(default_factory=dict)
    asked: int = 0

    @classmethod
    def read(cls, payload: Mapping[str, Any] | None) -> _Recall:
        held = payload or {}
        return cls(
            recall=held.get("recall"),
            passed=set(held.get("passed") or ()),
            still_live=list(held.get("still_live") or ()),
            unreachable=list(held.get("unreachable") or ()),
            uncredentialed={k: list(v) for k, v in (held.get("uncredentialed") or {}).items()},
            asked=int(held.get("asked") or 0),
        )

    def payload(self) -> dict[str, Any]:
        return {**asdict(self), "passed": sorted(self.passed)}

    def tell(self) -> None:
        """Say once, when the recall is over, which dials it could not stop."""
        if self.uncredentialed:
            # The operator who just threw the switch must not read silence as success.
            held = sum(len(ids) for ids in self.uncredentialed.values())
            named = ", ".join(
                c for ids in self.uncredentialed.values() for c in ids[:_ALERT_ID_LIMIT]
            )
            alert(
                "WORKER_TERMINAL",
                "dial_recall_impossible",
                detail=(
                    f"outbound was halted but {held} queued dial(s) are held by a voice "
                    "platform with no credentials here "
                    f"({', '.join(sorted(self.uncredentialed))}), so they could not be recalled "
                    f"and will ring. Call ids: {named}"
                ),
            )
        not_stopped = self.still_live + self.unreachable
        if not_stopped:
            alert(
                # WORKER_STALL because this is a scheduled action
                # reporting a bad state of the world it went and measured, not a worker dying.
                # Nothing is retried by reporting it — the vendor has refused these.
                "WORKER_STALL",
                "dial_recall_unstopped",
                detail=(
                    f"{len(not_stopped)} of {self.asked} unanswered dial(s) are not proven "
                    f"stopped by the outbound halt ({len(self.still_live)} the voice platform "
                    f"ended without confirming the phone had not rung, {len(self.unreachable)} it "
                    "did not end at all). A dial answered between the scan and the stop runs to "
                    f"its end. Call ids: {', '.join(not_stopped[:_ALERT_ID_LIMIT])}"
                ),
            )


async def _stopped_meanwhile(dial: QueuedDial) -> bool:
    """Whether another recall has stopped this dial since the scan: the refusal is then only
    that it is already over."""
    async with tenant_session(dial.tenant_id) as session:
        stamped = await session.scalar(
            text("SELECT recall_requested_at IS NOT NULL FROM calls WHERE id = :id"),
            {"id": dial.call_id},
        )
    return bool(stamped)


_Asked = Literal["prevented", "still_live", "unreachable", "uncredentialed", "retired"]


async def _ask_to_stop(dial: QueuedDial, engine: VoiceEngine, chain: _Recall) -> _Asked:
    """One dial: have it stopped, write down what the engine answered. One dial's failure is not
    the run's: the rest of the batch would go on ringing behind the first refusal."""
    call_id = str(dial.call_id)
    holder = engine_of_dial(dial, engine)
    if holder is None:
        log.info("dial_recall_retired_engine", extra={"call_id": call_id})
        chain.passed.add(call_id)
        return "retired"
    try:
        if not await can_be_asked(holder, dial):
            chain.uncredentialed.setdefault(holder.name, []).append(call_id)
            chain.passed.add(call_id)
            return "uncredentialed"
        outcome = await holder.end_call(dial.engine_call_id)
    except Exception as exc:
        log.warning(
            "dial_recall_failed",
            extra={"call_id": call_id, "error": exc.__class__.__name__},
        )
        if not await _stopped_meanwhile(dial):
            chain.unreachable.append(call_id)
            chain.passed.add(call_id)
            return "unreachable"
        return "retired"
    # Stamped here, not once the run is over: a redeploy or the job timeout arrives as
    # `CancelledError`, and a run ended by one would leave every dial it had stopped unstamped,
    # to be asked about again, refused as already over, and reported as unstoppable
    # (`dnc_recall._recall` carries the full argument).
    prevented = outcome is RecallOutcome.PREVENTED
    if not prevented:
        chain.still_live.append(call_id)
    await _stamp_recalled(dial.tenant_id, [dial.call_id], called_off_unrung=prevented)
    return "prevented" if prevented else "still_live"


async def _recall(chain: _Recall) -> str:
    """One run: pull back the queued dials the engine will let us pull back, and queue the next
    run when there are more than one run asks for, or its time is up."""
    engine = get_engine()
    status = await get_platform_status(force_refresh=True)
    if not status.outbound_halted:
        # Released between the enqueue and the run. Tearing down a campaign that an
        # operator has just deliberately resumed is the one wrong answer here.
        log.info("dial_recall_skipped", extra={"reason": "not_halted"})
        chain.tell()
        return "skipped_not_halted"

    found = await _queued_dials(RECALL_SCAN_LIMIT + len(chain.passed))
    dials = [dial for dial in found if str(dial.call_id) not in chain.passed][:RECALL_SCAN_LIMIT]
    clock = WalkBudget(RECALL_RUN)
    counts: Counter[_Asked] = Counter()
    newest = True
    asked = 0
    left = iter(dials)

    async def ask_in_turn() -> None:
        nonlocal newest, asked
        for dial in left:
            if (asked and clock.spent()) or not newest:
                return
            if not await is_newest(chain.recall):
                newest = False
                return
            asked += 1
            counts[await _ask_to_stop(dial, engine, chain)] += 1

    ended = await asyncio.gather(
        *(ask_in_turn() for _ in range(RECALLS_AT_ONCE)), return_exceptions=True
    )
    # Raised once nobody is still asking: a run tried again beside the last one's requests would
    # ask twice.
    for failure in ended:
        if failure is not None:
            raise failure
    prevented, still_live = counts["prevented"], counts["still_live"]
    unreachable, unasked = counts["unreachable"], counts["uncredentialed"]

    chain.asked += asked
    goes_on = newest and (len(dials) >= RECALL_SCAN_LIMIT or asked < len(dials))
    log.info(
        "dial_recall",
        extra={
            "engine": engine.name,
            "found": len(dials),
            "asked": asked,
            "prevented": prevented,
            "still_live": still_live,
            "unreachable": unreachable,
            "uncredentialed": unasked,
            "continued": goes_on,
            "superseded": not newest,
        },
    )
    if goes_on:
        # Every dial asked is stamped or passed over, and no new one is placed while the halt
        # stands, so there are fewer left each time and the chain ends.
        await go_on_with_recall(chain.payload())
    elif newest:
        chain.tell()
    else:
        # The newer recall asks again about the ones still in the scan and tells of them itself.
        # These left the scan, so it cannot.
        _Recall(still_live=chain.still_live, asked=chain.asked).tell()
        return "superseded"
    return (
        f"found={len(dials)} prevented={prevented} still_live={still_live} "
        f"unreachable={unreachable} uncredentialed={unasked}"
    )


async def recall_queued_dials(ctx: dict[str, Any], payload: dict[str, Any] | None = None) -> str:
    """THE JOB. After the big red switch, ask the engine to drop every dial it is holding.

    IDEMPOTENT AND KEYED. Idempotent because `recall_requested_at` is a one-way stamp the
    scan filters on: a re-run sees only the dials the last run did not stop. Keyed by
    arq's own job id — there is no business key to add, because the unit of work is "every
    dial the vendor is holding right now". Of two recalls going at once the older stops at its
    next dial (`ops/halt.is_newest`). `payload` is what a recall carries between its runs.

    THE RETRY LADDER IS SPELLED HERE because arq 0.28
    retries for `arq.Retry` and nothing else, so a job that dies any other way is finished
    on its first attempt whatever `max_tries` says. Note what CANNOT reach this handler —
    a single vendor refusal, which `_recall` counts and carries on past. What reaches it
    is the scan failing or the engine being unreachable, i.e. the recall not happening at
    all, which is a phone ringing after a halt and therefore a page.
    """
    chain = _Recall.read(payload)
    try:
        return await _recall(chain)
    except Exception as exc:
        log.warning(
            "dial_recall_run_failed",
            extra={"error": exc.__class__.__name__, "attempt": job_try(ctx)},
        )
        attempt = job_try(ctx)
        if attempt < WORKER_MAX_TRIES:
            # Climbing `defer`, BACKEND-PATTERNS §4's ladder — but a SHORT one, unlike the
            # violations sweep's 30s: every second of it is a dial the vendor may start
            # ringing, and `end_call` stops working the moment it does.
            raise Retry(defer=jittered_delay_s(5 * attempt)) from exc
        alert(
            "WORKER_TERMINAL",
            "dial_recall_abandoned",
            detail=(
                f"{exc.__class__.__name__} after {attempt} attempt(s); outbound is halted "
                "but dials already accepted by the voice platform were not recalled and "
                "will ring"
            ),
        )
        _Recall.read(payload).tell()
        raise


__all__ = ["RECALL_SCAN_LIMIT", "can_be_asked", "close_called_off_dial", "recall_queued_dials"]
