"""Find the people whose "never call me" an earlier release did not hear, and file them if told to.

Run inside the workers container after a release that hears more ways to say it:

    python -m scripts.file_missed_optouts            # read only: counts them per client
    python -m scripts.file_missed_optouts --apply    # puts them on the do-not-call list

The words of a call are read once, when it ends, so a refusal that release did not know left the
person dialable: until 27 Dec 2026 several Telugu and Hindi ways of saying it were missed or heard
as "call me" (D-1262). This reads the stored words of every finished call with today's rules
(`compliance/optout.detect_opt_out`) and, with `--apply`, files each person as the reading of a
call does: the same list entry, evidence, audit and event to the client's systems
(`record_call_optout`), on the call they said it on.

Left alone: a person already on the list, a call whose words were erased or whose account is
closed or being erased, a call that cannot tell whose number it was, and a person the client took
off the list by hand since the call. That last is known from the opt-out record or the events feed;
a number the client added and removed by hand longer ago than the feed keeps is not recognised.

Safe to run again: a person filed is on the list. Prints counts and call ids, never a number or a
word (hard rule 6). Tenants are walked through `engine_agent_routes` (`pipeline.callable_tenants`),
each in its own session (hard rule 1).
"""

from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from typing import Final
from uuid import UUID

from apps.api.compliance.optout import (
    DETECTED_POST_CALL,
    OPTOUT_PURPOSE,
    OptOutSignal,
    detect_opt_out,
    record_call_optout,
)
from apps.api.compliance.service import DNC_REMOVABLE_SOURCES
from apps.api.core.platform_config import refresh as refresh_platform_config
from apps.api.core.queue import close_queue
from apps.api.db.session import tenant_session
from apps.api.integrations.events import DNC_ADDED_EVENT
from apps.api.ops.call_words_store import refresh_call_words
from apps.workers.pipeline import callable_tenants, opt_out_subject
from apps.workers.retention import REDACTED_MARK
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.events import TranscriptTurn

#: Calls whose words are held at once.
BATCH: Final = 100

_OPEN_ACCOUNT_SQL: Final = (
    "SELECT EXISTS (SELECT 1 FROM organizations o WHERE o.id = :tid AND o.deleted_at IS NULL "
    "AND o.status <> 'churned' AND NOT EXISTS "
    "(SELECT 1 FROM tenant_erasure_requests e WHERE e.tenant_id = o.id))"
)
_CALLS_SQL: Final = (
    "SELECT id, direction, from_e164, to_e164, caller_id_hidden, "
    "COALESCE(ended_at, created_at) FROM calls "
    "WHERE tenant_id = :tid AND id > :after AND status = 'completed' "
    "AND erased_subject_ref IS NULL ORDER BY id LIMIT :batch"
)
_WORDS_SQL: Final = (
    "SELECT call_id, idx, speaker, text FROM transcript_turns "
    "WHERE tenant_id = :tid AND call_id = ANY(:calls) AND text <> :mark ORDER BY call_id, idx"
)
#: Whether the number is on the client's list or ours; whether only in an entry the client may
#: delete again; and whether it was on the client's list, is not now, and the client took somebody
#: off since the call.
_STANDS_SQL: Final = (
    "SELECT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = :phone) AS listed, "
    "NOT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = :phone "
    "  AND (d.tenant_id IS NULL OR d.source <> ALL(:removable))) AS deletable, "
    "NOT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = :phone) "
    "AND (EXISTS (SELECT 1 FROM consent_ledger l WHERE l.tenant_id = :tid "
    "    AND l.phone_e164 = :phone AND l.purpose = :purpose AND l.status = 'withdrawn') "
    "  OR EXISTS (SELECT 1 FROM integration_events e WHERE e.tenant_id = :tid "
    "    AND e.event_type = :added AND e.data ->> 'phone' = :phone)) "
    "AND EXISTS (SELECT 1 FROM audit_log a WHERE a.tenant_id = :tid AND a.at > :said_at "
    "  AND (a.action = 'dnc.removed' OR a.action LIKE 'dnc.optout_restored.%')) AS taken_off"
)


@dataclass(frozen=True, slots=True)
class Missed:
    """One call on which somebody asked never to be called, as today's rules hear it."""

    call_id: UUID
    phone: str | None
    said_at: datetime
    signal: OptOutSignal


