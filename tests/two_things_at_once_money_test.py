"""Money, when somebody else is at the same account in the same second."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

import pytest
from apps.api.billing import auto_recharge, trial_routes
from apps.api.billing.first_payment import has_paid, on_payment_credited
from apps.api.billing.service import lock_tenant_credits
from apps.api.billing.trials import read_trial, start_trial
from apps.api.compliance.audit import write_audit
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError, unhandled_problem_response
from apps.api.core.stepup import StepUp
from apps.api.db.session import tenant_session
from apps.api.tenancy import own_words
from fastapi import Request
from psycopg import errors as pg_errors
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import AsyncSession
from tests.after_the_first_payment_test import _paid
from tests.auto_recharge_flow_test import _configured, _mandate, _member, _notices, _tenant
from tests.two_at_once import beside

__all__ = ["_configured"]


@pytest.mark.parametrize(
    "change",
    [
        "enabled = false",
        "enabled = false, mandate_status = 'cancelled'",
        "amount_inr = 1000",
    ],
)
async def test_nobody_is_charged_after_changing_their_mind(
    monkeypatch: pytest.MonkeyPatch, change: str
) -> None:
    """Opening the order at the payment company takes seconds, and the owner uses them."""
    tenant_id = await _tenant()
    await _mandate(tenant_id, enabled=True, payer=await _member(tenant_id))

    class Api:
        async def create_charge_order(self, **_: Any) -> str:
            async with tenant_session(tenant_id) as owner:
                await owner.execute(text(f"UPDATE auto_recharge_settings SET {change}"))
            return f"order_{uuid.uuid4().hex[:14]}"

        async def create_recurring_payment(self, **_: Any) -> str:
            raise AssertionError("the bank is not asked")

    monkeypatch.setattr(auto_recharge, "razorpay_api", Api)
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "settings_changed"
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM auto_recharge_charges")) == 0
    assert await _notices(tenant_id, "recharge_started") == 0


async def test_a_top_up_made_while_the_order_is_opened_is_enough(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The owner pays by hand in the seconds the order takes. Their credit is no longer low, and
    they were charged a second time all the same."""
    tenant_id = await _tenant()
    await _mandate(tenant_id, enabled=True, payer=await _member(tenant_id))

    class Api:
        async def create_charge_order(self, **_: Any) -> str:
            await _paid(tenant_id, "5000")
            return f"order_{uuid.uuid4().hex[:14]}"

        async def create_recurring_payment(self, **_: Any) -> str:
            raise AssertionError("the bank is not asked")

    monkeypatch.setattr(auto_recharge, "razorpay_api", Api)
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "above_threshold"
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM auto_recharge_charges")) == 0
    assert await _notices(tenant_id, "recharge_started") == 0


async def test_a_payment_and_an_operator_ending_the_trial_do_not_wait_for_each_other() -> None:
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        trial = await read_trial(session, tenant_id=tenant_id)
        if trial is None or trial.status != "active":
            await start_trial(session, tenant_id=tenant_id, days=14, actor_user_id=None)

    class Confirmed:
        def require(self, *_: Any) -> None:
            return None

    async def payment_begins(session: AsyncSession) -> None:
        # As `credit_captured_payment` does: the wallet's lock, then the account's row.
        await lock_tenant_credits(session, tenant_id)
        await session.execute(text("UPDATE organizations SET updated_at = now()"))

    async def payment_goes_on(session: AsyncSession) -> None:
        assert await on_payment_credited(
            session, tenant_id=tenant_id, amount_inr=Decimal("5000"), via="wallet_topup"
        )

    async def operator() -> str:
        try:
            await trial_routes.close_trial(
                UUID(str(tenant_id)),
                trial_routes.TrialEndIn(outcome="converted", reason="Invoiced outside"),
                Request({"type": "http", "headers": [], "client": ("127.0.0.1", 1)}),
                Principal(realm="admin", user_id=uuid.uuid4(), tenant_id=None, role="superadmin"),
                cast("StepUp", Confirmed()),
            )
        except ProblemError as refused:
            return refused.code
        return "converted"

    outcome = await beside(tenant_id, payment_begins, operator, then=payment_goes_on)

    # The payment converted it; the operator is told there is no trial left to end.
    assert outcome == "no_open_trial"
    async with tenant_session(tenant_id) as session:
        via = await session.scalar(text("SELECT first_paid_via FROM organizations"))
    assert via == "wallet_topup"


async def test_a_first_payment_lands_while_the_owner_saves_a_setting() -> None:
    """FAILS IF: the payment has its turn on the record and waits for the account's row, which the
    save holds while it waits for its turn: somebody who has just paid is told to try again."""
    tenant_id = await _tenant()

    async def saves(session: AsyncSession) -> None:
        await own_words.save_own_words(
            session, tenant_id=tenant_id, words={"person": "member", "people": "members"}
        )

    async def is_recorded(session: AsyncSession) -> None:
        await write_audit(
            session, action="organization.own_words", actor_type="system", tenant_id=tenant_id
        )

    await beside(tenant_id, saves, lambda: _paid(tenant_id, "5000"), then=is_recorded)
    async with tenant_session(tenant_id) as session:
        assert await has_paid(session, tenant_id=tenant_id)
        assert (await own_words.words_for(session, tenant_id)).people == "members"


def test_two_that_waited_for_each_other_is_try_again() -> None:
    """Postgres throws one of the two away whole, so nothing was changed and a retry works."""
    lost = OperationalError("UPDATE x", {}, pg_errors.DeadlockDetected("deadlock detected"))
    response = unhandled_problem_response("/v1/x", lost)
    assert response.status_code == 503
    assert response.headers["Retry-After"] == "5"
