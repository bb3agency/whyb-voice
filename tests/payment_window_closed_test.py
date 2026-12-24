"""A payment window closed with nothing paid stops reading "Still settling" (D-1187).

The browser only says that the window closed. What was paid is asked of the provider, so these
drive the route against each thing the provider can say.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from apps.api.billing import payment_routes
from apps.api.billing.payment_routes import TopUpWindowClosedIn, topup_window_closed
from apps.api.billing.razorpay_api import ProviderPayment
from apps.api.billing.wallet import mark_window, read_attempts, record_attempt, settle_attempt
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.workers.topup_settlement import scan_tenants
from sqlalchemy import text
from tests.topup_settlement_test import _tenant

pytestmark = pytest.mark.rls


def _owner(tenant_id: uuid.UUID) -> Principal:
    return Principal(
        realm="client",
        user_id=uuid.uuid4(),
        tenant_id=tenant_id,
        role="owner",
        impersonating=False,
    )


def _payment(order_id: str, status: str) -> ProviderPayment:
    return ProviderPayment(
        payment_id=f"pay_{uuid.uuid4().hex[:10]}",
        status=status,
        amount_paise=50_000,
        currency="INR",
        order_id=order_id,
        method="upi",
        international=False,
        token_id=None,
        customer_id=None,
        notes={},
        error_code=None,
        created_at=0,
    )


class Provider:
    """What Razorpay holds on each order; None is a provider that does not answer."""

    def __init__(self, payments: list[ProviderPayment] | None) -> None:
        self.payments = payments
        self.asked: list[str] = []

    async def order_payments(self, order_id: str) -> list[ProviderPayment]:
        self.asked.append(order_id)
        if self.payments is None:
            raise ProblemError(
                kind="dependency",
                code="payment_provider_unreachable",
                title="x",
                detail="x",
                remediation="x",
            )
        return self.payments


async def _started(tenant_id: uuid.UUID) -> tuple[str, str]:
    receipt, order_id = f"rcpt-{uuid.uuid4().hex[:10]}", f"order_{uuid.uuid4().hex[:10]}"
    await _start(tenant_id, receipt, order_id)
    return receipt, order_id


async def _start(tenant_id: uuid.UUID, receipt: str, order_id: str) -> None:
    async with tenant_session(tenant_id) as session:
        await record_attempt(
            session,
            tenant_id=tenant_id,
            receipt=receipt,
            amount_inr=Decimal("500"),
            provider_order_id=order_id,
            pack_id=None,
        )


async def _shown(tenant_id: uuid.UUID) -> list[str]:
    async with tenant_session(tenant_id) as session:
        return [a.outcome for a in await read_attempts(session, tenant_id=tenant_id)]


async def _close(
    monkeypatch: pytest.MonkeyPatch, tenant_id: uuid.UUID, receipt: str, provider: Provider
) -> None:
    monkeypatch.setattr(payment_routes, "razorpay_api", lambda: provider)
    await topup_window_closed(TopUpWindowClosedIn(receipt=receipt), _owner(tenant_id))


@pytest.mark.parametrize("held", [[], ["failed"], ["failed", "failed"]])
async def test_a_window_closed_with_nothing_paid_leaves_the_list(
    monkeypatch: pytest.MonkeyPatch, held: list[str]
) -> None:
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    assert await _shown(tenant_id) == ["settling"]
    await _close(monkeypatch, tenant_id, receipt, Provider([_payment(order_id, s) for s in held]))
    assert await _shown(tenant_id) == []


@pytest.mark.parametrize("held", ["created", "authorized", "captured"])
async def test_a_payment_that_may_still_land_is_still_waited_for(
    monkeypatch: pytest.MonkeyPatch, held: str
) -> None:
    """A UPI request on the payer's phone is `created`: the window can close before it is paid."""
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    provider = Provider([_payment(order_id, "failed"), _payment(order_id, held)])
    await _close(monkeypatch, tenant_id, receipt, provider)
    assert await _shown(tenant_id) == ["settling"]


async def test_a_provider_that_does_not_answer_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    receipt, _ = await _started(tenant_id)
    await _close(monkeypatch, tenant_id, receipt, Provider(None))
    assert await _shown(tenant_id) == ["settling"]


