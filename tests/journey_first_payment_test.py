"""One client from its free trial to its first payment, out of credit, paid up again and disputed:
through the real routes and the real jobs, reading after every step what the client sees and what
it is told.

The payment company is a stand-in that signs what it sends as Razorpay does; the voice platform
is the fake one. `plivo_chain_test` walks the client's own number, which this account does not
buy."""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import prompts
from apps.api.agents import service as agents_service
from apps.api.billing import payment_routes, payments
from apps.api.billing.trials import read_trial, start_trial
from apps.api.campaigns import service as campaigns
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import reset_engine_cache
from apps.api.main import app
from apps.workers import campaign_dispatch, inbound_cutover, razorpay_jobs, wallet_alerts
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.campaign_controls_test import Account, _campaign
from tests.conftest import accept_agreements, create_org_with_receptionist
from tests.decision_notices_test import Mailbox
from tests.inbound_credit_cutover_test import _silenced_at, _spend
from tests.numbers_support import admin_headers, client_headers
from tests.razorpay_payments_e2e_test import _configured, _id, _payment, _sign

__all__ = ["_configured"]

pytestmark = [pytest.mark.rls]

Job = Callable[[dict[str, Any], dict[str, Any]], Awaitable[Any]]

_JOBS: dict[str, Job] = {
    "apply_inbound_credit_state": inbound_cutover.apply_inbound_credit_state,
    "notify_low_balance": wallet_alerts.notify_low_balance,
    "send_payment_notice": razorpay_jobs.send_payment_notice,
}


class _Razorpay:
    """Opens an order for whatever it is asked."""

    def __init__(self) -> None:
        self.orders: list[tuple[str, dict[str, str]]] = []

    async def create_order(
        self, *, amount_inr: Decimal, receipt: str, notes: dict[str, str]
    ) -> payments.ProviderOrder:
        order_id = _id("order")
        self.orders.append((order_id, notes))
        return payments.ProviderOrder(
            order_id=order_id, receipt=receipt, amount_paise=int(amount_inr * 100)
        )


class Client:
    """The account, its owner's browser, and its mailbox."""

    def __init__(self, tenant_id: UUID, agent_id: UUID, headers: dict[str, str]) -> None:
        self.tenant_id, self.agent_id, self.headers = tenant_id, agent_id, headers
        self.mailbox = Mailbox()

    async def get(self, path: str) -> Any:
        async with _web() as web:
            answered = await web.get(path, headers=self.headers)
        assert answered.status_code == 200, answered.text
        return answered.json()

    async def told(self) -> list[str]:
        """Run what the outbox owes this account, as the worker would, and read the mail."""
        for _round in range(3):
            async with untenanted_session() as session:
                owed = (
                    await session.execute(
                        text(
                            "UPDATE outbox_messages SET status = 'published', "
                            "published_at = now() WHERE job = ANY(:jobs) AND status = 'pending' "
                            "AND payload->>'tenant_id' = :t RETURNING id, job, payload"
                        ),
                        {"jobs": list(_JOBS), "t": str(self.tenant_id)},
                    )
                ).all()
            if not owed:
                break
            for row in sorted(owed, key=lambda row: row.id):
                await _JOBS[row.job]({"job_try": 1}, dict(row.payload))
        # One line a notice, however many addresses it went to.
        subjects = list(dict.fromkeys(m["subject"] for m in self.mailbox.sent))
        self.bodies = {m["subject"]: m["body"] for m in self.mailbox.sent}
        self.mailbox.sent.clear()
        return subjects


def _web() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


async def _hook(body: dict[str, Any]) -> str:
    raw, headers = _sign(body, event_id=_id("evt"))
    async with _web() as web:
        answered = await web.post("/hooks/v1/razorpay", content=raw, headers=headers)
    assert answered.status_code == 200, answered.text
    return str(answered.json()["status"])


def _dispute(payment_id: str, order_id: str, notes: Any, status: str, did: str) -> dict[str, Any]:
    body = _payment(payment_id=payment_id, order_id=order_id, amount=200000, notes=notes)
    body["event"] = f"payment.dispute.{'created' if status == 'open' else status}"
    body["payload"]["dispute"] = {
        "entity": {
            "id": did,
            "payment_id": payment_id,
            "amount": 50000,
            "currency": "INR",
            "status": status,
            "phase": "chargeback",
            "reason_code": "fraud",
        }
    }
    return body


@pytest.fixture
def razorpay(monkeypatch: pytest.MonkeyPatch) -> _Razorpay:
    there = _Razorpay()
    monkeypatch.setattr(payment_routes, "razorpay_orders", lambda: there)
    monkeypatch.setattr(payments, "razorpay_orders", lambda: there)
    return there


@pytest.fixture
async def client(monkeypatch: pytest.MonkeyPatch, razorpay: _Razorpay) -> Client:
    """A verified business on its free trial, with one agent and nothing in its wallet."""
    reset_engine_cache()
    created = await create_org_with_receptionist(
        name="Journey Clinic",
        slug=f"jrny-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email="owner@example.com",
        language="te-IN",
        created_by=None,
    )
    tenant_id, agent_id = UUID(str(created["id"])), UUID(str(created["agent_id"]))
    await accept_agreements(tenant_id)
    async with tenant_session(tenant_id) as session:
        if await read_trial(session, tenant_id=tenant_id) is None:
            await start_trial(
                session, tenant_id=tenant_id, days=14, actor_user_id=None, free_minutes=30
            )
        await prompts.write_prompt_version(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            body="[IDENTITY]\nYou are the receptionist for Journey Clinic.\n",
            notes=None,
            created_by=None,
        )
    account = Client(tenant_id, agent_id, await client_headers(tenant_id))
    for module in (wallet_alerts, razorpay_jobs):
        monkeypatch.setattr(module, "get_transport", lambda _purpose=None: account.mailbox)
    return account


