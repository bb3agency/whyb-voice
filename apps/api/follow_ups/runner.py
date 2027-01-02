"""How a Follow-up run moves (D-940): start, step, wait, advance, stop.

THE SHAPE. A run is a small state machine on `follow_up_runs`, moved only by
compare-and-swap (BACKEND-PATTERNS §5):

* `waiting` with `wake_at` set: due at that instant. `drive` claims it (`waiting -> running`),
  executes the current step and moves it on.
* `waiting` with `wake_at` NULL: waiting on something outside the run, which is always a call
  step: a booked call-back (`scheduled_callbacks.source_execution_id` = `follow-up:<run>:<step>:
  <attempt>`), a placed call (`waiting_call_id`), or a lead held for the client to release.
* `done` / `stopped`: over, with `end_reason`.

NO SECOND DIAL PATH. A call step books a call-back; the call-back tick dials it through
`check_dispatch` and `dispatch_call` like every other call-back, and refusals, busy lines and
calling-hours deferrals are that code's. The new-lead first call stays inline in
`ingest.service.ingest_lead` (speed to lead), which creates its run here.

RETRIES ARE BOOKED AHEAD, as the new-lead plan always booked them (`lead_policy.book_retry`):
when attempt n is dialled, attempt n+1 is booked `retry_minutes` later and stands down when
it falls due if they answered meanwhile. The call's outcome then only decides whether the run
waits for that booked retry or leaves the step.

IDEMPOTENT ON (run, step, attempt): every step's outcome is one `follow_up_run_events` row
under a unique index, written in the same transaction as the move, so a worker retry finds
it and does not act twice. The two steps with outside effects carry their own keys: the
WhatsApp send (`follow-up:<run>:<step>` idempotency key) and the team alert (one per call and
address); an action records `started` first and is never run a second time.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, date, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST
from whyb_shared.lead_fields import NAME_KEY

from apps.api.callbacks import on_call
from apps.api.callbacks.service import LIVE_STATUSES
from apps.api.callbacks.service import book as book_callback
from apps.api.compliance.service import NO_CONSENT_RECORD_RULE
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.crm.note_language import callers_words, in_callers_words
from apps.api.crm.outcomes import being_written_sql, normalise, said_no_sql, unserved_sql
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.engine.number_gone import met_no_such_number
from apps.api.follow_ups import definition as d
from apps.api.follow_ups import standing
from apps.api.follow_ups.models import DECIDING_STARTER, MISSED, MISSED_CALL_STARTER
from apps.api.ingest import lead_policy
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.tenancy.own_words import words_for

log = get_logger(__name__)

#: `scheduled_callbacks.source_execution_id` of a Follow-up's call: `follow-up:<run>:<step>:
#: <attempt>[:<rebook tag>]`. Namespaced so it never collides with an engine execution id.
CALLBACK_PREFIX: Final = "follow-up:"
#: The worker job that moves one run on (`apps/workers/follow_ups.drive_follow_up_run`).
DRIVE_JOB: Final = "drive_follow_up_run"
#: The worker job the post-call pipeline queues once per finished call.
CALL_ENDED_JOB: Final = "follow_up_call_ended"
#: How many steps one `drive` takes before handing back; every path is shorter than
#: `definition.MAX_STEPS`, so this only bounds a definition the validator missed.
MAX_STEPS_PER_DRIVE: Final = d.MAX_STEPS + 1
#: A run claimed (`running`) and silent this long is treated as a worker that died mid-step.
STALE_CLAIM: Final = timedelta(minutes=5)
#: A run waiting on a call that ended this long ago without its outcome reaching the run.
ORPHAN_AFTER: Final = timedelta(hours=1)
AGAIN_WINDOW: Final = timedelta(days=30)

#: Refusals that end a run as `do_not_call`: the person is on a list or said no.
DO_NOT_CALL_RULES: Final = frozenset(
    {"dnc", "no_consent", "consent_expired", NO_CONSENT_RECORD_RULE}
)

EndReason = str


def callback_key(run_id: UUID, step_id: str, attempt: int, tag: str | None = None) -> str:
    key = f"{CALLBACK_PREFIX}{run_id}:{step_id}:{attempt}"
    return f"{key}:{tag}" if tag else key


@dataclass(frozen=True, slots=True)
class CallbackRef:
    run_id: UUID
    step_id: str
    attempt: int


def parse_callback_key(key: str | None) -> CallbackRef | None:
    """The run, step and attempt a Follow-up call-back belongs to; None for any other."""
    if not key or not key.startswith(CALLBACK_PREFIX):
        return None
    parts = key.removeprefix(CALLBACK_PREFIX).split(":")
    if len(parts) < 3 or not parts[2].isdigit():
        return None
    try:
        run_id = UUID(parts[0])
    except ValueError:
        return None
    return CallbackRef(run_id, parts[1], int(parts[2]))


def end_reason_for_refusal(rule: str) -> EndReason:
    if rule == "consent_expired":
        # An enquiry allows calls for some days only; nobody said no (D-1418).
        return "permission_over"
    return "do_not_call" if rule in DO_NOT_CALL_RULES else f"refused:{rule}"[:64]


# --- reading -------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class LiveFollowUp:
    id: UUID
    version_id: UUID
    trigger: d.AnyTrigger
    steps: list[d.AnyStep]
    settings: d.Settings
    #: The ready-made key it was made from; read only by `live_follow_ups`.
    starter: str | None = None


@dataclass(frozen=True, slots=True)
class Run:
    id: UUID
    tenant_id: UUID
    follow_up_id: UUID
    version_id: UUID
    lead_id: UUID | None
    phone_e164: str
    status: str
    step_id: str
    attempt: int
    waiting_call_id: UUID | None
    last_call_id: UUID | None
    started_at: datetime


_RUN_COLUMNS: Final = (
    "r.id, r.tenant_id, r.follow_up_id, r.version_id, r.lead_id, r.phone_e164, r.status, "
    "r.step_id, r.attempt, r.waiting_call_id, r.last_call_id, r.started_at"
)


def _run(row: Any) -> Run:
    return Run(
        id=UUID(str(row[0])),
        tenant_id=UUID(str(row[1])),
        follow_up_id=UUID(str(row[2])),
        version_id=UUID(str(row[3])),
        lead_id=UUID(str(row[4])) if row[4] is not None else None,
        phone_e164=str(row[5]),
        status=str(row[6]),
        step_id=str(row[7]),
        attempt=int(row[8]),
        waiting_call_id=UUID(str(row[9])) if row[9] is not None else None,
        last_call_id=UUID(str(row[10])) if row[10] is not None else None,
        started_at=row[11],
    )


def _live(row: Any) -> LiveFollowUp:
    return LiveFollowUp(
        id=UUID(str(row[0])),
        version_id=UUID(str(row[1])),
        trigger=d.load_trigger(row[2]),
        steps=d.load_steps(row[3]),
        settings=d.load_settings(row[4]),
    )


_LIVE_SQL: Final = (
    "SELECT f.id, v.id, v.trigger, v.steps, v.settings, f.starter FROM follow_ups f "
    "JOIN follow_up_versions v ON v.id = f.live_version_id WHERE f.status = 'live' "
)


async def live_follow_ups(session: AsyncSession, kind: str) -> list[LiveFollowUp]:
    """The account's live Follow-ups whose published trigger is `kind`, oldest first."""
    rows = (
        await session.execute(
            text(_LIVE_SQL + "AND v.trigger->>'kind' = :kind ORDER BY f.created_at, f.id"),
            {"kind": kind},
        )
    ).all()
    return [replace(_live(r), starter=r[5]) for r in rows]


async def new_lead_follow_up(
    session: AsyncSession, *, source_id: UUID | None
) -> LiveFollowUp | None:
    """The live Follow-up a new lead from `source_id` starts. Publish refuses two that
    overlap (`service.publish`), so at most one matches. An account that has never had
    "Call new leads" is given it here, so no account's leads go uncalled for want of a row."""
    follow_ups = await live_follow_ups(session, "new_lead")
    if not follow_ups:
        from apps.api.db.session import session_tenant

        if await ensure_call_new_leads(session, tenant_id=await session_tenant(session)):
            follow_ups = await live_follow_ups(session, "new_lead")
    return matching_new_lead_follow_up(follow_ups, source_id)


def matching_new_lead_follow_up(
    follow_ups: list[LiveFollowUp], source_id: UUID | None
) -> LiveFollowUp | None:
    """Of the live new-lead Follow-ups, the one a new lead from `source_id` starts."""
    for follow_up in follow_ups:
        trigger = follow_up.trigger
        assert isinstance(trigger, d.NewLeadTrigger)
        if trigger.source_ids is None or (
            source_id is not None and source_id in trigger.source_ids
        ):
            return follow_up
    return None


def new_lead_steps(agent_id: UUID | None = None) -> list[dict[str, Any]]:
    """What "Call new leads" is for an account that chose nothing: call at once with the lead's own
    agent, and again as the console says when they do not pick up (D-1401)."""
    platform = get_settings()
    return [
        {
            "id": "s1",
            "kind": "call",
            "agent_id": None if agent_id is None else str(agent_id),
            "wait_minutes": 0,
            "wait_seconds": 0,
            "retries": platform.new_lead_retries,
            "retry_minutes": platform.new_lead_retry_minutes,
            "next": {"answered": None, "not_reached": None},
        }
    ]


