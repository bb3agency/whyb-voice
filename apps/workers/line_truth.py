"""Plivo's own count of the lines on now, against ours (D-1210).

A line frees when Plivo says the call is over. A callback that never came would hold it until the
sweep of open calls asks, minutes later, and a call of ours nobody knows of (the business's phone
rung while our loop was down, somebody dialling with our keys) holds one we would not count at all.
So every five minutes the calls Plivo lists as live and as queued, on our account and on each
client's sub-account, are set beside ours:

* a call we have on that Plivo does not list is asked about by its id and, once Plivo says it is
  over, ended the way its callback would have ended it (`voice_calls.apply_event`);
* what Plivo lists beyond ours is written down, and every dial leaves that many lines free until
  the next comparison (`engine/line_capacity.Capacity.unexplained`).

Whether the main account's lists already hold the sub-accounts' calls is UNKNOWN: Plivo's pages do
not say (`PlivoCarrier.acting_as`). Every list is read and each call is counted once by its id, so
the total is right either way.

`workers/carrier_reconcile` goes the other way: it hangs up calls nobody here explains.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final

from sqlalchemy import text

from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.db.result import rowcount_of
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import voice_records as records
from apps.api.engine.carriers import PlivoCarrier, line_of_number
from apps.api.engine.line_capacity import read_capacity
from apps.api.engine.line_events import ask_for_refill
from apps.api.engine.line_pool import clients_relaying, phone_lines_on
from apps.workers.carrier_reconcile import _by_tenant, _listed, _plivo
from apps.workers.fleet_walk import WalkBudget, resumed_walk
from apps.workers.voice_calls import SWEEP_CAP, apply_event

log = get_logger(__name__)

#: Every five minutes, off the minutes the live and settling sweeps run on.
COMPARE_MINUTES: Final = set(range(1, 60, 5))
#: How long a call has been on before its absence from Plivo's lists says anything: a dial takes
#: seconds to be listed, and the lists are read one after another.
YOUNG: Final = timedelta(minutes=2)
BUDGET: Final = timedelta(seconds=90)
#: Lines Plivo may count beyond ours before an operator is told: calls begin and end while the
#: lists are read.
SLACK: Final = 1


async def compare_plivo_lines(ctx: dict[str, Any]) -> str:
    del ctx
    plivo = _plivo()
    if plivo is None:
        return "skipped"
    began = datetime.now(UTC)
    try:
        # Queued first: a dial that leaves the queue meanwhile is met among the live ones.
        queued, unread_queued = await _listed(plivo, "queued")
        live, unread_live = await _listed(plivo, "live")
    except Exception as exc:
        # `carrier_reconcile`'s sweeps read the same lists and raise the alarm for them.
        log.warning("plivo_lines_unread", extra={"error": type(exc).__name__})
        return "unreachable"
    listed = set(queued) | set(live)
    unread = max(unread_queued, unread_live)
    ended = 0 if unread else await _end_what_plivo_has_not(plivo, listed, began)
    async with untenanted_session() as session:
        counted = await phone_lines_on(session)
        before = await read_capacity(session)
        await session.execute(
            text(
                "UPDATE call_capacity SET carrier_listed = :listed, carrier_counted = :counted, "
                "carrier_unread = :unread, carrier_compared_at = now(), updated_at = now() "
                "WHERE id = 1"
            ),
            {"listed": len(listed), "counted": counted, "unread": unread},
        )
    if ended:
        await ask_for_refill()
    extra = len(listed) - counted
    if extra > SLACK and before.unexplained(began) > SLACK:
        alert(
            "WORKER_DELIVERY",
            "plivo_lines_unexplained",
            detail=f"Plivo counts {len(listed)} line(s) on and we count {counted}, for the second "
            "time running. The difference is taken off the lines calls out may use. Calls nobody "
            "here explains are hung up by the live-call sweep; check that alarm, and who holds the "
            "account's keys.",
            episode="plivo_lines_unexplained",
        )
    log.info(
        "plivo_lines_compared",
        extra={"listed": len(listed), "counted": counted, "ended": ended, "unread": unread},
    )
    return f"listed={len(listed)} counted={counted} ended={ended} unread={unread}"


async def _end_what_plivo_has_not(plivo: PlivoCarrier, listed: set[str], began: datetime) -> int:
    """How many calls of ours had ended without our hearing of it."""
    ended = 0
    budget = WalkBudget(BUDGET)
    wanted = await records.scan_calls("unsettled", since=began, cap=SWEEP_CAP)
    asked = {
        str(row.id): (row, row.carrier_call_id)
        for row in await _by_tenant(wanted)
        if row.carrier == "plivo"
        and row.carrier_call_id is not None
        and row.carrier_over_at is None
        and row.carrier_call_id not in listed
        and began - row.created_at >= YOUNG
    }
    async for key in resumed_walk("plivo_lines", list(asked), budget):
        row, carrier_call_id = asked[key]
        try:
            account = await line_of_number(plivo, row.facts().ours, strict=True)
            stated = await account.call(carrier_call_id)
        except Exception as exc:  # one call's account must not stop the rest
            log.warning("plivo_line_unread", extra={"error": type(exc).__name__})
            continue
        if stated is not None and stated.terminal:
            await apply_event(row.tenant_id, row.id, stated)
            ended += 1
    return ended + await _end_relayed(listed, began)


async def _end_relayed(listed: set[str], began: datetime) -> int:
    """The business's own phones, by the callers' ids: nothing asks about these one by one. Only
    Plivo's: its lists never name a call on another carrier, whose own word ends it."""
    ended = 0
    async with untenanted_session() as session:
        tenants = await clients_relaying(session)
    for tenant_id in tenants:
        async with tenant_session(tenant_id) as session:
            done = await session.execute(
                text(
                    "UPDATE relayed_calls SET over_at = now(), updated_at = now() "
                    "WHERE carrier = 'plivo' AND over_at IS NULL AND began_at < :before "
                    "AND NOT carrier_call_id = ANY(:listed)"
                ),
                {"before": began - YOUNG, "listed": sorted(listed)},
            )
            ended += rowcount_of(done)
    return ended


__all__ = ["COMPARE_MINUTES", "compare_plivo_lines"]
