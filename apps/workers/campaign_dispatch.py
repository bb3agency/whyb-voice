"""Campaign dispatcher — the loop that turns contact rows into dials (FLOWS §5).

The concurrency doctrine, in the order FLOWS §5 states it, because one client's
campaign must never starve another's inbound receptionist:

1. the lines the engine account carries (`engine/dial_lines.engine_concurrency_cap`)
2. minus the inbound reserve (`engine/dial_lines.inbound_line_reserve`) → the
   OUTBOUND pool (`engine/dial_lines.outbound_line_pool`)
3. what is free of it, dealt between the clients waiting for lines
   (`engine/line_sharing.deal`), each up to its own most
4. per-campaign slider ≤ the client's lines

This tick's arithmetic is the BUDGET; the ENFORCEMENT is the line check inside every
dial's intent transaction (`agents.service.dispatch_call`), which covers the dials this
tick does not make (the "call this lead" button, lead ingest). Active-call counts come from
OUR `calls` table (status queued/ringing/in_progress).

TWO GATES RUN HERE, and they answer different questions:

- `campaigns.service.dispatch_blockers`, ONCE PER CAMPAIGN, in the claiming
  transaction: the §3 paperwork — WHYB Voice's TM registration, the client's PE
  registration and TM link, the consent provenance of the list, the DLT voice template,
  the calling number's series and header registration. Launch checked all of it once;
  registrars and TSPs withdraw things while campaigns run, and `resume` is a bare CAS
  with no gate on it at all.
- `compliance.service.check_dispatch`, ONCE PER CONTACT: the platform halt, the agent,
  the tenant's cap and wallet, the calling hour, and the DNC list. The launch scrub was
  UX; this is the enforcement — a number can join the DNC list between launch and dial,
  and hard rule 5 says additions propagate before the next dispatch tick. This loop IS
  the dispatch tick.

A THIRD thing happens here, before either gate: **scheduled campaigns start.** A client
can set a one-time start (`campaigns.schedule`, `apps/api/campaigns/scheduling.py`) and
this tick is what fires it — through `launch_campaign`, the same function the Launch
button calls, so the full launch gate runs AT FIRE TIME rather than at the moment a
human picked a date. Starting is not dialling: a campaign started at 22:00 becomes
`running` and dials nothing until `calling_hours` and the per-dial gate agree.

Claiming is CAS: `pending → dialing` by conditional UPDATE with SKIP LOCKED, so N
dispatcher processes never double-dial a contact. The claim COMMITS before the first
dial and each dial gets its own transaction — see `_dispatch_for_campaign` for why a
shared one re-rings people a cancelled tick has already called.

COST SHAPE (D-57). A tick is ONE query — `dispatch_scan()`, the migration
`a8d4f21c9b06` function — plus, per campaign it actually dials for, one tenant session
to read its budget, one claiming transaction, one per contact dialled, and one to close
the campaign out. The per-contact transactions are the price of not double-dialling, and
they are cheap next to the engine round trip they no longer hold a connection open
across.

Two shapes preceded it, both measured on the development database, both for a job
scheduled every 30 seconds:

    one transaction + two queries per ORGANIZATION   15,941 sessions   44.9s
    one transaction + one query per DISPATCHABLE tenant  12,070 sessions   22.9s
    one query, server-side loop (now)                 ~0 + per-campaign  ~0.25s

The middle one is where the previous version stopped, and its own docstring named the
reason it could go no further: rules 1+2 need the PLATFORM-WIDE count of active outbound
lines, `calls` is FORCE-RLS'd, and that count therefore only exists inside a tenant
session — so the tick had to open one for every tenant that could be holding a line,
whether or not it had anything to dial. It called closing that a tenancy change needing
a migration, and proposed two ways: a GUC that widens `campaigns`/`calls`, or an
ops-owned global index of (tenant, running campaigns, live lines).

D-57 took neither. **The loop moved into Postgres instead of the tenancy model moving
at all**: `dispatch_scan()` is SECURITY INVOKER plpgsql that walks the same tenants and
asks the same two questions under the same per-tenant `app.tenant_id`, one `set_config`
per tenant instead of one connection. Nothing is widened, nothing is exempted, no table
was added — what disappeared is the 12,070 connection checkouts, which the measurement
said were two thirds of the cost (see `alembic/versions/a8d4f21c9b06_*.py` for the
full split and for why the rejected `SECURITY DEFINER` version is a hard-rule violation
wearing a function's clothes).

What the scan still cannot see, stated plainly: it is a superset in the same two ways
`engine_agent_routes` is, and it does NOT know whether a running campaign has a contact
DUE — that stays behind RLS inside the claiming transaction, and narrowing on it would
be wrong anyway, because a running campaign with nothing due is exactly the one that
needs a visit to be auto-completed and to have its stranded `dialing` rows reaped.
"""

from __future__ import annotations

import secrets
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from functools import wraps
from typing import Any, Final, NamedTuple
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.events import NotPlacedReason

from apps.api.agents.dial_through import campaign_holder
from apps.api.agents.models import CALL_CAP_MAX_S
from apps.api.agents.service import (
    DIAL_NOT_PLACED_CODES,
    UNCONFIRMED_ENGINE_CALL_PREFIX,
    CampaignDial,
    DialUnconfirmedError,
    campaign_dial_backoff_s,
    dial_was_not_placed,
    dispatch_call,
    unconfirmed_engine_call_id,
)
from apps.api.agents.where_it_works import engine_of_holder
from apps.api.callbacks import service as callbacks_service
from apps.api.callbacks.service import DIAL_REFUSED_RULE
from apps.api.campaigns import cut_short, forms, people_moves, played_message
from apps.api.campaigns.brief import campaign_call_reason
from apps.api.campaigns.business_window import effective_hours_sql
from apps.api.campaigns.call_timing import spread_retry_at
from apps.api.campaigns.complaint_spike import check_complaint_spike
from apps.api.campaigns.contact_details import contact_details_of
from apps.api.campaigns.controls import account_pause_reason, auto_pause
from apps.api.campaigns.engine_agent import dial_for, end_campaign_agent
from apps.api.campaigns.improve import queue_improve
from apps.api.campaigns.scheduling import (
    claim_slot_at_start,
    complete_or_rearm,
    due_schedules,
    fire_schedule,
    release_unstarted_slot,
)
from apps.api.campaigns.service import (
    CAMPAIGN_STOPPED_RULE,
    DEFAULT_RETRY_POLICY,
    ON_THE_LIST_SQL,
    campaign_dialable_now,
    campaign_hours_open,
    dispatch_blockers,
    holiday_today,
    retry_spread_on,
)
from apps.api.campaigns.waiting import waiting_reason

# Module import (not `from ... import ist_now`) so tests that pin the compliance
# clock pin THIS check too — the campaign window and the per-dial gate must agree
# on what time it is.
from apps.api.compliance import service as compliance_service
from apps.api.compliance.account_facts import read_account_facts
from apps.api.compliance.pacing import RECENTLY_CALLED_RULE, recently_called_opens_at
from apps.api.compliance.service import (
    BIG_RED_SWITCH_RULE,
    CALLING_HOURS_RULE,
    PERSON_CONTACT_PACING_RULE,
    PERSON_LEVEL_REFUSALS,
    PERSON_ON_A_CALL_RULE,
    check_dispatch,
)
from apps.api.core.alerting import (
    alert,
    record_campaign_dials,
    record_compliance_block,
    record_dispatch_tick,
    record_reconciliation_repair,
)
from apps.api.core.errors import InvalidStatusTransitionError, ProblemError, database_away
from apps.api.core.loadshed import get_platform_status
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.core.redis import get_redis, release_lease
from apps.api.db.result import rowcount_of
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import (
    acting_on,
    engine_for,
    engines_holding_credentials,
    get_engine,
    on_engine,
)
from apps.api.engine.capabilities import DIAL_PRECONDITION_FAILED
from apps.api.engine.dial_lines import (
    ENGINE_BACKOFF_DEFAULT_S,
    dial_backoff_remaining_s,
    outbound_line_pool,
)
from apps.api.engine.line_events import ask_for_refill
from apps.api.engine.line_pool import LinePool, read_pool
from apps.api.engine.number_gone import met_no_such_number
from apps.api.engine.outage import ENGINE_DOWN_CODES, dial_hold_refusal, hold_is_on, resume_budget

# OUR normalized engine error, not a vendor payload shape — hard rule 2 bounds what
# may cross this line and an HTTP status is on the safe side of it.
from apps.api.engine.vendor_http import (
    ENGINE_UNREACHABLE_CODE,
    LINES_BUSY_CODE,
    DialsQueuedError,
    EngineRejectedError,
)
from apps.api.follow_ups.standing import ASKED_WAITS_SQL, Hold, HoldReason, campaign_holds
from apps.api.integrations import events as integration_events
from apps.api.integrations import service as integrations
from apps.api.notifications import campaign_finished, campaign_round
from apps.api.tenancy.call_lines import CALL_LINES_BUSY_RULE

# The call-back pass this tick runs (D-514). NOT an arq job of its own, and the reason is
# the shared outbound pool: a call-back and a campaign contact compete for the same
# lines, and two schedulers with two opinions about that is how a receptionist stops being
# able to answer the phone. It runs inside this tick's single-flight lease and out of this
# tick's line budget.
from apps.workers.callbacks import MAX_PER_TICK as MAX_CALLBACKS_PER_TICK
from apps.workers.callbacks import dispatch_due_callbacks
from apps.workers.engine_delivery import FindsPlacedCalls, askable_handles, can_still_say
from apps.workers.engine_outage import engine_unavailable

log = get_logger(__name__)

#: `pipeline.INGEST_JOB`, spelled here for `scripts/check_job_wiring.py`: the reconcile of an
#: unconfirmed dial re-drives the call through the same ingest job the pipeline registers.
INGEST_JOB: Final = "ingest_engine_event"

ACTIVE_STATUSES = ("queued", "ringing", "in_progress")

# A call row is only evidence of an occupied LINE while it is fresh. Rows can strand in
# `queued`/`in_progress` when an engine event is lost — the reconciliation poller
# eventually corrects them, but until it does, counting them would let a handful of
# stale rows permanently zero the outbound pool and silently stop every campaign on the
# platform. Nothing we bill for runs an hour, so an hour is comfortably past "live".
#
# A `timedelta` bound as a parameter rather than the SQL literal it used to be: it is
# now read by `dispatch_scan()` too, and a constant that reaches two readers through an
# f-string into SQL is a constant with two chances to drift.
ACTIVE_CALL_HORIZON = timedelta(hours=1)

# How long a contact may sit in `dialing` before the reaper decides its call will never
# produce a terminal event. DERIVED, and it used to be a 30-minute SQL literal whose
# docstring read "far longer than any call we bill for" (D-365).
#
# It is not. `agents.models.CALL_CAP_MAX_S` lets a client configure an agent to stay on a
# call for a full hour, and `ACTIVE_CALL_HORIZON` immediately above — in this same module
# — already says an hour is the point at which a call row stops being evidence of a live
# line. The reaper's premise was contradicted twelve lines from where it was written.
#
# WHAT IT COST, and it is a second unsolicited call rather than a bookkeeping slip: a
# contact claimed at T is stamped `last_attempt_at = now()` by the CLAIM, BEFORE the dial
# (see `_dispatch_for_campaign`), so the reaper's clock IS the call's own clock. A
# conversation still in progress at T+31m was returned to `pending` with
# `next_attempt_at = T+61m`, and a later tick dialled the same person again — minutes
# after they had finished speaking to the agent, or while they still were.
#
# The second casualty is silent. The contact was no longer `dialing`, so when the first
# call did end `resolve_campaign_contact` matched nothing: it keys on `last_call_id` AND
# `status = 'dialing'`. The conversation that actually happened was never recorded as
# `connected`, the campaign's reached count under-reported it, and the contact could
# still be exhausted into `failed` having been reached.
#
# So the horizon is derived from the longest call the platform PERMITS rather than from
# the longest call we expect, plus a margin for the lag between hangup and the post-call
# pipeline settling the contact (`pipeline.PIPELINE_STALL_AFTER` is the same ten minutes,
# arrived at independently for the same kind of reason). Reaping later costs nothing:
# this is the backstop for a lost terminal event, and `_dispatch_for_campaign` settles
# the common case the moment the call ends.
STUCK_DIALING_AFTER = timedelta(seconds=CALL_CAP_MAX_S) + timedelta(minutes=10)

# How often this tick runs. `settings.py` BUILDS its cron registration from these, so
# the schedule and everything below that reasons about the schedule cannot disagree.
TICK_INTERVAL_S = 30
TICK_SECONDS = frozenset(range(0, 60, TICK_INTERVAL_S))

# ONE tick at a time, platform-wide. See `_tick_lease` for why arq does not give us this
# and why the answer is not `cron(job_id=...)`.
TICK_LEASE_KEY = "whyb:campaign_dispatch:tick"
# Longer than `WorkerSettings.job_timeout` (300s), which is the longest a tick can run
# before arq cancels it: a lease that expired UNDER a still-running tick would hand the
# shared line pool to a second one, which is the exact failure it exists to prevent.
# `settings.py` asserts the relationship at import so the two numbers cannot drift.
TICK_LEASE_TTL_S = 330

#: Lines freed while a pass was going on: the one holding the lease looks once more after it.
_ANOTHER_PASS_KEY = "whyb:campaign_dispatch:again"
#: A phone rung in the last minute of the calling hours is still ringing after them: a dial waits
#: its turn at the phone company's rate and then rings for half a minute. So no pass begins calls
#: in that minute, and one that runs into it stops there.
RINGS_OUT_WITHIN: Final = timedelta(minutes=1)
#: How long a campaign that could call nobody when it had lines is left out of the sharing
#: (`campaigns.dial_held_until`): two ticks.
_HELD_FOR_S: Final = 60


async def want_another_pass() -> None:
    await get_redis().set(_ANOTHER_PASS_KEY, "1", px=TICK_LEASE_TTL_S * 1000)


async def another_pass_wanted() -> bool:
    return bool(await get_redis().exists(_ANOTHER_PASS_KEY))


async def pass_begins() -> None:
    """Asked for until now, this pass is the answer; anything asked from here on is not."""
    await get_redis().delete(_ANOTHER_PASS_KEY)


#: Every writer that settles a claimed contact is a CAS on the claim. A contact leaves
#: `dialing` through exactly one of them, or through an erasure
#: (`retention._CAMPAIGN_CONTACT_ERASE_SQL`), and a write by id alone after the erasure
#: would put an anonymised row back on the ladder for the next tick to claim.
_STILL_CLAIMED = "status = 'dialing'"
#: The same CAS for a contact settled while it waits, unclaimed (`_exhaust_spent_waiting`).
_STILL_WAITING = "status = 'pending'"

#: A claimed contact the owner switched off before its dial. Refunded like any refusal
#: about us; switched off, it is not claimed again until it is put back.
CONTACT_LEFT_OUT_RULE: Final = "contact_left_out"
#: They are off a call with the account that is not written up yet: whether it was a conversation,
#: which ends their tries, is known within the wait.
JUST_SPOKEN_RULE: Final = "just_spoken"
_STILL_INCLUDED_SQL = text("SELECT included FROM campaign_contacts WHERE id = :id")
#: What the owner's Stop and their switch on one person say as the call is about to be placed.
_CALLED_OFF_SQL = text(
    "SELECT CASE WHEN c.status <> 'running' OR c.archived_at IS NOT NULL THEN :stopped "
    "WHEN NOT cc.included THEN :left_out END FROM campaign_contacts cc "
    "JOIN campaigns c ON c.id = cc.campaign_id WHERE cc.id = :id"
)


class ContactNoLongerClaimedError(Exception):
    """The contact was settled by another writer between the claim and the dial."""


class DialCalledOffError(Exception):
    """The campaign was stopped, or this person left out, while the gate was deciding."""

    def __init__(self, rule: str) -> None:
        super().__init__(rule)
        self.rule = rule


class TenantWork(NamedTuple):
    """One row of `dispatch_scan()`: a tenant that is holding lines, or has work, or both."""

    tenant_id: UUID
    active_outbound: int
    has_running_campaign: bool
    # A scheduled campaign whose start time has ARRIVED. A coarse screen, deliberately:
    # `scheduling.due_schedules()` stays the authority on what a schedule means (the
    # `kind` guard, the offset requirement), and this is a proven superset of it — the
    # same relationship `engine_agent_routes` has with the tick. Migration c7e4b19d3f52
    # argues why a superset here and a subset never.
    has_due_schedule: bool
    # A call-back that is due, or one already being dialled (D-514, migration
    # d8f31a7c2409). A superset like `has_due_schedule` above and for the same reason —
    # `callbacks.service` is the authority on what "due" means — and it counts `dialing`
    # rows too, because `settle_dialled` runs inside this visit: a tenant whose last
    # call-back of the day has just been dialled must still be visited, or the row sits at
    # "calling now" for ever with the call long since finished.
    has_due_callback: bool
    # A campaign that is not running but still holds a `dialing` contact (migrations
    # b3d7e1f94a26, c5a9e3f7b218). Pause and Stop let a ringing call finish, and only a visit
    # settles its contact; without one it shows "calling now" for ever. Settled, never dialled.
    has_stopped_dialing: bool = False


