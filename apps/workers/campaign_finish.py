"""Works out when campaigns end (D-1210): `campaigns/finish_sim` over what each has left, the lines
it can have, and how calls like its own have gone.

* `estimate_campaign_finishes`, every two minutes: the campaigns calling now whose last estimate is
  oldest. One estimate stands for half an hour of a campaign and is worked out again in place until
  then, so there are at most two an hour to keep and to score.
* `estimate_campaign_finish`: one campaign, for the page of a draft that asked.
* `learn_how_calls_go`, every hour: everybody's calls as counts by kind of business, and how often
  the range we said held the end that came. Fewer than eight in ten, and the range is said wider by
  what would have made it eight in ten.
"""

from __future__ import annotations

import json
import math
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.business_window import effective_hours_sql
from apps.api.campaigns.finish import ESTIMATE_JOB
from apps.api.campaigns.finish_shapes import CallShape, Evidence, shape_of, weigh
from apps.api.campaigns.finish_sim import Rest, Waiting, foresee
from apps.api.campaigns.service import retry_policy_view, retry_spread_on
from apps.api.campaigns.speed import campaign_speed
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.dial_lines import outbound_line_pool
from apps.api.engine.line_pool import read_pool
from apps.api.ingest.lead_policy import business_holidays
from apps.workers.fleet_walk import WalkBudget

log = get_logger(__name__)

#: Every even minute, away from the second the ticks run on.
ESTIMATE_MINUTES: Final = set(range(0, 60, 2))
ESTIMATE_SECOND: Final = 12
ESTIMATE_BUDGET: Final = timedelta(seconds=60)
LEARN_MINUTE: Final = 23

#: One row stands for this long of a campaign, worked out again in place.
ROW_STANDS: Final = timedelta(minutes=30)
#: How far back calls are looked at.
LOOKED_BACK: Final = timedelta(weeks=8)
#: How long finishes are kept and scored.
SCORED_FOR: Final = timedelta(weeks=26)
INSIDE_WANTED: Final = 0.8
#: Finished campaigns before their score moves the range.
SCORES_NEEDED: Final = 10
#: How many calls the lines it really had are read from, and over how long.
_LATELY: Final = timedelta(hours=1)
_LATELY_CALLS: Final = 10
#: From one call's end to the next dial on its line: the refill's second, and the dial itself.
_REFILL_S: Final = 2.0
#: Waiting people are told apart by when they are due, to ten minutes.
_DUE_TO_S: Final = 600

_EVERYBODY: Final = "*"

_CAMPAIGN_SQL: Final = text(
    f"SELECT c.status, c.concurrency, c.retry_policy, {effective_hours_sql('c')} AS hours, "
    "c.schedule->>'start_at' AS start_at, o.vertical_template AS kind, "
    "(SELECT count(*) FROM campaign_contacts cc WHERE cc.campaign_id = c.id) AS listed, "
    "(SELECT m.seconds FROM campaign_messages m WHERE m.id = c.message_id "
    "  AND c.plays_message) AS message_s "
    "FROM campaigns c JOIN organizations o ON o.id = c.tenant_id "
    "WHERE c.id = :cid AND c.archived_at IS NULL"
)
#: Somebody being called now has had this try; they are taken as waiting for its result.
_WAITING_SQL: Final = text(
    "SELECT attempts - (status = 'dialing')::int AS tried, "
    "to_timestamp(ceil(extract(epoch FROM greatest(coalesce(next_attempt_at, now()), now())) "
    "  / :step) * :step) AS due, count(*) AS people "
    "FROM campaign_contacts WHERE campaign_id = :cid AND ((status = 'pending' AND included "
    "AND attempts < :tries) OR status = 'dialing') GROUP BY 1, 2"
)
#: The lines this campaign has had of late: the time its calls held them, over the time it called.
_HAD_SQL: Final = text(
    "SELECT count(*), sum(extract(epoch FROM coalesce(v.carrier_over_at, v.ended_at, c.ended_at, "
    "  now()) - c.created_at)) / greatest(extract(epoch FROM now() - min(c.created_at)), 1) "
    "FROM calls c LEFT JOIN voice_calls v ON v.id = c.id WHERE c.campaign_id = :cid "
    "AND c.direction = 'outbound' AND c.not_placed_reason IS NULL AND c.created_at > :since"
)
_SHAPES_SQL: Final = text(
    "SELECT hour, answered, bin, calls FROM outbound_call_shapes(:since, :tid, CAST(:cid AS uuid))"
)


async def _shape(session: AsyncSession, tenant_id: UUID, campaign_id: UUID | None) -> CallShape:
    rows = await session.execute(
        _SHAPES_SQL,
        {"since": datetime.now(UTC) - LOOKED_BACK, "tid": tenant_id, "cid": campaign_id},
    )
    return shape_of((r[0], r[1], r[2], r[3]) for r in rows)


async def _learnt(session: AsyncSession) -> tuple[dict[str, Any], float]:
    row = (
        await session.execute(
            text("SELECT call_shapes, finish_widening FROM call_capacity WHERE id = 1")
        )
    ).one()
    return row[0] or {}, float(row[1])


