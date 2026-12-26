"""One healer item per call mistake a person has to decide about (D-1156).

Hourly, off the cases the operator reads (`agents/repair_cases`). A mistake opens ONE item when the
automatic repairs of it are used up on an agent, or when several agents make it and one rule was
proved against it: never one per call or per agent, because a mistake has one cause wherever it
shows, and never while the healer is still trying. The item says what callers hear, what was tried
and what came of it, and proposes a rule to accept.

Nobody has to close it: it closes once nothing is left to decide, because calls stopped showing the
mistake, a repair went in, or a person decided. An item a person closed opens again only for calls
after that. Every operator is then told by email, and the founder by WhatsApp where it is set up
(`workers/mistake_notices`).
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Sequence
from datetime import UTC, datetime
from typing import Any, Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents import repair_cases
from apps.api.agents.call_mistakes import LESSONS
from apps.api.agents.mistake_board import ITEM_PLAYBOOK, ITEM_TRIGGER, item_key
from apps.api.agents.repair_cases import Ask, Case, CaseCall
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.db.session import admin_session, untenanted_session
from apps.api.healer import incidents, ledger
from apps.api.healer.playbooks import may_run
from apps.workers.mistake_notices import tell_operators

log = get_logger(__name__)

SWEEP_MINUTE: Final = 47
#: Raised once when an item opens, so the operator hears of it by the usual alarm path.
NEEDS_YOU: Final = "call_mistake_needs_you"
#: When the healer's minute tick next claims an open item, only to leave it waiting. Never
#: null: a null is claimed first, ahead of repairs that can act.
NEXT_LOOK_S: Final = 24 * 60 * 60
#: Calls and tries named in the ledger row, newest first: enough to read, and inside its length.
CALLS_NAMED: Final = 3
TRIES_NAMED: Final = 5


async def _last_closed(session: AsyncSession) -> dict[str, datetime]:
    rows = await session.execute(
        text(
            "SELECT dedupe_key, max(resolved_at) FROM heal_incidents WHERE playbook = :p "
            "AND resolved_at IS NOT NULL GROUP BY dedupe_key"
        ),
        {"p": ITEM_PLAYBOOK},
    )
    return {str(key): at for key, at in rows}


def item_detail(ask: Ask, calls: Sequence[CaseCall]) -> str:
    """What the ledger keeps of why the item opened: the mistake, how often, and each try."""
    tried = [
        f"{heal.rule_key}:{heal.ended_because or heal.state}"
        for case in ask.cases
        for heal in case.tries
    ]
    return (
        f"kind={ask.kind} calls={len(calls)} agents={len(ask.cases)}"
        f"{' (several agents: our own rules)' if ask.everyone else ''}; tried: "
        f"{', '.join(tried[:TRIES_NAMED]) or 'nothing could be'}; newest calls: "
        + ", ".join(str(c.call_id) for c in calls[:CALLS_NAMED])
    )


async def _open_item(session: AsyncSession, ask: Ask, calls: Sequence[CaseCall]) -> bool:
    incident_id, opened = await incidents.open_incident(
        session,
        key=item_key(ask.kind),
        playbook=ITEM_PLAYBOOK,
        trigger_code=ITEM_TRIGGER,
        scope="platform",
    )
    if not opened:
        return False
    incident = await incidents.read_incident(session, incident_id)
    assert incident is not None
    await incidents.advance(session, incident, state="escalated", next_in_s=NEXT_LOOK_S)
    await ledger.record(
        session,
        playbook=ITEM_PLAYBOOK,
        step="escalate",
        outcome="ok",
        incident_id=incident_id,
        detail=item_detail(ask, calls),
    )
    return True


def _closing(kind: str, cases: Sequence[Case]) -> tuple[str, str]:
    """(outcome, why) an item closes with: `verified` where calls showed the mistake gone,
    `no_longer_judged` where no case of it is left to judge by (the engine changed, or its agents
    are gone), else `repairing`, because the healer is at work on it again."""
    own = [c for c in cases if c.kind == kind]
    if not own:
        return "no_longer_judged", "no call on the voice engine in use shows it"
    if all(c.state == "fixed" for c in own):
        return "verified", "calls stopped showing it"
    return "repairing", "a repair is in or under way"


async def _close_item(session: AsyncSession, kind: str, cases: Sequence[Case]) -> bool:
    incident = await incidents.open_for(session, item_key(kind))
    if incident is None:
        return False
    outcome, why = _closing(kind, cases)
    closed = await incidents.advance(
        session, incident, state="resolved", next_in_s=None, outcome=outcome
    )
    if closed:
        await ledger.record(
            session,
            playbook=ITEM_PLAYBOOK,
            step="verify",
            outcome="ok" if outcome == "verified" else "skipped",
            incident_id=incident.id,
            detail=f"kind={kind}: {why}",
        )
    return closed


async def sync_items(cases: Sequence[Case], asks: Sequence[Ask]) -> Counter[str]:
    tally: Counter[str] = Counter()
    by_kind = {ask.kind: ask for ask in asks}
    opened: list[tuple[Ask, int]] = []
    async with untenanted_session() as session:
        last_closed = await _last_closed(session)
        for kind in LESSONS:
            ask = by_kind.get(kind)
            if ask is None:
                tally["closed"] += await _close_item(session, kind, cases)
                continue
            since = last_closed.get(item_key(kind))
            calls = sorted(
                (c for case in ask.cases for c in case.calls if since is None or c.at > since),
                key=lambda c: c.at,
                reverse=True,
            )
            if calls and await _open_item(session, ask, calls):
                opened.append((ask, len(calls)))
    for ask, count in opened:
        tally["opened"] += 1
        alert(
            "WORKER_STALL",
            NEEDS_YOU,
            detail=(
                f"{LESSONS[ask.kind].label}: callers heard it on {count} call(s) and the "
                "automatic repairs did not settle it. Decide it on Operations, Call mistakes."
            ),
            reason=ask.kind,
            episode=ask.kind,
        )
    return tally


async def watch_call_mistakes(ctx: dict[str, Any]) -> str:
    """THE CRON. A failed hour is the next hour's work: the cases are read afresh every time."""
    if not may_run(ITEM_PLAYBOOK):
        return "skipped:healer_paused"
    async with admin_session() as session:
        cases, asks = await repair_cases.read_asks(session, now=datetime.now(UTC))
    tally = await sync_items(cases, asks)
    # Also what the script healer handed over since the last hour, and what nobody could be told.
    await tell_operators()
    log.info("call_mistake_watch", extra={"opened": tally["opened"], "closed": tally["closed"]})
    return f"opened={tally['opened']} closed={tally['closed']}"


__all__ = ["NEEDS_YOU", "SWEEP_MINUTE", "item_detail", "sync_items", "watch_call_mistakes"]