async def _campaign_state(client: Client, campaign_id: UUID) -> tuple[str, str | None]:
    async with tenant_session(client.tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT status, auto_pause_reason FROM campaigns WHERE id = :c"),
                {"c": campaign_id},
            )
        ).one()
    return str(row[0]), row[1]


async def _tick(client: Client, campaign_id: UUID) -> None:
    await campaign_dispatch._dispatch_for_campaign(
        client.tenant_id, campaign_id, 2, campaigns.DEFAULT_RETRY_POLICY
    )


async def _transfer(client: Client, amount: str) -> Any:
    """Our staff record a bank transfer."""
    path = f"/v1/admin/tenants/{client.tenant_id}/credits"
    confirm = {"X-Confirm-Action": f"record_payment:{client.tenant_id}"}
    async with _web() as web:
        return await web.post(
            path,
            json={"amount_inr": amount, "payment_ref": f"UTR-{uuid.uuid4().hex[:10]}"},
            headers={**await admin_headers(), **confirm},
        )


async def test_from_the_trial_to_a_dispute_the_client_is_told_and_everything_comes_back(
    client: Client, razorpay: _Razorpay
) -> None:
    # On the trial: test calls only, and nothing to go live with yet.
    wallet = await client.get("/v1/billing/wallet")
    assert wallet["trial"]["active"] is True and wallet["balance_inr"] == "0.00"
    assert (await client.get("/v1/go-live"))["due"] is False

    # It chooses ₹2,000, and the payment's own report arrives before the browser comes back.
    async with _web() as web:
        intent = await web.post(
            "/v1/billing/topups/intent", json={"amount_inr": "2000.00"}, headers=client.headers
        )
    assert intent.status_code == 200, intent.text
    ((order_id, notes),) = razorpay.orders
    payment_id = _id("pay")
    paid = _payment(payment_id=payment_id, order_id=order_id, amount=200000, notes=notes)
    assert await _hook(paid) == "credited"
    assert await _hook({**paid, "event": "order.paid"}) == "duplicate"

    # Paid once, off the trial, and led to the next step.
    wallet = await client.get("/v1/billing/wallet")
    assert wallet["balance_inr"] == "2000.00" and wallet["trial"]["active"] is False
    guide = await client.get("/v1/go-live")
    assert guide["due"] is True and guide["current"] == "number"
    (attempt,) = await client.get("/v1/billing/wallet/topups")
    assert attempt["outcome"] == "captured"

    # Its agent answers and its campaign calls.
    async with tenant_session(client.tenant_id) as session:
        await agents_service.publish_agent(
            session, tenant_id=client.tenant_id, agent_id=client.agent_id
        )
    campaign_id = await _campaign(
        Account(client.tenant_id, client.agent_id, ""), contacts=3, status="running"
    )
    assert await client.told() == ["Payment received: ₹2,000"]

    # Running low, then out in the middle of the day.
    await _spend(client.tenant_id, "-1900.00")
    assert await client.told() == ["Your calling credit is low: ₹100 left"]
    await _spend(client.tenant_id, "-110.00")
    assert await client.told() == ["Your calling credit has run out"]
    assert await _silenced_at(client.tenant_id, client.agent_id) is not None
    await _tick(client, campaign_id)
    assert await _campaign_state(client, campaign_id) == ("paused", "out_of_credit")
    assert (await client.get("/v1/billing/wallet"))["outbound_stopped"] is True

    # A bank transfer our staff record brings all of it back, and the client hears of it.
    assert (await _transfer(client, "1000.00")).status_code == 200
    assert await client.told() == ["Payment received: ₹1,000"]
    assert "Next: verify your business" in client.bodies["Payment received: ₹1,000"]
    assert await _silenced_at(client.tenant_id, client.agent_id) is None
    assert await _campaign_state(client, campaign_id) == ("running", None)
    assert (await client.get("/v1/billing/wallet"))["balance_inr"] == "990.00"

    # The client's bank disputes ₹500 of the first payment, then lets it stand.
    did = _id("disp")
    assert await _hook(_dispute(payment_id, order_id, notes, "open", did)) == "dispute"
    assert "Outgoing calls paused: a payment is disputed" in await client.told()
    wallet = await client.get("/v1/billing/wallet")
    assert wallet["balance_inr"] == "490.00"
    assert await _campaign_state(client, campaign_id) == ("running", None)
    assert await _hook(_dispute(payment_id, order_id, notes, "won", did)) == "dispute"
    assert await client.told() == ["Your payment dispute is resolved"]
    decided = client.bodies["Your payment dispute is resolved"]
    assert "Outgoing calls are back on." in decided and "₹990" in decided
    assert (await client.get("/v1/billing/wallet"))["balance_inr"] == "990.00"
