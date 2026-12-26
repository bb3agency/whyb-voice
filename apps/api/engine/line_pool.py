"""The lines every client's calls share, read once: what is on, what is free, and who is given the
next ones (D-1210).

`read_pool` is the only account of it. The dial's line check (`agents/service.dispatch_call`) reads
it under the lock every dial takes, the dispatch pass budgets with it, and the campaign's page and
the console show it, so none can disagree with the calls themselves: it is worked out from the
calls each time, and there is no counter that could drift from them.

WHAT IS COUNTED. Two limits, each with its own count. Our call loop (or Bolna) runs so many calls
at once; a caller put through to a person has left it. The phone company allows so many lines, and
that caller holds two. Lines the phone company counted at its last comparison that no call of ours
explains are taken as well (`line_capacity.Capacity.unexplained`).

WHAT IS KEPT FOR CALLERS. The larger of the lines kept for people ringing in and one more than the
callers on now, so the next caller always finds a line. Nothing here is asked when somebody rings
in: a caller is never refused for the sake of the guarantee.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import UTC, date, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.config import Settings
from whyb_shared.engine_scope import engine_of_handle

from apps.api.core.settings import get_settings
from apps.api.engine.acting import acting_engine_name, handle_pattern
from apps.api.engine.dial_lines import (
    LIVE_LINE_HORIZON,
    engine_concurrency_cap,
    inbound_line_reserve,
)
from apps.api.engine.line_capacity import carrier_setting, read_capacity
from apps.api.engine.line_sharing import Sharer, deal, even_shares

#: How long a person claimed for a call that has not been written yet counts as waiting for a line:
#: `campaign_dispatch.TICK_LEASE_TTL_S`, the longest the pass that claimed them can go on.
CLAIMED_FOR: Final = timedelta(seconds=330)

_SCAN_SQL: Final = text(
    "SELECT scanned_tenant_id, facts FROM call_line_scan(make_interval(secs => :horizon), "
    "make_interval(secs => :claim), :held, CAST(:only AS uuid))"
)


@dataclass(frozen=True, slots=True)
class WaitingCampaign:
    id: UUID
    #: Its calls on now.
    on: int
    #: More it would place now if it had the lines.
    wants: int


@dataclass(frozen=True, slots=True)
class ClientLines:
    id: UUID
    inbound: int
    outbound: int
    #: The most calls at once it may have, in and out.
    most: int
    since: float
    callbacks: int
    campaigns: tuple[WaitingCampaign, ...]

    @property
    def on(self) -> int:
        return self.inbound + self.outbound

    @property
    def wants(self) -> int:
        return self.callbacks + sum(c.wants for c in self.campaigns)

    def sharer(self, *, at_least: int = 0) -> Sharer:
        return Sharer(self.id, self.on, max(self.wants, at_least), self.most, self.since)


@dataclass(frozen=True, slots=True)
class LinePool:
    #: Calls at once the account can have, in and out.
    lines: int
    #: Lines calls out may not use now.
    kept: int
    #: Calls on now, in and out, and the phone lines they hold.
    calls_on: int
    phone_lines: int
    #: Dials that may start now.
    free: int
    #: The phone company refused a dial for its limit a moment ago.
    paused: bool
    guaranteed: int
    clients: Mapping[UUID, ClientLines] = field(default_factory=dict)

    @property
    def outbound_most(self) -> int:
        return max(0, self.lines - self.kept)

    def dealt(self, *, dialling: UUID | None = None) -> dict[UUID, int]:
        """The free lines, dealt. `dialling`: a client about to place a call, whatever the scan
        found waiting: a button pressed is no campaign's."""
        return deal(
            (c.sharer(at_least=int(c.id == dialling)) for c in self.clients.values()),
            self.free,
            guaranteed=self.guaranteed,
        )

    def share_of(self, client: UUID, *, wanting: int) -> int:
        """The calls out this client would come to if it wanted `wanting` and every line now on
        were dealt again."""
        sharers = [
            (c.sharer(at_least=wanting - c.outbound if c.id == client else 0), c.inbound)
            for c in self.clients.values()
        ]
        return even_shares(sharers, self.outbound_most, guaranteed=self.guaranteed).get(client, 0)

    def short_of_guarantee(self) -> list[UUID]:
        """Clients waiting below their guarantee when the lines could not give every waiting client
        its own, even with every call now on ended. Empty when they only have to wait their turn."""
        needed = 0
        below: list[UUID] = []
        for c in self.clients.values():
            floor = min(self.guaranteed, c.most)
            needed += min(max(0, floor - c.inbound), c.outbound + c.wants)
            if c.wants and c.on < floor:
                below.append(c.id)
        return below if needed > self.outbound_most else []


def _open(hours: Any, holidays: list[str] | None, now_ist: datetime) -> bool:
    # Imported here: `campaigns.service` reads this package at import.
    from apps.api.campaigns.service import campaign_hours_open

    if now_ist.date() in {date.fromisoformat(day) for day in holidays or ()}:
        return False
    return campaign_hours_open(hours if isinstance(hours, dict) else None, now_ist)


