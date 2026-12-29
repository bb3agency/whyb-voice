"""Credit that stays low is said on the phone each morning until it is topped up.

FAILS IF: the alert goes quiet a day after the last ledger entry, repeats within a day, wakes
the owner before 9am, replays an old state to a phone added after it began, or reaches a client
whose calls no credit pays for.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.billing.plans import IST
from apps.api.billing.service import record_entry
from apps.api.billing.trials import start_trial
from apps.api.crm import attention
from apps.api.db.session import tenant_session
from apps.workers import push_alerts
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.push_notifications_test import _Browser, _subscribe

pytestmark = [pytest.mark.rls]


async def _low_credit_account() -> tuple[UUID, datetime]:
    """An account with a phone registered, whose credit went low just now."""
    tenant_id, _slug, _token = await _make_tenant()
    await _subscribe(tenant_id, _Browser())
    async with tenant_session(tenant_id) as session:
        await record_entry(
            session, tenant_id=tenant_id, delta=Decimal("40.00"), reason="topup", ref="low"
        )
        went_low: datetime = (
            await session.execute(text("SELECT max(occurred_at) FROM credit_ledger"))
        ).scalar_one()
    return tenant_id, went_low


def _nine_on(day_after: datetime, days: int) -> datetime:
    local = day_after.astimezone(IST) + timedelta(days=days)
    return local.replace(hour=9, minute=0, second=45, microsecond=0)


async def test_low_credit_is_said_every_morning_while_it_lasts() -> None:
    tenant_id, went_low = await _low_credit_account()
    joined = went_low - timedelta(minutes=1)

    async def said(at: datetime) -> int:
        return await push_alerts.sweep_one(tenant_id, first_subscribed_at=joined, now=at)

    assert await said(went_low + timedelta(seconds=30)) == 1
    for days in (2, 3, 9):
        nine = _nine_on(went_low, days)
        assert await said(nine) == 1, f"still low {days} days on: said again"
        assert await said(nine + timedelta(hours=14)) == 0, "once a day"

    async with tenant_session(tenant_id) as session:
        await record_entry(
            session, tenant_id=tenant_id, delta=Decimal("5000.00"), reason="topup", ref="up"
        )
    assert await said(_nine_on(went_low, 11)) == 0, "topped up: nothing to say"


async def test_a_phone_added_later_hears_from_the_next_morning() -> None:
    tenant_id, went_low = await _low_credit_account()
    joined = _nine_on(went_low, 3) + timedelta(hours=5)

    async def said(at: datetime) -> int:
        return await push_alerts.sweep_one(tenant_id, first_subscribed_at=joined, now=at)

    assert await said(joined + timedelta(minutes=1)) == 0, "no replay of what was already so"
    assert await said(_nine_on(went_low, 4)) == 1


@pytest.mark.parametrize("whose", ["trial", "invoiced"])
async def test_calls_no_credit_pays_for_bring_no_warning(whose: str) -> None:
    """A free trial calls free and an invoiced client cannot top up; both were told to."""
    tenant_id, went_low = await _low_credit_account()
    async with tenant_session(tenant_id) as session:
        if whose == "trial":
            await start_trial(session, tenant_id=tenant_id, days=7, actor_user_id=None)
        else:
            await session.execute(
                text("UPDATE organizations SET plan_tier = 'managed' WHERE id = :t"),
                {"t": tenant_id},
            )
        assert (await attention.low_credit(session)).items == []
    joined = went_low - timedelta(minutes=1)
    at = went_low + timedelta(seconds=30)
    assert await push_alerts.sweep_one(tenant_id, first_subscribed_at=joined, now=at) == 0