async def _tenants_with_work() -> list[TenantWork]:
    """The tenants a tick has any reason to touch — ONE query, RLS fully applied.

    THE SHAPE OF THE TICK IS THIS FUNCTION, and it has been rewritten twice. It was
    `SELECT id FROM organizations` under `admin_session` (one transaction per
    ORGANIZATION, 15,941 sessions / 44.9s), then `SELECT DISTINCT tenant_id FROM
    engine_agent_routes` followed by one `tenant_session` per row (12,070 sessions /
    22.9s). Both were a tick that cannot finish inside its own 30s interval, and an
    overrun tick does not dial slowly: the next tick's due contacts pile up behind it
    and the campaign silently stops dialling while the UI still says "running".

    `dispatch_scan()` (migration a8d4f21c9b06) does the SAME walk the second version
    did — `engine_agent_routes`, the global un-RLS'd routing bridge that
    `dispatcher.py` and `ingest_engine_event` also resolve through, so no exemption is
    needed for the enumeration (hard rule 1, `db/registry.py`) — and asks each tenant's
    two screening questions with `app.tenant_id` set to that ONE tenant. The policies
    are the same, the answers are the same; what is gone is a connection checkout per
    tenant, which the measurement said was two thirds of the bill.

    `engine_agent_routes` and `retention_worklist` together are a SUPERSET of what a tick
    needs:

    - a campaign's start, and an inbound line's publish, write a route row before anything
      can ring, so every tenant with a running campaign or an outbound `calls` row has one,
      and the platform-wide active count (rules 1+2) stays complete;
    - a campaign PLANNED on an account that never had either has no route, because an agent
      holds no engine agent of its own (D-1019) and the campaign's is made when its start
      fires (D-1010). A trigger puts such an account on the worklist when the schedule is
      written (migration b7d4e9a2c613), or its start would never be read.

    Unfiltered on `active`, like `dispatcher.py`: an agent unpublished mid-campaign
    still leaves live calls to count. Ordered by tenant id inside the function, so the
    order in which tenants compete for the shared pool is stable across ticks rather
    than planner-dependent.

    **Tenants with neither a live line nor a running campaign are not returned at all**,
    which is what makes the tick's session count proportional to WORK. Their absence is
    not a silent cap: a tenant is omitted only when the database has just answered
    "nothing here" for it under its own policies, and `active_outbound` for an omitted
    tenant is zero by construction, so the platform total below stays exact.
    """
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT scanned_tenant_id, active_outbound, has_running_campaign, "
                    "  has_due_schedule, has_due_callback, has_stopped_dialing "
                    "FROM dispatch_scan(:statuses, :horizon)"
                ),
                {"statuses": list(ACTIVE_STATUSES), "horizon": ACTIVE_CALL_HORIZON},
            )
        ).all()
    return [
        TenantWork(
            UUID(str(row[0])), int(row[1]), bool(row[2]), bool(row[3]), bool(row[4]), bool(row[5])
        )
        for row in rows
    ]


#: Campaigns not running that still hold a `dialing` contact: the call Pause or Stop let finish,
#: or Call again on one that had ended or waits for its next run (D-1149), which is a draft once
#: its repeat is stopped in that moment.
#: `_settle_out_of_hours` settles them like a running campaign's, and its completion step is a
#: CAS off `running`, so none is completed or resumed by it.
_STOPPED_DIALING_SQL = text(
    "SELECT c.id, c.retry_policy FROM campaigns c "
    "WHERE c.status IN ('paused', 'cancelled', 'completed', 'scheduled', 'draft') AND EXISTS ("
    "  SELECT 1 FROM campaign_contacts cc WHERE cc.campaign_id = c.id AND cc.status = 'dialing')"
)


async def _stopped_campaigns_dialing(tenant_id: UUID) -> list[_Settling]:
    async with tenant_session(tenant_id) as session:
        rows = (await session.execute(_STOPPED_DIALING_SQL)).all()
    return [_Settling(tenant_id, UUID(str(row[0])), row[1] or {}) for row in rows]


@asynccontextmanager
async def _tick_lease(*, kind: str = "tick") -> AsyncIterator[bool]:
    """Single-flight: yields True to the tick that may run, False to one that must not.

    **ARQ DOES NOT PREVENT TWO TICKS OVERLAPPING, and this was a live correctness bug.**
    arq 0.28 gives a cron job the id `f'{name}:{to_unix_ms(next_run)}'`
    (`arq/worker.py::run_cron`), and the in-progress key that dedupes it is that id —
    `arq/constants.py` says so in the comment on `keep_cronjob_progress`: "this can be a
    long time since each cron job has an ID that is unique for the INTENDED EXECUTION
    TIME". So the key stops two WORKERS running the tick scheduled for :30; it does
    nothing about the tick scheduled for :30 starting while the :00 one is still going,
    because those are different ids. arq's own issue #459 confirms the shape and names
    the only built-in alternative — a fixed `cron(job_id=...)` — which we cannot use
    here: a fixed id keeps its in-progress key for `keep_cronjob_progress` = 60s AFTER
    the job ends, so a 30-second tick would silently become a 60-second one.

    What overlap actually breaks is worth being precise about, because the scary version
    is already prevented. Two ticks CANNOT double-dial a person: the claim in
    `_dispatch_for_campaign` is a conditional UPDATE off `status = 'pending'` with
    `FOR UPDATE SKIP LOCKED`, so the second tick skips whatever the first has locked.
    What they can both do is READ-THEN-ACT on the shared line pool — each computes
    `global_budget = pool - total_active` from the same observation and each spends it —
    and the pool is what keeps another client's inbound receptionist answering
    (FLOWS §5 rules 1+2). BACKEND-PATTERNS §5 calls read-then-write the thing to replace
    with a CAS or a lock; there is no row to CAS a platform-wide budget against, so it
    is a lock.

    Redis, not a Postgres advisory lock, for two reasons: a session-scoped advisory lock
    would hold one of the worker's 16 pooled connections for the whole tick, and arq
    already requires Redis to have delivered this job at all — so no Redis means no tick,
    and the lease adds no failure mode that was not already fatal. `SET NX PX` +
    compare-and-delete (`core/redis.release_lease`) is the primitive BACKEND-PATTERNS §5
    names.

    FAILS OPEN on a Redis error, like the audit chain's lock: a tick that refuses to run
    because Redis hiccuped is a campaign that stops dialling, and the claim CAS still
    stands between that and a double dial.

    The token is `secrets.token_hex`, not a uuid7 — it exists to make the release safe
    against a lease that has already expired and been retaken, which wants
    unpredictability rather than the repo's time-ordered id convention.
    """
    redis = get_redis()
    token = f"{kind}:{secrets.token_hex(16)}"
    held = False
    try:
        held = bool(await redis.set(TICK_LEASE_KEY, token, nx=True, px=TICK_LEASE_TTL_S * 1000))
    except Exception:
        log.warning("dispatch_tick_lease_unavailable")
        yield True
        return
    try:
        yield held
    finally:
        if held:
            try:
                # Compare-and-delete: never release a lease the NEXT tick now holds.
                await release_lease(redis, TICK_LEASE_KEY, token)
            except Exception:
                log.warning("dispatch_tick_lease_release_failed")


async def _refill_holds_the_lease() -> bool:
    """Is it a refill (`workers/line_refill`) that holds it? It does this tick's own work."""
    try:
        return str(await get_redis().get(TICK_LEASE_KEY) or "").startswith("refill:")
    except Exception as exc:
        log.warning("dispatch_tick_lease_unavailable", extra={"error": type(exc).__name__})
        return False


def _outbound_pool() -> int:
    """The tick's outbound budget: the dial gate's own pool, read once per tick."""
    return outbound_line_pool()


# The tenant's campaigns, asked only of tenants `dispatch_scan()` said have a running one. Built
# once at import: `text()` per tenant was measurable client CPU when this ran 12,070 times a tick.
# How many lines each may use is not here: that is dealt across every client (`_shared_lines`).
_TENANT_CAMPAIGNS_SQL = text(
    "SELECT coalesce(json_agg(json_build_object('id', c.id, 'retry_policy', c.retry_policy, "
    # Its own hours and days, else the business's (`business_window`).
    f"  'calling_hours', {effective_hours_sql('c')}) ORDER BY c.created_at, c.id), '[]'::json) "
    # F-10: an archived campaign is never dialled, whatever its status says.
    "FROM campaigns c WHERE c.status = 'running' AND c.archived_at IS NULL"
)


class _Shared(NamedTuple):
    """The lines of every engine our calls go out on, dealt between the clients waiting for them.
    One engine but for the days of a switch, when each has its own lines and its own campaigns."""

    pools: tuple[LinePool, ...]
    given: dict[UUID, int]

    @property
    def free(self) -> int:
        return sum(pool.free for pool in self.pools)

    def wants(self, tenant_id: UUID, campaign_id: UUID) -> int:
        return sum(
            campaign.wants
            for pool in self.pools
            if (client := pool.clients.get(tenant_id)) is not None
            for campaign in client.campaigns
            if campaign.id == campaign_id
        )

    def anyone_waits(self) -> bool:
        return any(
            campaign.wants
            for p in self.pools
            for c in p.clients.values()
            for campaign in c.campaigns
        )

    def short(self) -> list[UUID]:
        return list(dict.fromkeys(t for pool in self.pools for t in pool.short_of_guarantee()))


async def _shared_lines(outbound: int) -> _Shared:
    pools: list[LinePool] = []
    given: dict[UUID, int] = {}
    for index, engine in enumerate(engines_holding_credentials()):
        if index and not await _dials_out_on(engine.name):
            continue
        with acting_on(engine.name):
            async with untenanted_session() as session:
                pool = await read_pool(
                    session, outbound=outbound_line_pool() if index else outbound
                )
        pools.append(pool)
        for client, lines in pool.dealt().items():
            given[client] = given.get(client, 0) + lines
    return _Shared(tuple(pools), given)


async def _hold_out_of_sharing(tenant_id: UUID, campaign_id: UUID) -> None:
    """It had lines and called nobody: something about the campaign itself stops it, which every
    line it is given again would meet."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaigns SET dial_held_until = now() + make_interval(secs => :held) "
                "WHERE id = :id AND status = 'running'"
            ),
            {"id": campaign_id, "held": _HELD_FOR_S},
        )


async def dispatch_campaign_tick(ctx: dict[str, Any]) -> str:
    """One tick: claim due contacts up to every ceiling, gate each, dial the lawful.

    Runs every `TICK_INTERVAL_S` seconds, ONE AT A TIME — see `_tick_lease` for why arq
    does not guarantee that and what two overlapping ticks would spend twice. The big
    red switch is checked ONCE up front — it halts all tenants (FLOWS §5), so there is no
    reason to walk the campaign list to discover it per contact.

    The lease is taken before anything else so that "one tick at a time" is a property of
    the whole function rather than of the part somebody remembered to guard.
    """
    started = time.perf_counter()
    async with _tick_lease() as held:
        if not held and await _refill_holds_the_lease():
            await want_another_pass()
            return "handed_to_a_running_refill"
        if not held:
            # NOT a silent skip. A refused lease means the previous tick is STILL RUNNING
            # past its own interval, which is the failure this tick's whole cost shape
            # exists to prevent, and it is invisible from the outside: campaigns just
            # dial late. Alerting is the only thing that turns it back into a symptom.
            alert(
                "WORKER_STALL",
                "dispatch_tick_overlap",
                detail=f"previous tick still running after {TICK_INTERVAL_S}s",
            )
            return "skipped_previous_tick_running"
        await _begin_quietly()
        outcome = await _run_tick()
    await _look_again_if_wanted()

    elapsed = time.perf_counter() - started
    record_dispatch_tick(elapsed)
    if elapsed > TICK_INTERVAL_S:
        alert(
            "WORKER_STALL",
            "dispatch_tick_overrun",
            detail=f"tick took {elapsed:.1f}s, interval is {TICK_INTERVAL_S}s",
        )
    return outcome


async def _begin_quietly() -> None:
    try:
        await pass_begins()
    except Exception as exc:
        log.warning("dispatch_again_unread", extra={"error": type(exc).__name__})


async def _look_again_if_wanted() -> None:
    """After the lease is let go, so what was asked meanwhile is never lost between the two."""
    try:
        if await another_pass_wanted():
            await ask_for_refill()
    except Exception as exc:
        log.warning("dispatch_again_unread", extra={"error": type(exc).__name__})


async def _run_tick() -> str:
    """The tick's actual work, under the lease. Split out so the lease has one owner."""
    platform = await get_platform_status()
    if platform.outbound_halted:
        await _settle_unplaced_under_halt()
        return "halted_by_big_red_switch"
    # THE MAINTENANCE DRAIN (D-544). Returning here rather than letting the per-contact
    # gate refuse each one is not merely cheaper — it is the difference between a drain
    # that finishes and one that does not. Claiming a contact writes rows, and refusing it
    # writes more; a tick that claims a whole batch and refuses it thirty times a minute
    # keeps the outbox non-empty, which is one of the two things `InFlight` counts. So the
    # tick that would have created the work simply does not run.
    #
    # `check_dispatch` still carries the same refusal (`MAINTENANCE_DRAIN_RULE`) for every
    # OTHER way a dial can start — the client's own "call this lead" button, the callback
    # dialler, the escalation path. This is the batch dialler declining to begin, not the
    # enforcement.
    if not platform.accepting_new_work:
        return "paused_for_maintenance"

    pool = _outbound_pool()
    if pool <= 0:
        alert("WORKER_STALL", "outbound_pool_empty", detail="reserve >= total lines")
        return "no_outbound_pool"

    # ONE TENANT'S FAILURE IS NOT THE TICK'S. Every per-tenant step below is isolated: an
    # exception in one client's schedules, call-backs or campaign is recorded here and the
    # walk moves on. Without it a single poisoned row stopped dialling for every tenant
    # after it in `dispatch_scan()`'s fixed order, every thirty seconds, and arq alerts on
    # none of it (`settings.ARQ_TERMINAL_MESSAGES` covers timeouts only). `except
    # Exception` and never `BaseException`: a cancellation still ends the tick, which is
    # what the claim-before-dial split in `_dispatch_for_campaign` is built for. The halt
    # is not weakened either: it is read before this point, and a failure reading it per
    # contact raises before any dial and so skips that tenant rather than dialling it.
    failures: list[_TenantFailure] = []
    try:
        return await _dispatch_fleet(pool, failures)
    finally:
        _report_tenant_failures(failures)


#: How many failed tenants the alarm names before it stops listing them.
_FAILED_TENANT_ALERT_LIMIT = 5


class _TenantFailure(NamedTuple):
    """One tenant whose slice of the tick raised. Ids and a class name only (rule 6)."""

    tenant_id: UUID
    step: str
    error: str


def _tenant_failed(
    failures: list[_TenantFailure], tenant_id: UUID, step: str, exc: Exception
) -> None:
    """Record a tenant's failure and log it. The exception's TEXT is never logged: a
    driver error can quote the row it failed on, and these rows hold phone numbers. A database
    that went away is every client's failure and no client's: the next tick dials them all, and
    if it stays away `database_unreachable` tells it."""
    if not database_away(exc):
        failures.append(_TenantFailure(tenant_id, step, type(exc).__name__))
    log.error(
        "dispatch_tenant_failed",
        extra={"tenant_id": str(tenant_id), "step": step, "error": type(exc).__name__},
    )


def _report_tenant_failures(failures: list[_TenantFailure]) -> None:
    """One alarm per tick naming who was skipped; the alert pipeline counts the repeats."""
    if not failures:
        return
    tenants = list(dict.fromkeys(f.tenant_id for f in failures))
    named = ", ".join(
        f"{f.tenant_id}:{f.step}:{f.error}" for f in failures[:_FAILED_TENANT_ALERT_LIMIT]
    )
    alert(
        "WORKER_STALL",
        "dispatch_tenant_failed",
        detail=(
            f"{len(tenants)} tenant(s) were skipped by this dispatch tick because their "
            f"work raised; every other tenant was still dispatched. {named}"
        ),
    )