async def ensure_call_new_leads(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Give the account its "Call new leads" Follow-up, live, if it has never had one.
    True when this call made it. An account that turned it off keeps it off."""
    import json

    from apps.api.follow_ups.starters import call_new_name

    follow_up_id = uuid7()
    made = (
        await session.execute(
            text(
                "INSERT INTO follow_ups (id, tenant_id, name, status, trigger, settings, starter) "
                "VALUES (:id, :tid, :name, 'draft', CAST(:trigger AS jsonb), "
                "CAST(:settings AS jsonb), 'call_new_leads') "
                "ON CONFLICT (tenant_id) WHERE starter = 'call_new_leads' DO NOTHING RETURNING id"
            ),
            {
                "id": follow_up_id,
                "tid": tenant_id,
                "name": call_new_name((await words_for(session, tenant_id)).people),
                "trigger": json.dumps(d.dump_trigger(d.NewLeadTrigger(kind="new_lead"))),
                "settings": json.dumps(d.dump_settings(d.Settings())),
            },
        )
    ).first()
    if made is None:
        return False
    version_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO follow_up_versions (id, tenant_id, follow_up_id, number, steps, trigger, "
            "settings) SELECT :vid, tenant_id, id, 1, CAST(:steps AS jsonb), trigger, settings "
            "FROM follow_ups WHERE id = :fid"
        ),
        {"vid": version_id, "fid": follow_up_id, "steps": json.dumps(new_lead_steps())},
    )
    await session.execute(
        text(
            "UPDATE follow_ups SET live_version_id = :vid, status = 'live', updated_at = now() "
            "WHERE id = :fid"
        ),
        {"vid": version_id, "fid": follow_up_id},
    )
    return True


async def version(session: AsyncSession, version_id: UUID) -> LiveFollowUp:
    row = (
        await session.execute(
            text(
                "SELECT follow_up_id, id, trigger, steps, settings FROM follow_up_versions "
                "WHERE id = :vid"
            ),
            {"vid": version_id},
        )
    ).one()
    return _live(row)


async def load_run(session: AsyncSession, run_id: UUID, *, lock: bool = False) -> Run | None:
    row = (
        await session.execute(
            text(
                f"SELECT {_RUN_COLUMNS} FROM follow_up_runs r WHERE r.id = :rid"
                + (" FOR UPDATE" if lock else "")
            ),
            {"rid": run_id},
        )
    ).first()
    return _run(row) if row is not None else None


@dataclass(frozen=True, slots=True)
class StartedBy:
    """What began a run: a new lead, or the call that ended; neither for one started by hand or
    by a date."""

    by_new_lead: bool = False
    call_id: UUID | None = None
    #: The detail and the day a `lead_date` Follow-up started for.
    date_of: tuple[str, date] | None = None


async def what_started(session: AsyncSession, run_id: UUID) -> StartedBy:
    row = (
        await session.execute(
            text(
                "SELECT r.trigger_ref, v.trigger->>'kind' FROM follow_up_runs r "
                "JOIN follow_up_versions v ON v.id = r.version_id WHERE r.id = :rid"
            ),
            {"rid": run_id},
        )
    ).first()
    if row is None:
        return StartedBy()
    ref, kind = str(row[0]), str(row[1])
    if kind == "new_lead":
        return StartedBy(by_new_lead=True)
    try:
        if kind == "lead_date":
            field, _, day = ref.partition(":")
            return StartedBy(date_of=(field, date.fromisoformat(day)))
        return StartedBy(call_id=UUID(ref.removeprefix("call:")) if ref[:5] == "call:" else None)
    except ValueError:
        return StartedBy()


# --- events --------------------------------------------------------------------------


async def record(
    session: AsyncSession,
    run: Run,
    *,
    step_id: str,
    kind: str,
    result: str,
    attempt: int = 0,
    call_id: UUID | None = None,
) -> bool:
    """One event. False when this (run, step, attempt, kind) was already recorded."""
    row = (
        await session.execute(
            text(
                "INSERT INTO follow_up_run_events (id, tenant_id, run_id, step_id, attempt, kind, "
                "result, call_id) VALUES (:id, :tid, :rid, :step, :attempt, :kind, :result, :cid) "
                "ON CONFLICT (run_id, step_id, attempt, kind) DO NOTHING RETURNING id"
            ),
            {
                "id": uuid7(),
                "tid": run.tenant_id,
                "rid": run.id,
                "step": step_id,
                "attempt": attempt,
                "kind": kind,
                "result": result[:64],
                "cid": call_id,
            },
        )
    ).first()
    return row is not None


async def _queue_drive(session: AsyncSession, run: Run, *, reason: str) -> None:
    """Ask a worker to move the run on, in the caller's transaction (the outbox)."""
    await enqueue_outbox_once(
        session,
        job=DRIVE_JOB,
        payload={"tenant_id": str(run.tenant_id), "run_id": str(run.id)},
        dedupe_key=f"follow-up-drive:{run.id}:{reason}",
    )


# --- starting ------------------------------------------------------------------------

StartOutcome = Literal["started", "already_in", "not_again", "not_matched", "not_live"]


@dataclass(frozen=True, slots=True)
class Started:
    outcome: StartOutcome
    run: Run | None = None
    #: The run was handed to a worker: always unless `queue=False` asked to take the first
    #: step inline AND the run's turn is now.
    queued: bool = True


async def matches_only_if(
    session: AsyncSession, only_if: d.OnlyIf | None, lead_id: UUID | None, source_id: UUID | None
) -> bool:
    if only_if is None:
        return True
    if only_if.source_ids is not None and (
        source_id is None or source_id not in only_if.source_ids
    ):
        return False
    if only_if.lead_status is None and only_if.field is None:
        return True
    if lead_id is None:
        return False
    row = (
        await session.execute(
            text(
                "SELECT status, data, data_said FROM leads WHERE id = :lid AND deleted_at IS NULL"
            ),
            {"lid": lead_id},
        )
    ).first()
    if row is None:
        return False
    if only_if.lead_status is not None and str(row[0]) not in only_if.lead_status:
        return False
    if only_if.field is not None:
        # What the lead shows, or the caller's own words behind it (`crm/note_language`): a
        # condition typed in the call's language still holds.
        held = [d.get(only_if.field.key) for d in (row[1], row[2]) if isinstance(d, dict)]
        wanted = only_if.field.equals.strip().lower()
        if not any(value is not None and str(value).strip().lower() == wanted for value in held):
            return False
    return True


async def again_refused(
    session: AsyncSession, follow_up_id: UUID, lead_id: UUID | None, again: str
) -> bool:
    if lead_id is None or again == "after_last":
        return False
    since = "" if again == "never" else "AND (ended_at IS NULL OR ended_at > :since)"
    found = (
        await session.execute(
            text(
                "SELECT EXISTS (SELECT 1 FROM follow_up_runs WHERE follow_up_id = :fid "
                f"AND lead_id = :lid {since})"
            ),
            {"fid": follow_up_id, "lid": lead_id, "since": datetime.now(UTC) - AGAIN_WINDOW},
        )
    ).scalar()
    return bool(found)


async def _turn(
    session: AsyncSession, follow_up_id: UUID, cap: int | None, now: datetime
) -> datetime:
    """When a new run may take its first step under `starts_per_hour`.

    A run's `started_at` is its turn, so runs still waiting for theirs count against the
    hour they will start in: the cap-th latest turn plus an hour is the next free slot.
    Counting only `now` would give every lead past the cap the same slot an hour out."""
    if cap is None:
        return now
    starts = (
        (
            await session.execute(
                text(
                    "SELECT started_at FROM follow_up_runs WHERE follow_up_id = :fid "
                    "AND started_at > :since ORDER BY started_at DESC LIMIT :cap"
                ),
                {"fid": follow_up_id, "since": now - timedelta(hours=1), "cap": cap},
            )
        )
        .scalars()
        .all()
    )
    if len(starts) < cap:
        return now
    earliest: datetime = min(starts)
    return max(now, earliest + timedelta(hours=1))


async def start_run(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    follow_up: LiveFollowUp,
    lead_id: UUID | None,
    phone_e164: str,
    trigger_ref: str,
    source_id: UUID | None = None,
    started_call_id: UUID | None = None,
    queue: bool = True,
    now: datetime | None = None,
) -> Started:
    """Put a lead into a Follow-up's live version, at its first step.

    `queue=False` is the inline new-lead path, which takes the first call itself; every
    other start is due now (or at its turn under `starts_per_hour`) and queued for a worker.
    A capped run whose turn is later is queued even under `queue=False` (`Started.queued`),
    so the inline call never jumps the cap.
    """
    moment = now or datetime.now(UTC)
    first = d.first_step(follow_up.steps)
    if first is None or not await matches_only_if(
        session, follow_up.trigger.only_if, lead_id, source_id
    ):
        return Started("not_matched")
    if await again_refused(session, follow_up.id, lead_id, follow_up.settings.again):
        return Started("not_again")
    # The lead first: an erasure holds it to its end, and one that finished meanwhile left nobody
    # to follow up. A run written past it would keep the number the certificate says is gone.
    if (
        lead_id is not None
        and await session.scalar(
            text("SELECT 1 FROM leads WHERE id = :lid AND deleted_at IS NULL FOR SHARE"),
            {"lid": lead_id},
        )
        is None
    ):
        return Started("not_matched")
    # The status is re-read under FOR SHARE, which waits on `turn_off`/`pause`'s row lock.
    # Every caller read "live" earlier and unlocked, so a start racing a turn-off would
    # otherwise insert a run after `stop_runs` swept, left waiting under an off Follow-up
    # until `end_overdue`, and carried on if the owner turned it back on.
    # Under an hourly cap the lock also excludes other starts: two counting the same hour at
    # once would both take its last turn.
    lock = "FOR SHARE" if follow_up.settings.starts_per_hour is None else "FOR NO KEY UPDATE"
    still_live = (
        await session.execute(
            text(f"SELECT status = 'live' FROM follow_ups WHERE id = :fid {lock}"),
            {"fid": follow_up.id},
        )
    ).scalar()
    if not still_live:
        return Started("not_live")
    wake_at = await _turn(session, follow_up.id, follow_up.settings.starts_per_hour, moment)
    queue = queue or wake_at > moment
    row = (
        await session.execute(
            text(
                "INSERT INTO follow_up_runs (id, tenant_id, follow_up_id, version_id, lead_id, "
                "phone_e164, status, step_id, wake_at, last_call_id, attempt, trigger_ref, "
                "started_at) VALUES (:id, :tid, :fid, :vid, :lid, :phone, 'waiting', :step, "
                ":wake, :call, 0, :ref, :now) ON CONFLICT DO NOTHING "
                f"RETURNING {_RUN_COLUMNS.replace('r.', '')}"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "fid": follow_up.id,
                "vid": follow_up.version_id,
                "lid": lead_id,
                "phone": phone_e164,
                "step": first.id,
                "wake": None if not queue else wake_at,
                "call": started_call_id,
                "ref": trigger_ref[:200],
                "now": wake_at,
            },
        )
    ).first()
    if row is None:
        return Started("already_in")
    run = _run(row)
    await record(session, run, step_id=first.id, kind="start", result=trigger_ref.split(":")[0])
    if queue:
        await _queue_drive(session, run, reason="start")
    return Started("started", run, queued=queue)


# --- moving --------------------------------------------------------------------------


async def _finish(
    session: AsyncSession, run: Run, *, status: str, reason: str, goal: bool = False
) -> None:
    await session.execute(
        text(
            "UPDATE follow_up_runs SET status = :status, end_reason = :reason, ended_at = now(), "
            "wake_at = NULL, waiting_call_id = NULL, goal_reached = goal_reached OR :goal, "
            "updated_at = now() WHERE id = :rid AND status IN ('running', 'waiting')"
        ),
        {"rid": run.id, "status": status, "reason": reason[:64], "goal": goal},
    )


async def advance(
    session: AsyncSession,
    run: Run,
    steps: list[d.AnyStep],
    *,
    exit_name: str,
    goal: bool = False,
    call_id: UUID | None = None,
) -> str | None:
    """Leave the current step by `exit_name`. Returns the next step id, None when it ended.

    The next step is due at once; the caller drives it or a worker does.
    """
    step = d.step_by_id(steps, run.step_id)
    target = d.exits_of(step).get(exit_name) if step is not None else None
    if target is None:
        reason = "goal" if goal else "finished"
        await _finish(session, run, status="done", reason=reason, goal=goal)
        return None
    await session.execute(
        text(
            "UPDATE follow_up_runs SET status = 'waiting', step_id = :step, attempt = 0, "
            "wake_at = now(), waiting_call_id = NULL, "
            "last_call_id = coalesce(:call, last_call_id), goal_reached = goal_reached OR :goal, "
            "updated_at = now() WHERE id = :rid AND status IN ('running', 'waiting')"
        ),
        {"rid": run.id, "step": target, "call": call_id, "goal": goal},
    )
    return target


async def wait_on_call(
    session: AsyncSession, run_id: UUID, *, call_id: UUID | None, attempt: int | None = None
) -> None:
    """The run's call was placed (or may have been): it now waits for that call to end."""
    await session.execute(
        text(
            "UPDATE follow_up_runs SET waiting_call_id = :call, last_call_id = coalesce(:call, "
            "last_call_id), attempt = coalesce(:attempt, attempt), wake_at = NULL, "
            "updated_at = now() WHERE id = :rid AND status = 'waiting'"
        ),
        {"rid": run_id, "call": call_id, "attempt": attempt},
    )


def link_run_to_call(
    run_id: UUID, attempt: int, then: Callable[[AsyncSession, UUID], Awaitable[None]] | None = None
) -> Callable[[AsyncSession, UUID], Awaitable[None]]:
    """A `dispatch_call(on_reserved=...)` hook: the run waits on the call as soon as its row
    exists, in the transaction that inserts it, so an outcome can never arrive first."""

    async def link(session: AsyncSession, call_id: UUID) -> None:
        if then is not None:
            await then(session, call_id)
        await wait_on_call(session, run_id, call_id=call_id, attempt=attempt)

    return link


async def held_run(session: AsyncSession, *, lead_id: UUID) -> Run | None:
    """The run waiting, at its first call, for the client to release this held lead."""
    row = (
        await session.execute(
            text(
                f"SELECT {_RUN_COLUMNS} FROM follow_up_runs r WHERE r.lead_id = :lid "
                "AND r.status = 'waiting' AND r.wake_at IS NULL AND r.waiting_call_id IS NULL "
                "AND EXISTS (SELECT 1 FROM follow_up_run_events e WHERE e.run_id = r.id "
                "AND e.step_id = r.step_id AND e.kind = 'held') "
                "ORDER BY r.started_at DESC LIMIT 1"
            ),
            {"lid": lead_id},
        )
    ).first()
    return _run(row) if row is not None else None


async def end_run(session: AsyncSession, run_id: UUID, *, reason: str) -> bool:
    """End one live run as `stopped`. True when it was live."""
    run = await load_run(session, run_id)
    if run is None or run.status not in ("running", "waiting"):
        return False
    await record(session, run, step_id=run.step_id, kind="stop", result=reason, attempt=run.attempt)
    await _finish(session, run, status="stopped", reason=reason)
    await cancel_callbacks(session, [run.id], reason=STOPPED_SENTENCE)
    return True


#: What a client reads on a call-back a Follow-up no longer needs.
STOPPED_SENTENCE: Final = "This follow-up stopped, so the call was not needed."
MOVED_ON_SENTENCE: Final = "This follow-up moved on, so this call was not needed."
PAUSED_SENTENCE: Final = "This follow-up was paused, so the call was not placed."


async def cancel_callbacks(
    session: AsyncSession, run_ids: Sequence[UUID], *, reason: str, step_id: str | None = None
) -> int:
    """Call off every booked (not yet dialling) call-back of these runs."""
    if not run_ids:
        return 0
    step_clause = "AND split_part(source_execution_id, ':', 3) = :step " if step_id else ""
    result = await session.execute(
        text(
            "UPDATE scheduled_callbacks SET status = 'cancelled', settled_at = now(), "
            "last_refusal_reason = :reason, next_attempt_at = NULL, updated_at = now() "
            "WHERE status = 'scheduled' AND left(source_execution_id, 10) = 'follow-up:' "
            "AND split_part(source_execution_id, ':', 2) = ANY(:runs) "
            + step_clause
            + "RETURNING id"
        ),
        {"reason": reason, "runs": [str(r) for r in run_ids], "step": step_id},
    )
    cancelled = result.scalars().all()
    await on_call.restate(session, cancelled)
    return len(cancelled)


async def stop_runs(
    session: AsyncSession, *, where: str, params: dict[str, Any], reason: str
) -> int:
    """Stop every live run matching `where` (a clause over `r`), with one reason."""
    rows = (
        await session.execute(
            text(
                f"SELECT {_RUN_COLUMNS} FROM follow_up_runs r JOIN follow_up_versions v "
                f"ON v.id = r.version_id WHERE r.status IN ('running', 'waiting') AND {where} "
                "ORDER BY r.id FOR UPDATE OF r"
            ),
            params,
        )
    ).all()
    runs = [_run(r) for r in rows]
    for run in runs:
        await record(
            session, run, step_id=run.step_id, kind="stop", result=reason, attempt=run.attempt
        )
        await _finish(session, run, status="stopped", reason=reason)
    await cancel_callbacks(session, [r.id for r in runs], reason=STOPPED_SENTENCE)
    if runs:
        log.info("follow_up_runs_stopped", extra={"reason": reason, "count": len(runs)})
    return len(runs)


async def hold_for_phones(session: AsyncSession, *, phones: Sequence[str]) -> None:
    """Take these people's live runs before their call-backs, as a run that stops or moves on
    does (`cancel_callbacks`): in the other order the two waited for each other, and it could be
    the opt-out that was thrown away."""
    await session.execute(
        text(
            "SELECT 1 FROM follow_up_runs WHERE phone_e164 = ANY(:phones) "
            "AND status IN ('running', 'waiting') ORDER BY id FOR UPDATE"
        ),
        {"phones": list(phones)},
    )


async def stop_for_phones(session: AsyncSession, *, phones: Sequence[str], reason: str) -> int:
    """The do-not-call list grew or a person opted out: their runs end now."""
    if not phones:
        return 0
    return await stop_runs(
        session, where="r.phone_e164 = ANY(:phones)", params={"phones": list(phones)}, reason=reason
    )


async def stop_everywhere(
    session: AsyncSession, *, phone_e164: str, reason: str, but_of_call: UUID | None = None
) -> int:
    """Something ended it for this person, whichever Follow-up heard it: every run of theirs ends
    (D-1418). One that placed or waits on the call `but_of_call` goes on to its own answer to that
    call, and ends before it would wait, call or write again (`_ended_for_them`)."""
    return await stop_runs(
        session,
        where=(
            "r.phone_e164 = :phone AND (CAST(:call AS uuid) IS NULL "
            "OR (r.waiting_call_id IS DISTINCT FROM CAST(:call AS uuid) "
            "AND r.last_call_id IS DISTINCT FROM CAST(:call AS uuid)))"
        ),
        params={"phone": phone_e164, "call": but_of_call},
        reason=reason,
    )


async def stop_for_call(session: AsyncSession, *, call_id: UUID) -> int:
    """End the Follow-ups this finished call is over for, but for the one that heard it."""
    reason = await standing.ended_by_call(session, call_id)
    if reason is None:
        return 0
    phone = await session.scalar(
        text(
            "SELECT coalesce((SELECT l.phone_e164 FROM leads l WHERE l.id = c.lead_id), "
            "CASE WHEN c.caller_id_hidden THEN NULL WHEN c.direction = 'outbound' "
            "THEN c.to_e164 ELSE c.from_e164 END) FROM calls c WHERE c.id = :cid"
        ),
        {"cid": call_id},
    )
    if phone is None:
        return 0
    return await stop_everywhere(session, phone_e164=str(phone), reason=reason, but_of_call=call_id)


async def stop_for_reply(
    session: AsyncSession, *, phone_e164: str, at: datetime, reason: str = "replied"
) -> int:
    """A lead wrote on WhatsApp at `at`: runs of Follow-ups that stop on a reply end. Not one that
    began after it: Meta may hand a message over days late. Meta's times are whole seconds."""
    return await stop_runs(
        session,
        where=(
            "r.phone_e164 = :phone AND r.created_at < CAST(:at AS timestamptz) + interval '1 "
            "second' AND coalesce((v.settings->>'stop_on_reply')::boolean, true)"
        ),
        params={"phone": phone_e164, "at": at},
        reason=reason,
    )


async def stop_for_won_lost(
    session: AsyncSession, *, lead_id: UUID, status: str, except_run: UUID | None = None
) -> int:
    """A lead was marked won or lost: runs of Follow-ups that stop on it end, except the run
    that set it, which goes on to its next step."""
    if status not in ("won", "lost"):
        return 0
    return await stop_runs(
        session,
        where=(
            "r.lead_id = :lid AND r.id IS DISTINCT FROM :except "
            "AND coalesce((v.settings->>'stop_on_won_lost')::boolean, true)"
        ),
        params={"lid": lead_id, "except": except_run},
        reason=f"lead_{status}",
    )


# --- calls ---------------------------------------------------------------------------


async def hours_plan(session: AsyncSession) -> lead_policy.LeadCallPlan:
    """The account's calling hours, days and holidays (Sources and hours), which every Follow-up
    call keeps to; the agent, wait and retries are the step's."""
    return await lead_policy.load_plan(session)


def call_plan(
    hours: lead_policy.LeadCallPlan, step: d.CallStep, agent_id: UUID | None
) -> lead_policy.LeadCallPlan:
    return replace(
        hours,
        calling_agent_id=agent_id,
        wait_seconds=step.wait_s,
        retry_attempts=step.retries,
        retry_interval_minutes=step.retry_minutes,
    )


async def book_retry(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    run_id: UUID,
    step: d.CallStep,
    lead_id: UUID | None,
    agent_id: UUID,
    phone_e164: str,
    attempt: int,
) -> datetime | None:
    """After attempt `attempt` of a call step was placed, book the next try (the plan's
    `book_retry`, keyed to the run)."""
    if await _new_leads_once(session, run_id):
        return None
    hours = await hours_plan(session)
    return await lead_policy.book_retry(
        session,
        tenant_id=tenant_id,
        plan=call_plan(hours, step, agent_id),
        lead_id=lead_id,
        agent_id=agent_id,
        phone_e164=phone_e164,
        attempt=attempt,
        root="",
        key=lambda n: callback_key(run_id, step.id, n),
    )


async def _new_leads_once(session: AsyncSession, run_id: UUID) -> bool:
    """Is this the run of a new lead while calling them again is off for every client (the
    console's `client_new_lead_retry_on`, D-1403)? Then nobody who did not pick up is rung again:
    no next try of the step, not even one booked already, and no later call step. The client's own
    number of tries stays in its Follow-up."""
    if get_settings().client_new_lead_retry_on:
        return False
    return (await what_started(session, run_id)).by_new_lead


async def _nobody_picked_up(session: AsyncSession, run_id: UUID) -> bool:
    """Did a call of this run go unanswered, and none reach them?"""
    return bool(
        await session.scalar(
            text(
                "SELECT bool_and(result <> 'answered') FROM follow_up_run_events "
                "WHERE run_id = :rid AND kind = 'call' "
                "AND result IN ('answered', 'no_answer', :ours)"
            ),
            {"rid": run_id, "ours": OUR_FAULT},
        )
    )


async def _call_no_more(session: AsyncSession, ref: CallbackRef) -> None:
    """A next try that is not to be made: they were not reached, so the run goes on by that way
    out. One whose last call has not been read yet leaves the step when it is (`on_call_ended`)."""
    run = await load_run(session, ref.run_id, lock=True)
    if run is None or run.status != "waiting" or run.waiting_call_id is not None:
        return
    if run.step_id != ref.step_id:
        return
    await advance(
        session, run, (await version(session, run.version_id)).steps, exit_name="not_reached"
    )
    await _queue_drive(session, run, reason=f"{run.step_id}:not_reached")


async def new_lead_call_plan(session: AsyncSession) -> lead_policy.LeadCallPlan:
    """The account's hours with the live new-lead Follow-up's first call step: what a
    new-lead call-back booked before D-940 (`lead-retry:`) retries under now."""
    hours = await hours_plan(session)
    if not get_settings().client_new_lead_retry_on:
        return replace(hours, retry_attempts=0)
    follow_up = await new_lead_follow_up(session, source_id=None)
    first = d.first_step(follow_up.steps) if follow_up is not None else None
    if not isinstance(first, d.CallStep):
        return hours
    return call_plan(hours, first, first.agent_id)


async def book_next_try(
    session: AsyncSession,
    ref: CallbackRef,
    *,
    agent_id: UUID,
    lead_id: UUID | None,
    phone_e164: str,
) -> datetime | None:
    """A Follow-up call-back was dialled: book the step's next try, as `book_retry` does
    for the inline first call."""
    run = await load_run(session, ref.run_id)
    if run is None:
        return None
    step = d.step_by_id((await version(session, run.version_id)).steps, ref.step_id)
    if not isinstance(step, d.CallStep):
        return None
    now = datetime.now(UTC)
    due = lead_policy.align(await hours_plan(session), now + timedelta(minutes=step.retry_minutes))
    if due is not None and await _past_its_day(session, run, wanted=now, due=due):
        return None
    return await book_retry(
        session,
        tenant_id=run.tenant_id,
        run_id=run.id,
        step=step,
        lead_id=lead_id,
        agent_id=agent_id,
        phone_e164=phone_e164,
        attempt=ref.attempt,
    )


async def _calling_agent(session: AsyncSession, step: d.CallStep, run: Run) -> UUID | None:
    """The step's agent if a call of it has something to ring through (its own engine agent,
    a live line in its voice while it is ready, or the campaign of its that produced the lead,
    held again for the call if it has ended, D-1019), else the lead's own agent if that one
    has. Which assignment the call takes is decided when the call-back tick places it.

    An agent that only answers calls is passed over: the gate refuses each of its calls, and the
    one booked for it is given up hours later. On a line's own switch, where we chose the agent and
    the owner did not, another that can call takes over from one that no longer does."""
    from apps.api.agents.dial_through import holder_resolves_sql, lead_campaign_resolves_sql

    candidates: list[UUID] = [step.agent_id] if step.agent_id is not None else []
    if run.lead_id is not None:
        lead_agent = (
            await session.execute(
                text("SELECT agent_id FROM leads WHERE id = :lid"), {"lid": run.lead_id}
            )
        ).scalar()
        if lead_agent is not None:
            candidates.append(UUID(str(lead_agent)))
    for candidate in dict.fromkeys(candidates):
        callable_now = (
            await session.execute(
                text(
                    "SELECT 1 FROM agents WHERE id = :aid AND deleted_at IS NULL "
                    "AND archived_at IS NULL AND direction <> 'inbound' "
                    f"AND ({holder_resolves_sql('agents')} "
                    f"OR {lead_campaign_resolves_sql('agents')})"
                ),
                {"aid": candidate, "lid": run.lead_id},
            )
        ).scalar()
        if callable_now:
            return candidate
    a_lines_switch = await session.scalar(
        text(
            "SELECT starter = :missed AND trigger->>'inbound_line_ids' IS NOT NULL "
            "FROM follow_ups WHERE id = :fid"
        ),
        {"missed": MISSED_CALL_STARTER, "fid": run.follow_up_id},
    )
    if a_lines_switch and step.agent_id is not None:
        from apps.api.follow_ups.starters import line_calling_agent

        return await line_calling_agent(session, step.agent_id)
    return None


async def call_answered_elsewhere(session: AsyncSession, ref: CallbackRef) -> None:
    """A booked retry stood down because the lead answered (or rang in) meanwhile: the
    call step is answered."""
    run = await load_run(session, ref.run_id, lock=True)
    if run is None or run.status != "waiting" or run.step_id != ref.step_id:
        return
    follow = await version(session, run.version_id)
    if await record(
        session, run, step_id=run.step_id, kind="call", result="answered", attempt=ref.attempt
    ):
        await advance(session, run, follow.steps, exit_name="answered")
        await _queue_drive(session, run, reason=f"{run.step_id}:answered")


#: `being_written`: they were just on a call with the business, and whether they talked on it is
#: known within minutes.
CallbackVerdict = Literal["dial", "stale", "with_colleague", "being_written"]


async def callback_still_wanted(session: AsyncSession, ref: CallbackRef) -> CallbackVerdict:
    """Is the run still at this call step, in a live Follow-up? Asked when the call-back
    falls due, before the gate."""
    row = (
        await session.execute(
            text(
                "SELECT r.status, r.step_id, f.status, r.phone_e164 FROM follow_up_runs r "
                "JOIN follow_ups f ON f.id = r.follow_up_id WHERE r.id = :rid"
            ),
            {"rid": ref.run_id},
        )
    ).first()
    if row is None or row[0] != "waiting" or row[1] != ref.step_id or row[2] != "live":
        return "stale"
    # Until the dial is over, so a message of another Follow-up of theirs waits for it.
    await standing.hold_person(session, str(row[3]))
    if await _new_leads_once(session, ref.run_id) and (
        ref.attempt > 0 or await _nobody_picked_up(session, ref.run_id)
    ):
        await _call_no_more(session, ref)
        return "stale"
    ended = await _ended_for_them(session, ref.run_id)
    if ended is not None:
        return "with_colleague" if ended == "with_colleague" else "stale"
    if ref.attempt > 0:
        return "dial"
    talked = (
        await _spoken_since_missed(session, ref.run_id),
        await _spoken_since_they_enquired(session, ref.run_id),
    )
    if True in talked:
        await call_answered_elsewhere(session, ref)
        return "stale"
    return "being_written" if False in talked else "dial"


async def _ended_for_them(session: AsyncSession, run_id: UUID) -> str | None:
    """End this run where something has ended it for its person since it began, and say what.
    Read without a lock: the dial that may follow links the run to its call in a transaction of
    its own, and would wait for this one."""
    run = await load_run(session, run_id)
    if run is None:
        return "gone"
    trigger = (await version(session, run.version_id)).trigger
    reason = await standing.why_leave_alone(session, run.id, for_a_result=_for_a_result(trigger))
    if reason is not None:
        await end_run(session, run.id, reason=reason)
    return reason


def _for_a_result(trigger: d.AnyTrigger) -> bool:
    return isinstance(trigger, d.CallEndedTrigger) and trigger.outcomes is not None


async def _they_came(session: AsyncSession, run: Run, trigger: d.AnyTrigger) -> bool:
    """Is this the first contact with somebody who has just turned to the business, by an enquiry or
    by a call it missed?"""
    came = isinstance(trigger, d.NewLeadTrigger) or (
        isinstance(trigger, d.CallEndedTrigger) and trigger.outcomes == [MISSED]
    )
    return came and not await session.scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM follow_up_run_events WHERE run_id = :rid "
            "AND ((kind = 'call' AND result = 'answered') OR (kind = 'whatsapp' "
            "AND result = 'sent')))"
        ),
        {"rid": run.id},
    )


