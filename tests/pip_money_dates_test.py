"""What Pip says of a price's first day, a long-lasting credit and days that span two years.

FAILS IF: a price that starts on the 1st in India is given as the day before, a scheduled price
is announced without the price, credit that lasts over a year is called unknown while Billing
says "Over a year", or a stretch from December to January leaves out which December.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import uuid4

import pytest
from apps.api.analytics import service as analytics
from apps.api.billing.credit_packs import PACK_CATALOGUE, one_price_card
from apps.api.billing.list_rates import record_card
from apps.api.billing.plans import IST
from apps.api.copilot import admin_tools, charts, console_reads
from apps.api.copilot.tools import ToolContext
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from sqlalchemy import text
from tests.money_walk_test import _tenant

pytestmark = [pytest.mark.rls]


async def test_a_price_of_the_first_starts_on_the_first() -> None:
    card = one_price_card(
        tuple((pack.pack_id, pack.amount_inr) for pack in PACK_CATALOGUE),
        clear=Decimal("4.75"),
        studio=Decimal("6.40"),
    )
    async with untenanted_session() as session:
        admin = uuid4()
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin},
        )
        await record_card(
            session,
            card=card,
            effective_from=datetime(2099, 1, 1, tzinfo=IST),
            self_serve_inr_per_min=Decimal("4.75"),
            recorded_by=admin,
            note="new year",
        )
        told = await admin_tools._admin_rate_card(
            session, ToolContext(tenant_id=None, role="superadmin"), {}
        )
        await session.rollback()
    scheduled = next(line for line in told.splitlines() if line.startswith("Scheduled"))
    assert scheduled == (
        "Scheduled card from 2099-01-01 00:00 IST: Clear ₹4.7500/min, Studio ₹6.4000/min."
    )
    assert "T" not in told.split("earliest new date ")[1].split(" IST")[0]


async def test_credit_for_over_a_year_is_said_as_billing_says_it() -> None:
    tenant_id, _agent = await _tenant()
    rows: list[dict[str, Any]] = [
        {"delta": 90000, "after": 90000, "reason": "topup", "days": 40},
        {"delta": -30, "after": 89970, "reason": "usage", "days": 5},
    ]
    async with tenant_session(tenant_id) as session:
        for row in rows:
            await session.execute(
                text(
                    "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, "
                    "balance_after, occurred_at, created_at) VALUES (:id, :tid, :delta, "
                    ":reason, :ref, :after, now() - make_interval(days => :days), now())"
                ),
                {"id": uuid7(), "tid": tenant_id, "ref": f"x-{uuid4()}", **row},
            )
        told = await console_reads._billing_overview(
            session, ToolContext(tenant_id=tenant_id, role="owner"), {}
        )
    assert "lasts over a year" in told, told


def test_days_across_new_year_name_both_years() -> None:
    across = analytics.Window(start=date(2026, 12, 3), end=date(2027, 1, 1))
    within = analytics.Window(start=date(2026, 12, 3), end=date(2026, 12, 9))
    assert charts._span(across) == "03 Dec 2026 to 01 Jan 2027 (IST)"
    assert charts._span(within) == "03 Dec to 09 Dec 2026 (IST)"