def _most(cfg: Settings, facts: Mapping[str, Any]) -> int:
    chosen, plan = facts.get("chosen"), facts.get("plan")
    most = cfg.client_lines_most if chosen is None else int(chosen)
    if plan is not None:
        most = min(most, int(plan))
    if acting_engine_name() == "pipecat":
        from apps.api.engine.business_places import share_of_loop

        most = min(most, share_of_loop(cfg))
    return max(0, most)


def _client(
    cfg: Settings, tenant_id: UUID, facts: Mapping[str, Any], *, now_ist: datetime
) -> ClientLines:
    from apps.api.compliance.service import within_calling_hours

    lines = facts["lines"]
    inbound = sum(int(row["calls"]) for row in lines if row["in"]) + int(facts["relayed"])
    outbound = sum(int(row["calls"]) for row in lines if not row["in"])
    engine = acting_engine_name()
    campaigns = []
    for row in facts["campaigns"]:
        ref = str(row["ref"])
        # One that holds no engine agent we can reach is made one on the selected engine.
        home = (engine_of_handle(ref, selected=cfg.engine) if ref else None) or cfg.engine
        may = (
            home == engine
            and not row["held"]
            and _open(row["hours"], facts.get("holidays"), now_ist)
        )
        free = max(0, int(row["slider"]) - int(row["on"]))
        campaigns.append(
            WaitingCampaign(
                UUID(str(row["id"])), int(row["on"]), min(free, int(row["due"])) if may else 0
            )
        )
    return ClientLines(
        id=tenant_id,
        inbound=inbound,
        outbound=outbound,
        most=_most(cfg, facts),
        since=float(facts.get("last_dial") or 0.0),
        callbacks=int(facts["callbacks"]) if within_calling_hours(now_ist) else 0,
        campaigns=tuple(campaigns),
    )


async def _scan(session: AsyncSession, only: UUID | None) -> list[tuple[UUID, dict[str, Any]]]:
    from apps.api.callbacks.service import CAMPAIGN_PAUSED_RULE

    rows = await session.execute(
        _SCAN_SQL,
        {
            "horizon": LIVE_LINE_HORIZON.total_seconds(),
            "claim": CLAIMED_FOR.total_seconds(),
            "held": CAMPAIGN_PAUSED_RULE,
            "only": only,
        },
    )
    return [(UUID(str(row[0])), row[1]) for row in rows]


def _phone_lines(scanned: list[tuple[UUID, dict[str, Any]]]) -> int:
    return sum(
        sum(int(row["legs"]) for row in facts["lines"]) + int(facts["relayed_legs"])
        for _tenant, facts in scanned
    )


async def phone_lines_on(session: AsyncSession) -> int:
    """The phone lines our calls hold now, over every client, as the phone company counts them."""
    return _phone_lines(await _scan(session, None))


async def clients_relaying(session: AsyncSession) -> list[UUID]:
    """The clients whose own phone is on the line with a caller of theirs now."""
    return [tenant for tenant, facts in await _scan(session, None) if int(facts["relayed_legs"])]


async def read_pool(
    session: AsyncSession, *, outbound: int, dialling: UUID | None = None
) -> LinePool:
    """`outbound`: the most calls out by the settings alone (`dial_lines.outbound_line_pool`).
    `dialling`: a client that is in the answer whether or not it has anything on. Answers for the
    engine being acted on; run in any session, whose own client is put back."""
    from apps.api.compliance import service as compliance_clock

    cfg = get_settings()
    now = datetime.now(UTC)
    now_ist = compliance_clock.ist_now()
    capacity = await read_capacity(session)
    scanned = await _scan(session, dialling)
    clients = {
        tenant_id: _client(cfg, tenant_id, facts, now_ist=now_ist) for tenant_id, facts in scanned
    }
    ours = re.compile(handle_pattern(acting_engine_name()))
    on_engine = {True: 0, False: 0}
    for _tenant, facts in scanned:
        for row in facts["lines"]:
            if row["on_loop"] and ours.search(str(row["ref"])):
                on_engine[bool(row["in"])] += int(row["calls"])
    calls_on = on_engine[True] + on_engine[False]
    phone_lines = _phone_lines(scanned)

    cap = engine_concurrency_cap(cfg)
    settled = cfg.carrier_concurrency if cap is None else cap
    floor = inbound_line_reserve(settled, cfg.inbound_reserved_lines, cfg.inbound_reserve_ratio)
    lines = outbound + floor if outbound else settled
    limit = carrier_setting(cfg)
    paused = False
    room = lines - calls_on
    if limit is not None:
        carrier_lines = capacity.carrier_lines(limit, now)
        taken = phone_lines + capacity.unexplained(now)
        room = min(room, carrier_lines - taken)
        lines = min(lines, carrier_lines)
        paused = capacity.paused(now)
    kept = max(capacity.kept_for_callers(lines, floor, now), on_engine[True] + 1)
    free = 0 if paused or outbound <= 0 else max(0, room - (kept - on_engine[True]))
    return LinePool(
        lines=lines,
        kept=min(kept, lines),
        calls_on=calls_on,
        phone_lines=phone_lines,
        free=free,
        paused=paused,
        guaranteed=cfg.client_lines_guaranteed,
        clients=clients,
    )


__all__ = [
    "CLAIMED_FOR",
    "ClientLines",
    "LinePool",
    "WaitingCampaign",
    "clients_relaying",
    "phone_lines_on",
    "read_pool",
]