async def callback_held_until(
    session: AsyncSession, ref: CallbackRef, *, now: datetime | None = None
) -> standing.Hold | None:
    """What comes before a call of a Follow-up that has fallen due, or None when it is dialled.
    It goes again inside the account's own hours, which the dial gate does not know."""
    run = await load_run(session, ref.run_id)
    if run is None:
        return None
    trigger = (await version(session, run.version_id)).trigger
    hold = await standing.hold_until(
        session,
        run_id=run.id,
        phone_e164=run.phone_e164,
        now=now or datetime.now(UTC),
        they_came=await _they_came(session, run, trigger),
    )
    opens = None if hold is None else await when_open_again(session, ref, opens=hold.until)
    return hold if hold is None or opens is None else replace(hold, until=opens)


async def _comes_first(
    session: AsyncSession, run: Run, step: d.CallStep | d.WhatsAppStep, now: datetime
) -> StepResult | None:
    """What a call or message of this run waits for, or None when it may go now."""
    # The message that follows the run's own call is about that talk; any other contact counts.
    after_call = run.last_call_id if isinstance(step, d.WhatsAppStep) else None
    hold = await standing.hold_until(
        session,
        run_id=run.id,
        phone_e164=run.phone_e164,
        now=now,
        # A call is only booked here: quiet time is asked about when it falls due to be dialled.
        they_came=isinstance(step, d.CallStep),
        after_call=after_call,
    )
    if hold is None:
        return None
    await record(
        session, run, step_id=step.id, kind="held_back", result=hold.why, attempt=run.attempt
    )
    return StepResult.wait_until(hold.until)