async def test_money_that_arrives_later_still_wins(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    await _close(monkeypatch, tenant_id, receipt, Provider([]))
    async with tenant_session(tenant_id) as session:
        await settle_attempt(
            session,
            tenant_id=tenant_id,
            order_id=order_id,
            payment_id="pay_late",
            status="captured",
        )
    assert await _shown(tenant_id) == ["captured"]
    # And a second close cannot take it back.
    provider = Provider([])
    await _close(monkeypatch, tenant_id, receipt, provider)
    assert provider.asked == []
    assert await _shown(tenant_id) == ["captured"]


async def test_the_same_order_opened_again_is_waited_for_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    await _close(monkeypatch, tenant_id, receipt, Provider([]))
    await _start(tenant_id, receipt, order_id)
    assert await _shown(tenant_id) == ["settling"]

    # Reopened without asking for a new order, then paid: the browser's verified answer says so.
    await _close(monkeypatch, tenant_id, receipt, Provider([]))
    async with tenant_session(tenant_id) as session:
        await mark_window(session, tenant_id=tenant_id, order_id=order_id, paid_nothing=False)
    assert await _shown(tenant_id) == ["settling"]


async def _first_try_failed(tenant_id: uuid.UUID, order_id: str) -> None:
    async with tenant_session(tenant_id) as session:
        await settle_attempt(
            session,
            tenant_id=tenant_id,
            order_id=order_id,
            payment_id="pay_declined",
            status="failed",
        )
    assert await _shown(tenant_id) == ["failed"]


async def test_a_second_try_still_on_its_way_is_not_called_failed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The payment window lets a declined card be followed by UPI on the same order. "Nothing was
    charged. Try again" over that UPI request has the client pay twice."""
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    await _first_try_failed(tenant_id, order_id)
    provider = Provider([_payment(order_id, "failed"), _payment(order_id, "created")])
    await _close(monkeypatch, tenant_id, receipt, provider)
    assert await _shown(tenant_id) == ["settling"]
    # The bank's own answer still ends the wait.
    await _first_try_failed(tenant_id, order_id)


async def test_a_failure_heard_while_the_provider_was_asked_is_kept() -> None:
    tenant_id = await _tenant()
    _, order_id = await _started(tenant_id)
    await _first_try_failed(tenant_id, order_id)
    async with tenant_session(tenant_id) as session:
        await mark_window(
            session,
            tenant_id=tenant_id,
            order_id=order_id,
            paid_nothing=False,
            awaited=["pay_declined"],
        )
    assert await _shown(tenant_id) == ["failed"]


async def test_a_second_try_that_was_paid_is_awaited_from_the_browsers_answer() -> None:
    tenant_id = await _tenant()
    _, order_id = await _started(tenant_id)
    await _first_try_failed(tenant_id, order_id)
    async with tenant_session(tenant_id) as session:
        await mark_window(session, tenant_id=tenant_id, order_id=order_id, paid_nothing=False)
    assert await _shown(tenant_id) == ["settling"]


async def test_a_declined_order_asked_for_again_is_awaited_again() -> None:
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    await _first_try_failed(tenant_id, order_id)
    await _start(tenant_id, receipt, order_id)
    assert await _shown(tenant_id) == ["settling"]


async def test_a_window_closed_on_a_declined_payment_says_it_failed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    await _first_try_failed(tenant_id, order_id)
    await _close(monkeypatch, tenant_id, receipt, Provider([_payment(order_id, "failed")]))
    assert await _shown(tenant_id) == ["failed"]


async def test_one_client_cannot_close_anothers_payment(monkeypatch: pytest.MonkeyPatch) -> None:
    mine, theirs = await _tenant(), await _tenant()
    receipt, _ = await _started(theirs)
    provider = Provider([])
    await _close(monkeypatch, mine, receipt, provider)
    assert provider.asked == [], "another client's order was asked about"
    assert await _shown(theirs) == ["settling"]


async def test_a_closed_window_neither_worries_nor_reassures_the_webhook_watch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """It is our own reading: not an order a webhook owes us, and no proof that one arrives."""
    tenant_id = await _tenant()
    receipt, order_id = await _started(tenant_id)
    lost, lost_order = await _started(tenant_id)
    await _close(monkeypatch, tenant_id, receipt, Provider([]))
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE topup_attempts SET created_at = :at WHERE tenant_id = :t"),
            {"at": now - timedelta(hours=2), "t": tenant_id},
        )
    scan = await scan_tenants([tenant_id], now=now)
    assert [order.order_id for order in scan.stuck] == [lost_order], (lost, order_id)
    assert scan.last_settlement is None
    assert scan.silent
