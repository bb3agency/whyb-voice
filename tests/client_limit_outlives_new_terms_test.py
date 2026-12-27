"""The limit a client set for its own spending is the client's until the client changes it.

FAILS IF: saving an account's terms drops it, dates it back, or a change made while other terms
are waiting for their date is undone when that date comes."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.billing.caps import apply_client_caps, read_caps
from apps.api.billing.terms import CommercialTerms, plan_in_effect, record_terms
from apps.api.db.session import tenant_session
from tests.commercial_terms_test import _tenant

pytestmark = pytest.mark.rls

NOW = datetime.now(UTC)
NEXT_WEEK = NOW + timedelta(days=7)
IN_TWO_WEEKS = NOW + timedelta(days=14)


def _terms(
    *, lines: int, starts: datetime | None = None, ends: datetime | None = None
) -> CommercialTerms:
    return CommercialTerms(
        setup_fee=None,
        monthly_fee=None,
        included_min=None,
        overage_rate=None,
        overage_rate_second=None,
        llm_model_surcharge=None,
        hard_cap_min=None,
        hard_cap_spend=Decimal("9000"),
        concurrency_ceiling=lines,
        effective_from=starts,
        effective_to=ends,
    )


async def _limit(tenant_id: UUID, at: datetime | None = None) -> tuple[int | None, Decimal | None]:
    async with tenant_session(tenant_id) as session:
        if at is None:
            caps = await read_caps(session, tenant_id=tenant_id)
            return caps.client_cap_min, caps.client_cap_spend
        row = await plan_in_effect(session, tenant_id=tenant_id, at=at)
        assert row is not None
        return row.client_cap_min, row.client_cap_spend


async def _set(tenant_id: UUID, minutes: int | None, spend: str | None) -> None:
    async with tenant_session(tenant_id) as session:
        await apply_client_caps(
            session,
            tenant_id=tenant_id,
            cap_min=minutes,
            cap_spend=Decimal(spend) if spend else None,
        )


async def _save(tenant_id: UUID, terms: CommercialTerms) -> None:
    async with tenant_session(tenant_id) as session:
        assert (await record_terms(session, tenant_id=tenant_id, terms=terms)).changed


async def test_saving_terms_leaves_the_clients_own_limit_in_force() -> None:
    tenant_id = await _tenant()
    await _set(tenant_id, 300, "2000")
    await _save(tenant_id, _terms(lines=3))
    assert await _limit(tenant_id) == (300, Decimal("2000"))
    async with tenant_session(tenant_id) as session:
        row = await plan_in_effect(session, tenant_id=tenant_id, at=None)
    assert row is not None and row.terms.concurrency_ceiling == 3, "and the terms are saved"


async def test_a_limit_changed_while_terms_wait_for_their_date_is_the_one_in_force_then() -> None:
    tenant_id = await _tenant()
    await _set(tenant_id, None, "2000")
    await _save(tenant_id, _terms(lines=3, starts=NEXT_WEEK))
    await _set(tenant_id, None, "500")
    assert await _limit(tenant_id) == (None, Decimal("500"))
    assert await _limit(tenant_id, IN_TWO_WEEKS) == (None, Decimal("500"))


async def test_a_limit_changed_under_terms_that_end_still_holds_after_them() -> None:
    tenant_id = await _tenant()
    await _set(tenant_id, None, "2000")
    await _save(tenant_id, _terms(lines=3, ends=NEXT_WEEK))
    await _set(tenant_id, None, "500")
    assert await _limit(tenant_id, IN_TWO_WEEKS) == (None, Decimal("500"))


async def test_a_limit_the_client_took_away_does_not_come_back() -> None:
    tenant_id = await _tenant()
    await _set(tenant_id, 300, "2000")
    await _save(tenant_id, _terms(lines=3))
    await _set(tenant_id, None, None)
    await _save(tenant_id, _terms(lines=4))
    assert await _limit(tenant_id) == (None, None)