async def when_open_again(
    session: AsyncSession, ref: CallbackRef, *, opens: datetime
) -> datetime | None:
    """When a call of this run the evening ran out on is made instead: the account's next opening
    from `opens` on, as a new person's call refused at night is booked for. Nobody asked for it at
    a time, so it is late and not missed. None when that is past the day it was for."""
    run = await load_run(session, ref.run_id)
    due = lead_policy.align(await hours_plan(session), opens)
    if run is None or due is None:
        return None
    late = await _past_its_day(session, run, wanted=datetime.now(UTC), due=due)
    return None if late else due


async def call_again_from_the_step(session: AsyncSession, ref: CallbackRef) -> None:
    """Take this call step again now: the agent its call was booked with was deleted meanwhile, and
    the step chooses who calls, or tells the owner that nobody can (`_book_call_step`)."""
    await session.execute(
        text(
            "UPDATE follow_up_runs SET wake_at = now(), attempt = :attempt, updated_at = now() "
            "WHERE id = :rid AND status = 'waiting' AND step_id = :step"
        ),
        {"rid": ref.run_id, "step": ref.step_id, "attempt": ref.attempt},
    )


async def hold_for_callback(session: AsyncSession, callback_id: UUID) -> CallbackRef | None:
    """The Follow-up call a waiting call-back is, its run locked; None for any other. Before the
    call-back is locked, as everything that takes both does (`hold_for_phones`)."""
    ref = parse_callback_key(
        await session.scalar(
            text("SELECT source_execution_id FROM scheduled_callbacks WHERE id = :id"),
            {"id": callback_id},
        )
    )
    if ref is not None:
        await load_run(session, ref.run_id, lock=True)
    return ref


async def call_called_off(session: AsyncSession, ref: CallbackRef) -> None:
    """The client cancelled this call on the Call-backs screen. A person never rung for it is not
    to be contacted, so their run stops with it: left alone it would go on as "not reached" an
    hour later, and tell them we had tried to call. One whose earlier try rang goes on, for that
    is what happened to them."""
    if ref.attempt == 0:
        await end_run(session, ref.run_id, reason="stopped_by_client")


async def last_tried_at(session: AsyncSession, ref: CallbackRef) -> datetime | None:
    """When the run's last call was placed. The next try may have been booked long after it, once a
    pause was lifted, and the person may have talked with us in between."""
    at = await session.scalar(
        text(
            "SELECT k.created_at FROM follow_up_runs r JOIN calls k ON k.id = r.last_call_id "
            "WHERE r.id = :rid"
        ),
        {"rid": ref.run_id},
    )
    return at if isinstance(at, datetime) else None


#: The call `k` was a conversation with the person of the run `r`: what counts as talking on the
#: line's "still owed a call" list (`inbound/today`). One just over may prove to be none
#: (`_TALKED`).
_TALKED_WITH_THEM: Final = (
    "(k.lead_id = r.lead_id OR k.from_e164 = r.phone_e164 OR k.to_e164 = r.phone_e164) "
    "AND k.status = 'completed' AND k.played_s IS NULL "
    "AND NOT k.trial_call AND NOT k.paid_test_call "
    f"AND k.outcome_tag IS DISTINCT FROM :missed AND NOT {unserved_sql('k')} "
    f"AND (k.outcome_tag IS DISTINCT FROM 'hung_up_early' OR {said_no_sql('k')})"
)


#: Over the calls `_TALKED_WITH_THEM` finds. NULL: there is none. False: only ones whose write-up
#: may still say they hung up at once.
_TALKED: Final = f"bool_or(NOT {being_written_sql('k')})"


async def _spoken_since_they_enquired(session: AsyncSession, run_id: UUID) -> bool | None:
    """Has a new person talked with the business since their enquiry, before its first call? It
    waits for the owner's own delay, a turn or the morning, and by then they may have rung in or
    been called by the team. A campaign ringing them about something else does not answer it, and
    one the client held and then released is called for what they knew when they pressed. Answered
    as `_TALKED`."""
    talked: bool | None = await session.scalar(
        text(
            f"SELECT {_TALKED} FROM follow_up_runs r "
            "JOIN follow_up_versions v ON v.id = r.version_id "
            "JOIN calls k ON k.campaign_id IS NULL AND k.created_at > greatest(r.started_at, "
            "  (SELECT max(h.settled_at) FROM lead_call_holds h "
            "   WHERE h.lead_id = r.lead_id AND h.status = 'released')) "
            "WHERE r.id = :rid AND v.trigger->>'kind' = 'new_lead' "
            f"AND r.last_call_id IS NULL AND {_TALKED_WITH_THEM}"
        ),
        {"rid": run_id, "missed": MISSED},
    )
    return talked


async def _spoken_since_missed(session: AsyncSession, run_id: UUID) -> bool | None:
    """Has somebody talked with this person since the missed call that started the run, when
    the run has not called them yet? A call missed at night falls due in the morning, and by
    then they may have rung again and been answered: ringing to say we missed them would be
    false. A later try has `lead_policy.retry_still_wanted`, which reads from the try before it.
    Answered as `_TALKED`."""
    talked: bool | None = await session.scalar(
        text(
            f"SELECT {_TALKED} FROM follow_up_runs r JOIN calls m "
            "ON r.trigger_ref = 'call:' || m.id::text AND r.last_call_id = m.id "
            "JOIN calls k ON k.created_at > m.created_at AND k.id <> m.id "
            "WHERE r.id = :rid AND m.direction = 'inbound' AND m.outcome_tag = :missed "
            f"AND {_TALKED_WITH_THEM}"
        ),
        {"rid": run_id, "missed": MISSED},
    )
    return talked


STALE_CALLBACK_REASON: Final = MOVED_ON_SENTENCE


async def call_refused(session: AsyncSession, ref: CallbackRef, *, rule: str) -> None:
    """A Follow-up call-back was refused for good (the person, or the account's trial):
    the run ends with that reason."""
    run = await load_run(session, ref.run_id, lock=True)
    if run is None or run.status not in ("running", "waiting") or run.step_id != ref.step_id:
        return
    reason = end_reason_for_refusal(rule)
    await record(
        session,
        run,
        step_id=run.step_id,
        kind="call",
        result=f"blocked:{rule}",
        attempt=ref.attempt,
    )
    await _finish(session, run, status="stopped", reason=reason)
    await cancel_callbacks(session, [run.id], reason=STOPPED_SENTENCE)


#: How long a run whose call nobody was rung for waits before its step is taken again, as a
#: campaign's contact waits when the account was refused (`campaign_dispatch._SETTLE_REFUNDED`).
NOT_RUNG_RETRY: Final = timedelta(minutes=30)


#: The same when every line was in use: a line frees as soon as any call ends
#: (`campaign_dispatch._SETTLE_LINE_WAIT`).
LINES_FULL_RETRY: Final = timedelta(minutes=1)


async def _keep_step(session: AsyncSession, *, call_id: UUID, wait: timedelta) -> None:
    """This call was never placed (`calls.not_placed_reason`: our account was refused, every
    line was in use, the dial was lost before it left): nobody was rung, so the run stays at
    its call step with its tries rather than leaving it as "not reached". A try already on the
    books makes the call (`callbacks.settle_dialled` puts the unplaced one back there); a run
    with none takes the step again after `wait`."""
    await session.execute(
        text(
            "UPDATE follow_up_runs r SET waiting_call_id = NULL, updated_at = now(), "
            "wake_at = CASE WHEN EXISTS (SELECT 1 FROM scheduled_callbacks c "
            "  WHERE c.status IN ('scheduled', 'dialing') "
            "  AND left(c.source_execution_id, 10) = 'follow-up:' "
            "  AND split_part(c.source_execution_id, ':', 2) = r.id::text) "
            "  THEN NULL ELSE now() + make_interval(secs => :wait) END "
            "WHERE r.waiting_call_id = :cid AND r.status = 'waiting'"
        ),
        {"cid": call_id, "wait": wait.total_seconds()},
    )


