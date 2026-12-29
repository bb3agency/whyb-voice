"""What a minute of call costs us, added up every hour and watched every morning (D-1325).

`billing/call_costs` says why the sums are kept. Each account is read in its own session and
nothing is stored until every one was read: a table missing one account's calls would show a cheaper
or a dearer month than there was. Two months are made again each time, because a late report or a
summary written after a call adds to a day already counted.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.billing import call_costs
from apps.api.billing.call_costs import Part, Rise
from apps.api.billing.plans import billing_month_of_ist_date, ist_month_window
from apps.api.billing.rates import ROUNDING, voice_tier_label
from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session

log = get_logger(__name__)

#: A minute no other walk over every client fires in (`tests/job_registration_test.py`).
REFRESH_MINUTE: Final = 0
#: After the hour's own refresh, so the week judged ends last night.
CHECK_HOUR_IST: Final = 9
CHECK_MINUTE: Final = 13
ROSE: Final = "call_cost_rose"

#: Before the first call anybody made.
_BEGINNING: Final = datetime(2020, 1, 1, tzinfo=UTC)
#: Accounts still open, and those closed inside the days being made again: we paid for their calls.
_ACCOUNTS: Final = (
    "SELECT id FROM organizations WHERE deleted_at IS NULL OR deleted_at >= :since ORDER BY id"
)
_PAISE: Final = Decimal("0.01")

PART_NAMES: Final[dict[Part, str]] = {
    "voice": "the voice",
    "service": "the phone line and call service",
    "thinking": "the model's thinking",
    "hearing": "hearing the caller",
    "after": "the work after a call",
}


async def _since() -> datetime:
    """The first day to make again: the start of last month, or of everything on the first run."""
    async with untenanted_session() as session:
        held = await session.scalar(text("SELECT 1 FROM platform_call_costs LIMIT 1"))
    if held is None:
        return _BEGINNING
    today = call_costs.ist_today(datetime.now(UTC))
    last_month = today.replace(day=1) - timedelta(days=1)
    return ist_month_window(billing_month_of_ist_date(last_month))[0]


async def refresh_call_costs(ctx: dict[str, Any]) -> str:
    del ctx
    since, until = await _since(), datetime.now(UTC)
    async with admin_session() as directory:
        accounts = [
            UUID(str(row))
            for row in (await directory.execute(text(_ACCOUNTS), {"since": since})).scalars()
        ]
    days: call_costs.DayCosts = {}
    for tenant_id in accounts:
        async with tenant_session(tenant_id) as session:
            call_costs.add_days(
                days,
                await call_costs.tenant_day_costs(
                    session, tenant_id=tenant_id, since=since, until=until
                ),
            )
    async with untenanted_session() as session:
        await call_costs.replace_days(session, days, since=call_costs.ist_today(since))
    return f"accounts={len(accounts)} days={len(days)}"


def _said(rise: Rise) -> str:
    what = "a minute" if rise.part is None else PART_NAMES[rise.part]
    now, usual = (
        (value or Decimal(0)).quantize(_PAISE, rounding=ROUNDING)
        for value in (rise.change.now, rise.change.before)
    )
    reason = {
        "price": " The price we pay for it went up.",
        "use": " Each minute used more of it at the same price.",
    }.get(rise.change.because or "", "")
    return (
        f"On {voice_tier_label(rise.kind)}, {what} cost {now} rupees a minute from "
        f"{rise.first.isoformat()} to {rise.last.isoformat()}, usually {usual} "
        f"({rise.pct}% more).{reason}"
    )


async def check_call_costs(ctx: dict[str, Any]) -> str:
    """Tell an operator when a minute costs more than it usually does. Once each morning, and one
    message for everything that rose: they are read together."""
    del ctx
    settings = get_settings()
    today = call_costs.ist_today(datetime.now(UTC))
    async with untenanted_session() as session:
        days, _ = await call_costs.held_days(
            session, since=call_costs.recent_and_usual(today)[1].first
        )
    found = call_costs.rises(
        days,
        today=today,
        over_pct=Decimal(settings.call_cost_rise_pct),
        min_minutes=Decimal(settings.call_cost_rise_min_minutes),
    )
    if not found:
        resolve_alert("CORE_LOGIC", ROSE)
        return "as_usual"
    alert(
        "CORE_LOGIC",
        ROSE,
        detail=" ".join(_said(rise) for rise in found[:3])
        + " Open Money, Cost per minute, for the calls behind it.",
    )
    return f"rose:{len(found)}"


__all__ = [
    "CHECK_HOUR_IST",
    "CHECK_MINUTE",
    "REFRESH_MINUTE",
    "ROSE",
    "check_call_costs",
    "refresh_call_costs",
]