async def _missed_in(
    session: AsyncSession, tenant_id: UUID, after: UUID
) -> tuple[list[Missed], UUID | None]:
    """The refusals among the next `BATCH` calls, and where the page after them starts."""
    calls = (
        await session.execute(text(_CALLS_SQL), {"tid": tenant_id, "after": after, "batch": BATCH})
    ).all()
    words: dict[UUID, list[TranscriptTurn]] = {}
    rows = await session.execute(
        text(_WORDS_SQL),
        {"tid": tenant_id, "calls": [row[0] for row in calls], "mark": REDACTED_MARK},
    )
    for call_id, idx, speaker, said in rows:
        words.setdefault(call_id, []).append(
            TranscriptTurn(call_id=str(call_id), idx=idx, speaker=speaker, text=said)
        )
    found = [
        Missed(
            call_id,
            opt_out_subject(direction, caller, called, caller_id_hidden=bool(hidden)),
            said_at,
            signal,
        )
        for call_id, direction, caller, called, hidden, said_at in calls
        if (signal := detect_opt_out(words.get(call_id, []))) is not None
    ]
    return found, calls[-1][0] if len(calls) == BATCH else None


async def _file(session: AsyncSession, tenant_id: UUID, missed: Missed, *, apply: bool) -> str:
    """What becomes of one refusal: `on_the_list`, `taken_off_by_hand`, `number_unknown`, or
    `to_add` (`added` when it was filed). One on the client's own list already is `to_make_theirs`
    (`made_theirs`): the entry becomes the person's, which the client cannot delete."""
    if missed.phone is None:
        return "number_unknown"
    listed, deletable, taken_off = (
        await session.execute(
            text(_STANDS_SQL),
            {
                "tid": tenant_id,
                "phone": missed.phone,
                "removable": list(DNC_REMOVABLE_SOURCES),
                "purpose": OPTOUT_PURPOSE,
                "added": DNC_ADDED_EVENT,
                "said_at": missed.said_at,
            },
        )
    ).one()
    if listed and not deletable:
        return "on_the_list"
    if taken_off:
        return "taken_off_by_hand"
    if not apply:
        return "to_make_theirs" if listed else "to_add"
    await record_call_optout(
        session,
        tenant_id=tenant_id,
        raw_phone=missed.phone,
        call_id=missed.call_id,
        detected_by=DETECTED_POST_CALL,
        signal=missed.signal,
    )
    return "made_theirs" if listed else "added"


async def file_tenant(tenant_id: UUID, *, apply: bool) -> tuple[Counter[str], list[UUID]]:
    """One client's refusals by what became of them, and the calls of the people added (or who
    would be). A person who said it on several calls is counted once, on the first."""
    tally: Counter[str] = Counter()
    calls: list[UUID] = []
    async with tenant_session(tenant_id) as session:
        if not await session.scalar(text(_OPEN_ACCOUNT_SQL), {"tid": tenant_id}):
            return Counter(account_closed=1), []
    seen: set[str] = set()
    taken_off: set[str] = set()
    after: UUID | None = UUID(int=0)
    while after is not None:
        async with tenant_session(tenant_id) as session:
            page, after = await _missed_in(session, tenant_id, after)
        for missed in page:
            if missed.phone in seen:
                continue
            async with tenant_session(tenant_id) as session:
                became = await _file(session, tenant_id, missed, apply=apply)
            if missed.phone is not None and became == "taken_off_by_hand":
                # Asked again of their next call, which may be a refusal after that.
                taken_off.add(missed.phone)
                continue
            tally[became] += 1
            if became in ("to_add", "added"):
                calls.append(missed.call_id)
            if missed.phone is not None:
                seen.add(missed.phone)
    if left_off := len(taken_off - seen):
        tally["taken_off_by_hand"] = left_off
    return tally, calls


async def run(*, apply: bool, only_tenant: UUID | None) -> Counter[str]:
    total: Counter[str] = Counter()
    for tenant_id in [only_tenant] if only_tenant else await callable_tenants():
        tally, calls = await file_tenant(tenant_id, apply=apply)
        total += tally
        if set(tally) - {"account_closed", "on_the_list"}:
            print(f"client {tenant_id}: {_words(tally)}")
            for call_id in calls:
                print(f"  call {call_id}")
    print(f"all clients: {_words(total) or 'nobody was missed'}")
    if total["to_add"] and not apply:
        print("READ ONLY. Re-run with --apply to put them on the do-not-call list.")
    return total


def _words(tally: Counter[str]) -> str:
    return ", ".join(f"{name.replace('_', ' ')} {n}" for name, n in sorted(tally.items()))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tenant", type=UUID, default=None, help="only this client's calls")
    parser.add_argument("--apply", action="store_true", help="put them on the do-not-call list")
    return parser


async def _main() -> None:
    args = build_parser().parse_args()
    await refresh_platform_config(force=True)
    # The words listened for, as the console has them now.
    await refresh_call_words()
    try:
        await run(apply=args.apply, only_tenant=args.tenant)
    finally:
        await close_queue()


if __name__ == "__main__":
    asyncio.run(_main())