async def on_call_ended(session: AsyncSession, *, call_id: UUID) -> list[UUID]:
    """The runs this finished call moves on. Returns the ids to drive."""
    call = (
        await session.execute(
            text(
                f"SELECT c.status, c.not_placed_reason, {unserved_sql('c')} FROM calls c "
                "WHERE c.id = :cid"
            ),
            {"cid": call_id},
        )
    ).first()
    if call is None:
        return []
    if call[1] is not None:
        wait = LINES_FULL_RETRY if call[1] == "lines_full" else NOT_RUNG_RETRY
        await _keep_step(session, call_id=call_id, wait=wait)
        return []
    picked_up = str(call[0]) == "completed"
    # They picked up and a fault of ours ended it before the agent spoke: nobody answered them,
    # so the step goes on as if they had not answered (D-1215).
    silent = picked_up and bool(call[2])
    answered = picked_up and not silent
    # No phone has the number: every further try would ring nobody, so the step ends now.
    gone = not picked_up and await met_no_such_number(session, call_id)
    # A call-back is matched only while the run is still at the step that booked it: once
    # the run has moved on, a second pass for the same call (a job retry) would otherwise
    # record this call as the outcome of the NEXT step and skip it.
    rows = (
        await session.execute(
            text(
                f"SELECT {_RUN_COLUMNS}, coalesce((SELECT max(split_part(c.source_execution_id, "
                "':', 4)::int) FROM scheduled_callbacks c WHERE c.last_call_id = :cid AND "
                "left(c.source_execution_id, 10) = 'follow-up:' AND "
                "split_part(c.source_execution_id, ':', 2) = r.id::text AND "
                "split_part(c.source_execution_id, ':', 3) = r.step_id), r.attempt) "
                "FROM follow_up_runs r WHERE r.status = 'waiting' AND (r.waiting_call_id = :cid "
                "OR EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE s.last_call_id = :cid AND "
                "left(s.source_execution_id, 10) = 'follow-up:' AND "
                "split_part(s.source_execution_id, ':', 2) = r.id::text AND "
                "split_part(s.source_execution_id, ':', 3) = r.step_id)) FOR UPDATE OF r"
            ),
            {"cid": call_id},
        )
    ).all()
    moved: list[UUID] = []
    for row in rows:
        run = _run(row)
        attempt = int(row[12])
        follow = await version(session, run.version_id)
        step = d.step_by_id(follow.steps, run.step_id)
        if not isinstance(step, d.CallStep):
            continue
        result = OUR_FAULT if silent else "answered" if answered else "no_answer"
        if not await record(
            session,
            run,
            step_id=run.step_id,
            kind="call",
            result=result,
            attempt=attempt,
            call_id=call_id,
        ):
            continue
        if answered:
            await cancel_callbacks(session, [run.id], reason=MOVED_ON_SENTENCE, step_id=step.id)
            await advance(session, run, follow.steps, exit_name="answered", call_id=call_id)
            moved.append(run.id)
            continue
        if gone:
            await cancel_callbacks(session, [run.id], reason=MOVED_ON_SENTENCE, step_id=step.id)
            await advance(session, run, follow.steps, exit_name="not_reached", call_id=call_id)
            moved.append(run.id)
            continue
        if run.waiting_call_id is not None and run.waiting_call_id != call_id:
            # The next try was already placed when this one's end was read (a late pipeline):
            # the run waits on that call, whose own end decides.
            continue
        booked = (
            await session.execute(
                text(
                    "SELECT 1 FROM scheduled_callbacks WHERE status IN ('scheduled', 'dialing') "
                    "AND source_execution_id LIKE :key"
                ),
                {"key": callback_key(run.id, step.id, attempt + 1) + "%"},
            )
        ).first()
        if booked is not None:
            # The next try is already on the books (booked when this one was dialled).
            await session.execute(
                text(
                    "UPDATE follow_up_runs SET attempt = :attempt, waiting_call_id = NULL, "
                    "last_call_id = :cid, updated_at = now() WHERE id = :rid"
                ),
                {"rid": run.id, "attempt": attempt + 1, "cid": call_id},
            )
            continue
        in_its_place = (
            silent and attempt >= step.retries and await _one_call_of_ours_failed(session, run.id)
        )
        if (attempt < step.retries or in_its_place) and (
            await _paused(session, run.follow_up_id)
            or await _called_off_by_a_pause(session, callback_key(run.id, step.id, attempt + 1))
        ):
            # The pause called the booked next try off, and a resume before this call ended had
            # nothing to wake: the run keeps its tries rather than leaving the step as if every
            # one was spent. Due now, so that try is booked the moment the Follow-up is live
            # (the claim and the tick skip a paused one).
            await session.execute(
                text(
                    "UPDATE follow_up_runs SET attempt = :attempt, waiting_call_id = NULL, "
                    "wake_at = now(), last_call_id = :cid, updated_at = now() WHERE id = :rid"
                ),
                {"rid": run.id, "attempt": attempt + 1, "cid": call_id},
            )
            continue
        if in_its_place and await _book_in_its_place(session, run, step, attempt=attempt):
            await session.execute(
                text(
                    "UPDATE follow_up_runs SET attempt = :attempt, waiting_call_id = NULL, "
                    "last_call_id = :cid, updated_at = now() WHERE id = :rid"
                ),
                {"rid": run.id, "attempt": attempt + 1, "cid": call_id},
            )
            continue
        await advance(session, run, follow.steps, exit_name="not_reached", call_id=call_id)
        moved.append(run.id)
    return moved


#: A try's result when they picked up and a fault of ours ended the call before the agent spoke.
OUR_FAULT: Final = "our_fault"


async def _one_call_of_ours_failed(session: AsyncSession, run_id: UUID) -> bool:
    """Is the one just recorded the run's first `OUR_FAULT`? The step may have no try left (the
    "Call new leads" every client has makes one), so the first gets one more in its place. Only
    the first of a run: a fault that lasts must not ring one person again and again, and somebody
    who has picked up to silence twice is the owner's to call (`crm/cut_short_people`)."""
    ours = await session.scalar(
        text(
            "SELECT count(*) FROM follow_up_run_events WHERE run_id = :rid "
            "AND kind = 'call' AND result = :ours"
        ),
        {"rid": run_id, "ours": OUR_FAULT},
    )
    return int(ours or 0) == 1


async def _book_in_its_place(
    session: AsyncSession, run: Run, step: d.CallStep, *, attempt: int
) -> bool:
    """One more try after the step's own, booked as they are: the step's wait between tries,
    inside the account's calling hours, dialled through the gate. False when none can be."""
    agent_id = await _calling_agent(session, step, run)
    if agent_id is None:
        return False
    booked = await book_retry(
        session,
        tenant_id=run.tenant_id,
        run_id=run.id,
        step=step.model_copy(update={"retries": attempt + 1}),
        lead_id=run.lead_id,
        agent_id=agent_id,
        phone_e164=run.phone_e164,
        attempt=attempt,
    )
    return booked is not None


async def _paused(session: AsyncSession, follow_up_id: UUID) -> bool:
    status = (
        await session.execute(
            text("SELECT status FROM follow_ups WHERE id = :fid"), {"fid": follow_up_id}
        )
    ).scalar()
    return status == "paused"


async def _called_off_by_a_pause(session: AsyncSession, key: str) -> bool:
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM scheduled_callbacks WHERE status = 'cancelled' "
                "AND source_execution_id LIKE :key AND last_refusal_reason = :paused)"
            ),
            {"key": key + "%", "paused": PAUSED_SENTENCE},
        )
    )


async def _tell_nobody_calls(session: AsyncSession, run: Run, now: datetime) -> None:
    """One bell item a day per Follow-up while the people in it are not called because no agent
    can: its page goes on saying it is on, and each of them ends there without a word."""
    # Imported here: `notifications.preferences` is reached from the alert workers.
    from apps.api.notifications.preferences import post_bell

    name = await session.scalar(
        text("SELECT name FROM follow_ups WHERE id = :fid"), {"fid": run.follow_up_id}
    )
    await post_bell(
        session,
        tenant_id=run.tenant_id,
        kind="follow_up_no_agent",
        dedupe_key=f"follow-up-no-agent:{run.follow_up_id}:{_ist_date(now).isoformat()}",
        title=f"{' '.join(str(name).split())[:80]} called nobody",
        detail="It is on, but its agent can no longer make calls. Choose one that can.",
        href=f"/follow-ups/{run.follow_up_id}",
        at=now,
    )


async def _book_call_step(
    session: AsyncSession, run: Run, step: d.CallStep, now: datetime
) -> StepResult:
    """Execute a call step from a worker: book its call-back through the tick."""
    if await _booking_asks_them(session, run):
        return StepResult.go("answered", "booking_reminds")
    if await _new_leads_once(session, run.id) and await _nobody_picked_up(session, run.id):
        return StepResult.go("not_reached", "not_placed")
    promised = await _promised_call(session, run, now)
    if promised == "answered":
        return StepResult.go("answered", "answered")
    if promised is not None:
        await record(
            session,
            run,
            step_id=step.id,
            kind="held_back",
            result="their_time",
            attempt=run.attempt,
        )
        return StepResult.wait_until(promised)
    held = await _comes_first(session, run, step, now)
    if held is not None:
        return held
    agent_id = await _calling_agent(session, step, run)
    if agent_id is None:
        await _tell_nobody_calls(session, run, now)
        return StepResult.finish("refused:agent_not_published", result="blocked:agent")
    hours = await hours_plan(session)
    key = callback_key(run.id, step.id, run.attempt)
    # A step booked before and called off (a pause) books again under a fresh key, for when it was
    # to ring or at once if that has passed: a settled call-back is never re-opened
    # (`callbacks.service._UPSERT`).
    rebook = await _ever_booked(session, key)
    held_for = await _last_booked_for(session, key) if rebook else None
    after_its_wait = now + timedelta(seconds=step.wait_s)
    due = lead_policy.align(hours, max(now, held_for or now) if rebook else after_its_wait)
    if not rebook and await _is_new_lead_first_call(session, run, step):
        # The new lead's first call, reached through a worker (a step before it, or its turn
        # under the hourly cap): the account's after-hours choice decides it exactly as it
        # does the inline call in `ingest_lead`, including "hold for me".
        timing = lead_policy.when_to_call(call_plan(hours, step, agent_id), now)
        if timing.kind == "hold":
            assert run.lead_id is not None
            source = (
                await session.execute(
                    text("SELECT source FROM leads WHERE id = :lid"), {"lid": run.lead_id}
                )
            ).scalar()
            await lead_policy.hold_lead(
                session,
                tenant_id=run.tenant_id,
                lead_id=run.lead_id,
                agent_id=agent_id,
                source=str(source or "webhook"),
            )
            await record(session, run, step_id=step.id, kind="held", result="held_for_release")
            return StepResult.wait_for_call()
        due = now if timing.kind == "now" else timing.at
    if due is None:
        return StepResult.finish("refused:closed", result="blocked:closed")
    wanted = (await _first_booked_for(session, key) if rebook else None) or now
    if await _past_its_day(session, run, wanted=wanted, due=due):
        return StepResult.go("not_reached", "date_passed")
    if rebook:
        key = callback_key(run.id, step.id, run.attempt, tag=uuid7().hex[-8:])
    await book_callback(
        session,
        callback_id=uuid7(),
        tenant_id=run.tenant_id,
        agent_id=agent_id,
        source_call_id=None,
        source_execution_id=key,
        lead_id=run.lead_id,
        phone_e164=run.phone_e164,
        requested_at=due,
        booked_at=now,
        note="A follow-up call",
        language=None,
    )
    await record(
        session,
        run,
        step_id=step.id,
        kind="booked",
        result="rebooked" if rebook else "booked",
        attempt=run.attempt,
    )
    return StepResult.wait_for_call()


async def _promised_call(
    session: AsyncSession, run: Run, now: datetime
) -> datetime | Literal["answered"] | None:
    """The call back the person asked for on this run's last call is the next call they get: the
    step waits for it, and a talk on it answers the step. None when there was none, or it reached
    nobody."""
    if run.last_call_id is None:
        return None
    row = (
        await session.execute(
            text(
                "SELECT s.status, s.requested_at, k.id AS call_id, "
                f"(k.status = 'completed' AND NOT {unserved_sql('k')} "
                "AND k.outcome_tag IS DISTINCT FROM 'missed' "
                f"AND (k.outcome_tag IS DISTINCT FROM 'hung_up_early' OR {said_no_sql('k')})) "
                "AS spoke, "
                f"{being_written_sql('k')} AS being_written "
                "FROM scheduled_callbacks s LEFT JOIN calls k ON k.id = s.last_call_id "
                "WHERE s.source_call_id = :cid "
                "ORDER BY s.status = ANY(:live) DESC, s.requested_at DESC, s.id LIMIT 1"
            ),
            {"cid": run.last_call_id, "live": list(LIVE_STATUSES)},
        )
    ).first()
    if row is None:
        return None
    if row.status in LIVE_STATUSES:
        theirs: datetime = row.requested_at
        return max(theirs, now) + NOT_RUNG_RETRY
    if not row.spoke:
        return None
    if row.being_written:
        return now + LINES_FULL_RETRY
    await session.execute(
        text("UPDATE follow_up_runs SET last_call_id = :cid WHERE id = :rid"),
        {"cid": row.call_id, "rid": run.id},
    )
    return "answered"


async def _booking_asks_them(session: AsyncSession, run: Run) -> bool:
    """Does a booking of theirs for the very day this Follow-up reminds of place its own reminder,
    or has it? Then this call would be a second one about one visit. The Follow-up's messages
    still go."""
    # Imported here: bookings reach this module.
    from apps.api.appointments.messages import ABOUT_NOW

    trigger = (await version(session, run.version_id)).trigger
    if not isinstance(trigger, d.LeadDateTrigger) or trigger.offset_days > 0:
        return False
    day = await _lead_date(session, run.lead_id, trigger.field)
    if day is None:
        return False
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointments WHERE phone_e164 = :phone "
                "AND CAST(starts_at AT TIME ZONE 'Asia/Kolkata' AS date) = :day "
                "AND (state = 'coming' OR (state = 'booked' AND (asked_at IS NOT NULL "
                "OR call_booked_at IS NOT NULL OR call_kind = 'reminder' "
                "OR no_call_reason = 'just_told' OR EXISTS (SELECT 1 FROM appointment_messages m "
                "WHERE m.appointment_id = appointments.id AND m.kind = 'reminder' "
                f"AND m.status IN ('queued', 'sending', 'sent') AND {ABOUT_NOW})))))"
            ),
            {"phone": run.phone_e164, "day": day},
        )
    )


async def _past_its_day(
    session: AsyncSession, run: Run, *, wanted: datetime, due: datetime
) -> bool:
    """Would this call of a Follow-up that comes before (or on) a lead's date, wanted by that day,
    ring after it? Closed days or a pause moved it: a reminder of Sunday's visit, rung on Monday,
    is wrong (`start_for_dates`). A step the owner placed after the date is wanted after it."""
    trigger = (await version(session, run.version_id)).trigger
    if not isinstance(trigger, d.LeadDateTrigger) or trigger.offset_days > 0:
        return False
    day = await _lead_date(session, run.lead_id, trigger.field)
    return day is not None and _ist_date(wanted) <= day < _ist_date(due)