async def _dispatch_fleet(pool: int, failures: list[_TenantFailure]) -> str:
    """Everything after the platform-wide checks: plan, call-backs, campaigns."""

    # One query for the whole platform: who is holding an outbound line, and who has a
    # campaign to dial. Tenants with neither are not in the result and cost nothing.
    tenants = await _tenants_with_work()

    # Rules 1+2 are platform-wide, and this sum is exact: a tenant `dispatch_scan()`
    # omitted has zero live outbound calls by the function's own filter.
    total_active = sum(work.active_outbound for work in tenants)

    # The engine is not answering dials (`engine/outage.py`; this read also probes it). Held,
    # the tick dials nobody and fires no schedule — starting a campaign publishes its engine
    # agent, which would time out the same way — but still settles what finished.
    engine_down = (await dial_hold_refusal()) is not None

    running: list[tuple[UUID, UUID, int, dict[str, Any]]] = []  # (tenant, campaign, slots, retry)
    settling: list[_Settling] = []
    # Scheduled starts FIRST, over every client, so a campaign whose start time arrived is in this
    # pass's sharing like any other. Reached only after the big red switch check at the top of
    # `_run_tick`, which is what stops a schedule firing into a halted platform.
    fired: dict[UUID, int] = {}
    for work in tenants:
        # A schedule that falls due while the engine is held waits for the hold to lift, inside
        # its own grace (`scheduling.claim_slot_at_start`).
        if work.has_due_schedule and not engine_down:
            try:
                fired[work.tenant_id] = await _fire_due_schedules(work.tenant_id)
            except Exception as exc:
                _tenant_failed(failures, work.tenant_id, "plan", exc)
    started = sum(fired.values())

    # What is free now and who is given it, worked out from the calls on now. Whoever is served
    # first dials first; a client given nothing is visited after them, to settle.
    shared = await _shared_lines(pool)
    turn = {client: place for place, client in enumerate(shared.given)}
    tenants.sort(key=lambda work: turn.get(work.tenant_id, len(turn)))
    for work in tenants:
        if work.has_stopped_dialing:
            try:
                settling.extend(await _stopped_campaigns_dialing(work.tenant_id))
            except Exception as exc:
                _tenant_failed(failures, work.tenant_id, "settle", exc)
        if not (work.has_running_campaign or fired.get(work.tenant_id)):
            # Holding lines but nothing to dial. It has already been counted into
            # `total_active`; there is nothing a session could add.
            continue
        try:
            planned, closed = await _plan_tenant(work.tenant_id, shared)
        except Exception as exc:
            _tenant_failed(failures, work.tenant_id, "plan", exc)
            continue
        running.extend(planned)
        settling.extend(closed)

    # Outside their hours or past the tenant's lines, whatever the pool holds: settling
    # dials nobody.
    await _settle_each(settling, failures)

    # Rule 1+2: what is free of the shared pool, callers' lines kept. The per-dial check in
    # `dispatch_call` is what makes it hold for dials this tick does not make.
    global_budget = shared.free
    left = dict(shared.given)
    # An engine that answered a dial with `429` for its own call ceiling is held off for the
    # vendor's `Retry-After` (`dial_lines.start_dial_backoff`). Only the ACCOUNT-wide hold
    # stops the whole tick here; the call-back pass below still runs at zero budget to settle
    # what finished. Always 0.0 on an engine without its own ceiling.
    if global_budget and (engine_down or await dial_backoff_remaining_s() > 0):
        global_budget = 0
    # Just after the hold lifted, half the lines: a held backlog is spread over ticks.
    global_budget = await resume_budget(global_budget)

    # CALL-BACKS FIRST, OUT OF THE SAME POOL (D-514). Two decisions in one placement:
    #
    # **BEFORE the campaigns**, because a call-back is a promise made to a named person at
    # a stated time and a campaign contact is a cold call to somebody who is not waiting.
    # If the pool cannot serve both this tick, the one with an appointment wins — and the
    # cost of getting that backwards is not symmetric, since a campaign contact simply
    # dials thirty seconds later while a call-back has a two-hour grace it is burning.
    #
    # **AND WITH A ZERO BUDGET STILL VISITED**, which is why this runs above the
    # `pool_saturated` return rather than below it. `dispatch_due_callbacks` settles what
    # has finished and expires what has gone stale before it claims anything, and both of
    # those are how a saturated pool RECOVERS. Skipping the visit because there are no
    # lines would leave every dialled call-back sitting at "calling now" for exactly as
    # long as the saturation lasted, which is the state that most needs clearing.
    callbacks_dialled = 0
    for work in tenants:
        if not work.has_due_callback:
            continue
        given = left.get(work.tenant_id, 0)
        shares = any(work.tenant_id in pool.clients for pool in shared.pools)
        if not given and not shares:
            # The sharing walks the accounts that have ever held an engine agent; this one only
            # booked a call for later (`compliance/worklist`). Nothing of it can place one, so
            # each is refused with what to do about it (`NO_ASSIGNMENT_RULE`). Given no line it
            # would be tried by nobody, and end as late with no reason.
            given = MAX_CALLBACKS_PER_TICK
        slots = max(0, min(global_budget, given))
        try:
            outcome = await dispatch_due_callbacks(work.tenant_id, slots)
        except Exception as exc:
            _tenant_failed(failures, work.tenant_id, "callbacks", exc)
            # How many it dialled before failing is unknown, so it is charged every line it was
            # given: over-counting idles a line for one tick, under-counting hands the vendor a
            # dial past the pool (see above). No more than those: a client whose visit fails on
            # every tick would keep the others' lines from them for as long as it does.
            charged = min(slots, MAX_CALLBACKS_PER_TICK) if shares else 0
            global_budget -= charged
            left[work.tenant_id] = left.get(work.tenant_id, 0) - charged
            continue
        callbacks_dialled += outcome["dialled"]
        global_budget = max(0, global_budget - outcome["dialled"])
        left[work.tenant_id] = left.get(work.tenant_id, 0) - outcome["dialled"]

    if not running and not shared.anyone_waits():
        # `started` is always reported, even as 0: a ternary here would add a branch to
        # the dial path whose only job is to make a log line shorter, and the ratchet
        # would then be policing a cosmetic decision.
        return f"no_running_campaigns started={started} callbacks={callbacks_dialled}"

    if global_budget == 0 or not running:
        # Settled even with no line to dial on, for the call-back loop's reason above: a
        # finished campaign completes and an unanswered dial goes back on the ladder only
        # on a visit, and a saturated pool is when nobody else visits.
        await _settle_each([_Settling(t, c, r) for t, c, _s, r in running], failures)
        return f"pool_saturated active={total_active} callbacks={callbacks_dialled}"

    dialled, blocked, exhausted, unused = 0, 0, 0, False
    for index, (tenant_id, campaign_id, slots, retry_policy) in enumerate(running):
        if global_budget <= 0:
            await _settle_each([_Settling(t, c, r) for t, c, _s, r in running[index:]], failures)
            break
        take = min(slots, global_budget, left.get(tenant_id, slots))
        if take <= 0:
            # Its lines went to its own call-backs.
            await _settle_each([_Settling(tenant_id, campaign_id, retry_policy)], failures)
            continue
        try:
            results = await _use_the_lines(tenant_id, campaign_id, take, retry_policy)
        except Exception as exc:
            _tenant_failed(failures, tenant_id, "campaign", exc)
            # Charged the whole slice, for the call-back loop's reason above.
            global_budget -= take
            continue
        dialled += results["dialled"]
        blocked += results["blocked"]
        exhausted += results["exhausted"]
        global_budget -= results["dialled"]
        left[tenant_id] = left.get(tenant_id, slots) - results["dialled"]
        if not any(results.values()):
            await _hold_out_of_sharing(tenant_id, campaign_id)
            unused = True
        elif results["dialled"] < take and ("passed_over" in results or "shut_out" in results):
            unused = True
    if unused:
        # The lines it did not use are for whoever is next, on its list or another client's, now
        # rather than at the next tick.
        await ask_for_refill()

    short = shared.short()
    if short:
        # Tenant ids only — never a number, never a name (hard rule 6). The runbook
        # (`runbooks/campaign-stall.md` §4a) turns them into clients.
        alert(
            "WORKER_STALL",
            "guaranteed_lines_short",
            detail=(
                f"{len(short)} client(s) with calls to make have fewer than the "
                f"{shared.pools[0].guaranteed} calls at once every client is guaranteed, and there "
                "are not enough lines for everybody calling now even once the calls on now end. "
                "Whoever waited longest goes next. More lines are needed, at the phone company and "
                f"on the call service. outbound_lines={shared.pools[0].outbound_most} "
                f"on_now={total_active} clients={','.join(str(t) for t in short[:5])}"
            ),
        )

    if dialled or blocked:
        record_campaign_dials(dialled=dialled, blocked=blocked)
    return (
        f"dialled={dialled} blocked={blocked} exhausted={exhausted} "
        f"started={started} short={len(short)} callbacks={callbacks_dialled}"
    )


#: The account's campaigns with somebody still marked as being called, whatever their state.
_CAMPAIGNS_DIALING_SQL = text(
    "SELECT DISTINCT campaign_id FROM campaign_contacts WHERE status = 'dialing'"
)


async def _settle_unplaced_under_halt() -> None:
    """While calling is halted the tick dials nobody, and the people it had marked as being
    called when nothing was placed would read "calling" until the switch is lifted: a claim no
    dial was made for, a dial refused or lost. Each is put back to wait, its try handed back, and
    a finished call-back ends. Nothing that spends a try is settled here: the last one sends the
    missed-call message, which the halt refuses for good."""
    failures: list[_TenantFailure] = []
    try:
        tenants = await _tenants_with_work()
    except Exception as exc:
        # The halt itself holds whatever this finds; it is tried again on the next tick.
        log.warning("dispatch_halt_settle_failed", extra={"error": type(exc).__name__})
        return
    for work in tenants:
        try:
            if work.has_running_campaign or work.has_stopped_dialing:
                async with tenant_session(work.tenant_id) as session:
                    campaigns = (await session.execute(_CAMPAIGNS_DIALING_SQL)).scalars().all()
                for campaign_id in campaigns:
                    await _resolve_unconfirmed_dials(work.tenant_id, UUID(str(campaign_id)))
                    async with tenant_session(work.tenant_id) as session:
                        await _give_back_undialled(session, UUID(str(campaign_id)))
            if work.has_due_callback:
                async with tenant_session(work.tenant_id) as session:
                    await callbacks_service.settle_dialled(session, askable=askable_handles())
        except Exception as exc:
            _tenant_failed(failures, work.tenant_id, "halt_settle", exc)
    _report_tenant_failures(failures)


class _Settling(NamedTuple):
    """A running campaign outside its calling hours: visited to settle, never to dial."""

    tenant_id: UUID
    campaign_id: UUID
    retry_policy: dict[str, Any]


async def _settle_out_of_hours(
    tenant_id: UUID, campaign_id: UUID, retry_policy: dict[str, Any]
) -> None:
    """The half of `_dispatch_for_campaign` that is not dialling: unanswered and stranded
    dials back on the ladder, and the campaign completed once nobody is left. Calls placed
    at 20:59 end after 21:00, and a campaign narrowed to 10:00-12:00 has its last one end
    after 12:00; without this it stayed "running", and `campaign.completed` waited, until
    its window next opened, usually the next morning."""
    await _resolve_unconfirmed_dials(tenant_id, campaign_id)
    max_attempts = int(retry_policy.get("max_attempts", DEFAULT_RETRY_POLICY["max_attempts"]))
    async with tenant_session(tenant_id) as session:
        await _reap_stuck_dialing(
            session,
            campaign_id,
            tenant_id=tenant_id,
            max_attempts=max_attempts,
            retry_policy=retry_policy,
        )
        await _exhaust_spent_waiting(
            session, campaign_id, tenant_id=tenant_id, max_attempts=max_attempts
        )
        await _settle_finished_campaign(session, tenant_id=tenant_id, campaign_id=campaign_id)


#: People one visit may pass over before the other campaigns have their turn: each costs a pass
#: through the dial gate, and every claim asks the engine again about the dials it lost.
PASSED_OVER_PER_VISIT: Final = 12


async def _use_the_lines(
    tenant_id: UUID, campaign_id: UUID, lines: int, retry_policy: dict[str, Any]
) -> dict[str, int]:
    """Go on down the list while lines are left over from people it did not ring.

    One claim is as many people as there are lines. When the next people are all ones the
    campaign may not ring now (called by another campaign this week, on do-not-call since the
    start), stopping there left the lines idle until the next tick: a list of thousands with a
    long run of them called nobody for hours."""
    total = await _dispatch_for_campaign(tenant_id, campaign_id, lines, retry_policy)
    last = total
    while (
        last.get("passed_over")
        and not last.get("shut_out")
        and total["dialled"] < lines
        and total["passed_over"] < PASSED_OVER_PER_VISIT
    ):
        last = await _dispatch_for_campaign(
            tenant_id, campaign_id, lines - total["dialled"], retry_policy
        )
        total = {key: total.get(key, 0) + last.get(key, 0) for key in total | last}
    return total


async def _settle_each(settling: list[_Settling], failures: list[_TenantFailure]) -> None:
    """`_settle_out_of_hours` for every campaign this tick visits without dialling."""
    for tenant_id, campaign_id, retry_policy in settling:
        try:
            await _settle_out_of_hours(tenant_id, campaign_id, retry_policy)
        except Exception as exc:
            _tenant_failed(failures, tenant_id, "settle", exc)


async def _plan_tenant(
    tenant_id: UUID, shared: _Shared
) -> tuple[list[tuple[UUID, UUID, int, dict[str, Any]]], list[_Settling]]:
    """The lines a client was given, spent across its campaigns: `(planned slices, campaigns that
    only settle)`. Oldest campaign first, so which one gets the lines is the same from one pass to
    the next."""
    planned: list[tuple[UUID, UUID, int, dict[str, Any]]] = []
    settling: list[_Settling] = []
    shut: list[UUID] = []
    async with tenant_session(tenant_id) as session:
        # The campaign may have been paused between the scan and this read — that is
        # a race the client WINS, and it costs one session, not a dial.
        campaigns = (await session.execute(_TENANT_CAMPAIGNS_SQL)).scalar() or []
        if not campaigns:
            return planned, settling
        budget = shared.given.get(tenant_id, 0)
        now_ist = compliance_service.ist_now()
        # One holiday list for the business (W6.3): read once, it closes every campaign.
        on_holiday = await holiday_today(session, now_ist)
        for campaign in campaigns:
            campaign_id = UUID(str(campaign["id"]))
            retry_policy = campaign["retry_policy"] or {}
            # The calling window, the platform's and the campaign's own narrowing, asked
            # BEFORE claiming: a closed window blocks every contact identically, so
            # claiming them only to refund each one stamps a try on people nobody rang,
            # all night, every tick. The per-dial gate still enforces the platform window
            # on everything claimed. A campaign outside its hours is still VISITED
            # (`_settle_out_of_hours`): its last calls end after the window closes, and
            # without the visit it would say "running" with nobody left until morning. So is one
            # with nobody due, at its own setting, or waiting for a line: its finished list still
            # completes and its unanswered dials still go back on the ladder.
            hours = campaign["calling_hours"]
            closed = (
                on_holiday
                or not campaign_hours_open(hours, now_ist)
                or not campaign_hours_open(hours, now_ist + RINGS_OUT_WITHIN)
            )
            # What it would place now, so a campaign with one person due does not sit on the lines
            # of the client's next one.
            wants = shared.wants(tenant_id, campaign_id)
            if closed and wants:
                shut.append(campaign_id)
            slots = 0 if closed else min(budget, wants)
            if slots <= 0:
                settling.append(_Settling(tenant_id, campaign_id, retry_policy))
                continue
            budget -= slots
            planned.append((tenant_id, campaign_id, slots, retry_policy))
    # The sharing took it for one that calls now: it counts by the hours a business saved
    # (`call_line_scan`), not by its opening hours nor the last minute of either. Left in, it is
    # dealt lines it never uses and every other client's dial is refused for its turn.
    for campaign_id in shut:
        await _hold_out_of_sharing(tenant_id, campaign_id)
    if shut:
        await ask_for_refill()
    return planned, settling


async def _fire_due_schedules(tenant_id: UUID) -> int:
    """Start this tenant's campaigns whose scheduled time has arrived. Returns how many.

    **ONE TRANSACTION PER CAMPAIGN, and that is the whole double-launch defence.**
    `fire_schedule` runs the full launch gate and then CASes `scheduled → running`; the
    CAS is what makes a schedule fire exactly once, and it can only do that job if the
    loser has its own transaction to roll back. Two ticks racing (the tick lease fails
    open on a Redis error — `_tick_lease`) both read the campaign as due, both run the
    gate, and the second one's `UPDATE ... WHERE status IN ('draft','scheduled')` blocks
    on the winner's row lock, re-reads `running`, and returns zero rows. Sharing one
    transaction across the tenant's campaigns would roll the winner's own launch back
    alongside the loser's scrub, and the campaign would fire again next tick.

    `InvalidStatusTransitionError` is therefore the EXPECTED outcome of the loser, not a
    failure: it is the invariant holding. Counted, logged at info, never alerted.

    The clock is read ONCE for the whole tenant so every campaign in this tick is judged
    against the same instant — a schedule due at 10:00:00.4 and one due at 10:00:00.6
    should not depend on which of them we looked at first. A REPEAT needs that same
    instant for a second reason: it decides whether an occurrence is inside its catch-up
    window or has been missed, and two campaigns due together must not fall on opposite
    sides of that line because the loop reached them a millisecond apart.

    `fire_schedule` gains one more outcome for repeats — `skipped`, an occurrence that
    came due too late to still mean what it said. It counts as zero starts here, like
    `blocked`: nothing is running, so there is no budget worth reading for it.
    """
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        due = await due_schedules(session, now=now)
    if not due:
        return 0

    started = 0
    for schedule in due:
        if await _engine_held_for(tenant_id, schedule.campaign_id):
            # Starting it publishes on that engine, which would time out like a dial. It waits
            # for the hold to lift, inside its own grace.
            continue
        # The campaign's engine agent is made now, not when the start was set (D-1010,
        # `scheduling` decision 6); a refusal is already on the schedule and nothing starts.
        claim = await claim_slot_at_start(tenant_id=tenant_id, due=schedule, now=now)
        if claim == "blocked":
            continue
        outcome: str | None = None
        try:
            async with tenant_session(tenant_id) as session:
                outcome = await fire_schedule(session, tenant_id=tenant_id, due=schedule, now=now)
        except InvalidStatusTransitionError:
            # Lost the CAS — somebody (another tick, or a client pressing Launch) started
            # this campaign first. The transaction rolled back on the way out of the
            # context manager, so nothing this branch did survives.
            log.info("campaign_schedule_raced", extra={"campaign_id": str(schedule.campaign_id)})
            continue
        finally:
            if claim == "claimed" and outcome != "fired":
                await release_unstarted_slot(tenant_id=tenant_id, campaign_id=schedule.campaign_id)
        if outcome == "fired":
            started += 1
    return started


