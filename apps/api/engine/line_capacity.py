"""What we have measured of the lines every client shares: the phone company's real limit, its own
count of our lines, and how many our busiest hours need for callers (D-1210).

An operator sets what the lines should be; this row says what came back. Every dial reads it in its
line check (`engine/line_pool`), so a limit found by one process holds for all of them.

A REFUSAL AT THE LIMIT. Plivo refuses a dial over the account's lines outright: HTTP 403
"Concurrency Limit Breached" at the request, or hangup cause 5030 for one it had queued, "no ring,
no connection, no grace period", and advises to "retry after a short delay once active calls have
ended" (plivo.com/docs/voice/concepts/account-limits, read 26 Dec 2026). So every new dial waits
`PAUSE`. One refusal can be a race we lost; a second within `REFUSALS_WITHIN` while our own count
stood below the setting says the setting is above Plivo's real limit, and the count at which it
refused becomes the number worked to for `LOWERED_FOR`, after which the setting is tried again.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.config import Settings

from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.engine.acting import acting_engine_name

log = get_logger(__name__)

#: How long no dial goes out after the phone company refused one for its limit.
PAUSE: Final = timedelta(seconds=10)
REFUSALS_WITHIN: Final = timedelta(minutes=10)
REFUSALS_TO_LOWER: Final = 2
LOWERED_FOR: Final = timedelta(minutes=15)
#: How old the phone company's own count may be and still say anything about now.
COMPARISON_KEPT: Final = timedelta(minutes=12)
#: The same for the lines our busiest hours need, which one job works out every hour.
RESERVE_KEPT: Final = timedelta(days=2)

ALERT_LIMIT: Final = "carrier_limit_below_setting"


@dataclass(frozen=True, slots=True)
class Capacity:
    carrier_working: int | None = None
    carrier_working_until: datetime | None = None
    carrier_refused_at: datetime | None = None
    carrier_listed: int | None = None
    carrier_counted: int | None = None
    carrier_unread: int = 0
    carrier_compared_at: datetime | None = None
    inbound_lines: int | None = None
    inbound_busiest: Any = None
    inbound_at: datetime | None = None

    def carrier_lines(self, configured: int, now: datetime) -> int:
        """The phone company's lines to work with now."""
        until = self.carrier_working_until
        if self.carrier_working is None or until is None or until <= now:
            return configured
        return min(configured, self.carrier_working)

    def paused(self, now: datetime) -> bool:
        return self.carrier_refused_at is not None and now - self.carrier_refused_at < PAUSE

    def unexplained(self, now: datetime) -> int:
        """Lines the phone company counted that no call of ours did. They are taken all the same."""
        at = self.carrier_compared_at
        if at is None or now - at > COMPARISON_KEPT:
            return 0
        return max(0, (self.carrier_listed or 0) - (self.carrier_counted or 0))

    def kept_for_callers(self, lines: int, floor: int, now: datetime) -> int:
        """`floor` is the operator's. Our busiest hours can keep more, up to half of the lines:
        past that an operator has to buy lines or set the floor, not campaigns stop unasked."""
        if self.inbound_lines is None or self.inbound_at is None:
            return floor
        if now - self.inbound_at > RESERVE_KEPT:
            return floor
        return max(floor, min(self.inbound_lines, lines // 2))


_READ_SQL: Final = text(
    "SELECT carrier_working, carrier_working_until, carrier_refused_at, carrier_listed, "
    "carrier_counted, carrier_unread, carrier_compared_at, inbound_lines, inbound_busiest, "
    "inbound_at FROM call_capacity WHERE id = 1"
)


async def read_capacity(session: AsyncSession) -> Capacity:
    row = (await session.execute(_READ_SQL)).first()
    return Capacity() if row is None else Capacity(*row)


def carrier_setting(settings: Settings | None = None) -> int | None:
    """Plivo's lines when calls of the acting engine can ride our Plivo account, else None: we hold
    no source for Exotel's limit, and the fake rings nobody. A number stays on the carrier it was
    rented from, so on our own loop the account counts while we hold its keys, whichever carrier
    new numbers are rented on."""
    cfg = settings or get_settings()
    engine = acting_engine_name()
    if engine == "pipecat":
        on_plivo = cfg.carrier == "plivo" or bool(cfg.plivo_auth_id)
    else:
        on_plivo = engine == "bolna" and cfg.bolna_telephony_provider == "plivo"
    return cfg.plivo_max_concurrent_calls if on_plivo else None


async def note_lines_refused(*, counted: int, about_account: bool = True) -> None:
    """The phone company refused a call because its lines were full. `counted`: the lines we counted
    on, without the refused one. `about_account` is False for a refusal that proves nothing about
    the account's limit, which pauses and lowers nothing."""
    configured = get_settings().plivo_max_concurrent_calls
    now = datetime.now(UTC)
    async with untenanted_session() as session:
        row = (
            await session.execute(
                text(
                    "SELECT carrier_refusals, carrier_refusals_since, carrier_working, "
                    "carrier_working_until, carrier_refused_at FROM call_capacity "
                    "WHERE id = 1 FOR UPDATE"
                )
            )
        ).one()
        refusals, since, working, until, last = row
        # Calls refused inside one pause were sent before the first refusal was known: one finding.
        fresh = last is None or now - last >= PAUSE
        below = about_account and fresh and counted < configured
        recent = since is not None and now - since <= REFUSALS_WITHIN
        seen = (int(refusals) if recent else 0) + int(below)
        lower = below and seen >= REFUSALS_TO_LOWER
        held = working if until is not None and until > now else None
        number = max(1, counted) if held is None else max(1, min(int(held), counted))
        await session.execute(
            text(
                "UPDATE call_capacity SET carrier_refused_at = :now, carrier_refusals = :seen, "
                "carrier_refusals_since = CASE WHEN :recent THEN carrier_refusals_since "
                "ELSE CAST(:now AS timestamptz) END, "
                "carrier_working = CASE WHEN :lower THEN :number ELSE carrier_working END, "
                "carrier_working_until = CASE WHEN :lower THEN CAST(:until AS timestamptz) "
                "ELSE carrier_working_until END, updated_at = now() WHERE id = 1"
            ),
            {
                "now": now,
                "seen": seen,
                "recent": recent,
                "lower": lower,
                "number": number,
                "until": now + LOWERED_FOR,
            },
        )
    log.warning(
        "carrier_lines_refused",
        extra={"counted": counted, "configured": configured, "refusals": seen, "lowered": lower},
    )
    if lower:
        alert(
            "WORKER_STALL",
            ALERT_LIMIT,
            detail=f"Plivo refused {seen} calls for its limit on calls at once while we counted "
            f"{counted} line(s) on, and our setting is {configured}. We work with {number} for the "
            f"next {int(LOWERED_FOR.total_seconds() // 60)} minutes, then try the setting again. "
            "Compare it with Plivo's console (Organization settings, Account limits), and set it "
            "to that number or ask Plivo for more.",
            episode=ALERT_LIMIT,
        )


__all__ = [
    "ALERT_LIMIT",
    "COMPARISON_KEPT",
    "LOWERED_FOR",
    "PAUSE",
    "REFUSALS_TO_LOWER",
    "REFUSALS_WITHIN",
    "RESERVE_KEPT",
    "Capacity",
    "carrier_setting",
    "note_lines_refused",
    "read_capacity",
]