async def _first_booked_for(session: AsyncSession, key: str) -> datetime | None:
    """When the call a pause called off was to ring."""
    at = await session.scalar(
        text(
            "SELECT min(requested_at) FROM scheduled_callbacks WHERE source_execution_id LIKE :key"
        ),
        {"key": key + "%"},
    )
    return at if isinstance(at, datetime) else None


async def _last_booked_for(session: AsyncSession, key: str) -> datetime | None:
    """The time this try was last to ring at, moves on the Call-backs screen included."""
    at = await session.scalar(
        text(
            "SELECT max(requested_at) FROM scheduled_callbacks WHERE source_execution_id LIKE :key"
        ),
        {"key": key + "%"},
    )
    return at if isinstance(at, datetime) else None


async def _is_new_lead_first_call(session: AsyncSession, run: Run, step: d.CallStep) -> bool:
    """Is this the first try of the first call step of a new-lead Follow-up's run?"""
    if run.attempt != 0 or run.lead_id is None:
        return False
    follow = await version(session, run.version_id)
    if not isinstance(follow.trigger, d.NewLeadTrigger):
        return False
    first_call = next((s for s in follow.steps if isinstance(s, d.CallStep)), None)
    return first_call is not None and first_call.id == step.id


async def _ever_booked(session: AsyncSession, key: str) -> bool:
    found = (
        await session.execute(
            text("SELECT 1 FROM scheduled_callbacks WHERE source_execution_id LIKE :key LIMIT 1"),
            {"key": key + "%"},
        )
    ).first()
    return found is not None


# --- executing steps -----------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class StepResult:
    """What one step came to: leave by an exit, wait until an instant, wait on a call, or end."""

    kind: Literal["exit", "until", "call", "end"]
    exit_name: str | None = None
    result: str = ""
    until: datetime | None = None
    reason: str | None = None
    goal: bool = False
    #: Taken again at `until` as the step's next attempt, rather than a wait that ends then.
    again: bool = False

    @classmethod
    def go(cls, exit_name: str, result: str, *, goal: bool = False) -> StepResult:
        return cls("exit", exit_name=exit_name, result=result, goal=goal)

    @classmethod
    def wait_until(cls, until: datetime) -> StepResult:
        return cls("until", until=until, result="waiting")

    @classmethod
    def try_again_at(cls, until: datetime) -> StepResult:
        return cls("until", until=until, result="waiting", again=True)

    @classmethod
    def wait_for_call(cls) -> StepResult:
        return cls("call", result="booked")

    @classmethod
    def finish(cls, reason: str, *, result: str) -> StepResult:
        return cls("end", reason=reason, result=result)


async def _decide(
    session: AsyncSession, run: Run, step: d.DecideStep, goal: str | None
) -> StepResult:
    row = None
    if run.last_call_id is not None:
        row = (
            await session.execute(
                # The voice platform's own reading of the call (`calls.insights`: converted,
                # interested, callback, ...) is the third key, after the agent's business
                # outcome and our call outcome. Read through `to_jsonb(c)` so a call row
                # written before that column existed simply has none.
                text(
                    "SELECT c.business_outcome, c.outcome_tag, "
                    "to_jsonb(c)->'insights'->>'outcome' FROM calls c WHERE c.id = :cid"
                ),
                {"cid": run.last_call_id},
            )
        ).first()
    keys = [] if row is None else [k for k in (row[0], normalise(row[1]), row[2]) if k]
    chosen = next((k for k in keys if k in step.on), None)
    if chosen is None:
        return StepResult.go("other", "branch:other")
    return StepResult.go(chosen, f"branch:{chosen}", goal=goal is not None and chosen == goal)


def _ist_date(moment: datetime) -> date:
    return moment.astimezone(IST).date()


def at_ist(day: date, clock: str) -> datetime:
    """`day` at `clock` (IST wall clock), as a UTC instant."""
    return datetime.combine(day, d.clock(clock), tzinfo=IST).astimezone(UTC)


async def _lead_date(session: AsyncSession, lead_id: UUID | None, key: str) -> date | None:
    if lead_id is None:
        return None
    value = (
        await session.execute(
            text("SELECT data->>:key FROM leads WHERE id = :lid AND deleted_at IS NULL"),
            {"lid": lead_id, "key": key},
        )
    ).scalar()
    try:
        return date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


async def _wait(session: AsyncSession, run: Run, step: d.WaitStep, now: datetime) -> StepResult:
    started = await record(session, run, step_id=step.id, kind="waiting", result="waiting")
    if step.until_field is not None:
        # Read again when the run wakes: a visit moved to a later day while it slept would
        # otherwise be spoken of as the old day's.
        day = await _lead_date(session, run.lead_id, step.until_field)
        if day is None and started:
            return StepResult.go("next", "no_date")
        if day is None:
            # Taken off the lead while the run slept towards it, as for a visit called off: what
            # comes next speaks of a day that is not coming. A new date is waited for (saving one
            # wakes the run, `wake_for_changed_dates`) until the run's own days are over.
            return StepResult.wait_until(now + timedelta(days=1))
        until = at_ist(day + timedelta(days=step.offset_days), step.at or "10:00")
        if until > now:
            return StepResult.wait_until(until)
        return StepResult.go("next", "date_passed" if started else "waited")
    if not started:
        return StepResult.go("next", "waited")
    minutes = (step.minutes or 0) + (step.hours or 0) * 60 + (step.days or 0) * 1440
    return StepResult.wait_until(now + timedelta(minutes=minutes))


async def template_values(
    session: AsyncSession, step: d.WhatsAppStep, *, tenant_id: UUID, lead_id: UUID | None
) -> list[str]:
    """What fills each blank of this message for this person."""
    from apps.api.actions.whatsapp import UNKNOWN_NAME

    lead = (
        await session.execute(
            text(
                "SELECT l.name, l.data, a.name, l.data_said FROM leads l "
                "LEFT JOIN agents a ON a.id = l.agent_id "
                "WHERE l.id = :lid"
            ),
            {"lid": lead_id},
        )
    ).first()
    business = (
        await session.execute(
            text("SELECT name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
        )
    ).scalar()
    # A message to the caller says their own words, not our English for them.
    data = callers_words(lead[1], lead[3]) if lead is not None else {}
    values: list[str] = []
    known = str(lead[0] or "").strip() if lead is not None else ""
    for value in step.values:
        if value.source == "lead_name":
            values.append(known or UNKNOWN_NAME)
        elif value.source == "lead_field" and value.key == NAME_KEY:
            values.append(str(data.get(NAME_KEY) or "").strip() or known or UNKNOWN_NAME)
        elif value.source == "lead_field":
            values.append(str(data.get(value.key or "") or ""))
        elif value.source == "agent_name":
            values.append(str(lead[2] or "") if lead is not None else "")
        elif value.source == "business_name":
            values.append(str(business or ""))
        else:
            values.append(value.text or "")
    return values


async def already_had(
    session: AsyncSession, follow_up_id: UUID, lead_id: UUID, template_id: UUID
) -> bool:
    """Has "Still deciding" sent them this message before, on an earlier way through it? It writes
    to somebody who has not answered, and the same words twice are worse than none. Any other
    Follow-up may say one thing each month."""
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM lead_events e JOIN whatsapp_templates t "
                "ON t.name = e.payload ->> 'template' AND t.id = :template "
                "JOIN follow_ups f ON f.id = :fid AND f.starter = :deciding "
                "WHERE e.lead_id = :lid AND e.type = 'notification' "
                "AND e.payload ->> 'status' = 'sent' AND e.actor = 'follow-up:' || f.id::text)"
            ),
            {
                "template": template_id,
                "fid": follow_up_id,
                "lid": lead_id,
                "deciding": DECIDING_STARTER,
            },
        )
    )


async def _tell_team(session: AsyncSession, run: Run, step: d.TellTeamStep) -> StepResult:
    from apps.api.team_alerts import service as team_alerts

    if run.last_call_id is None:
        return StepResult.go("next", "not_sent:no_call")
    await _tell_undecided(session, run)
    agent = (
        await session.execute(
            text("SELECT agent_id FROM calls WHERE id = :cid"), {"cid": run.last_call_id}
        )
    ).scalar()
    if agent is None:
        return StepResult.go("next", "not_sent:no_call")
    told = await team_alerts.queue_for_follow_up(
        session,
        tenant_id=run.tenant_id,
        agent_id=UUID(str(agent)),
        call_id=run.last_call_id,
        lead_id=run.lead_id,
        why=step.why,
        follow_up_id=run.follow_up_id,
    )
    if told == "nobody":
        return StepResult.go("next", "not_sent:no_address")
    return StepResult.go("next", "sent" if told == "queued" else "already_told")


async def _tell_undecided(session: AsyncSession, run: Run) -> None:
    """The end of "Still deciding" on the bell as well: a team already mailed about the call it
    began on is not mailed about that call again, and nobody would hear that it is over."""
    # Imported here: both are reached from the alert workers.
    from apps.api.crm.attention import who_is
    from apps.api.notifications.preferences import post_bell

    row = (
        await session.execute(
            text(
                "SELECT l.name FROM follow_ups f JOIN leads l ON l.id = :lid "
                "WHERE f.id = :fid AND f.starter = :deciding"
            ),
            {"fid": run.follow_up_id, "lid": run.lead_id, "deciding": DECIDING_STARTER},
        )
    ).first()
    if row is None:
        return
    await post_bell(
        session,
        tenant_id=run.tenant_id,
        kind="follow_up_undecided",
        dedupe_key=f"follow-up-undecided:{run.id}",
        title=f"{await who_is(session, row.name)} has not decided yet",
        detail="They had every message. Ring them if you want to.",
        href=f"/leads/{run.lead_id}",
        at=datetime.now(UTC),
    )


async def _set_status(session: AsyncSession, run: Run, step: d.SetStatusStep) -> StepResult:
    from apps.api.core.errors import ProblemError
    from apps.api.crm import service as crm

    if run.lead_id is None:
        return StepResult.go("next", "skipped:no_lead")
    try:
        moved = await crm.set_lead_status(
            session,
            run.lead_id,
            status=step.status,
            actor=f"follow-up:{run.follow_up_id}",
            follow_up_run_id=run.id,
        )
    except ProblemError as refused:
        return StepResult.go("next", f"skipped:{refused.code}")
    if not moved:
        return StepResult.go("next", "unchanged")
    # `set_lead_status` leaves `lead.updated` to its callers (`crm.service.emit_lead_updated`),
    # and a step is a caller like the lead page: the client's CRM hears the move.
    await crm.emit_lead_updated(session, [run.lead_id])
    return StepResult.go("next", f"status:{step.status}")


async def _assign(session: AsyncSession, run: Run, step: d.AssignStep) -> StepResult:
    from apps.api.core.errors import ProblemError
    from apps.api.crm import service as crm

    if run.lead_id is None:
        return StepResult.go("next", "skipped:no_lead")
    try:
        await crm.assert_assignable(session, step.user_id)
        changed = await crm.set_lead_assignee(
            session,
            run.lead_id,
            assignee=crm.AssigneeChange(user_id=step.user_id),
            actor=f"follow-up:{run.follow_up_id}",
        )
    except ProblemError as refused:
        return StepResult.go("next", f"skipped:{refused.code}")
    if not changed:
        return StepResult.go("next", "unchanged")
    await crm.emit_lead_updated(session, [run.lead_id])
    return StepResult.go("next", "assigned")


async def execute_in_session(
    session: AsyncSession, run: Run, step: d.AnyStep, settings: d.Settings, now: datetime
) -> StepResult:
    """Every step that touches only our database."""
    if isinstance(step, d.CallStep):
        return await _book_call_step(session, run, step, now)
    if isinstance(step, d.DecideStep):
        return await _decide(session, run, step, settings.goal)
    if isinstance(step, d.WaitStep):
        return await _wait(session, run, step, now)
    if isinstance(step, d.AssignStep):
        return await _assign(session, run, step)
    if isinstance(step, d.SetStatusStep):
        return await _set_status(session, run, step)
    if isinstance(step, d.TellTeamStep):
        return await _tell_team(session, run, step)
    assert isinstance(step, d.EndStep)
    return StepResult.finish("goal" if step.goal else "finished", result="end")


