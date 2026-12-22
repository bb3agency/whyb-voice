"""What Plivo billed us for Koyal speech, beside what we recorded: a day at a time (D-1174).

`GET TTS/Usage/` answers with running totals and takes no dates (www.plivo.com/docs/models/
text-to-speech `api/usage`, read 22 Dec 2026), so a reading is kept each day and a day is the
difference of two. Whether the totals are ever set back is not stated: one that is smaller than the
last is taken for a new beginning, and nothing is compared until the next.

OURS IS TWO COUNTS. A call's characters are in its cost rows, in `usage_events`; what the API has
spoken itself, voice samples and openings made ahead, is `koyal_voices.spoken_here`. A cost row is
counted by when it was WRITTEN, so a report that came days late is in one day and only one.
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Final
from uuid import UUID

from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.models import KoyalUsageReading
from apps.api.billing.plans import IST
from apps.api.billing.rates import ROUNDING
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine import koyal_voices
from apps.api.engine.own_stack import KOYAL_PROVIDER

#: Less than this many characters apart is nobody's bill: the delay measure speaks a few lines that
#: no record holds, and a reply Plivo refused was counted here and not there.
WORTH_TELLING: Final = 2_000
KEPT_DAYS: Final = 400
#: How far back a cost row written since the last reading may speak of.
_LATEST_REPORT: Final = timedelta(days=30)

_RECORDED: Final = text(
    "SELECT coalesce(sum(qty), 0) FROM usage_events "
    "WHERE created_at >= :since AND created_at < :until AND occurred_at >= :floor "
    "AND unit_type = 'other' AND meta->>'unit' = 'kchars' "
    "AND ((meta->>'kind' = 'backup_provider' AND meta->>'backup_component' = 'voice' "
    "AND meta->>'backup_provider' = :provider) "
    "OR (meta->>'kind' = 'late_report' AND starts_with(meta->>'paid_for', :paid)))"
)


async def recorded(since: datetime, until: datetime) -> int:
    """The Koyal characters in every account's cost rows written in the span, deleted accounts'
    too: what they used was billed."""
    span = {
        "since": since,
        "until": until,
        "floor": since - _LATEST_REPORT,
        "provider": KOYAL_PROVIDER,
        "paid": f"voice:{KOYAL_PROVIDER}:",
    }
    async with admin_session() as session:
        tenants: list[UUID] = list(
            (await session.execute(text("SELECT id FROM organizations ORDER BY id"))).scalars()
        )
    thousands = Decimal(0)
    for tenant_id in tenants:
        async with tenant_session(tenant_id) as session:
            thousands += Decimal((await session.execute(_RECORDED, span)).scalar_one())
    return int(thousands * 1000)


def gap_pct(billed: int, ours: int) -> Decimal:
    """Of the larger, so that a day only one side knows of is 100."""
    most = max(billed, ours)
    if not most:
        return Decimal(0)
    return (Decimal(abs(billed - ours)) / most * 100).quantize(Decimal("0.1"), rounding=ROUNDING)


def _too_far(billed: int, ours: int) -> bool:
    return (
        abs(billed - ours) >= WORTH_TELLING
        and gap_pct(billed, ours) > get_settings().koyal_usage_tolerance_pct
    )


@dataclass(frozen=True, slots=True)
class Reading:
    """One day's row, and whether this call wrote it."""

    row: KoyalUsageReading
    new: bool


async def read_today(now: datetime) -> Reading:
    """Read Plivo's totals and compare them with ours since the last reading. Once a day: asked
    again it gives the same row. Raises what Plivo's answer raises."""
    day = now.astimezone(IST).date()
    async with untenanted_session() as session:
        last = await session.scalar(
            select(KoyalUsageReading).order_by(KoyalUsageReading.day.desc()).limit(1)
        )
    if last is not None and last.day >= day:
        return Reading(last, new=False)
    account = hashlib.sha256(koyal_voices.speech_account().encode()).hexdigest()[:16]
    total, here = await koyal_voices.usage(), await koyal_voices.spoken_here()
    row = KoyalUsageReading(
        id=uuid7(),
        day=day,
        read_at=now,
        account=account,
        live_requests=total.live_requests,
        live_characters=total.live_characters,
        http_requests=total.http_requests,
        http_characters=total.http_characters,
        spoken_here=here,
        outcome="first",
    )
    if last is not None and last.account == account:
        if (
            total.live_characters < last.live_characters
            or total.http_characters < last.http_characters
            or here < last.spoken_here
        ):
            row.outcome = "restarted"
        else:
            row.outcome = "compared"
            row.billed = total.characters - last.live_characters - last.http_characters
            row.ours = await recorded(last.read_at, now) + here - last.spoken_here
            row.apart = _too_far(row.billed, row.ours)
    async with untenanted_session() as session:
        await session.execute(
            delete(KoyalUsageReading).where(KoyalUsageReading.day < day - timedelta(days=KEPT_DAYS))
        )
        session.add(row)
    return Reading(row, new=True)


async def readings_between(
    session: AsyncSession, first: date, after: date
) -> Sequence[KoyalUsageReading]:
    """The readings of the days from `first` to the one before `after`, the latest first."""
    rows = await session.scalars(
        select(KoyalUsageReading)
        .where(KoyalUsageReading.day >= first, KoyalUsageReading.day < after)
        .order_by(KoyalUsageReading.day.desc())
    )
    return rows.all()


__all__ = [
    "KEPT_DAYS",
    "WORTH_TELLING",
    "Reading",
    "gap_pct",
    "read_today",
    "readings_between",
    "recorded",
]