async def _engine_held_for(tenant_id: UUID, campaign_id: UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        engine = await engine_of_holder(session, campaign_id=campaign_id)
    with on_engine(engine):
        return (await dial_hold_refusal()) is not None


type _Slice = Callable[[UUID, UUID, int, dict[str, Any]], Awaitable[dict[str, int]]]


def _on_the_campaigns_engine(dispatch: _Slice) -> _Slice:
    """Its numbers, hold-offs and limits are those of the engine the campaign is on, which while
    agents are being moved is not always the selected one (D-1097)."""

    @wraps(dispatch)
    async def on_it(
        tenant_id: UUID, campaign_id: UUID, slots: int, policy: dict[str, Any]
    ) -> dict[str, int]:
        async with tenant_session(tenant_id) as session:
            engine = await engine_of_holder(session, campaign_id=campaign_id)
        with on_engine(engine):
            # Probes a hold that is due a probe. The tick probes only the selected engine's, and
            # a held campaign claims nobody, so on the engine being left nothing else would ask
            # and its campaigns would wait out `outage.HOLD_MAX_S` on an engine that answers.
            await dial_hold_refusal()
            return await dispatch(tenant_id, campaign_id, slots, policy)

    return on_it


@_on_the_campaigns_engine
async def _dispatch_for_campaign(
    tenant_id: UUID, campaign_id: UUID, slots: int, retry_policy: dict[str, Any]
) -> dict[str, int]:
    """One campaign's slice of a tick: reap, gate, claim — then dial, one at a time.

    **THE CLAIM COMMITS BEFORE THE FIRST DIAL, AND EVERY DIAL IS ITS OWN TRANSACTION.**
    That split is the whole double-dial defence, and it is not a refactor.

    With one transaction around the batch, anything that escapes the loop after the
    engine has accepted a call rolls the CLAIM back too — the contact returns to
    `pending` although their phone has already rung, and the next tick, thirty seconds
    later, rings them again. `except Exception` around the engine call does not help:
    the escape that matters is `asyncio.CancelledError`, which is a `BaseException` and
    is what a cron tick overrunning `job_timeout` (300s) or a worker caught mid-tick by
    a deploy actually raises — and it is one of the three exceptions arq 0.28 RETRIES.

    With the claim committed first, that same failure leaves the contact in `dialing`,
    pointing at the call row `dispatch_call` committed before it dialled. Nothing
    re-claims it. If the vendor named the call, `_reap_stuck_dialing` puts it back on the
    ladder after `STUCK_DIALING_AFTER`; if it never did, the engine is asked by our
    reference (`_resolve_unconfirmed_dials`) and the contact is retried only once the
    engine says it holds no such call, because a dial we cannot prove did not ring must not
    be retried. One dial, one attempt, no second ring. The split also stops a DB
    transaction being held open across an engine HTTP round trip.
    """
    max_attempts = int(retry_policy.get("max_attempts", DEFAULT_RETRY_POLICY["max_attempts"]))
    dialled = blocked = exhausted = passed_over = 0
    shut_out = False

    await _resolve_unconfirmed_dials(tenant_id, campaign_id)
    async with tenant_session(tenant_id) as session:
        await _reap_stuck_dialing(
            session,
            campaign_id,
            tenant_id=tenant_id,
            max_attempts=max_attempts,
            retry_policy=retry_policy,
        )
        await _exhaust_spent_waiting(
            session, campaign_id, tenant_id=tenant_id, max_attempts=max_attempts
        )

        # A linked form's people who may no longer be called, and the forms of a campaign whose
        # end date has come, before asking who is left.
        await forms.leave_out_late(session, tenant_id=tenant_id, campaign_id=campaign_id)
        await forms.give_back_if_ended(session, tenant_id=tenant_id, campaign_id=campaign_id)

        # **FINISHING IS NOT DIALLING, AND IT MUST NOT SIT BEHIND THE DIAL GATE.** This
        # runs BEFORE the two campaign-level gates below, and that ordering is the whole
        # fix: both of them `return` early, so a campaign with nothing left to dial whose
        # paperwork lapsed after its last call never reached the completion check at the
        # bottom of this function — for ever. The reachable sequence is ordinary and needs
        # nobody to make a mistake: the last contact settles at 23:55, the national DND
        # scrub expires at midnight IST (`preference_scrub.scrub_expiry`), and from the
        # next tick on `dispatch_blockers` refuses the campaign every thirty seconds. The
        # campaign stays `running` on the client's screen with zero contacts left, and
        # `campaign.completed` — which a client can subscribe an endpoint or a spreadsheet
        # to — never fires. Nothing re-scrubs a list that has nothing left to dial, so the
        # blocker never clears on its own either.
        #
        # It is also the cheap order: a finished campaign now costs one count instead of
        # the entity/template/number/scrub reads it can no longer act on.
        if await _settle_finished_campaign(session, tenant_id=tenant_id, campaign_id=campaign_id):
            return {"dialled": 0, "blocked": 0, "exhausted": 0}

        # OUT OF CREDIT OR AT THE SPENDING CAP: PAUSE, WITH THE REASON (D-773, FLOWS §5).
        # `check_dispatch` would refuse every contact on these anyway, refund it and try
        # again in thirty minutes, for ever, under a campaign that says "running". A pause
        # says why on the client's screen, and a top-up resumes an out-of-credit pause by
        # itself (`controls.resume_campaigns_after_credit`). Before claiming, for the
        # standing gate's reason below: it costs no attempts.
        money = await account_pause_reason(session, tenant_id=tenant_id)
        if money is not None:
            await auto_pause(session, tenant_id=tenant_id, campaign_id=campaign_id, reason=money)
            return {"dialled": 0, "blocked": 0, "exhausted": 0}

        # THE STANDING COMPLIANCE GATE (hard rule 5), asked in the SAME transaction
        # that claims the contacts, so a registration revoked a moment ago cannot slip
        # between the check and the claim.
        #
        # `check_dispatch` below is per NUMBER and per AGENT; it structurally cannot see
        # the campaign's DLT template, its calling number's header registration, the
        # client's Principal Entity registration or WHYB Voice's own TM registration.
        # Those were verified once, at launch, and every one of them can be withdrawn by
        # a registrar or a TSP while the campaign runs. `resume` makes it worse: it is a
        # bare CAS from `paused` back to `running` with no gate at all.
        #
        # Checked BEFORE claiming, for the same reason the calling window is: it blocks
        # every contact of this campaign identically, so skipping outright costs no
        # attempts and needs no compensating refund.
        standing = await dispatch_blockers(session, tenant_id=tenant_id, campaign_id=campaign_id)
        if standing:
            for blocker in standing:
                record_compliance_block(rule=blocker.rule)
            # Rules and ids only — never a number, never a client's wording (rule 6).
            log.warning(
                "campaign_dispatch_blocked",
                extra={
                    "campaign_id": str(campaign_id),
                    "rules": ",".join(b.rule for b in standing),
                },
            )
            return {"dialled": 0, "blocked": 0, "exhausted": 0}

        # FLOWS §5's OTHER mid-campaign safety, and the one the comment inside the claim
        # below has referred to since D-149 without anything implementing it: too many of
        # this campaign's conversations ending in "never call me again" pauses it and
        # pages a human (`campaigns/complaint_spike.py` argues the three thresholds).
        #
        # Here rather than inside the claim, beside the standing gate, for the identical
        # reason: it is a fact about the CAMPAIGN, so it blocks every contact alike and
        # costs no attempts if it is asked first. It runs in the claiming transaction, so
        # the pause it writes and the refusal to dial commit together — a pause that
        # committed after one more contact had been claimed would be the safety arriving
        # one ring late.
        if await check_complaint_spike(session, tenant_id=tenant_id, campaign_id=campaign_id):
            return {"dialled": 0, "blocked": 0, "exhausted": 0}

        # The number the campaign chose to call from rides every dial, so the caller id is
        # the campaign's choice and not whichever of the agent's numbers the engine picks.
        # Its purpose and goal ride every dial too, as the call's reason, so the agent knows
        # why it rings and what to aim for.
        # `skip_recent_days` too: a change on a running campaign applies from this tick.
        agent_id, number_id, purpose, goal, opening_b, skip_recent_days = (
            await session.execute(
                text(
                    "SELECT agent_id, number_id, purpose, goal, opening_b, skip_recent_days "
                    "FROM campaigns WHERE id = :cid"
                ),
                {"cid": campaign_id},
            )
        ).one()
        reason = campaign_call_reason(purpose, goal)
        # What `dispatch_blockers` passed above: the message this campaign plays, or that its agent
        # talks. The dials below ask again only of something else.
        passed = await played_message.to_play(session, campaign_id)

        # The voice platform's hold-off on the engine this campaign dials through (the tick
        # asks once whether every engine is held). Every contact claimed into it would be
        # refused by `dispatch_call`, so nothing is claimed. Read through the campaign's
        # engine agent as it stands, or its agent's when that is not made yet (`dial_for`
        # makes it after the claim).
        agent_uuid = UUID(str(agent_id))
        holder = await campaign_holder(session, agent_id=agent_uuid, campaign_id=campaign_id)
        if await campaign_dial_backoff_s(
            session, agent_id=agent_uuid, number_id=number_id, via=holder
        ):
            log.info("campaign_dispatch_held_off", extra={"campaign_id": str(campaign_id)})
            return {"dialled": 0, "blocked": 0, "exhausted": 0}

        # CAS claim: pending → dialing, due-for-retry respected, somebody who asked on a linked
        # form ahead of the list (D-1416), then somebody never called before anybody's second
        # try (D-1315: everyone is called once first), then oldest first.
        #
        # MATERIALIZED and the `ORDER BY` ending in `id` are both load-bearing, and the
        # concurrency test is what proved it. Written the obvious way —
        # `WHERE id IN (SELECT ... LIMIT :n FOR UPDATE SKIP LOCKED)` — the planner is
        # free to put the LIMIT subquery on the inner side of a nested-loop semi-join
        # and RESCAN it once per candidate row. `add_contacts` inserts a whole CSV in
        # one transaction, so every contact shares a `created_at` to the microsecond;
        # each rescan then breaks that tie differently and returns a different arbitrary
        # pair, and the union of those pairs is far more than :n rows. The symptom is a
        # campaign dialling past its concurrency slider — i.e. eating the lines another
        # tenant's receptionist is holding. MATERIALIZED forces one evaluation; the
        # tiebreak on `id` makes the order total so the claim is deterministic.
        #
        # The campaign's own status is re-read HERE, inside the claiming transaction.
        # The tick chose this campaign in an earlier, separate transaction; between the
        # two the client may have hit pause — or a complaint spike / cap breach may
        # have auto-paused it (FLOWS §5's mid-campaign safeties). A pause that still
        # dials the contacts the tick had already lined up is a pause the client does
        # not believe in, and those safeties exist precisely for the moment when
        # stopping fast matters.
        #
        # `picked` also carries the contact's previous try (its time and call), so a
        # refusal that rang nobody can put both back (`_refuse_contact`).
        #
        # RETURNING has no order of its own, so the outer SELECT dials the batch in the same
        # order (`attempts` counts this try by then): when a hold or a full account stops the
        # batch part-way, the contacts left waiting are the newest, not whichever the UPDATE
        # happened to return last.
        claimed = (
            await session.execute(
                text(
                    "WITH picked AS MATERIALIZED ("
                    "  SELECT id, last_attempt_at AS prior_at, last_call_id AS prior_call "
                    "  FROM campaign_contacts WHERE campaign_id = :cid "
                    "  AND status = 'pending' AND included AND attempts < :max_attempts "
                    "  AND (next_attempt_at IS NULL OR next_attempt_at <= now()) "
                    "  AND (call_before IS NULL OR call_before > now()) "
                    "  AND EXISTS (SELECT 1 FROM campaigns c WHERE c.id = :cid "
                    "    AND c.status = 'running' AND c.archived_at IS NULL) "
                    "  ORDER BY form_asked_at IS NULL, attempts > 0, created_at, id "
                    "  LIMIT :n FOR UPDATE SKIP LOCKED"
                    ") "
                    ", claimed AS ("
                    "  UPDATE campaign_contacts c SET status = 'dialing', "
                    "  attempts = c.attempts + 1, last_attempt_at = now(), updated_at = now(), "
                    "  waiting_rule = NULL, waiting_reason = NULL "
                    "  FROM picked WHERE c.id = picked.id "
                    "  RETURNING c.id, c.phone_e164, c.name, c.custom, c.attempts, "
                    "  picked.prior_at, picked.prior_call, c.created_at, c.form_asked_at"
                    ") "
                    "SELECT id, phone_e164, name, custom, attempts, prior_at, prior_call, "
                    "form_asked_at IS NOT NULL "
                    "FROM claimed ORDER BY form_asked_at IS NULL, attempts > 1, created_at, id"
                ),
                {"cid": campaign_id, "n": slots, "max_attempts": max_attempts},
            )
        ).all()
    # The claim is COMMITTED here — see this function's docstring. Everything below
    # runs in its own short transaction, so losing one loses at most one dial's
    # bookkeeping and never un-rings a phone.

    # The campaign's own engine agent (D-1003), made now in its own transaction when it has
    # none yet. Once per batch, after the claim, so the refusal below refunds the claimed
    # contacts rather than spending their attempts.
    via, unavailable = await _campaign_dial(tenant_id, campaign_id) if claimed else (None, None)

    # Set once the account's lines refuse a dial: every contact claimed behind it would be
    # refused the same way, so they wait for a line instead of each spending a request.
    lines_full = False
    # Set once a dial is refused for our account, the number or the agent: the rule, which every
    # contact behind it would meet too.
    turned_down: str | None = None
    # Set once the voice platform's hold-off refuses a dial: the rule and the hold's length,
    # which every contact behind it waits out the same way.
    held: tuple[str, float] | None = None
    # What comes before each of them: a call they asked for, or a contact of ours a short while ago
    # (D-1419). One read for the batch; what stands against one person is asked again below.
    first: dict[str, Hold] = {}
    if claimed:
        async with tenant_session(tenant_id) as session:
            first = await campaign_holds(
                session,
                campaign_id=campaign_id,
                phones={row[1] for row in claimed},
                # Their first try after they asked for it on the campaign's own form.
                came={row[1] for row in claimed if row[7] and row[4] == 1},
                now=datetime.now(UTC),
            )
    for contact_id, phone, name, custom, attempts, prior_at, prior_call, asked in claimed:
        prior = PriorTry(prior_at, prior_call)
        async with tenant_session(tenant_id) as session:
            if held is not None:
                await _refuse_contact(
                    session, contact_id, rule=held[0], prior=prior, wait_s=held[1]
                )
                blocked += 1
                continue
            if unavailable or turned_down or lines_full:
                await _refuse_contact(
                    session,
                    contact_id,
                    rule=unavailable or turned_down or LINES_BUSY_CODE,
                    prior=prior,
                )
                blocked += 1
                continue
            # THE CAMPAIGN's own two live facts, re-read per contact for exactly the
            # reason the big red switch is: the claim COMMITTED, and everything after it
            # is a phone ringing. A pause the client pressed — or one of FLOWS §5's
            # auto-pause safeties — must stop the contacts behind the one in flight, and
            # a campaign whose narrowed window closed mid-batch must stop too. Both were
            # decided once per tick, up to a whole dial phase earlier.
            stopped = await campaign_dialable_now(
                session, campaign_id=campaign_id, now_ist=compliance_service.ist_now()
            )
            if stopped is None and compliance_service.rings_past_closing(ringing=RINGS_OUT_WITHIN):
                stopped = CALLING_HOURS_RULE
            if stopped is not None:
                await _refuse_contact(session, contact_id, rule=stopped, prior=prior)
                blocked += 1
                continue
            # The person's own switch, for the same reason: the owner may leave someone out
            # (`controls.leave_out`, `set_included`) while the batch claimed before it rings.
            if not (await session.execute(_STILL_INCLUDED_SQL, {"id": contact_id})).scalar():
                await _refuse_contact(session, contact_id, rule=CONTACT_LEFT_OUT_RULE, prior=prior)
                blocked += 1
                passed_over += 1
                continue
            # A member of the business has them to call, or wrote "no more calls" (D-1413).
            if await people_moves.why_not_ring(
                session, campaign_id=campaign_id, phone_e164=phone, since=None, its_own_try=True
            ):
                await cut_short.settle_unrung(session, contact_id, prior_at=prior_at)
                blocked += 1
                passed_over += 1
                continue

            # THE BIG RED SWITCH, READ PAST THE CACHE — here and in the call-back loop the
            # same tick runs (`callbacks.dispatch_due_callbacks`), the two dial loops that
            # run after `_run_tick` primed the memo. `check_dispatch` asks the same question three
            # lines below, but through `loadshed.get_platform_status()`, whose first layer
            # is a 5-SECOND IN-PROCESS MEMO. The halt is written by
            # `ops.routes.set_platform` in the API process, which clears its OWN memo and
            # writes through Redis; THIS process's memo is untouched and keeps answering
            # "running" until it ages out. The tick primes that memo at `_run_tick`, so a
            # switch thrown just after a tick started is invisible to every contact of the
            # batch it already claimed.
            #
            # Those seconds are not a rounding error on this path, and they are worse than
            # the general staleness bound `loadshed` reasons about. `dial_recall` — the job
            # that pulls dials back out of the vendor's queue — is enqueued on the halt's
            # `false -> true` edge and scans ONCE. A dial this loop places after that scan
            # is never recalled by anything, and rings until it is answered or times out.
            # So the halt is the one rule here where a stale read costs an unrecallable
            # phone call rather than a late refusal.
            #
            # ONE indexed read on `platform_state` per contact, in a loop bounded by the
            # outbound pool (`_outbound_pool()`), on a path that already makes an engine
            # round trip per iteration. It is a depth-2 nesting like the gate's own cold-memo
            # read (`scripts/check_session_nesting.py` names that chain), not a new depth.
            #
            # Refused under the gate's OWN rule name so the metric, the runbook query and
            # `_refuse_contact`'s settle/retry decision cannot tell the two reads apart —
            # a contact stopped by the switch goes back on the ladder either way, because
            # `big_red_switch` is not in `PERSON_LEVEL_REFUSALS`.
            if (await get_platform_status(force_refresh=True)).outbound_halted:
                await _refuse_contact(session, contact_id, rule=BIG_RED_SWITCH_RULE, prior=prior)
                blocked += 1
                continue

            # THE per-dial gate (hard rule 5). This tick is "the next dispatch tick"
            # DNC additions must precede. Its DNC read is uncached and per contact, so
            # an opt-out committed by another connection while this batch is mid-flight
            # blocks the very next contact rather than waiting for the next tick.
            # The account's own row and trial, read by this contact's transaction for this one
            # dial, its gate and its placing; the next contact reads its own.
            facts = await read_account_facts(session, tenant_id=tenant_id)
            decision = await check_dispatch(
                session,
                tenant_id=tenant_id,
                agent_id=UUID(str(agent_id)),
                phone_e164=phone,
                halt_read_by_caller=True,
                campaign_id=campaign_id if via is not None else None,
                number_id=number_id,
                running_campaign_id=campaign_id,
                facts=facts,
            )
            if not decision.allowed:
                await _refuse_contact(
                    session,
                    contact_id,
                    rule=decision.rule or "unknown",
                    reason=decision.reason,
                    prior=prior,
                    wait_s=_seconds_until(decision.opens_at),
                )
                blocked += 1
                if (decision.rule or "") in _ABOUT_THE_PERSON:
                    passed_over += 1
                else:
                    shut_out = True
                continue

            # The campaign's own "skip people reached recently" (D-1046), after the gate so a
            # person on the do-not-call list is settled as that rather than held for a week. Not
            # of somebody who asked for this call: a week's wait would outlast their request.
            if skip_recent_days is not None and not asked:
                skip_until = await recently_called_opens_at(
                    session,
                    tenant_id=tenant_id,
                    phone_e164=phone,
                    campaign_id=campaign_id,
                    days=int(skip_recent_days),
                )
                if skip_until is not None:
                    await _refuse_contact(
                        session,
                        contact_id,
                        rule=RECENTLY_CALLED_RULE,
                        prior=prior,
                        wait_s=_seconds_until(skip_until),
                    )
                    blocked += 1
                    passed_over += 1
                    continue

            # After the gate, which refuses somebody whose call with us is still on: one it lets
            # through has none, so a call they were just on is over by this read.
            spoken = (
                await cut_short.spoken_before_dial(session, contact_id, prior_at=prior.attempt_at)
                # This claim is counted already: only somebody tried before.
                if attempts > 1
                else None
            )
            if spoken is not None:
                if spoken == "being_written":
                    await _refuse_contact(session, contact_id, rule=JUST_SPOKEN_RULE, prior=prior)
                blocked += 1
                passed_over += 1
                continue

            # After the gate, which settles somebody never to be called, and after the two reads
            # above, whose waits are longer or who needs no call any more.
            aside = first.get(phone)
            if aside is not None:
                await _refuse_contact(
                    session,
                    contact_id,
                    rule=_ASIDE_RULES[aside.why],
                    prior=prior,
                    wait_s=_seconds_until(aside.until),
                )
                blocked += 1
                passed_over += 1
                continue

            try:
                # THE LINK IS WRITTEN BEFORE THE PHONE CAN RING, in `dispatch_call`'s
                # intent transaction. `last_call_id` is the ONLY join between a call and
                # the contact it was placed for — `resolve_campaign_contact` matches on
                # it — and writing it after the dial returned meant a lost response left
                # a contact with no link, which `_reap_stuck_dialing` then returned to
                # the ladder and rang a second time.
                plays, message = await played_message.to_play(session, campaign_id)
                if plays and message is None:
                    # Taken away since this batch was claimed; the next tick says why.
                    gone = (
                        played_message.MESSAGE_MISSING
                        if played_message.offered()
                        else played_message.MESSAGE_CANNOT_PLAY
                    )
                    await _refuse_contact(session, contact_id, rule=gone, prior=prior)
                    blocked += 1
                    continue
                if (plays, message) != passed:
                    # Switched, or a new message made, since the batch was claimed: nobody hears
                    # it before it has passed the gate the last one did.
                    standing = await dispatch_blockers(
                        session, tenant_id=tenant_id, campaign_id=campaign_id
                    )
                    if standing:
                        await _refuse_contact(
                            session,
                            contact_id,
                            rule=standing[0].rule,
                            reason=standing[0].reason,
                            prior=prior,
                        )
                        blocked += 1
                        continue
                    passed = (plays, message)
                variant = None if plays else opening_variant(contact_id, opening_b)
                await dispatch_call(
                    session,
                    tenant_id=tenant_id,
                    agent_id=UUID(str(agent_id)),
                    lead_id=None,
                    phone_e164=phone,
                    lead_name=name,
                    context_note=reason,
                    facts=facts,
                    on_reserved=_link_contact_to_call(
                        contact_id, campaign_id, phone, variant=variant
                    ),
                    number_id=number_id,
                    contact_details=contact_details_of(custom),
                    opening_line=opening_b if variant == "b" else None,
                    campaign=via,
                    plays=message,
                )
            except ContactNoLongerClaimedError:
                # Settled by another writer since the claim (an erasure, in practice).
                # Nothing was dialled and the row already says why, so nothing is written.
                log.info(
                    "campaign_contact_settled_before_dial",
                    extra={"campaign_id": str(campaign_id), "contact_id": str(contact_id)},
                )
                blocked += 1
                continue
            except DialCalledOffError as off:
                await _refuse_contact(session, contact_id, rule=off.rule, prior=prior)
                blocked += 1
                continue
            except DialUnconfirmedError as unconfirmed:
                # THE THIRD OUTCOME: the engine may have started this call. Not the
                # ladder — a retry here is a second unsolicited call to somebody whose
                # phone may already have rung, which is the thing the compliance gate
                # exists to prevent.
                log.warning(
                    "campaign_dial_unconfirmed",
                    extra={
                        "campaign_id": str(campaign_id),
                        "call_id": str(unconfirmed.call_id),
                        "code": unconfirmed.code,
                    },
                )
                if await can_still_say(session, unconfirmed.call_id):
                    # The contact stays `dialing` on the unconfirmed call, which may hold
                    # a line, until the engine says whether it placed it
                    # (`_resolve_unconfirmed_dials`).
                    dialled += 1
                    continue
                # Nothing can ever say: the contact is finished with, the escalation tells
                # the client a human should look, and the unconfirmed `calls` row
                # `dispatch_call` committed is what an operator reconciles against.
                await _settle_unconfirmed_dial(
                    session, contact_id, tenant_id=tenant_id, campaign_id=campaign_id
                )
                exhausted += 1
                continue
            except Exception as exc:
                if _refused_on_our_side(exc):
                    # Nothing rang, and nothing about THIS person stopped it: the account's
                    # pacing or lines, its balance or credentials, a missing configuration.
                    # The attempt is refunded; spending a rung on it would exhaust a
                    # reachable lead on refusals that were about us.
                    rule = _refusal_rule(exc)
                    if rule in _HOLD_RULES:
                        # `dispatch_call` has started (or met) the hold for this dial's
                        # origin; its length is how long this contact and the rest wait.
                        # A dial that waits its turn behind others of ours started none.
                        wait = (
                            exc.retry_after_s
                            if isinstance(exc, DialsQueuedError)
                            else await campaign_dial_backoff_s(
                                session,
                                agent_id=UUID(str(agent_id)),
                                number_id=number_id,
                                via=via,
                            )
                        )
                        held = (rule, wait or ENGINE_BACKOFF_DEFAULT_S)
                    await _refuse_contact(
                        session,
                        contact_id,
                        rule=rule,
                        prior=prior,
                        wait_s=held[1] if held is not None else None,
                    )
                    lines_full = lines_full or rule in _LINE_LIMIT_RULES
                    if _refuses_everybody(exc):
                        turned_down = rule
                        shut_out = True
                    blocked += 1
                    passed_over += rule in _ABOUT_THE_PERSON
                    log.warning(
                        "campaign_dial_refused",
                        extra={
                            "campaign_id": str(campaign_id),
                            "reason": _dial_failure_reason(exc),
                        },
                    )
                    continue
                # Refused before dialling for a reason that may be about the contact (a
                # number the carrier would not accept): the retry ladder.
                spent = await _record_failure(
                    session,
                    contact_id,
                    attempts,
                    max_attempts,
                    retry_policy,
                    tenant_id=tenant_id,
                    campaign_id=campaign_id,
                )
                log.warning(
                    "campaign_dial_failed",
                    extra={"campaign_id": str(campaign_id), "reason": _dial_failure_reason(exc)},
                )
                if spent:
                    exhausted += 1
                continue

            # The contact stays `dialing` until the call actually ends — the post-call
            # pipeline calls resolve_campaign_contact() with the outcome. Marking it
            # "connected" here would claim a conversation happened because a dial was
            # accepted, and would complete the campaign while calls were still ringing.
            dialled += 1

    async with tenant_session(tenant_id) as session:
        await _settle_finished_campaign(session, tenant_id=tenant_id, campaign_id=campaign_id)

    if shut_out:
        await _hold_out_of_sharing(tenant_id, campaign_id)
    return {
        "dialled": dialled,
        "blocked": blocked,
        "exhausted": exhausted,
        # Named only when there were any. Both are parts of `blocked`: people refused for
        # themselves, after whom the next may still be rung, and whether the campaign, its agent
        # or its account was refused, which the next would be too.
        **({"passed_over": passed_over} if passed_over else {}),
        **({"shut_out": 1} if shut_out else {}),
    }


async def _campaign_dial(
    tenant_id: UUID, campaign_id: UUID
) -> tuple[CampaignDial | None, str | None]:
    """The engine agent this batch rings through, and None; or None and the rule the batch's
    contacts are refunded under when the campaign's own engine agent cannot be made. `(None,
    None)` is a campaign that put its script on its agent before D-1003 and still dials
    through it (`campaigns/engine_agent.dial_for`)."""
    try:
        return await dial_for(tenant_id=tenant_id, campaign_id=campaign_id), None
    except Exception as exc:
        rule = _refusal_rule(exc)
        alert(
            "CORE_LOGIC",
            "campaign_engine_agent_unavailable",
            detail=(
                "a running campaign's own engine agent could not be made or brought up to date "
                f"({rule}), so it places no calls; its contacts wait and are tried again on the "
                "next tick"
            ),
            tenant_id=str(tenant_id),
            campaign_id=str(campaign_id),
        )
        return None, rule


async def _anyone_left(session: AsyncSession, campaign_id: UUID) -> bool:
    return bool(
        (
            await session.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM campaign_contacts WHERE campaign_id = :cid "
                    "AND (status = 'dialing' OR (status = 'pending' AND included)))"
                ),
                {"cid": campaign_id},
            )
        ).scalar()
    )