async def apply(
    session: AsyncSession,
    run: Run,
    steps: list[d.AnyStep],
    step: d.AnyStep,
    outcome: StepResult,
) -> bool:
    """Record what the step came to and move the run. True when the next step is due now."""
    if outcome.kind == "until":
        if outcome.again:
            await record(
                session,
                run,
                step_id=step.id,
                kind="waiting",
                result=outcome.result,
                attempt=run.attempt,
            )
        await session.execute(
            text(
                "UPDATE follow_up_runs SET status = 'waiting', wake_at = :until, "
                "attempt = attempt + :again, updated_at = now() "
                "WHERE id = :rid AND status = 'running'"
            ),
            {"rid": run.id, "until": outcome.until, "again": int(outcome.again)},
        )
        return False
    if outcome.kind == "call":
        await session.execute(
            text(
                "UPDATE follow_up_runs SET status = 'waiting', wake_at = NULL, updated_at = now() "
                "WHERE id = :rid AND status = 'running'"
            ),
            {"rid": run.id},
        )
        return False
    await record(
        session, run, step_id=step.id, kind=step.kind, result=outcome.result, attempt=run.attempt
    )
    if outcome.kind == "end":
        is_goal = outcome.reason == "goal"
        status = "done" if outcome.reason in ("goal", "finished") else "stopped"
        await _finish(
            session, run, status=status, reason=outcome.reason or "finished", goal=is_goal
        )
        return False
    assert outcome.exit_name is not None
    return (
        await advance(session, run, steps, exit_name=outcome.exit_name, goal=outcome.goal)
        is not None
    )


# --- driving -------------------------------------------------------------------------

_CLAIM_SQL: Final = (
    "UPDATE follow_up_runs r SET status = 'running', updated_at = now() FROM follow_ups f "
    "WHERE r.id = :rid AND f.id = r.follow_up_id AND f.status = 'live' AND ("
    "(r.status = 'waiting' AND r.wake_at <= now()) "
    "OR (r.status = 'running' AND r.updated_at < now() - make_interval(secs => :stale))) "
    f"RETURNING {_RUN_COLUMNS}"
)


_RELEASE_SQL: Final = (
    "UPDATE follow_up_runs SET status = 'waiting', wake_at = least(wake_at, now()), "
    "updated_at = now() WHERE id = :rid AND status = 'running' AND step_id = :sid"
)


async def _claim(session: AsyncSession, run_id: UUID) -> Run | None:
    row = (
        await session.execute(
            text(_CLAIM_SQL), {"rid": run_id, "stale": STALE_CLAIM.total_seconds()}
        )
    ).first()
    return _run(row) if row is not None else None


def _system_principal(tenant_id: UUID) -> Any:
    from apps.api.core.context import Principal

    return Principal(realm="client", user_id=None, tenant_id=tenant_id, role="owner")


async def _of_a_campaigns_card(session: AsyncSession, follow_up_id: UUID) -> bool:
    """Is it the WhatsApp a campaign's own card made (`campaign_whatsapp`)?"""
    return bool(
        await session.scalar(
            text("SELECT starter = 'campaign_whatsapp' FROM follow_ups WHERE id = :fid"),
            {"fid": follow_up_id},
        )
    )


async def _send_whatsapp(run: Run, step: d.WhatsAppStep) -> StepResult:
    from apps.api.actions import whatsapp
    from apps.api.core.client_features import SWITCHED_OFF
    from apps.api.core.errors import ProblemError
    from apps.api.crm import swipe
    from apps.api.crm.lead_message import send_lead_whatsapp
    from apps.api.db.session import tenant_session

    if run.lead_id is None:
        return StepResult.go("not_sent", "not_sent:no_lead")
    async with tenant_session(run.tenant_id) as session:
        if not get_settings().client_campaign_whatsapp_on and await _of_a_campaigns_card(
            session, run.follow_up_id
        ):
            return StepResult.go("not_sent", f"not_sent:{SWITCHED_OFF}")
        if await already_had(session, run.follow_up_id, run.lead_id, step.template_id):
            return StepResult.go("not_sent", "not_sent:already_had")
        values = await template_values(session, step, tenant_id=run.tenant_id, lead_id=run.lead_id)
        try:
            out = await send_lead_whatsapp(
                session,
                principal=_system_principal(run.tenant_id),
                lead_id=run.lead_id,
                payload=swipe.WhatsAppSendIn(template_id=step.template_id, values=values),
                # A try the gate put off closed its own key as "blocked": nothing was sent, so
                # the next one is a send of its own.
                idempotency_key=f"follow-up:{run.id}:{step.id}"
                + (f":{run.attempt}" if run.attempt else ""),
                audit_extra={"follow_up_id": str(run.follow_up_id), "run_id": str(run.id)},
                actor=f"follow-up:{run.follow_up_id}",
            )
        except ProblemError as refused:
            return StepResult.go("not_sent", f"not_sent:{refused.code}")
    if out.status == "sent":
        return StepResult.go("sent", "sent")
    if out.status == "blocked":
        later = whatsapp.goes_later_at(out.rule, datetime.now(UTC))
        if later is not None:
            return StepResult.try_again_at(later)
    return StepResult.go("not_sent", f"not_sent:{out.rule or out.status}")


#: When an action the other side did not take is tried again, by how often it has been: nearly four
#: hours in all, and then the journey goes on by the way out its owner drew for a failure.
ACTION_AGAIN_AFTER: Final = tuple(timedelta(minutes=m) for m in (5, 15, 30, 60, 120))


async def _run_action(run: Run, step: d.ActionStep) -> StepResult:
    from apps.api.actions import jobs, whatsapp
    from apps.api.actions.execution import (
        MESSAGES_THE_CALLER,
        CallFacts,
        execute_action,
        failed_in_passing,
        may_have_acted,
    )
    from apps.api.campaigns.job_ref import job_of_call
    from apps.api.db.session import tenant_session

    async with tenant_session(run.tenant_id) as session:
        first_try = await record(
            session, run, step_id=step.id, kind="started", result="started", attempt=run.attempt
        )
    if not first_try:
        # It may have run before a crash; an outside effect is never repeated.
        return StepResult.go("failed", "failed:unconfirmed")
    async with tenant_session(run.tenant_id) as session:
        # With the settings of the campaign or line the person's call was on (D-1178). Its own
        # switch is about calls: a Follow-up that names an action has chosen it.
        tool = await jobs.tool_for(
            session,
            tool_id=step.action_id,
            job=None if run.last_call_id is None else await job_of_call(session, run.last_call_id),
        )
        if tool is None or not tool.enabled:
            return StepResult.go("failed", "failed:action_off")
        call = None
        received: dict[str, Any] = {}
        if run.last_call_id is not None:
            row = (
                await session.execute(
                    text(
                        "SELECT c.engine_call_id, c.direction, e.data, e.data_said FROM calls c "
                        "LEFT JOIN call_extractions e ON e.call_id = c.id WHERE c.id = :cid"
                    ),
                    {"cid": run.last_call_id},
                )
            ).first()
            if row is not None:
                # The person is the run's own number, never the call's: a forwarded call can
                # show the business's number instead of the caller's (D-746).
                call = CallFacts(
                    call_ref=row[0] or str(run.last_call_id),
                    caller_e164=run.phone_e164,
                    direction=row[1],
                    call_id=run.last_call_id,
                )
                # What the call's reading captured fills the values the action collects, as it
                # does for an action that runs after each call (`run_after_call_actions`).
                read = (
                    callers_words(row[2], row[3])
                    if tool.kind in MESSAGES_THE_CALLER
                    else callers_words(row[2], None)
                )
                received = {k: v for k, v in read.items() if isinstance(v, str | int | float)}
        result = await execute_action(
            session, tool=tool, received=received, source="after_call", call=call
        )
    if result.status == "blocked":
        # Refused before anything was sent, as `_send_whatsapp`'s own message is.
        later = whatsapp.goes_later_at(result.payload.get("error"), datetime.now(UTC))
        if later is not None:
            return StepResult.try_again_at(later)
    if (
        not result.ok
        and run.attempt < len(ACTION_AGAIN_AFTER)
        and failed_in_passing(result.status, result.payload)
        and not may_have_acted(tool, result.status)
    ):
        return StepResult.try_again_at(datetime.now(UTC) + ACTION_AGAIN_AFTER[run.attempt])
    return (
        StepResult.go("done", "done")
        if result.ok
        else StepResult.go("failed", f"failed:{result.status}")
    )


async def drive(tenant_id: UUID, run_id: UUID) -> int:
    """Move one run on as far as it can go now. Returns the number of steps taken.

    Each step is claimed by CAS (`waiting -> running`), executed and recorded in one
    transaction; a step with an outside effect (WhatsApp, an action) runs between its claim
    and its record with no transaction open, so no connection is held across the network.
    """
    from apps.api.db.session import tenant_session

    taken = 0
    for _ in range(MAX_STEPS_PER_DRIVE):
        async with tenant_session(tenant_id) as session:
            phone = await session.scalar(
                text("SELECT phone_e164 FROM follow_up_runs WHERE id = :rid"), {"rid": run_id}
            )
            if phone is not None:
                await standing.hold_person(session, str(phone))
            run = await _claim(session, run_id)
            if run is None:
                return taken
            follow = await version(session, run.version_id)
            step = d.step_by_id(follow.steps, run.step_id)
            if step is None:
                await _finish(session, run, status="stopped", reason="step_missing")
                return taken
            if isinstance(step, d.WaitStep | d.CallStep | d.WhatsAppStep) and await _ended_for_them(
                session, run.id
            ):
                return taken + 1
            if isinstance(step, d.WhatsAppStep):
                waits = await _comes_first(session, run, step, datetime.now(UTC))
                if waits is not None:
                    await apply(session, run, follow.steps, step, waits)
                    return taken + 1
                await record(
                    session,
                    run,
                    step_id=step.id,
                    kind="contacting",
                    result="contacting",
                    attempt=run.attempt,
                )
            if not isinstance(step, d.WhatsAppStep | d.ActionStep):
                outcome = await execute_in_session(
                    session, run, step, follow.settings, datetime.now(UTC)
                )
                taken += 1
                if not await apply(session, run, follow.steps, step, outcome):
                    return taken
                continue
        try:
            outcome = (
                await _send_whatsapp(run, step)
                if isinstance(step, d.WhatsAppStep)
                else await _run_action(run, step)
            )
        except Exception:
            # The claim committed `running`; left so, the worker's retries find nothing to
            # claim for `STALE_CLAIM` and return quietly, and the run never reaches
            # `step_failed`. Releasing it is safe: the WhatsApp send is keyed on (run, step)
            # and an action that recorded `started` is never run again.
            async with tenant_session(tenant_id) as session:
                await session.execute(text(_RELEASE_SQL), {"rid": run_id, "sid": step.id})
            raise
        taken += 1
        async with tenant_session(tenant_id) as session:
            current = await load_run(session, run_id, lock=True)
            if current is None or current.status != "running" or current.step_id != step.id:
                return taken
            if not await apply(session, current, follow.steps, step, outcome):
                return taken
    log.warning("follow_up_drive_step_limit", extra={"run_id": str(run_id)})
    return taken


# --- triggers ------------------------------------------------------------------------


async def start_for_call(session: AsyncSession, *, tenant_id: UUID, call_id: UUID) -> list[UUID]:
    """`call_ended` Follow-ups this finished call starts. Test calls never start one, and
    neither does a call a Follow-up placed itself, so a journey cannot feed itself."""
    call = (
        await session.execute(
            text(
                "SELECT direction, agent_id, lead_id, from_e164, to_e164, outcome_tag, "
                "business_outcome, trial_call OR paid_test_call OR forwarding_test_id IS NOT NULL, "
                "caller_id_hidden, (SELECT l.phone_e164 FROM leads l WHERE l.id = c.lead_id), "
                "campaign_id, inbound_line_id "
                # A call nobody was rung for is not a call that ended.
                "FROM calls c WHERE id = :cid AND c.not_placed_reason IS NULL "
                # A run this call STARTED does not stand in the way: a call read late is asked
                # again once its outcome is known, and may start another Follow-up then.
                "AND NOT EXISTS (SELECT 1 FROM follow_up_runs r "
                "WHERE (r.last_call_id = c.id OR r.waiting_call_id = c.id) "
                "AND r.trigger_ref <> 'call:' || c.id::text) AND NOT EXISTS ("
                "SELECT 1 FROM scheduled_callbacks s WHERE s.last_call_id = c.id AND "
                "left(s.source_execution_id, 10) = 'follow-up:')"
            ),
            {"cid": call_id},
        )
    ).first()
    if call is None or call[7]:
        return []
    direction = str(call[0])
    phone = call[4] if direction == "outbound" else call[3]
    if call[8]:
        # A forwarded call that showed the business's own number (D-746): the person is
        # the call-back number they gave, which the pipeline filed as the call's lead, or
        # nobody. The network's number would have the Follow-up ring the business itself.
        phone = call[9]
    if not phone:
        return []
    keys = {k for k in (normalise(call[5]), call[6]) if k}
    started: list[UUID] = []
    live = await live_follow_ups(session, "call_ended")
    # Two "Call back missed calls", the account's and one line's own switch, would each ring
    # the same person back: the line's goes first and the other stands aside.
    live.sort(key=lambda f: getattr(f.trigger, "inbound_line_ids", None) is None)
    before = await _started_by_call(session, [f.id for f in live], call_id=call_id)
    called_back = any(f.starter == MISSED_CALL_STARTER for f in live if f.id in before)
    for follow_up in live:
        if follow_up.id in before:
            continue
        if called_back and follow_up.starter == MISSED_CALL_STARTER:
            continue
        trigger = follow_up.trigger
        assert isinstance(trigger, d.CallEndedTrigger)
        if trigger.calls not in ("both", direction):
            continue
        if trigger.agent_ids is not None and (
            call[1] is None or UUID(str(call[1])) not in trigger.agent_ids
        ):
            continue
        if trigger.campaign_ids is not None and (
            call[10] is None or UUID(str(call[10])) not in trigger.campaign_ids
        ):
            continue
        if trigger.inbound_line_ids is not None and (
            call[11] is None or UUID(str(call[11])) not in trigger.inbound_line_ids
        ):
            continue
        if trigger.outcomes is not None and not keys & set(trigger.outcomes):
            continue
        if trigger.answers is not None and not (
            await standing.undecided(session, call_id)
            and await standing.may_start_deciding(
                session, tenant_id=tenant_id, phone_e164=str(phone), now=datetime.now(UTC)
            )
        ):
            continue
        result = await start_run(
            session,
            tenant_id=tenant_id,
            follow_up=follow_up,
            lead_id=UUID(str(call[2])) if call[2] is not None else None,
            phone_e164=str(phone),
            trigger_ref=f"call:{call_id}",
            started_call_id=call_id,
        )
        if result.run is not None:
            started.append(result.run.id)
            called_back = called_back or follow_up.starter == MISSED_CALL_STARTER
    return started