async def _evidence(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, kind: str | None
) -> tuple[Evidence | None, float]:
    learnt, widening = await _learnt(session)
    own = await _shape(session, tenant_id, campaign_id)
    return (
        weigh(
            campaign=own,
            client=(await _shape(session, tenant_id, None)).without(own),
            similar=shape_of(learnt.get(kind, ()) if kind else ()),
            everyone=shape_of(learnt.get(_EVERYBODY, ())),
        ),
        widening,
    )


async def estimate_one(tenant_id: UUID, campaign_id: UUID, *, now: datetime | None = None) -> str:
    """Work one campaign's end out and write it down."""
    now = now or datetime.now(UTC)
    cfg = get_settings()
    async with tenant_session(tenant_id) as session:
        found = (await session.execute(_CAMPAIGN_SQL, {"cid": campaign_id})).first()
        if found is None or found.status not in ("draft", "scheduled", "running"):
            return "not_calling"
        policy = retry_policy_view(found.retry_policy)
        tries = int(policy["max_attempts"])
        waiting = [
            Waiting(int(r.tried), r.due, int(r.people))
            for r in await session.execute(
                _WAITING_SQL, {"cid": campaign_id, "tries": tries, "step": _DUE_TO_S}
            )
        ]
        evidence, widening = await _evidence(
            session, tenant_id=tenant_id, campaign_id=campaign_id, kind=found.kind
        )
        if evidence is not None and found.message_s is not None:
            # Who picks up is learnt from everybody's calls; how long they are on the line is known.
            ringing = cfg.own_loop_ring_seconds / 2
            evidence.shape.all_held_for(ringing + float(found.message_s))
        running = found.status == "running"
        speed = await campaign_speed(
            session,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            slider=int(found.concurrency),
            calling=running,
        )
        calls, had = (
            await session.execute(_HAD_SQL, {"cid": campaign_id, "since": now - _LATELY})
        ).one()
        least = speed.up_to
        if running and int(calls) >= _LATELY_CALLS:
            least = max(1, min(speed.up_to, round(float(had))))
        begins = now
        if found.status == "scheduled" and found.start_at:
            begins = max(now, datetime.fromisoformat(found.start_at))
        rest = Rest(
            now=begins,
            waiting=waiting,
            lines_most=max(1, speed.up_to),
            lines_least=max(1, least),
            max_tries=tries,
            gaps_minutes=policy["gaps_minutes"],
            spread_retries=retry_spread_on(found.retry_policy),
            hours=found.hours,
            holidays=await business_holidays(session),
            gap_s=_REFILL_S,
            starts_per_s=float(cfg.plivo_calls_per_second),
        )
        people = sum(group.people for group in waiting)
        finish = (
            foresee(rest, evidence.shape, seed=campaign_id.int % (1 << 32))
            if evidence is not None and people
            else None
        )
        await _write(
            session,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            now=now,
            people=people,
            listed=int(found.listed),
            said=None
            if finish is None or evidence is None
            else {
                "finish_at": finish.at,
                "raw_from": finish.early,
                "raw_to": finish.late,
                "finish_from": max(begins, finish.at - (finish.at - finish.early) * widening),
                "finish_to": finish.at + (finish.late - finish.at) * widening,
                "based_on": evidence.based_on,
            },
            calls_used=0 if evidence is None else evidence.calls_used,
        )
    return "learning" if finish is None else "ready"


async def _write(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    now: datetime,
    people: int,
    listed: int,
    said: dict[str, Any] | None,
    calls_used: int,
) -> None:
    # People added since make every estimate before it one of a shorter list.
    await session.execute(
        text(
            "UPDATE campaign_finishes SET counted = false, updated_at = now() "
            "WHERE campaign_id = :cid AND finished_at IS NULL AND counted "
            "AND people_listed <> :listed"
        ),
        {"cid": campaign_id, "listed": listed},
    )
    values = {
        "id": uuid7(),
        "tid": tenant_id,
        "cid": campaign_id,
        "now": now,
        "state": "learning" if said is None else "ready",
        "finish_at": None,
        "finish_from": None,
        "finish_to": None,
        "raw_from": None,
        "raw_to": None,
        "based_on": None,
        "calls_used": calls_used,
        "people": people,
        "listed": listed,
        "since": now - ROW_STANDS,
        **(said or {}),
    }
    columns = (
        "state = :state, finish_at = :finish_at, finish_from = :finish_from, "
        "finish_to = :finish_to, raw_from = :raw_from, raw_to = :raw_to, based_on = :based_on, "
        "calls_used = :calls_used, people_left = :people, people_listed = :listed, "
        "updated_at = now()"
    )
    # `made_at` stays: it is when this half hour's estimate began to be said.
    moved = await session.execute(
        text(
            f"UPDATE campaign_finishes SET {columns} WHERE id = (SELECT id FROM campaign_finishes "
            "WHERE campaign_id = :cid ORDER BY made_at DESC LIMIT 1) AND made_at > :since "
            "AND counted AND finished_at IS NULL RETURNING id"
        ),
        values,
    )
    if moved.first() is not None:
        return
    await session.execute(
        text(
            "INSERT INTO campaign_finishes (id, tenant_id, campaign_id, made_at, state, "
            "finish_at, finish_from, finish_to, raw_from, raw_to, based_on, calls_used, "
            "people_left, people_listed) VALUES (:id, :tid, :cid, :now, :state, :finish_at, "
            ":finish_from, :finish_to, :raw_from, :raw_to, :based_on, :calls_used, :people, "
            ":listed)"
        ),
        values,
    )