async def _settle_finished_campaign(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID
) -> bool:
    """Campaign auto-complete: nothing pending and nothing dialing left. True if settled.

    ONE WRITER, TWO CALLERS — the top of `_dispatch_for_campaign` (so a finished campaign
    is settled even when a gate below would refuse to dial it) and the bottom (so the tick
    that empties the list closes it out). Two copies of this block would be two answers to
    "is this campaign over", and the version that had to be added second is exactly the
    one a reader would not know to keep in step.

    `complete_or_rearm`, not an UPDATE to 'completed': a campaign carrying a REPEAT is not
    finished when this run is, it is waiting for its next occurrence — and
    `due_schedules`/`dispatch_scan()` only look at `scheduled`, so completing it would
    silently retire the repeat after one run. What the column means stays
    `campaigns.scheduling`'s question. It is a CAS off `running`, so a campaign somebody
    paused or cancelled between the tick's read and this statement settles nothing and
    returns False.

    One with a linked form waits for whoever fills it in next (D-1416): still `running`, nothing
    sent and nothing dialled, its engine agent kept so the next person is rung at once. True
    too, since there is nobody to dial.
    """
    if await _anyone_left(session, campaign_id):
        at = await campaign_round.mark(session, campaign_id=campaign_id)
        if at is not None:
            await campaign_round.queue(
                session, tenant_id=tenant_id, campaign_id=campaign_id, at=at, over=False
            )
        return False
    # Asked again with the campaign held: an upload reads the status `FOR SHARE`
    # (`campaigns.service.add_contacts`) and may commit people between the count above and the
    # write below, who would then sit on a finished campaign and never be called.
    await session.execute(
        text("SELECT 1 FROM campaigns WHERE id = :cid FOR UPDATE"), {"cid": campaign_id}
    )
    if await _anyone_left(session, campaign_id):
        return False
    if await forms.keeps_open(session, campaign_id):
        at = await campaign_round.mark(session, campaign_id=campaign_id)
        if at is not None:
            await campaign_round.queue(
                session, tenant_id=tenant_id, campaign_id=campaign_id, at=at, over=False
            )
        return True
    settled = await complete_or_rearm(session, campaign_id=campaign_id)
    if settled is not None:
        # D-1049, in the same transaction as the status write, as `campaign.completed` is.
        await integration_events.emit_campaign_status_changed(
            session,
            campaign_ids=[campaign_id],
            change="completed" if settled == "completed" else "run_finished",
        )
    if settled == "completed":
        # IN THIS TRANSACTION, beside the status write that justifies it — the
        # transactional-outbox property (BACKEND-PATTERNS §4) that makes "the campaign
        # completed but the CRM never heard" and "the CRM heard about a completion that
        # rolled back" both unrepresentable. A tick that dies between the UPDATE and the
        # enqueue rolls both back and the next tick re-completes the campaign, because
        # `complete_or_rearm` is a CAS off `running`.
        await emit_campaign_completed(session, tenant_id=tenant_id, campaign_id=campaign_id)
        # The owner's bell and email (D-1048), promised in the same transaction for the
        # same reason.
        await campaign_finished.queue(session, tenant_id=tenant_id, campaign_id=campaign_id)
        # Nobody was left for a second try, so the first round ended with it (D-1315).
        at = await campaign_round.mark(session, campaign_id=campaign_id)
        if at is not None:
            await campaign_round.queue(
                session, tenant_id=tenant_id, campaign_id=campaign_id, at=at, over=True
            )
        # Its engine agent goes with the same write, as on Stop, rather than at the hourly
        # sweep. The deletion is owed through the outbox and waits out a call still on it.
        await end_campaign_agent(session, campaign_id=campaign_id)
        # A form switched off held it open no longer, and is the account's when it is on again.
        await forms.give_back(session, tenant_id=tenant_id, campaign_id=campaign_id)
        log.info("campaign_completed", extra={"campaign_id": str(campaign_id)})
    elif settled == "scheduled":
        # Nothing else tells the owner of a run that ended with its first calls.
        at = await campaign_round.mark(session, campaign_id=campaign_id)
        if at is not None:
            await campaign_round.queue(
                session, tenant_id=tenant_id, campaign_id=campaign_id, at=at, over=False
            )
        # A repeat holds no slot between runs (D-1010): the next run makes it again.
        await end_campaign_agent(session, campaign_id=campaign_id)
        log.info("campaign_recurrence_rearmed", extra={"campaign_id": str(campaign_id)})
    return settled is not None


# The `data` keys a `campaign.completed` outbound event carries (docs/WEBHOOKS.md §1.2),
# in the order `integrations.service.DEFAULT_SHEET_COLUMNS` lays them out in a
# spreadsheet. AGGREGATES AND THE CAMPAIGN'S OWN NAME ONLY — not one contact's number,
# not one contact's name. That is not squeamishness about a third party: it is what makes
# this the one event `integrations.service.body_subject` can name no subject for, so the
# forensic body is deliberately not retained and there is nothing here for a DPDP erasure
# to have to find. A per-contact roster would reverse all three of those facts.
#
# `updated_at` IS the completion instant: `complete_or_rearm`'s UPDATE wrote it with
# `now()` in this same transaction, so `completed_at` is read from the row rather than
# stamped a second time from the clock — two stamps for one event is two answers to
# "when did it finish".
_CAMPAIGN_COMPLETED_SQL = text(
    f"SELECT c.name, c.updated_at, count(cc.id) FILTER (WHERE {ON_THE_LIST_SQL}) AS total, "
    "  count(cc.id) FILTER (WHERE cc.status = 'connected') AS reached "
    "FROM campaigns c LEFT JOIN campaign_contacts cc ON cc.campaign_id = c.id "
    "WHERE c.id = :cid GROUP BY c.id, c.name, c.updated_at"
)


async def emit_campaign_completed(session: Any, *, tenant_id: UUID, campaign_id: UUID) -> int:
    """Tell every subscribed endpoint that a campaign finished (D-23, `campaign.completed`).

    **This event was subscribable and nothing produced it.** `campaign.completed` has
    been in `EVENT_TYPES`, in the endpoint route's `EventName` and in the integrations
    screen's checkbox list ("A campaign finishes") since D-23, and no line of code ever
    enqueued one — so a client could tick the box, see the endpoint saved, and wait
    forever. Its sibling `lead.updated` had the identical defect and was closed by
    `crm.service.emit_lead_updated`; this one waited because the only place that knows a
    campaign finished is this dispatcher.

    **Called with the CALLER'S session on purpose, and never given one of its own.** The
    outbox row has to commit with the terminal `status = 'completed'` write or the two
    can disagree, and a helper that opened its own `tenant_session` would guarantee they
    eventually do. `tests/campaign_completed_event_test.py` proves the coupling by
    failing the enqueue and asserting the campaign is still `running`.

    `contacts_reached` counts `connected` and only `connected`: that is the status
    `resolve_campaign_contact` writes when a call reached its end with `completed`, i.e.
    the customer was actually spoken to. `no_answer`, `failed` and `dnc_blocked` are
    contacts we dialled or refused to dial, and folding any of them in would report a
    reach rate the client's own call log contradicts.

    Returns the number of outbox rows written — the number of subscribed endpoints.
    """
    # `.one()` rather than `.first()` plus a defensive `if row is None: return 0`. The
    # row was UPDATEd to its terminal status in THIS transaction, so an empty result is
    # not a case to handle — it means the invariant broke, and the honest response is to
    # fail the transaction rather than silently skip an event a client subscribed to and
    # is waiting for. A branch that cannot be reached is also a branch no test can cover,
    # and the coverage ratchet counts a `pragma: no cover` as uncovered precisely so that
    # suppressing it is not an escape (D-29).
    row = (await session.execute(_CAMPAIGN_COMPLETED_SQL, {"cid": campaign_id})).one()
    return await integrations.enqueue_event(
        session,
        tenant_id=tenant_id,
        event="campaign.completed",
        data={
            "campaign_id": str(campaign_id),
            "name": row[0],
            "contacts_total": int(row[2]),
            "contacts_reached": int(row[3]),
            "completed_at": row[1].isoformat(),
        },
    )