async def _started_by_call(
    session: AsyncSession, follow_up_ids: list[UUID], *, call_id: UUID
) -> set[UUID]:
    """The Follow-ups this call already started a run of. Asked rather than left to the
    unique index, which keys on the lead: a call read late may have gained one since."""
    if not follow_up_ids:
        return set()
    rows = (
        (
            await session.execute(
                text(
                    "SELECT DISTINCT r.follow_up_id FROM follow_up_runs r JOIN calls c "
                    "ON c.id = :cid WHERE r.follow_up_id = ANY(:ids) "
                    "AND r.started_at >= c.created_at AND r.trigger_ref = 'call:' || c.id::text"
                ),
                {"ids": follow_up_ids, "cid": call_id},
            )
        )
        .scalars()
        .all()
    )
    return {UUID(str(r)) for r in rows}


#: How many leads one Follow-up starts from a date in one tick; the rest start next tick.
DATE_STARTS_PER_TICK: Final = 200


def _date_start_filter(follow_up: LiveFollowUp, now: datetime) -> tuple[list[str], dict[str, Any]]:
    """`only_if` and `again` as SQL over `l`, so a date's page holds only leads that start.
    Checked in Python after the read instead, a page of refused leads would be read again
    every tick and the leads after it would never start. `start_run` still checks both;
    this only chooses the page. A lead keeps no source id, so a source condition (refused
    at publish for this trigger) matches nobody, as `matches_only_if` would answer."""
    clauses: list[str] = []
    params: dict[str, Any] = {}
    only_if = follow_up.trigger.only_if
    if only_if is not None:
        if only_if.source_ids is not None:
            clauses.append("AND FALSE ")
        if only_if.lead_status is not None:
            clauses.append("AND l.status = ANY(:only_status) ")
            params["only_status"] = list(only_if.lead_status)
        if only_if.field is not None:
            matched = in_callers_words(
                "l", ":only_key", "lower(btrim({value})) = lower(btrim(:only_value))"
            )
            clauses.append(f"AND {matched} ")
            params["only_key"] = only_if.field.key
            params["only_value"] = only_if.field.equals
    again = follow_up.settings.again
    if again != "after_last":
        window = (
            "" if again == "never" else "AND (a.ended_at IS NULL OR a.ended_at > :again_since) "
        )
        clauses.append(
            "AND NOT EXISTS (SELECT 1 FROM follow_up_runs a WHERE a.follow_up_id = :fid "
            f"AND a.lead_id = l.id {window}) "
        )
        if again != "never":
            params["again_since"] = now - AGAIN_WINDOW
    return clauses, params


async def start_for_dates(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """`lead_date` Follow-ups whose date falls due today (IST) at or after their time:
    each lead starts once per date (`trigger_ref` = `<field>:<date>`).

    One that comes AFTER its date (three days after a visit) is also started a day late, for
    workers that were down from its time until past midnight. One before or on the date is not:
    "your visit is tomorrow", said a day late, is wrong."""
    today = _ist_date(now)
    count = 0
    for follow_up in await live_follow_ups(session, "lead_date"):
        trigger = follow_up.trigger
        assert isinstance(trigger, d.LeadDateTrigger)
        if now >= at_ist(today, trigger.at):
            count += await _start_for_date(
                session, tenant_id=tenant_id, follow_up=follow_up, due_day=today, now=now
            )
        if trigger.offset_days > 0:
            count += await _start_for_date(
                session,
                tenant_id=tenant_id,
                follow_up=follow_up,
                due_day=today - timedelta(days=1),
                now=now,
                missed=True,
            )
    return count


async def _start_for_date(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    follow_up: LiveFollowUp,
    due_day: date,
    now: datetime,
    missed: bool = False,
) -> int:
    """`missed` starts only what should have started then: the Follow-up was live as it is now,
    and the lead was as it is now, when the time came."""
    trigger = follow_up.trigger
    assert isinstance(trigger, d.LeadDateTrigger)
    target = due_day - timedelta(days=trigger.offset_days)
    ref = f"{trigger.field}:{target.isoformat()}"
    clauses, params = _date_start_filter(follow_up, now)
    if missed:
        clauses.append(
            "AND l.updated_at < :due AND EXISTS (SELECT 1 FROM follow_ups f "
            "WHERE f.id = :fid AND f.updated_at < :due) "
        )
        params["due"] = at_ist(due_day, trigger.at)
    rows = (
        await session.execute(
            text(
                "SELECT l.id, l.phone_e164 FROM leads l WHERE l.deleted_at IS NULL "
                "AND left(l.data->>:field, 10) = :day AND NOT EXISTS (SELECT 1 FROM "
                "follow_up_runs r WHERE r.follow_up_id = :fid AND r.lead_id = l.id AND "
                "(r.trigger_ref = :ref OR r.status IN ('running', 'waiting'))) "
                + "".join(clauses)
                + "ORDER BY l.id LIMIT :n"
            ),
            {
                **params,
                "field": trigger.field,
                "day": target.isoformat(),
                "fid": follow_up.id,
                "ref": ref,
                "n": DATE_STARTS_PER_TICK,
            },
        )
    ).all()
    count = 0
    for lead_id, phone in rows:
        result = await start_run(
            session,
            tenant_id=tenant_id,
            follow_up=follow_up,
            lead_id=UUID(str(lead_id)),
            phone_e164=str(phone),
            trigger_ref=ref,
            now=now,
        )
        count += result.run is not None
    return count


# --- sweeps --------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Due:
    run_id: UUID
    #: Changes whenever the run is due again, so a queued job is never deduplicated against
    #: an earlier one for a different step.
    token: str


async def due_runs(session: AsyncSession, *, limit: int) -> list[Due]:
    """Runs of live Follow-ups due now, or claimed by a worker that went quiet."""
    rows = (
        await session.execute(
            text(
                "SELECT r.id, r.step_id, r.attempt, "
                "floor(extract(epoch FROM coalesce(r.wake_at, r.updated_at)))::bigint "
                "FROM follow_up_runs r JOIN follow_ups f ON f.id = r.follow_up_id "
                "WHERE f.status = 'live' AND ((r.status = 'waiting' AND r.wake_at <= now()) OR "
                "(r.status = 'running' AND r.updated_at < now() - make_interval(secs => :stale))) "
                "ORDER BY r.wake_at NULLS FIRST LIMIT :n"
            ),
            {"n": limit, "stale": STALE_CLAIM.total_seconds()},
        )
    ).all()
    return [Due(UUID(str(r[0])), f"{r[1]}:{r[2]}:{r[3]}") for r in rows]


async def wake_for_changed_dates(session: AsyncSession) -> int:
    """Runs asleep until a lead's date, whose lead changed since they went to sleep, are due
    now: `_wait` reads the date again and sleeps on, or goes on when the date moved nearer."""
    woken = await session.execute(
        text(
            "UPDATE follow_up_runs r SET wake_at = now(), updated_at = now() "
            "FROM leads l, follow_up_versions v, follow_ups f "
            "WHERE l.id = r.lead_id AND v.id = r.version_id AND f.id = r.follow_up_id "
            "AND f.status = 'live' AND r.status = 'waiting' AND r.wake_at > now() "
            "AND l.updated_at > r.updated_at AND EXISTS (SELECT 1 FROM "
            "jsonb_array_elements(v.steps) s WHERE s->>'id' = r.step_id "
            "AND s->>'until_field' IS NOT NULL)"
        )
    )
    return rowcount_of(woken)


async def end_overdue(session: AsyncSession) -> int:
    """`settings.max_days` passed: the run ends."""
    return await stop_runs(
        session,
        where=(
            "r.started_at < now() - make_interval(days => "
            "coalesce((v.settings->>'max_days')::int, CAST(:default_days AS int)))"
        ),
        params={"default_days": d.MAX_DAYS_DEFAULT},
        reason="max_days",
    )


async def settle_orphans(session: AsyncSession, *, limit: int) -> list[UUID]:
    """Runs waiting at a call step with nothing left that could move them: every call-back
    of the step is settled (missed, failed, cancelled) and no placed call is still open.
    They leave the step `not_reached`, or by the call's outcome if the call ended and its
    outcome never reached the run. Returns the runs to drive."""
    rows = (
        await session.execute(
            text(
                f"SELECT {_RUN_COLUMNS} FROM follow_up_runs r "
                "JOIN follow_ups f ON f.id = r.follow_up_id "
                "WHERE f.status = 'live' AND r.status = 'waiting' AND r.wake_at IS NULL "
                "AND r.updated_at < now() - make_interval(secs => :quiet) "
                "AND NOT EXISTS (SELECT 1 FROM scheduled_callbacks c WHERE c.status IN "
                "('scheduled', 'dialing') AND left(c.source_execution_id, 10) = 'follow-up:' "
                "AND split_part(c.source_execution_id, ':', 2) = r.id::text) "
                "AND NOT EXISTS (SELECT 1 FROM lead_call_holds h WHERE h.lead_id = r.lead_id "
                "AND h.status = 'held') "
                "AND (r.waiting_call_id IS NULL OR EXISTS (SELECT 1 FROM calls k WHERE "
                "k.id = r.waiting_call_id AND k.status NOT IN ('queued', 'ringing', "
                "'in_progress') AND k.updated_at < now() - make_interval(secs => :quiet))) "
                "ORDER BY r.updated_at LIMIT :n FOR UPDATE OF r SKIP LOCKED"
            ),
            {"quiet": ORPHAN_AFTER.total_seconds(), "n": limit},
        )
    ).all()
    moved: list[UUID] = []
    for row in rows:
        run = _run(row)
        if run.waiting_call_id is not None:
            moved.extend(await on_call_ended(session, call_id=run.waiting_call_id))
            continue
        follow = await version(session, run.version_id)
        step = d.step_by_id(follow.steps, run.step_id)
        if not isinstance(step, d.CallStep):
            continue
        await record(
            session, run, step_id=step.id, kind="call", result="not_placed", attempt=run.attempt
        )
        await advance(session, run, follow.steps, exit_name="not_reached")
        moved.append(run.id)
    # One nothing here could move goes behind the others: read oldest first, `limit` of them
    # would be the whole read for ever.
    await session.execute(
        text(
            "UPDATE follow_up_runs SET updated_at = now() WHERE id = ANY(:ids) "
            "AND status = 'waiting' AND wake_at IS NULL"
        ),
        {"ids": [_run(row).id for row in rows if _run(row).id not in moved]},
    )
    return moved


__all__ = [
    "CALLBACK_PREFIX",
    "CALL_ENDED_JOB",
    "DATE_STARTS_PER_TICK",
    "DO_NOT_CALL_RULES",
    "DRIVE_JOB",
    "STALE_CALLBACK_REASON",
    "CallbackRef",
    "Due",
    "LiveFollowUp",
    "Run",
    "StepResult",
    "advance",
    "again_refused",
    "already_had",
    "apply",
    "at_ist",
    "book_next_try",
    "book_retry",
    "call_again_from_the_step",
    "call_answered_elsewhere",
    "call_called_off",
    "call_plan",
    "call_refused",
    "callback_held_until",
    "callback_key",
    "callback_still_wanted",
    "drive",
    "due_runs",
    "end_overdue",
    "end_reason_for_refusal",
    "end_run",
    "execute_in_session",
    "held_run",
    "hold_for_callback",
    "hours_plan",
    "last_tried_at",
    "link_run_to_call",
    "live_follow_ups",
    "load_run",
    "matches_only_if",
    "matching_new_lead_follow_up",
    "new_lead_follow_up",
    "new_lead_steps",
    "on_call_ended",
    "parse_callback_key",
    "record",
    "settle_orphans",
    "start_for_call",
    "start_for_dates",
    "start_run",
    "stop_everywhere",
    "stop_for_call",
    "stop_for_phones",
    "stop_for_reply",
    "stop_for_won_lost",
    "stop_runs",
    "template_values",
    "version",
    "wait_on_call",
    "when_open_again",
]