async def estimate_campaign_finish(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    del ctx
    return await estimate_one(UUID(payload["tenant_id"]), UUID(payload["campaign_id"]))


assert estimate_campaign_finish.__name__ == ESTIMATE_JOB


async def _oldest_first(wanted: Sequence[tuple[UUID, UUID]]) -> list[tuple[UUID, UUID]]:
    """Those never estimated, then the longest ago."""
    aged: list[tuple[float, UUID, UUID]] = []
    by_tenant: dict[UUID, list[UUID]] = {}
    for tenant_id, campaign_id in wanted:
        by_tenant.setdefault(tenant_id, []).append(campaign_id)
    for tenant_id, ids in by_tenant.items():
        async with tenant_session(tenant_id) as session:
            made = {
                UUID(str(r[0])): r[1].timestamp()
                for r in await session.execute(
                    text(
                        "SELECT campaign_id, max(updated_at) FROM campaign_finishes "
                        "WHERE campaign_id = ANY(:ids) GROUP BY campaign_id"
                    ),
                    {"ids": ids},
                )
            }
        aged.extend((made.get(c, 0.0), tenant_id, c) for c in ids)
    aged.sort(key=lambda each: each[0])
    return [(tenant_id, campaign_id) for _at, tenant_id, campaign_id in aged]


async def estimate_campaign_finishes(ctx: dict[str, Any]) -> str:
    del ctx
    async with untenanted_session() as session:
        pool = await read_pool(session, outbound=outbound_line_pool())
    wanted = [(c.id, campaign.id) for c in pool.clients.values() for campaign in c.campaigns]
    budget = WalkBudget(ESTIMATE_BUDGET)
    done = failed = 0
    for tenant_id, campaign_id in await _oldest_first(wanted):
        if budget.spent():
            break
        try:
            await estimate_one(tenant_id, campaign_id)
            done += 1
        except Exception as exc:  # one campaign's rows must not leave the rest without a finish
            failed += 1
            log.warning(
                "campaign_finish_not_worked_out",
                extra={"campaign_id": str(campaign_id), "error": type(exc).__name__},
            )
    return f"campaigns={len(wanted)} done={done} failed={failed}"


def widening_for(scores: Sequence[float]) -> float:
    """How much wider the simulation's range has to be said for eight in ten ends to fall inside it:
    the eighth-in-ten largest distance, in ranges. Never narrower than the simulation's own."""
    if len(scores) < SCORES_NEEDED:
        return 1.0
    ordered = sorted(scores)
    return min(20.0, max(1.0, ordered[math.ceil(INSIDE_WANTED * len(ordered)) - 1]))


async def learn_how_calls_go(ctx: dict[str, Any]) -> str:
    del ctx
    now = datetime.now(UTC)
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT coalesce(kind, ''), hour, answered, bin, sum(calls) "
                    "FROM outbound_call_shapes(:since, NULL, NULL) GROUP BY 1, 2, 3, 4"
                ),
                {"since": now - LOOKED_BACK},
            )
        ).all()
        shapes: dict[str, list[list[Any]]] = {}
        everybody: dict[tuple[int, bool, int], int] = {}
        for kind, hour, answered, bin_, calls in rows:
            if kind:
                shapes.setdefault(str(kind), []).append(
                    [int(hour), bool(answered), int(bin_), int(calls)]
                )
            key = (int(hour), bool(answered), int(bin_))
            everybody[key] = everybody.get(key, 0) + int(calls)
        shapes[_EVERYBODY] = [[*key, calls] for key, calls in sorted(everybody.items())]
        scores = (
            await session.execute(
                text("SELECT inside, off FROM campaign_finish_scores(:since)"),
                {"since": now - SCORED_FOR},
            )
        ).all()
        inside = sum(1 for score in scores if score[0])
        widening = widening_for([float(score[1]) for score in scores])
        await session.execute(
            text(
                "UPDATE call_capacity SET call_shapes = CAST(:shapes AS jsonb), "
                "finish_widening = :widening, finishes_scored = :scored, "
                "finishes_inside = :inside, finishes_scored_at = now(), updated_at = now() "
                "WHERE id = 1"
            ),
            {
                "shapes": json.dumps(shapes),
                "widening": round(Decimal(widening), 3),
                "scored": len(scores),
                "inside": inside,
            },
        )
    return f"kinds={len(shapes) - 1} scored={len(scores)} inside={inside} widening={widening:.2f}"


__all__ = [
    "ESTIMATE_MINUTES",
    "ESTIMATE_SECOND",
    "LEARN_MINUTE",
    "estimate_campaign_finish",
    "estimate_campaign_finishes",
    "estimate_one",
    "learn_how_calls_go",
    "widening_for",
]