_SETTLE_REACHED_SQL: Final = text(
    "UPDATE campaign_contacts SET status = 'connected', updated_at = now() "
    f"WHERE id = :id AND {_STILL_CLAIMED}"
)


async def resolve_campaign_contact(
    session: Any,
    *,
    tenant_id: UUID,
    call_id: UUID,
    call_status: str,
    not_placed: NotPlacedReason | None = None,
) -> str | None:
    """Close the loop: a finished call decides its contact's fate (FLOWS §5).

    Called from the post-call pipeline, so `dialing` is a real state with an end, not a
    label the dispatcher writes optimistically. `completed` → connected, or cut_short when a
    fault of ours ended the conversation (D-1149); anything else (no_answer, busy, failed) → the
    retry ladder, which may exhaust into `failed`. A conversation with anybody, campaign or not,
    also settles the people an earlier call of ours was cut short with.

    `not_placed` `lines_full` is a dial the carrier queued and then dropped because every line
    was in use; it waits a minute for a line instead of thirty.

    `not_placed` `refused` is a platform that takes every dial first and refuses it
    afterwards for our account (no balance there, a number it does not hold). It is what
    `_refused_on_our_side` is about a refusal at the dial itself, so the attempt is given
    back the same: an empty account would otherwise use up a whole list in minutes.

    Returns the new contact status, or None when the call was not part of a campaign —
    the overwhelmingly common case, so it costs one indexed lookup and stops.
    """
    if not_placed == "refused":
        return await settle_recalled_contact(session, call_id=call_id, rule=DIAL_REFUSED_RULE)
    if not_placed == "lines_full":
        # Dropped by the carrier before it rang because every line was in use: dialled again as
        # soon as one frees, attempt given back, as a dial refused for it at the request is.
        return await settle_recalled_contact(session, call_id=call_id, rule=LINES_BUSY_CODE)
    if not_placed == "dial_lost":
        # The phone company's answer was lost and it holds no such call: nobody was rung.
        return await settle_recalled_contact(session, call_id=call_id, rule=ENGINE_UNREACHABLE_CODE)
    row = (
        await session.execute(
            text(
                "SELECT cc.id, cc.attempts, c.retry_policy, cc.campaign_id "
                "FROM campaign_contacts cc "
                "JOIN campaigns c ON c.id = cc.campaign_id "
                "WHERE cc.last_call_id = :cid AND cc.status = 'dialing' FOR UPDATE OF cc"
            ),
            {"cid": call_id},
        )
    ).first()
    if row is None:
        if call_status == "completed":
            # What shows a call was cut short can arrive after its contact was settled.
            await cut_short.settle_answered(session, call_id)
            await cut_short.settle_spoken(session, call_id)
        return None
    contact_id, attempts, retry_policy, campaign_id = row
    policy: dict[str, Any] = retry_policy or {}
    # Pip's look at what this campaign has learned, in this call's transaction.
    await queue_improve(session, tenant_id=tenant_id, campaign_id=UUID(str(campaign_id)))

    if call_status == "completed":
        # None: cut short, and somebody has spoken with them on a later call already.
        settled = await cut_short.settle_answered(session, call_id)
        if settled is None:
            await session.execute(_SETTLE_REACHED_SQL, {"id": contact_id})
        await cut_short.settle_spoken(session, call_id)
        return settled or "connected"

    spent = await _record_failure(
        session,
        contact_id,
        int(attempts or 0),
        int(policy.get("max_attempts", DEFAULT_RETRY_POLICY["max_attempts"])),
        policy,
        tenant_id=tenant_id,
        campaign_id=UUID(str(campaign_id)),
    )
    log.info(
        "campaign_contact_unanswered",
        extra={"tenant_id": str(tenant_id), "call_status": call_status},
    )
    if spent:
        return "failed"
    status = await session.scalar(
        text("SELECT status FROM campaign_contacts WHERE id = :id"), {"id": contact_id}
    )
    return str(status)


#: Statuses on which the carrier refused the request for something in it rather than about
#: the account: a `400` names a malformed field, and on a dial the field most likely to be
#: malformed is the contact's number. Every other proven refusal is about our side.
_CONTACT_SIDE_STATUSES = frozenset({400})


def _refused_on_our_side(exc: BaseException) -> bool:
    """Did this dial fail before any line was seized, for a reason that is not the contact's?

    `dial_was_not_placed` is the one place that decides "nothing rang". Of those, a `400`
    can be about the contact's own number, so it keeps the retry ladder; the rest — the
    account's pacing and line limits, a `402` balance refusal, missing credentials or
    configuration — say nothing about the person and must not spend their attempts.

    Our own refusals count too: a `ProblemError` that is not the vendor's was raised by
    `dispatch_call` before the vendor request (agent not published, a campaign number its
    agent no longer holds), because anything that fails after it is proven not placed or becomes
    `DialUnconfirmedError`. None of those is about the contact.

    A refusal the adapter marks `setup_refused` is our set-up at the vendor whatever its
    status — `agent_ambiguous` and a `from` that is not one of the agent's numbers
    (`from_number_invalid`) — so it never spends the
    person's attempts: every contact would fail the same way until an operator acts.
    """
    if isinstance(exc, ProblemError) and not isinstance(exc, EngineRejectedError):
        return True
    if not dial_was_not_placed(exc):
        return False
    if isinstance(exc, EngineRejectedError) and exc.setup_refused:
        return True
    return not (
        isinstance(exc, EngineRejectedError) and exc.vendor_status in _CONTACT_SIDE_STATUSES
    )


def _refuses_everybody(exc: BaseException) -> bool:
    """Would whoever is next on this campaign be refused the same? True for a refusal of our key,
    our balance, the calling number or its papers. Asked for each person, a list of thousands is
    one refused request a head, on lines another client waits for."""
    if isinstance(exc, EngineRejectedError):
        return True
    return isinstance(exc, ProblemError) and exc.code in _ABOUT_EVERYBODY


def _refusal_rule(exc: BaseException) -> str:
    """The rule a refunded refusal is recorded under: our code, never vendor text. A refusal
    of the calling hours carries the gate's own rule as its code (D-872), so the contact
    reads exactly as one the gate refused at 21:00."""
    if isinstance(exc, EngineRejectedError):
        return f"{exc.code}_{exc.vendor_status}"
    return exc.code if isinstance(exc, ProblemError) else type(exc).__name__


def opening_variant(contact_id: object, opening_b: str | None) -> str | None:
    """Which opening a person hears while a campaign tests a second one (D-992): half the list
    each, fixed per person by their contact id, so a retry hears the same opening as the
    first try and the two halves stay comparable. None while no test runs."""
    if not (opening_b or "").strip():
        return None
    return "b" if UUID(str(contact_id)).int % 2 else "a"


def _dial_failure_reason(exc: BaseException) -> str:
    """What `campaign_dial_failed.reason` says. Our vocabulary plus the vendor's number.

    It used to be `type(exc).__name__`, which for every refusal this branch can actually
    catch is the constant string `ProblemError` — so a campaign that dialled nothing all
    afternoon produced a log full of lines that named the Python class of the error and
    not one fact about it. An operator could not tell a revoked API key from a stale
    agent reference from a wallet at zero without opening a shell.

    Three rungs, widening only as far as each type can be trusted:

    * an `EngineRejectedError` adds the HTTP status and, when their envelope carried one, the
      vendor's own integer code — the value to quote at their support desk;
    * any other `ProblemError` is its `code`, which is our stable vocabulary and is what
      the alarm index is indexed by;
    * anything else keeps the class name, which is all there is.

    HARD RULE 6 HOLDS BY CONSTRUCTION, not by care at the call site: every part is either
    a constant of ours, an HTTP status, or an int32 the adapter has already bounded
    (`vendor_http._vendor_error_code`). The vendor's human `message` — the part that
    quotes a caller's number back at us — never reaches this process at all.
    """
    if isinstance(exc, EngineRejectedError):
        vendor = f"/{exc.vendor_error}" if exc.vendor_error is not None else ""
        return f"{exc.code}:{exc.vendor_status}{vendor}"
    if isinstance(exc, ProblemError):
        return exc.code
    return type(exc).__name__


#: A refusal about the person: terminal, never retried.
_SETTLE_PERSON_REFUSED = "status = 'dnc_blocked'"
#: A refusal about us (the halt, the account, the hour): back on the ladder in thirty
#: minutes with the claim's attempt refunded, because no phone rang.
_SETTLE_REFUNDED = (
    "status = 'pending', next_attempt_at = now() + interval '30 minutes', attempts = attempts - 1"
)
#: The campaign was stopped before this call. Nobody is claimed until it is started again, and
#: then they are next: any wait here would be served by a campaign that says it is calling.
_SETTLE_FOR_THE_NEXT_START = "status = 'pending', next_attempt_at = now(), attempts = attempts - 1"
#: Every line in use, at the voice platform or under our own cap: a line frees when any call
#: ends, so the contact is dialled as soon as one does rather than after the thirty minutes
#: a halt or a closed hour is given. A minute is two ticks; the attempt is refunded the same.
_SETTLE_LINE_WAIT = (
    "status = 'pending', next_attempt_at = now() + interval '1 minute', attempts = attempts - 1"
)
_LINE_LIMIT_RULES: Final = frozenset({LINES_BUSY_CODE, CALL_LINES_BUSY_RULE})
#: The voice platform's throttle holds dials for as long as the vendor said
#: (`dial_lines.start_dial_backoff`), so the contact waits exactly that long, attempt
#: refunded, rather than the thirty minutes a halt is given. A dial the engine never received
#: (no connection) or one refused while it is held for not answering (`engine/outage.py`)
#: waits the same way: the vendor's fault spends nobody's attempt.
_HOLD_RULES: Final = frozenset({"engine_rate_limited", *ENGINE_DOWN_CODES})
#: Limits on how often one person is rung (`compliance/pacing`): each lifts at a known
#: instant, so the contact waits until then, attempt refunded, instead of being re-claimed
#: and refused every thirty minutes until it does.
#: A call they asked for, or a contact of ours a short while ago, comes before this one
#: (`follow_ups/standing`).
_ASIDE_RULES: Final[dict[HoldReason, str]] = {
    "their_time": "their_time_first",
    "quiet": "quiet_time",
}
_PACING_RULES: Final = frozenset(
    {PERSON_CONTACT_PACING_RULE, RECENTLY_CALLED_RULE, *_ASIDE_RULES.values()}
)
#: Refusals that say nothing about the next person on the list, whose turn it is then.
_ABOUT_THE_PERSON: Final = PERSON_LEVEL_REFUSALS | _PACING_RULES | {PERSON_ON_A_CALL_RULE}
#: Our own refusals of a dial that the next person on the list would meet too: all but those above,
#: a full line, a hold, and one the person's own columns can cause (too many of them).
_ABOUT_EVERYBODY: Final = DIAL_NOT_PLACED_CODES - (
    _ABOUT_THE_PERSON | _LINE_LIMIT_RULES | _HOLD_RULES | {DIAL_PRECONDITION_FAILED}
)
_SETTLE_HOLD_WAIT = (
    "status = 'pending', next_attempt_at = now() + make_interval(secs => :wait), "
    "attempts = attempts - 1"
)
#: A refusal about the person before anything rang: terminal like `_SETTLE_PERSON_REFUSED`,
#: with the claim's attempt handed back, because nobody was called. The recall path keeps
#: the attempt: its dial had already left for the voice platform.
_SETTLE_PERSON_REFUSED_UNDIALLED = "status = 'dnc_blocked', attempts = attempts - 1"


def _seconds_until(at: datetime | None) -> float | None:
    """Seconds from now until `at` (at least one tick), or None when there is no instant."""
    if at is None:
        return None
    return max((at - datetime.now(UTC)).total_seconds(), 30.0)


class PriorTry(NamedTuple):
    """The contact's previous try as it stood before this claim stamped over it."""

    attempt_at: datetime | None
    call_id: UUID | None


#: The contact's last try that rang, or NULLs: what its pointer goes back to when the dial it
#: points at rang nobody. The claim overwrote the pointer and nothing else keeps it. A dial the
#: engine never placed, or one a recall stopped, is no try, and neither is a call-back, which
#: rings the same number but never moves the pointer.
_PRIOR_TRY_SQL: Final = (
    "(SELECT p.id, p.created_at FROM calls p WHERE cc.attempts > 1 "
    "AND p.campaign_id = cc.campaign_id AND p.to_e164 = cc.phone_e164 "
    "AND p.id <> cc.last_call_id "
    "AND p.not_placed_reason IS NULL "
    "AND NOT (p.status = 'failed' AND p.recall_requested_at IS NOT NULL) "
    "AND NOT EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE s.last_call_id = p.id) "
    "ORDER BY p.created_at DESC, p.id DESC LIMIT 1)"
)


async def settle_recalled_contact(
    session: AsyncSession, *, call_id: UUID, rule: str | None
) -> str | None:
    """Settle the contact of a dial the platform confirmed it stopped before ringing.

    Called by the recall jobs in the transaction that closes the call `failed` (D-812), and by
    `resolve_campaign_contact` for a dial the platform refused after taking it. Without it the
    contact stayed `dialing` behind a `failed` call, so `_settle_unanswered_dials` (or
    `resolve_campaign_contact`) spent a rung on a dial that never rang, and on the last rung
    `_exhaust_contact` queued the escalation message,
    which for a DNC recall is a message to a person who has just asked us to stop.

    The settlement is `_refuse_contact`'s, because a recall is the same refusal arriving
    after the dial left. `rule` None is a stop about the person (a suppression, a consent
    withdrawal, `dnc_recall`) and ends `dnc_blocked`. Any other rule is about us (the big red
    switch, busy lines, our account refused): the attempt is refunded, the pointer goes back
    to the last try that rang, and the people list says why the person waits and until when,
    exactly as for a refusal at the dial itself. Both ladder writers key on
    `status = 'dialing'`, so a contact settled here is invisible to them; that is also the
    CAS against an erasure or a pipeline that settled it first. Returns the status written,
    or None.
    """
    params: dict[str, Any] = {"call": call_id}
    if rule is not None and await cut_short.put_back(session, call_id):
        # The owner's own Call again: theirs to press once more, never the ladder's to repeat.
        return "cut_short"
    if rule is None:
        settle = _SETTLE_PERSON_REFUSED
    else:
        wait = _SETTLE_LINE_WAIT if rule in _LINE_LIMIT_RULES else _SETTLE_REFUNDED
        settle = (
            f"{wait}, waiting_rule = :rule, waiting_reason = :reason, "
            f"(last_call_id, last_attempt_at) = {_PRIOR_TRY_SQL}"
        )
        params |= {"rule": rule, "reason": waiting_reason(rule)}
    row = (
        await session.execute(
            text(
                f"UPDATE campaign_contacts cc SET {settle}, updated_at = now() "
                f"WHERE last_call_id = :call AND {_STILL_CLAIMED} RETURNING status"
            ),
            params,
        )
    ).first()
    return None if row is None else str(row[0])


async def _refuse_contact(
    session: Any,
    contact_id: UUID,
    *,
    rule: str,
    prior: PriorTry,
    wait_s: float | None = None,
    reason: str | None = None,
) -> None:
    """Settle one claimed contact the gate would not let us dial.

    TERMINAL or BACK ON THE LADDER, and the difference is `PERSON_LEVEL_REFUSALS` —
    owned by the gate module, not decided here. A refusal about the PERSON (`dnc`,
    `no_consent`) will not become false by waiting, so the contact is finished with;
    everything else — the halt, the account's lifecycle, the agent, the caps, the hour,
    the campaign's own pause or window — is a condition that clears, so the contact goes
    back to `pending` with its attempt refunded and a thirty-minute wait (none after a
    pause, which nothing but its own end lifts: `_SETTLE_FOR_THE_NEXT_START`).

    The refund is what makes the retry ladder mean "we tried to reach this person and
    could not" rather than "we were not allowed to try": a blocked dial never rang a
    phone, and burning a rung for it would exhaust a reachable lead into `failed` on
    three refusals that were about us.

    `record_compliance_block` fires HERE, on the per-dial refusal, and it did not
    before — `runbooks/campaign-stall.md` §8 tells an operator that "a blocked dial
    increments the tick's `blocked=` count and the `compliance_blocks` metric (labelled
    by rule)", and only the first half of that sentence was true. The rule label is the
    whole diagnostic value of the metric on this path: `blocked=7` says a campaign is
    stalled, `compliance_blocks{rule="dnc"}` versus `{rule="spend_cap"}` says which desk
    it belongs on. One writer, both refusal shapes, so they can never diverge again.

    Nothing rang, so the claim is undone whole: the attempt, and the try's time and call
    (`prior`) that the claim and `dispatch_call`'s link wrote. Left in place, a person
    never called reads "Last 22:30" on the campaign screen and in their own data-access
    export (`compliance/export.py`), and counts among the "people called" the pickup rate
    is measured over, because the link points at a call the voice platform refused.
    """
    record_compliance_block(rule=rule)
    params: dict[str, Any] = {
        "id": contact_id,
        "prior_at": prior.attempt_at,
        "prior_call": prior.call_id,
        "rule": rule,
        "reason": waiting_reason(rule, reason),
    }
    if rule in PERSON_LEVEL_REFUSALS:
        settle = _SETTLE_PERSON_REFUSED_UNDIALLED
    elif rule in _LINE_LIMIT_RULES:
        settle = _SETTLE_LINE_WAIT
    elif rule == CAMPAIGN_STOPPED_RULE:
        settle = _SETTLE_FOR_THE_NEXT_START
    elif (rule in _HOLD_RULES or rule in _PACING_RULES) and wait_s is not None:
        settle = _SETTLE_HOLD_WAIT
        params["wait"] = wait_s
    else:
        settle = _SETTLE_REFUNDED
    result = await session.execute(
        text(
            f"UPDATE campaign_contacts SET {settle}, last_attempt_at = :prior_at, "
            "last_call_id = :prior_call, waiting_rule = :rule, waiting_reason = :reason, "
            "updated_at = now() "
            f"WHERE id = :id AND {_STILL_CLAIMED}"
        ),
        params,
    )
    # The CRM hears of a refusal it can act on (D-1049): the person is settled, or held to a
    # stated time. A refusal about us goes back on the ladder and is not news downstream.
    if rowcount_of(result) and settle in (_SETTLE_PERSON_REFUSED_UNDIALLED, _SETTLE_HOLD_WAIT):
        await integration_events.emit_dial_refused(
            session,
            contact_id=contact_id,
            rule=rule,
            deferred=settle == _SETTLE_HOLD_WAIT,
            opens_at=(
                datetime.now(UTC) + timedelta(seconds=wait_s)
                if settle == _SETTLE_HOLD_WAIT and wait_s is not None
                else None
            ),
        )


def _link_contact_to_call(
    contact_id: UUID, campaign_id: UUID, phone: str, *, variant: str | None = None
) -> Callable[[AsyncSession, UUID], Awaitable[None]]:
    """`dispatch_call`'s `on_reserved` hook: link the contact and the call both ways.

    `variant` is the opening this person hears while the campaign tests a second one
    (D-992), stamped in the same UPDATE. It was once written by the dispatcher's own
    session before the dial, which left that session holding the contact's row lock while
    this UPDATE waited on it from the second connection: every contact of a campaign with a
    second opening timed out and went to the retry ladder without ringing.

    Runs INSIDE the transaction that inserts the `calls` row and commits with it, which
    is both what the FK needs (`campaign_contacts.last_call_id → calls.id`) and the whole
    point: the pointer is durable before the vendor can seize a line.

    `calls.campaign_id` is stamped here because this is the only place that knows a call
    belongs to a campaign: `dispatch_call` is campaign-agnostic and the pipeline's upsert
    never writes the column. `check_complaint_spike` counts a campaign's calls by it, so
    a call left without it is a call the complaint-spike pause can never see — every
    opt-out on the campaign goes uncounted and the safety never fires. The upserts leave
    the column alone, so the value survives every later status write.

    The link is also the last check that the claim still holds, and it has to be here
    rather than a re-read in the dispatcher's own transaction. The dispatcher dials from
    the rows its claim returned, and between that commit and this dial a DPDP erasure can
    settle the contact `dnc_blocked` and anonymise its number without touching any list the
    gate reads (erasure is not an objection to calls). A lock taken in the dispatcher's
    session cannot close that gap: this UPDATE runs on `dispatch_call`'s second connection
    and would wait on that lock for ever. So the UPDATE itself is the CAS: it takes the row
    lock, sees a committed erasure, matches nothing, and the raise rolls the intent row
    back before the engine is called. An erasure that commits after this point finds the
    call row already written, which `deletion.refile_erasure_for_late_records` covers.
    """

    async def link(session: AsyncSession, call_id: UUID) -> None:
        linked = (
            await session.execute(
                text(
                    "UPDATE campaign_contacts SET last_call_id = :call, updated_at = now(), "
                    "opening_variant = COALESCE(CAST(:variant AS text), opening_variant) "
                    f"WHERE id = :id AND phone_e164 = :phone AND {_STILL_CLAIMED} "
                    "RETURNING id"
                ),
                {"call": call_id, "id": contact_id, "phone": phone, "variant": variant},
            )
        ).first()
        if linked is None:
            raise ContactNoLongerClaimedError(contact_id)
        # Asked once more here, for the dispatcher asked before the gate, which takes seconds when
        # the server is busy: the owner is told nobody more is called, and then a phone rings.
        called_off = await session.scalar(
            _CALLED_OFF_SQL,
            {
                "id": contact_id,
                "stopped": CAMPAIGN_STOPPED_RULE,
                "left_out": CONTACT_LEFT_OUT_RULE,
            },
        )
        if called_off is not None:
            raise DialCalledOffError(str(called_off))
        await session.execute(
            text("UPDATE calls SET campaign_id = :cid WHERE id = :call"),
            {"cid": campaign_id, "call": call_id},
        )

    return link


async def _settle_unconfirmed_dial(
    session: Any, contact_id: UUID, *, tenant_id: UUID, campaign_id: UUID
) -> None:
    """A dial we cannot prove did not ring: terminal, and the client is told.

    NOT `_record_failure`'s ladder, and not `_refuse_contact`'s refund. Both of those end
    in another dial to the same person, and the one fact we have here is that this person
    may already have been called. `failed` with the escalation is the same ending an
    exhausted ladder gets — the state the client's screen already explains and the
    follow-up message already covers — so this outcome needs no vocabulary of its own on
    a screen; what tells the two apart is the `calls` row, which is `queued` with an
    `engine_call_id` we minted (`agents.service.UNCONFIRMED_ENGINE_CALL_PREFIX`).
    """
    await _exhaust_contact(session, contact_id, tenant_id=tenant_id, campaign_id=campaign_id)


async def _dials_out_on(engine: str) -> bool:
    """Is an agent or campaign of ours still on this engine?"""
    async with untenanted_session() as session:
        used = await session.execute(
            text(
                "SELECT EXISTS (SELECT 1 FROM engine_agent_routes WHERE engine = :engine "
                "AND active)"
            ),
            {"engine": engine},
        )
    return bool(used.scalar())


#: Unconfirmed dials asked about per campaign visit, the longest unasked first and among those
#: never asked about the oldest. Each costs up to two engine reads; the rest wait for the next
#: tick. In the order they were dialled alone, one the engine cannot answer for would be asked
#: about on every visit and the ones behind it on none.
UNCONFIRMED_RESOLVE_PER_VISIT: Final = 5

#: When each of a campaign's unconfirmed dials last had its turn, by call id. In Redis as a hint:
#: lost, they are asked about in the order they were dialled.
_UNCONFIRMED_ASKED_KEY: Final = "whyb:unconfirmed-asked:{campaign_id}"
_UNCONFIRMED_ASKED_KEPT: Final = timedelta(days=2)

#: How long a dial waits for an engine that answers, but not about it, before its person is
#: finished with as on an engine that can never say (`_settle_unconfirmed_dial`); without an end
#: the campaign would never complete. An engine that does not answer is waited for however long
#: it takes, for that is the vendor's outage and not the dial.
UNCONFIRMED_GIVE_UP_AFTER: Final = timedelta(days=1)

#: Refusals that are about the one call asked for (its agent is gone, say). Any other is about
#: our key, our pace or the engine, and mended there.
_ABOUT_THIS_DIAL: Final = frozenset({400, 404, 410, 422})

#: A campaign's contacts still `dialing` on a dial whose answer we lost.
_UNCONFIRMED_CONTACTS_SQL = text(
    "SELECT cc.id, c.id, c.engine_agent_ref, "
    "c.created_at < now() - make_interval(secs => :give_up) FROM campaign_contacts cc "
    "JOIN calls c ON c.id = cc.last_call_id "
    "WHERE cc.campaign_id = :cid AND cc.status = 'dialing' AND c.status = 'queued' "
    "AND c.engine_call_id LIKE :unconfirmed "
    "AND COALESCE(c.engine_agent_ref, '') ~ ANY(CAST(:askable AS text[])) "
    "AND c.created_at < now() - make_interval(secs => :after) "
    "ORDER BY array_position(CAST(:asked AS text[]), c.id::text) NULLS FIRST, c.created_at, c.id "
    "LIMIT :cap"
)

#: CAS on our placeholder and `queued`, so a row the ingest adopted meanwhile is left alone.
_CLOSE_LOST_CAMPAIGN_DIAL_SQL = text(
    "UPDATE calls SET status = 'failed', not_placed_reason = 'dial_lost', updated_at = now() "
    "WHERE id = :call AND engine_call_id = :local AND status = 'queued' RETURNING id"
)

#: Nobody was rung, so the claim's attempt is handed back and the contact is due at once;
#: the ordinary claim then re-reads the hours, DNC, the gate and the big red switch. Its last try
#: goes back to the one that rang (`_PRIOR_TRY_SQL`), or the person reads as called when they were
#: not.
_RETRY_LOST_DIAL_SQL = text(
    "UPDATE campaign_contacts cc SET status = 'pending', attempts = greatest(attempts - 1, 0), "
    "next_attempt_at = now(), updated_at = now(), "
    f"(last_call_id, last_attempt_at) = {_PRIOR_TRY_SQL} "
    f"WHERE id = :id AND last_call_id = :call AND {_STILL_CLAIMED}"
)


async def _unconfirmed_asked(campaign_id: UUID) -> list[str]:
    """The campaign's unconfirmed dials that have had a turn, the longest ago first."""
    key = _UNCONFIRMED_ASKED_KEY.format(campaign_id=campaign_id)
    try:
        return [str(call) for call in await get_redis().zrange(key, 0, -1)]
    except Exception as exc:
        log.warning("campaign_unconfirmed_asked_unread", extra={"error": type(exc).__name__})
        return []


async def _had_its_turn(campaign_id: UUID, call_id: UUID) -> None:
    key = _UNCONFIRMED_ASKED_KEY.format(campaign_id=campaign_id)
    now = time.time()
    try:
        async with get_redis().pipeline(transaction=True) as pipe:
            pipe.zadd(key, {str(call_id): now})
            pipe.zremrangebyscore(key, "-inf", now - _UNCONFIRMED_ASKED_KEPT.total_seconds())
            pipe.expire(key, _UNCONFIRMED_ASKED_KEPT)
            await pipe.execute()
    except Exception as exc:
        log.warning("campaign_unconfirmed_asked_unkept", extra={"error": type(exc).__name__})


def _never_will_say(exc: Exception) -> bool:
    """Did the engine answer, and the answer settles nothing about this one dial?"""
    if isinstance(exc, EngineRejectedError):
        return exc.vendor_status in _ABOUT_THIS_DIAL
    return isinstance(exc, ProblemError) and exc.code == "engine_bad_response"


async def _resolve_unconfirmed_dials(tenant_id: UUID, campaign_id: UUID) -> int:
    """Ask the engine about this campaign's dials whose answer we lost. Returns how many
    were settled either way.

    Every dial carries our `calls.id`, so the engine is asked by it
    (`engine_delivery.FindsPlacedCalls`):

    * **found** — the call was placed. The ingest adopts our row (the reconciliation
      sweep's own job and key), and the contact settles from that call like any other.
    * **none** — the engine holds no call under our reference, so nobody was rung. The
      row is closed `dial_lost` and the contact goes back to `pending` with its attempt
      refunded: the vendor's failure spends nothing of the person's.
    * **no answer** — left exactly as it is, `dialing`, and asked about again after the others
      (`UNCONFIRMED_RESOLVE_PER_VISIT`). A campaign with such a contact cannot complete, which is
      right: we do not know its outcome.
    * **an answer that settles nothing**, still the same a day after the dial: the person may
      have been rung, so they are finished with (`UNCONFIRMED_GIVE_UP_AFTER`).

    Only dials on an engine that can be asked are read: after a switch one campaign may have
    some on each, and one that can never say is the reaper's (`_reap_stuck_dialing`).
    Asked only after `pipeline.UNCONFIRMED_DIAL_PROBE_AFTER` (a dial that went out rings at
    once, and a lost response is lost in seconds), never while the engine is held, and
    each engine round trip outside any transaction.
    """
    askable = askable_handles()
    if not askable:
        return 0
    from apps.workers.pipeline import (
        UNCONFIRMED_DIAL_PROBE_AFTER,
        _placed_call_handle,
    )

    asked = await _unconfirmed_asked(campaign_id)
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                _UNCONFIRMED_CONTACTS_SQL,
                {
                    "cid": campaign_id,
                    "unconfirmed": f"{UNCONFIRMED_ENGINE_CALL_PREFIX}%",
                    "askable": askable,
                    "after": UNCONFIRMED_DIAL_PROBE_AFTER.total_seconds(),
                    "give_up": UNCONFIRMED_GIVE_UP_AFTER.total_seconds(),
                    "asked": asked,
                    "cap": UNCONFIRMED_RESOLVE_PER_VISIT,
                },
            )
        ).all()
    settled = 0
    silent: set[str] = set()
    held: set[str] = set()
    for contact_id, call_id, dialled_ref, overdue in rows:
        call = UUID(str(call_id))
        # Where the dial went out, which after a switch may be the engine being left (D-1097).
        # The query read only dials on an engine that can be asked, so this names one.
        engine = engine_for(str(dialled_ref)) if dialled_ref else get_engine()
        if engine is None or engine.name in silent or not isinstance(engine, FindsPlacedCalls):
            continue
        # Before it is asked about, and of a held engine too: its dials would otherwise keep the
        # visit from those on the other one.
        await _had_its_turn(campaign_id, call)
        with acting_on(engine.name):
            if engine.name in held or await hold_is_on():
                held.add(engine.name)
                continue
            try:
                handle = await _placed_call_handle(engine, tenant_id, call)
            except Exception as exc:
                # The engine could not say. One that does not answer is asked no more on this
                # visit; one that does is asked about the next.
                log.info(
                    "campaign_unconfirmed_dial_unresolved",
                    extra={"call_id": str(call), "error": type(exc).__name__},
                )
                if engine_unavailable(exc):
                    silent.add(engine.name)
                elif overdue and _never_will_say(exc):
                    async with tenant_session(tenant_id) as session:
                        await _settle_unconfirmed_dial(
                            session, contact_id, tenant_id=tenant_id, campaign_id=campaign_id
                        )
                    log.warning(
                        "campaign_dial_unconfirmed_given_up",
                        extra={"campaign_id": str(campaign_id), "call_id": str(call)},
                    )
                    settled += 1
                continue
        if handle is not None:
            await enqueue(
                INGEST_JOB,
                {"engine": engine.name, "execution_id": handle, "source": "reconciliation"},
                job_id=job_id_for(INGEST_JOB, engine.name, handle, "reconcile"),
            )
            record_reconciliation_repair(kind="unconfirmed_dial_found")
            settled += 1
            continue
        async with tenant_session(tenant_id) as session:
            closed = (
                await session.execute(
                    _CLOSE_LOST_CAMPAIGN_DIAL_SQL,
                    {"call": call, "local": unconfirmed_engine_call_id(call)},
                )
            ).first()
            if closed is not None:
                if not await cut_short.put_back(session, call):
                    await session.execute(_RETRY_LOST_DIAL_SQL, {"id": contact_id, "call": call})
                settled += 1
                log.warning(
                    "campaign_dial_lost_retried",
                    extra={"campaign_id": str(campaign_id), "call_id": str(call)},
                )
    return settled


#: How long after its claim a contact nobody dialled is given back: past the longest a tick
#: can run, so the tick that claimed it is gone.
_CLAIM_ABANDONED_AFTER: Final = timedelta(seconds=TICK_LEASE_TTL_S)

#: Contacts a tick claimed and then died before dialling (a deploy, the job timeout, an error
#: on the contact before them). The link to its call is committed before any phone can ring
#: (`_link_contact_to_call`), so a claim with no call made since it rang nobody.
#: The claim is undone: without this the ladder below spent one of the person's tries, or
#: their last, with a "we tried to reach you" message, on a call nobody made.
_GIVE_BACK_UNDIALLED_SQL = text(
    "UPDATE campaign_contacts cc SET status = 'pending', "
    "attempts = greatest(cc.attempts - 1, 0), next_attempt_at = now(), updated_at = now(), "
    "last_attempt_at = (SELECT c.created_at FROM calls c WHERE c.id = cc.last_call_id) "
    "WHERE cc.campaign_id = :cid AND cc.status = 'dialing' "
    "AND cc.last_attempt_at < now() - make_interval(secs => :abandoned) "
    "AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.id = cc.last_call_id "
    "  AND c.created_at >= cc.last_attempt_at)"
)

#: The same death one step later: the platform refused the call, and the tick was gone before
#: writing that on the contact. Nobody was rung either.
_REFUSED_UNSETTLED_SQL = text(
    "SELECT c.id, c.not_placed_reason FROM campaign_contacts cc "
    "JOIN calls c ON c.id = cc.last_call_id "
    "WHERE cc.campaign_id = :cid AND cc.status = 'dialing' "
    "AND cc.last_attempt_at < now() - make_interval(secs => :abandoned) "
    "AND c.created_at >= cc.last_attempt_at AND c.status = 'failed' "
    "AND c.not_placed_reason IN ('lines_full', 'refused', 'dial_lost')"
)
_UNSETTLED_RULES: Final = {
    "lines_full": LINES_BUSY_CODE,
    "refused": DIAL_REFUSED_RULE,
    "dial_lost": ENGINE_UNREACHABLE_CODE,
}


async def _give_back_undialled(session: AsyncSession, campaign_id: UUID) -> int:
    params = {"cid": campaign_id, "abandoned": _CLAIM_ABANDONED_AFTER.total_seconds()}
    given = rowcount_of(await session.execute(_GIVE_BACK_UNDIALLED_SQL, params))
    for call_id, reason in (await session.execute(_REFUSED_UNSETTLED_SQL, params)).all():
        settled = await settle_recalled_contact(
            session, call_id=UUID(str(call_id)), rule=_UNSETTLED_RULES[str(reason)]
        )
        given += settled is not None
    if given:
        log.warning(
            "campaign_contacts_undialled_given_back",
            extra={"campaign_id": str(campaign_id), "contacts": given},
        )
    return given


async def _exhaust_contact(
    session: Any,
    contact_id: UUID,
    *,
    tenant_id: UUID | None,
    campaign_id: UUID | None,
    still: str = _STILL_CLAIMED,
) -> bool:
    """Terminal `failed` + the once-per-contact escalation. One writer, four callers:
    the spent ladder, an unconfirmed dial, the reaper's unconfirmed backstop, and a waiting
    contact whose tries a lowered retry policy has already spent (`still` is then
    `_STILL_WAITING`).

    Returns whether the contact was still in `still`, i.e. whether it was exhausted here. A
    row an erasure settled first gets no escalation: that is a message to the person."""
    exhausted = (
        await session.execute(
            text(
                "UPDATE campaign_contacts SET status = 'failed', updated_at = now() "
                f"WHERE id = :id AND {still} RETURNING id"
            ),
            {"id": contact_id},
        )
    ).first()
    if exhausted is None:
        return False
    if tenant_id is None or campaign_id is None:
        log.info("campaign_contact_exhausted", extra={"escalation_queued": False})
        return True
    # Local import: a module-level one would drag the WhatsApp senders into the dispatch
    # tick's hot path.
    from apps.workers.caller_messages import enqueue_campaign_escalation

    queued = await enqueue_campaign_escalation(
        session, tenant_id=tenant_id, campaign_id=campaign_id, contact_id=contact_id
    )
    # Ids only, never the contact's number (hard rule 6).
    log.info(
        "campaign_contact_exhausted",
        extra={"campaign_id": str(campaign_id), "escalation_queued": queued},
    )
    return True


#: Waiting contacts who may not be tried again: their tries are already spent under the campaign's
#: retry policy as it stands now. It can be lowered on a started one (`controls.STARTED_EDITABLE`),
#: and only a failed try compares it. The claim skips these; this ends them, or the
#: campaign would hold them `pending` and never complete. Bounded per visit, because each
#: one queues its escalation inside the claiming transaction; the rest wait for the next.
SPENT_WAITING_PER_VISIT: Final = 100
_SPENT_WAITING_SQL = text(
    "SELECT id FROM campaign_contacts WHERE campaign_id = :cid AND status = 'pending' "
    # Or the days somebody who asked on a form may be tried in are over (`campaigns/forms`).
    "AND included AND (attempts >= :max_attempts OR (attempts > 0 AND call_before <= now())) "
    # Not while a call they asked for is still to come, which is not one of these tries.
    "AND NOT EXISTS (SELECT 1 FROM scheduled_callbacks s "
    f"  WHERE s.phone_e164 = campaign_contacts.phone_e164 AND {ASKED_WAITS_SQL}) "
    "ORDER BY id LIMIT :cap FOR UPDATE SKIP LOCKED"
)


async def _exhaust_spent_waiting(
    session: Any, campaign_id: UUID, *, tenant_id: UUID, max_attempts: int
) -> int:
    """End the waiting contacts a lowered retry policy has no tries left for, as a spent
    ladder ends them, so the claim (which skips them) does not ring them past the policy and
    the campaign can still complete. Returns how many."""
    spent = (
        (
            await session.execute(
                _SPENT_WAITING_SQL,
                {"cid": campaign_id, "max_attempts": max_attempts, "cap": SPENT_WAITING_PER_VISIT},
            )
        )
        .scalars()
        .all()
    )
    for contact_id in spent:
        await _exhaust_contact(
            session,
            UUID(str(contact_id)),
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            still=_STILL_WAITING,
        )
    return len(spent)


async def _reap_stuck_dialing(
    session: Any,
    campaign_id: UUID,
    *,
    tenant_id: UUID,
    max_attempts: int,
    retry_policy: dict[str, Any],
) -> int:
    """A dial whose call never produced a terminal event would pin a contact in
    `dialing` forever and the campaign would never complete. After `STUCK_DIALING_AFTER`
    — which OUTLIVES the longest call an agent may be configured for, see the constant —
    it goes back on the ladder, and exhausts like any other attempt when the ladder is
    spent.

    EXCEPT when the call it is pinned to is one the vendor never named. That is the
    signature of a dial whose response we lost (`dispatch_call` commits the intent row
    with an `engine_call_id` of its own and stamps the vendor's over it only on a clean
    return), and returning THAT contact to `pending` is exactly the second ring this
    whole path exists to prevent. On an engine that can look a dial up by our reference they
    are left for `_resolve_unconfirmed_dials`, which asks it; on one that cannot they are
    exhausted, with the escalation, and the unconfirmed `calls` row is the operator's
    reconciliation handle.

    FIRST, THE UNANSWERED DIALS. A dial nobody answered never reaches the post-call
    pipeline: no conversation ran, so no worker settled it and `resolve_campaign_contact`
    is never called. The carrier's hang-up moves the call row to `busy` / `no_answer` /
    `failed`, and without this pass the contact sat in `dialing` until
    `STUCK_DIALING_AFTER` (seventy minutes) before its next rung. `_settle_unanswered_dials`
    puts it on the ladder minutes after the hang-up instead.
    """
    # Before the ladder, which would read the contact's previous call as this try's.
    await _give_back_undialled(session, campaign_id)
    await _settle_unanswered_dials(
        session,
        campaign_id,
        tenant_id=tenant_id,
        max_attempts=max_attempts,
        retry_policy=retry_policy,
    )
    # A call the person answered whose pipeline has not reached its campaign step yet (an
    # earlier stage is still retrying): filed as `resolve_campaign_contact` would, rather than
    # put back on the ladder below and rung a second time.
    for (answered,) in (
        await session.execute(
            _ANSWERED_UNFILED_SQL,
            {"cid": campaign_id, "stuck": STUCK_DIALING_AFTER.total_seconds()},
        )
    ).all():
        await resolve_campaign_contact(
            session, tenant_id=tenant_id, call_id=UUID(str(answered)), call_status="completed"
        )
    # An engine that can be asked later leaves them `dialing` for `_resolve_unconfirmed_dials`
    # however long it stays silent: exhausting one would end a reachable person on the
    # vendor's outage. Only an engine that can never say has them exhausted here.
    stranded = (
        (
            await session.execute(
                text(
                    "SELECT cc.id FROM campaign_contacts cc "
                    "JOIN calls c ON c.id = cc.last_call_id "
                    "WHERE cc.campaign_id = :cid AND cc.status = 'dialing' "
                    "AND cc.last_attempt_at < now() - make_interval(secs => :stuck) "
                    "AND c.engine_call_id LIKE :unconfirmed "
                    "AND NOT COALESCE(c.engine_agent_ref, '') ~ ANY(CAST(:askable AS text[]))"
                ),
                {
                    "cid": campaign_id,
                    "stuck": STUCK_DIALING_AFTER.total_seconds(),
                    "unconfirmed": f"{UNCONFIRMED_ENGINE_CALL_PREFIX}%",
                    "askable": askable_handles(),
                },
            )
        )
        .scalars()
        .all()
    )
    for contact_id in stranded:
        await _exhaust_contact(
            session, UUID(str(contact_id)), tenant_id=tenant_id, campaign_id=campaign_id
        )
        log.warning(
            "campaign_dial_unconfirmed_reaped",
            extra={"campaign_id": str(campaign_id), "contact_id": str(contact_id)},
        )

    # The rest were dialled — the vendor named the call — and never produced a terminal
    # event. They go through `_record_failure`, the same ladder an unanswered call takes,
    # rather than straight back to `pending`: a stranded dial is an attempt that rang, it
    # spends a rung like one, and the last rung ends with the escalation.
    reaped = (
        await session.execute(
            text(
                "SELECT cc.id, cc.attempts FROM campaign_contacts cc "
                "WHERE cc.campaign_id = :cid AND cc.status = 'dialing' "
                "AND cc.last_attempt_at < now() - make_interval(secs => :stuck) "
                # Never a dial the vendor did not name: back on the ladder, that is the
                # second ring the pass above exists to prevent.
                "AND NOT EXISTS (SELECT 1 FROM calls c WHERE c.id = cc.last_call_id "
                "  AND c.engine_call_id LIKE :unconfirmed) "
                "FOR UPDATE OF cc SKIP LOCKED"
            ),
            {
                "cid": campaign_id,
                "stuck": STUCK_DIALING_AFTER.total_seconds(),
                "unconfirmed": f"{UNCONFIRMED_ENGINE_CALL_PREFIX}%",
            },
        )
    ).all()
    for contact_id, attempts in reaped:
        await _record_failure(
            session,
            UUID(str(contact_id)),
            int(attempts),
            max_attempts,
            retry_policy,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
        )
    return len(reaped) + len(stranded)


#: How long after the hang-up an unanswered dial waits before its contact is settled here:
#: long enough for a post-call pipeline that IS coming to claim the call first.
_ANSWERED_UNFILED_SQL = text(
    "SELECT c.id FROM campaign_contacts cc JOIN calls c ON c.id = cc.last_call_id "
    "WHERE cc.campaign_id = :cid AND cc.status = 'dialing' AND c.status = 'completed' "
    "AND cc.last_attempt_at < now() - make_interval(secs => :stuck)"
)

UNANSWERED_SETTLE_AFTER = timedelta(minutes=2)

#: The same wait for a call that ended `failed`. Longer, because `failed` is also the status
#: of a call whose hang-up cause we do not map — including one somebody answered — and
#: settling it on the ladder first would ring back a person who was spoken to.
FAILED_SETTLE_AFTER = timedelta(minutes=20)

#: Contacts dialling a call that reached nobody. A mailbox counts: the pipeline puts its contact
#: on the same ladder, and one whose pipeline failed would otherwise wait `STUCK_DIALING_AFTER`.
_UNANSWERED_DIALS_SQL = text(
    "SELECT cc.id, cc.attempts FROM campaign_contacts cc "
    "JOIN calls c ON c.id = cc.last_call_id "
    "WHERE cc.campaign_id = :cid AND cc.status = 'dialing' "
    "AND ("
    "  (c.status IN ('busy', 'no_answer', 'voicemail') "
    "   AND c.updated_at < now() - make_interval(secs => :unanswered)) "
    "  OR (c.status = 'failed' AND c.updated_at < now() - make_interval(secs => :failed))"
    ") "
    "FOR UPDATE OF cc SKIP LOCKED"
)


async def _settle_unanswered_dials(
    session: Any,
    campaign_id: UUID,
    *,
    tenant_id: UUID,
    max_attempts: int,
    retry_policy: dict[str, Any],
) -> int:
    """Put the contacts of unanswered, unclaimed dials on the retry ladder. Returns how many.

    The ladder rather than `_refuse_contact`'s refund: the phone rang and nobody answered,
    which is exactly the attempt the ladder counts.
    """
    rows = (
        await session.execute(
            _UNANSWERED_DIALS_SQL,
            {
                "cid": campaign_id,
                "unanswered": UNANSWERED_SETTLE_AFTER.total_seconds(),
                "failed": FAILED_SETTLE_AFTER.total_seconds(),
            },
        )
    ).all()
    for contact_id, attempts in rows:
        await _record_failure(
            session,
            UUID(str(contact_id)),
            int(attempts),
            max_attempts,
            retry_policy,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
        )
    if rows:
        log.info(
            "campaign_unanswered_dials_settled",
            extra={"campaign_id": str(campaign_id), "contacts": len(rows)},
        )
    return len(rows)


async def _record_failure(
    session: Any,
    contact_id: UUID,
    attempts: int,
    max_attempts: int,
    retry_policy: dict[str, Any],
    *,
    tenant_id: UUID | None = None,
    campaign_id: UUID | None = None,
) -> bool:
    """no-answer/busy/failed → the FLOWS §5 retry ladder with spaced delays, and on the
    last rung the ESCALATION (FLOWS §4.5, ROADMAP §3 bullet 1).

    Returns whether this call spent the ladder, so the caller can count exhaustions.

    **Exhaustion used to be the end of the story**: the contact went `failed` and nothing
    else happened — no message, no timeline entry, no operator signal. A lead the client
    paid to generate went cold in silence. The follow-up is queued through the OUTBOX in
    THIS transaction, so it shares the fate of the status that justifies it: a rolled-back
    exhaustion cannot leave a message queued to somebody we are still trying to phone.

    `enqueue_campaign_escalation` is what makes it once-per-contact. The status
    transition is not relied on for that: `failed` is terminal to every writer in this
    module, but the escalation is keyed on the contact so that a writer added later that
    re-opens one cannot send a second message about the same single enquiry.

    `tenant_id`/`campaign_id` are optional so the two call sites can pass what they have;
    without them the contact is still failed correctly and the escalation is skipped
    with a log line rather than guessed at.
    """
    if await _number_is_gone(session, contact_id):
        # No try is left to make, and no message either: nobody is there to read it.
        return await _exhaust_contact(session, contact_id, tenant_id=None, campaign_id=None)
    if await cut_short.spoken_since(session, contact_id):
        # They rang back, or were called back, before this try was filed: no further try, and no
        # message saying that we could not reach them.
        return False
    if attempts >= max_attempts or await _campaign_is_over(session, contact_id):
        return await _exhaust_contact(
            session, contact_id, tenant_id=tenant_id, campaign_id=campaign_id
        )
    backoffs = retry_policy.get("backoff_minutes") or DEFAULT_RETRY_POLICY["backoff_minutes"]
    minutes = int(backoffs[min(attempts - 1, len(backoffs) - 1)])
    if retry_spread_on(retry_policy):
        await _spread_retry(session, contact_id, minutes)
        return False
    # ONE CLOCK ON THIS COLUMN, and it is the database's. The rung used to be computed in
    # Python (`datetime.now(UTC) + timedelta(...)`) while the claim that reads it back
    # compares against `now()` — and `_refuse_contact` and `_reap_stuck_dialing`, the two
    # other writers of this column, both already used `now() + interval`. A worker host
    # whose clock trails the database's therefore made every rung EARLY by the skew, and
    # an early rung on a retry ladder is a second call to a person sooner than the policy
    # says. `make_interval(mins => :minutes)` is the parameterised form of the interval
    # literal the siblings use (PostgreSQL 9.4+); an interval cannot be built by
    # concatenating a bind parameter into a literal without inviting injection.
    await session.execute(
        text(
            "UPDATE campaign_contacts SET status = 'pending', "
            "next_attempt_at = now() + make_interval(mins => :minutes), "
            f"updated_at = now() WHERE id = :id AND {_STILL_CLAIMED}"
        ),
        {"minutes": minutes, "id": contact_id},
    )
    return False


async def _number_is_gone(session: Any, contact_id: UUID) -> bool:
    """Did the phone company say that no phone has this contact's number? Rung again, every try
    is a call to nobody: it holds a line the next person could have, and a caller that keeps
    ringing numbers nobody has looks like a spammer to the networks."""
    call_id = (
        await session.execute(
            text("SELECT last_call_id FROM campaign_contacts WHERE id = :id"), {"id": contact_id}
        )
    ).scalar()
    return call_id is not None and await met_no_such_number(session, UUID(str(call_id)))


async def _campaign_is_over(session: Any, contact_id: UUID) -> bool:
    """Has this contact's campaign finished? Only Call again dials for one that has, and nothing
    would ever claim its contact from the ladder."""
    return bool(
        (
            await session.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM campaign_contacts cc JOIN campaigns c "
                    "ON c.id = cc.campaign_id WHERE cc.id = :id AND c.status = 'completed')"
                ),
                {"id": contact_id},
            )
        ).scalar()
    )


async def _spread_retry(session: Any, contact_id: UUID, minutes: int) -> None:
    """The retry, moved to a different time of day than the try that failed
    (`call_timing.spread_retry_at`), within the platform's and the campaign's hours.

    The same one clock as the plain rung: the database's `now()` is read and the move is
    written as an interval from it, never as a Python-clock instant. The failed try's time
    is `last_attempt_at`, which the claim stamps before the dial."""
    row = (
        await session.execute(
            text(
                f"SELECT now(), cc.last_attempt_at, {effective_hours_sql('c')} "
                "FROM campaign_contacts cc JOIN campaigns c ON c.id = cc.campaign_id "
                "WHERE cc.id = :id"
            ),
            {"id": contact_id},
        )
    ).first()
    if row is None:
        return
    db_now, failed_at, calling_hours = row
    earliest = db_now + timedelta(minutes=minutes)
    retry_at = spread_retry_at(
        failed_at=failed_at or db_now,
        earliest=earliest,
        calling_hours=calling_hours if isinstance(calling_hours, dict) else None,
    )
    await session.execute(
        text(
            "UPDATE campaign_contacts SET status = 'pending', "
            "next_attempt_at = now() + make_interval(secs => :secs), "
            f"updated_at = now() WHERE id = :id AND {_STILL_CLAIMED}"
        ),
        {"secs": max((retry_at - db_now).total_seconds(), minutes * 60.0), "id": contact_id},
    )


__all__ = [
    "STUCK_DIALING_AFTER",
    "TICK_INTERVAL_S",
    "TICK_LEASE_KEY",
    "TICK_LEASE_TTL_S",
    "TICK_SECONDS",
    "TenantWork",
    "dispatch_campaign_tick",
    "emit_campaign_completed",
    "resolve_campaign_contact",
    "settle_recalled_contact",
]
