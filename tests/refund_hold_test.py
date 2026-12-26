"""A refund's credit is set aside the moment the refund is asked for (`billing/refund_hold`).

Razorpay processes a normal refund in 5-7 working days (razorpay.com/docs/payments/refunds,
read 18 Dec 2026). The credit used to stay spendable until `refund.processed`, so a client
could call on credit that was already being paid back to them. These tests pin: the credit
is unspendable from the request on, a processed refund debits it exactly once, a failed one
gives it back, and redelivered or out-of-order events change nothing further."""

from __future__ import annotations

import copy
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from apps.api.billing import credit_routes, payment_events, payments
from apps.api.billing.payment_routes import RefundIn
from apps.api.billing.razorpay_api import ProviderPayment, ProviderRefundRow
from apps.api.billing.service import get_balance, record_entry
from apps.api.compliance.service import credits_exhausted
from apps.api.core.errors import ProblemError
from apps.api.core.stepup import StepUp
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.razorpay_dashboard_refund_test import _dashboard_refund, _order_of, _post
from tests.razorpay_events_test import (  # noqa: F401 (autouse fixture)
    _admin,
    _configured,
    _fund,
    _install_refund,
    _payment_id,
    _refund_envelope,
    _refund_id,
    _refund_ok,
    _request,
    _tenant,
    issue_tenant_refund,
)
from tests.razorpay_payments_e2e_test import FakeApi

pytestmark = [pytest.mark.rls]


async def _balance(tenant_id: UUID) -> Decimal:
    async with tenant_session(tenant_id) as session:
        return (await get_balance(session, tenant_id=tenant_id)).amount_inr


async def _lots_total(tenant_id: UUID) -> Decimal:
    async with tenant_session(tenant_id) as session:
        total = (
            await session.execute(
                text(
                    "SELECT COALESCE(SUM(credits_remaining), 0) FROM credit_lots "
                    "WHERE tenant_id = :t AND closed_at IS NULL"
                ),
                {"t": tenant_id},
            )
        ).scalar()
    return Decimal(str(total))


async def _assert_wallet(tenant_id: UUID, expected: str) -> None:
    """The balance, and the lots it is spent from, both at `expected` (invariant §2.3.1)."""
    assert await _balance(tenant_id) == Decimal(expected)
    assert await _lots_total(tenant_id) == Decimal(expected)


async def _refund_rows(tenant_id: UUID) -> list[Decimal]:
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                text("SELECT delta FROM credit_ledger WHERE tenant_id = :t AND reason = 'refund'"),
                {"t": tenant_id},
            )
        ).all()
    return [Decimal(str(r[0])) for r in rows]


async def _pending_refund(
    monkeypatch: pytest.MonkeyPatch, *, tag: str, amount: str | None = "1000.00"
) -> tuple[UUID, str, str]:
    """A ₹2,500 top-up and an operator refund the provider accepted and has not processed."""
    tenant_id = await _tenant()
    pid = _payment_id(tag)
    rid = _refund_id(tag)
    await _fund(tenant_id, payment_id=pid, amount_inr="2500.00")
    _install_refund(monkeypatch, _refund_ok(refund_id=rid, status="pending"))
    out = await issue_tenant_refund(
        tenant_id,
        RefundIn(
            payment_id=pid,
            amount_inr=None if amount is None else Decimal(amount),
            reason="client asked",
        ),
        _request(),
        _admin(),
    )
    assert out.recorded is False
    assert out.set_aside_inr == Decimal(amount or "2500.00")
    return tenant_id, pid, rid


def _ours(event: str, *, refund_id: str, payment_id: str, tenant_id: UUID) -> dict[str, Any]:
    envelope = _refund_envelope(
        refund_id=refund_id, payment_id=payment_id, tenant_id=tenant_id, amount=100000
    )
    envelope["event"] = event
    envelope["payload"]["refund"]["entity"]["status"] = event.split(".")[1]
    return envelope


# --- the credit is unspendable from the request on ----------------------------------------


async def test_a_refund_in_flight_is_off_the_balance_and_the_lots_at_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _pid, _rid = await _pending_refund(monkeypatch, tag="HOLD")
    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == []


async def test_spending_the_refunded_credit_is_refused_while_the_refund_is_on_its_way(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The whole payment is being refunded: the outbound gate stops, and a debit that may
    not overdraw is refused rather than spending the money going back."""
    tenant_id, _pid, _rid = await _pending_refund(monkeypatch, tag="SPEND", amount=None)
    async with tenant_session(tenant_id) as session:
        assert await credits_exhausted(session, tenant_id=tenant_id) is True
        with pytest.raises(ProblemError) as refused:
            await record_entry(
                session, tenant_id=tenant_id, delta=Decimal("-100.00"), reason="usage"
            )
    assert refused.value.code == "insufficient_credits"


async def test_a_second_refund_cannot_take_the_credit_already_set_aside(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The set-aside is off the lot, so the unspent ceiling is not subtracted twice: ₹1,500
    is still refundable, and not ₹500."""
    tenant_id, pid, _rid = await _pending_refund(monkeypatch, tag="CEIL")
    async with tenant_session(tenant_id) as session:
        entry = await payments.find_topup(session, tenant_id=tenant_id, ref=pid)
        assert entry is not None
        refundable = await payments.refundable_of_payment(
            session,
            tenant_id=tenant_id,
            payment_id=pid,
            payment_total_inr=Decimal("2500.00"),
            topup_entry_id=entry.entry_id,
        )
    assert refundable == Decimal("1500.00")


# --- processed: the set-aside becomes the refund, exactly once -----------------------------


async def test_processed_debits_once_and_a_redelivery_changes_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="PROC")
    envelope = _ours("refund.processed", refund_id=rid, payment_id=pid, tenant_id=tenant_id)

    first = await _post(envelope)
    again = await _post(copy.deepcopy(envelope))

    assert first["status"] == "refunded"
    assert first["balance_inr"] == "1500.00"
    assert again["status"] == "duplicate"
    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]


async def test_processed_before_the_console_heard_the_answer_still_settles_the_hold(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The claim is committed before the provider is called, so `refund.processed` can only
    outrun the binding of the refund id, never the claim: it binds the claim and settles."""
    tenant_id = await _tenant()
    pid, rid = _payment_id("EARLY"), _refund_id("EARLY")
    await _fund(tenant_id, payment_id=pid, amount_inr="2500.00")
    async with tenant_session(tenant_id) as session:
        entry = await payments.find_topup(session, tenant_id=tenant_id, ref=pid)
        assert entry is not None
        await payments.claim_refund(
            session,
            tenant_id=tenant_id,
            payment_id=pid,
            amount_inr=Decimal("1000.00"),
            payment_total_inr=Decimal("2500.00"),
            topup_entry_id=entry.entry_id,
        )
    await _assert_wallet(tenant_id, "1500.00")

    await _post(_ours("refund.processed", refund_id=rid, payment_id=pid, tenant_id=tenant_id))

    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]


async def test_a_stale_failure_after_processed_gives_nothing_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Processed is a refund's final state, so a failure delivered after it is stale."""
    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="STALE")
    await _post(_ours("refund.processed", refund_id=rid, payment_id=pid, tenant_id=tenant_id))
    await _post(_ours("refund.failed", refund_id=rid, payment_id=pid, tenant_id=tenant_id))

    await _assert_wallet(tenant_id, "1500.00")
    async with tenant_session(tenant_id) as session:
        failed = (
            await session.execute(
                text("SELECT failed_at FROM refund_intents WHERE refund_ref = :r"), {"r": rid}
            )
        ).scalar()
    assert failed is None


# --- failed: the set-aside comes back --------------------------------------------------------


async def test_a_failed_refund_gives_the_credit_back_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="FAIL")
    envelope = _ours("refund.failed", refund_id=rid, payment_id=pid, tenant_id=tenant_id)

    await _post(envelope)
    await _post(copy.deepcopy(envelope))

    await _assert_wallet(tenant_id, "2500.00")
    assert await _refund_rows(tenant_id) == []


async def test_a_processed_delivery_after_a_failed_one_debits_exactly_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="FTHENP")
    await _post(_ours("refund.failed", refund_id=rid, payment_id=pid, tenant_id=tenant_id))
    await _post(_ours("refund.processed", refund_id=rid, payment_id=pid, tenant_id=tenant_id))

    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]


async def test_a_refund_the_provider_refuses_gives_the_set_aside_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    pid = _payment_id("REFUSE")
    await _fund(tenant_id, payment_id=pid, amount_inr="2500.00")
    _install_refund(monkeypatch, lambda _r: httpx.Response(400, json={}))

    with pytest.raises(ProblemError) as refused:
        await issue_tenant_refund(
            tenant_id,
            RefundIn(payment_id=pid, amount_inr=Decimal("1000.00"), reason="x"),
            _request(),
            _admin(),
        )

    assert refused.value.code == payments.REFUND_REJECTED_CODE
    await _assert_wallet(tenant_id, "2500.00")


# --- a refund made on the Razorpay dashboard ----------------------------------------------


def _dashboard(event: str, *, refund_id: str, payment_id: str, order_id: str) -> dict[str, Any]:
    envelope = _dashboard_refund(
        refund_id=refund_id, payment_id=payment_id, order_id=order_id, payment_notes=[]
    )
    envelope["event"] = event
    envelope["payload"]["refund"]["entity"]["status"] = {
        "refund.created": "pending",
        "refund.processed": "processed",
        "refund.failed": "failed",
    }[event]
    return envelope


async def _dashboard_tenant(tag: str) -> tuple[UUID, str, str, str]:
    tenant_id = await _tenant()
    pid, rid = _payment_id(tag), _refund_id(tag)
    await _fund(tenant_id, payment_id=pid, amount_inr="2500.00")
    return tenant_id, pid, rid, await _order_of(tenant_id)


async def test_a_dashboard_refund_is_set_aside_when_created_and_settled_once() -> None:
    tenant_id, pid, rid, order = await _dashboard_tenant("DCRE")
    created = _dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order)

    first = await _post(created)
    replay = await _post(copy.deepcopy(created))
    await _assert_wallet(tenant_id, "1500.00")
    processed = await _post(
        _dashboard("refund.processed", refund_id=rid, payment_id=pid, order_id=order)
    )

    assert first["status"] == "refund_held"
    assert replay["status"] == "duplicate"
    assert processed["balance_inr"] == "1500.00"
    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]


async def test_a_failed_dashboard_refund_gives_its_set_aside_back() -> None:
    tenant_id, pid, rid, order = await _dashboard_tenant("DFL")
    await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    await _post(_dashboard("refund.failed", refund_id=rid, payment_id=pid, order_id=order))
    await _assert_wallet(tenant_id, "2500.00")


async def test_a_created_event_after_the_refund_failed_sets_nothing_aside() -> None:
    tenant_id, pid, rid, order = await _dashboard_tenant("DLATE")
    await _post(_dashboard("refund.failed", refund_id=rid, payment_id=pid, order_id=order))
    late = await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    assert late["status"] == "duplicate"
    await _assert_wallet(tenant_id, "2500.00")


async def test_a_created_event_after_the_refund_processed_sets_nothing_aside() -> None:
    tenant_id, pid, rid, order = await _dashboard_tenant("DPFIRST")
    await _post(_dashboard("refund.processed", refund_id=rid, payment_id=pid, order_id=order))
    await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]


async def test_a_dashboard_refund_of_another_amount_than_was_set_aside_is_taken_whole() -> None:
    """₹1,000 was set aside and ₹1,500 went back: the set-aside is returned first, so the wallet
    loses exactly what the client was paid."""
    tenant_id, pid, rid, order = await _dashboard_tenant("DEDIT")
    await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    await _assert_wallet(tenant_id, "1500.00")
    processed = _dashboard("refund.processed", refund_id=rid, payment_id=pid, order_id=order)
    processed["payload"]["refund"]["entity"]["amount"] = 150000

    body = await _post(processed)

    assert (body["status"], body["balance_inr"]) == ("refunded", "1000.00")
    await _assert_wallet(tenant_id, "1000.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1500.0000")]


async def test_a_stale_failure_of_a_processed_dashboard_refund_gives_nothing_back() -> None:
    tenant_id, pid, rid, order = await _dashboard_tenant("DSTALE")
    await _post(_dashboard("refund.processed", refund_id=rid, payment_id=pid, order_id=order))
    await _post(_dashboard("refund.failed", refund_id=rid, payment_id=pid, order_id=order))
    await _assert_wallet(tenant_id, "1500.00")


async def test_a_created_refund_of_a_payment_never_credited_sets_nothing_aside() -> None:
    tenant_id, _pid, rid, order = await _dashboard_tenant("DNONE")
    other = _payment_id("DNONEFEE")
    body = await _post(
        _dashboard("refund.created", refund_id=rid, payment_id=other, order_id=order)
    )
    assert (body["status"], body["payment_id"]) == ("ignored", other)
    await _assert_wallet(tenant_id, "2500.00")


async def test_a_refund_event_nobody_can_read_is_refused_and_not_guessed_at() -> None:
    """Only an event that names no account is looked up by its payment."""
    tenant_id, pid, rid, order = await _dashboard_tenant("DSHAPE")
    unread = _dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order)
    unread["payload"]["refund"]["entity"]["amount"] = "1000"
    with pytest.raises(ProblemError) as refused:
        await payment_events.apply_refund_created(unread, event="refund.created", event_id=None)
    assert refused.value.code != payment_events.UNATTRIBUTED_CODE
    await _assert_wallet(tenant_id, "2500.00")


async def test_our_own_created_event_sets_nothing_aside_a_second_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="OWNC")
    body = await _post(_ours("refund.created", refund_id=rid, payment_id=pid, tenant_id=tenant_id))
    assert body["status"] == "ignored"
    await _assert_wallet(tenant_id, "1500.00")


# --- the daily reconciliation ----------------------------------------------------------------


def _row(rid: str, pid: str, status: str, notes: dict[str, str]) -> ProviderRefundRow:
    return ProviderRefundRow(
        refund_id=rid,
        payment_id=pid,
        amount_paise=100000,
        currency="INR",
        status=status,
        notes=notes,
    )


async def test_reconciliation_settles_a_held_refund_whose_webhook_never_came(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing import reconciliation

    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="RECON")
    notes = {payments.NOTES_TENANT_KEY: str(tenant_id)}
    fake = FakeApi(refunds=[_row(rid, pid, "processed", notes)])
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: fake)
    monkeypatch.setattr(reconciliation, "alert", lambda *a, **k: None)

    report = await reconciliation.reconcile()
    again = await reconciliation.reconcile()

    assert report.refunds_recorded_late == [rid]
    assert again.refunds_recorded_late == []
    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]


async def test_reconciliation_sets_aside_a_pending_dashboard_refund(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing import reconciliation

    tenant_id, pid, rid, _order = await _dashboard_tenant("RPEND")
    paid = ProviderPayment(
        payment_id=pid,
        status="refunded",
        amount_paise=250000,
        currency="INR",
        order_id=None,
        method="upi",
        international=False,
        token_id=None,
        customer_id=None,
        notes={payments.NOTES_TENANT_KEY: str(tenant_id)},
        error_code=None,
        created_at=0,
        captured=True,
    )
    fake = FakeApi(payments=[paid], refunds=[_row(rid, pid, "pending", {})])
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: fake)
    monkeypatch.setattr(reconciliation, "alert", lambda *a, **k: None)

    report = await reconciliation.reconcile()
    await reconciliation.reconcile()

    assert report.refunds_held_late == [rid]
    await _assert_wallet(tenant_id, "1500.00")


def _paid(pid: str, notes: dict[str, str]) -> ProviderPayment:
    return ProviderPayment(
        payment_id=pid,
        status="refunded",
        amount_paise=250000,
        currency="INR",
        order_id=None,
        method="upi",
        international=False,
        token_id=None,
        customer_id=None,
        notes=notes,
        error_code=None,
        created_at=0,
        captured=True,
    )


async def test_reconciliation_marks_a_failed_dashboard_refund_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """With no set-aside to give back it leaves a mark, so a late `refund.created` holds nothing;
    the next morning's pass finds the mark and writes no second one."""
    from apps.api.billing import reconciliation

    tenant_id, pid, rid, order = await _dashboard_tenant("RFAIL")
    paid = _paid(pid, {payments.NOTES_TENANT_KEY: str(tenant_id)})
    fake = FakeApi(payments=[paid], refunds=[_row(rid, pid, "failed", {})])
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: fake)
    monkeypatch.setattr(reconciliation, "alert", lambda *a, **k: None)

    await reconciliation.reconcile()
    await reconciliation.reconcile()

    async with tenant_session(tenant_id) as session:
        marks = await session.scalar(
            text("SELECT count(*) FROM credit_ledger WHERE tenant_id = :t AND delta = 0"),
            {"t": tenant_id},
        )
    assert marks == 1
    late = await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    assert late["status"] == "duplicate"
    await _assert_wallet(tenant_id, "2500.00")


async def test_reconciliation_moves_no_credit_for_a_refund_it_cannot_place(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A refund of a payment never credited (older than the window, so this pass does not credit
    it either) sets nothing aside, and one whose payment names no account is reported once its
    money has gone back, not while it is on its way."""
    from apps.api.billing import reconciliation

    tenant_id = await _tenant()
    await _fund(tenant_id, payment_id=_payment_id("RKEPT"), amount_inr="2500.00")
    uncredited, nobodys = _payment_id("RFEE"), _payment_id("RWHO")
    waiting, gone, coming = _refund_id("RFEE"), _refund_id("RGONE"), _refund_id("RCOME")

    class _WithAnOldPayment(FakeApi):
        async def fetch_payment(self, payment_id: str) -> ProviderPayment:
            assert payment_id == uncredited
            return _paid(uncredited, {payments.NOTES_TENANT_KEY: str(tenant_id)})

    fake = _WithAnOldPayment(
        payments=[_paid(nobodys, {})],
        refunds=[
            _row(waiting, uncredited, "pending", {}),
            _row(gone, nobodys, "processed", {}),
            _row(coming, nobodys, "pending", {}),
        ],
    )
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: fake)
    monkeypatch.setattr(reconciliation, "alert", lambda *a, **k: None)

    report = await reconciliation.reconcile()

    assert report.refunds_held_late == []
    assert [u for u in report.unexplained if u.startswith("refund:")] == [f"refund:{gone}"]
    async with tenant_session(tenant_id) as session:
        held = await session.scalar(
            text("SELECT count(*) FROM credit_ledger WHERE tenant_id = :t AND delta < 0"),
            {"t": tenant_id},
        )
    assert held == 0


# --- what the client sees ----------------------------------------------------------------------


async def test_the_client_sees_the_refund_set_aside_and_the_rows_labelled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import uuid

    from apps.api.billing.wallet_routes import read_refunds_in_flight, read_wallet_ledger
    from apps.api.core.context import Principal

    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="SEEN")
    principal = Principal(
        realm="client", user_id=uuid.uuid4(), tenant_id=tenant_id, role="owner", impersonating=False
    )

    listed = await read_refunds_in_flight(principal)
    assert [(r.amount_inr, r.set_aside) for r in listed] == [(Decimal("1000.00"), True)]

    await _post(_ours("refund.processed", refund_id=rid, payment_id=pid, tenant_id=tenant_id))
    assert await read_refunds_in_flight(principal) == []
    labels = [e.label for e in (await read_wallet_ledger(principal)).entries]
    assert "Set aside for your refund" in labels
    assert "Set-aside amount used for your refund" in labels


async def test_a_dashboard_refund_in_flight_is_listed_as_set_aside() -> None:
    import uuid

    from apps.api.billing.wallet_routes import read_refunds_in_flight
    from apps.api.core.context import Principal

    tenant_id, pid, rid, order = await _dashboard_tenant("DLIST")
    await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    principal = Principal(
        realm="client", user_id=uuid.uuid4(), tenant_id=tenant_id, role="owner", impersonating=False
    )
    listed = await read_refunds_in_flight(principal)
    assert [(r.amount_inr, r.set_aside) for r in listed] == [(Decimal("1000.00"), True)]


async def test_the_spend_summary_counts_the_refund_once_and_never_as_a_correction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing.wallet import read_runway

    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="SUMS")
    await _post(_ours("refund.processed", refund_id=rid, payment_id=pid, tenant_id=tenant_id))
    async with tenant_session(tenant_id) as session:
        balance = await get_balance(session, tenant_id=tenant_id)
        _runway, drawdown = await read_runway(session, tenant_id=tenant_id, balance=balance)

    assert drawdown.refunded_inr == Decimal("1000.00")
    assert drawdown.adjustments_inr == Decimal("0")
    assert drawdown.added_inr == Decimal("2500.00")


# --- a refund whose outcome never reached us --------------------------------------------------


async def _unanswered(monkeypatch: pytest.MonkeyPatch, *, tag: str) -> tuple[UUID, str]:
    """A ₹1,000 refund of a ₹2,500 top-up that Razorpay never answered: claimed and held."""
    tenant_id, pid = await _tenant(), _payment_id(tag)
    await _fund(tenant_id, payment_id=pid, amount_inr="2500.00")
    _install_refund(monkeypatch, lambda _request: httpx.Response(502))
    with pytest.raises(ProblemError) as unknown:
        await issue_tenant_refund(
            tenant_id,
            RefundIn(payment_id=pid, amount_inr=Decimal("1000.00"), reason="client asked"),
            _request(),
            _admin(),
        )
    assert unknown.value.code == "refund_outcome_unknown"
    await _assert_wallet(tenant_id, "1500.00")
    return tenant_id, pid


@pytest.mark.parametrize("ours_went_through_too", [False, True])
async def test_a_dashboard_refund_after_an_unanswered_one_takes_the_credit_once_each(
    monkeypatch: pytest.MonkeyPatch, ours_went_through_too: bool
) -> None:
    """The operator, told nothing of ours, refunds it on Razorpay's dashboard. That refund settles
    the unanswered claim, so the credit set aside for it under its own id goes back."""
    tenant_id, pid = await _unanswered(monkeypatch, tag="TWICE")
    rid, order = _refund_id("TWICE"), await _order_of(tenant_id)
    await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    await _post(_dashboard("refund.processed", refund_id=rid, payment_id=pid, order_id=order))
    await _assert_wallet(tenant_id, "1500.00")
    expected = [Decimal("-1000.0000")]
    if ours_went_through_too:
        await _post(
            _ours(
                "refund.processed",
                refund_id=_refund_id("TWICEOURS"),
                payment_id=pid,
                tenant_id=tenant_id,
            )
        )
        await _assert_wallet(tenant_id, "500.00")
        expected *= 2
    assert await _refund_rows(tenant_id) == expected
    async with tenant_session(tenant_id) as session:
        assert await payments.refunds_in_flight(session, tenant_id=tenant_id, limit=10) == []


class _ByPayment(FakeApi):
    """Razorpay when the refund is older than the daily listing: only its payment still lists it."""

    async def payment_refunds(self, payment_id: str) -> list[ProviderRefundRow]:
        return [row for row in self.refunds if row.payment_id == payment_id]


def _read_by_payment(
    monkeypatch: pytest.MonkeyPatch, rows: list[ProviderRefundRow]
) -> list[tuple[str, dict[str, Any]]]:
    from apps.api.billing import reconciliation

    raised: list[tuple[str, dict[str, Any]]] = []
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: _ByPayment(refunds=rows))
    monkeypatch.setattr(reconciliation, "alert", lambda _s, code, **kw: raised.append((code, kw)))
    return raised


@pytest.mark.parametrize(
    ("status", "left", "rows", "alarm"),
    [
        ("failed", "2500.00", [], "razorpay_refund_failed"),
        ("processed", "1500.00", [Decimal("-1000.0000")], "razorpay_reconciliation_credited"),
    ],
)
async def test_an_open_refund_past_the_daily_window_is_settled_by_its_payment(
    monkeypatch: pytest.MonkeyPatch, status: str, left: str, rows: list[Decimal], alarm: str
) -> None:
    from apps.api.billing.reconciliation import settle_open_refunds

    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="AGED")
    notes = {payments.NOTES_TENANT_KEY: str(tenant_id)}
    raised = _read_by_payment(monkeypatch, [_row(rid, pid, status, notes)])
    late = datetime.now(UTC) + timedelta(days=20)
    assert await settle_open_refunds(tenant_id, now=late) is not None
    await _assert_wallet(tenant_id, left)
    assert await _refund_rows(tenant_id) == rows
    assert [code for code, _ in raised] == [alarm]
    assert await settle_open_refunds(tenant_id, now=late) is None, "nothing is open any more"


async def test_a_request_never_answered_is_found_at_razorpay_and_never_sent_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing.reconciliation import settle_open_refunds

    tenant_id, pid = await _unanswered(monkeypatch, tag="FOUND")
    sent = _install_refund(monkeypatch, _refund_ok())
    notes = {payments.NOTES_TENANT_KEY: str(tenant_id)}
    rid = _refund_id("FOUND")
    raised = _read_by_payment(monkeypatch, [_row(rid, pid, "pending", notes)])
    await settle_open_refunds(tenant_id, now=datetime.now(UTC) + timedelta(days=2))
    assert raised == [], "it exists and is on its way"
    raised = _read_by_payment(monkeypatch, [_row(rid, pid, "processed", notes)])
    await settle_open_refunds(tenant_id, now=datetime.now(UTC) + timedelta(days=2))
    await _assert_wallet(tenant_id, "1500.00")
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]
    assert sent == []


async def test_a_refund_nobody_can_account_for_keeps_its_credit_held_and_tells_an_operator(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing.reconciliation import settle_open_refunds

    tenant_id, pid = await _unanswered(monkeypatch, tag="STUCK")
    raised = _read_by_payment(monkeypatch, [])
    now = datetime.now(UTC)
    await settle_open_refunds(tenant_id, now=now + timedelta(hours=1))
    assert raised == [], "too soon to say"
    await settle_open_refunds(tenant_id, now=now + timedelta(days=2))
    [(code, said)] = raised
    assert (code, said["tenant_id"], said["payments"]) == (
        "razorpay_refund_unsettled",
        str(tenant_id),
        pid,
    )
    await _assert_wallet(tenant_id, "1500.00")


async def test_a_refund_still_pending_is_alarmed_once_it_is_overdue(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing.reconciliation import settle_open_refunds

    tenant_id, pid, rid, order = await _dashboard_tenant("SLOW")
    await _post(_dashboard("refund.created", refund_id=rid, payment_id=pid, order_id=order))
    raised = _read_by_payment(monkeypatch, [_row(rid, pid, "pending", {})])
    now = datetime.now(UTC)
    await settle_open_refunds(tenant_id, now=now + timedelta(days=9))
    assert raised == []
    await settle_open_refunds(tenant_id, now=now + timedelta(days=14))
    assert [code for code, _ in raised] == ["razorpay_refund_unsettled"]
    await _assert_wallet(tenant_id, "1500.00")


async def test_one_payment_that_cannot_be_read_does_not_hide_the_clients_other_refund(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing import reconciliation

    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="ZREAD")
    down = _payment_id("ADOWN")
    await _fund(tenant_id, payment_id=down, amount_inr="2500.00")
    _install_refund(monkeypatch, _refund_ok(refund_id=_refund_id("ADOWN"), status="pending"))
    await issue_tenant_refund(
        tenant_id, RefundIn(payment_id=down, reason="client asked"), _request(), _admin()
    )
    notes = {payments.NOTES_TENANT_KEY: str(tenant_id)}

    class _OneDown(_ByPayment):
        async def payment_refunds(self, payment_id: str) -> list[ProviderRefundRow]:
            if payment_id == down:
                raise ProblemError.business_rule("payment_provider_rejected", "x", remediation="x")
            return await super().payment_refunds(payment_id)

    fake = _OneDown(refunds=[_row(rid, pid, "processed", notes)])
    raised: list[str] = []
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: fake)
    monkeypatch.setattr(reconciliation, "alert", lambda _s, code, **_k: raised.append(code))
    with pytest.raises(ProblemError):
        await reconciliation.settle_open_refunds(tenant_id)
    assert raised == ["razorpay_reconciliation_credited"], "too soon to alarm on the unread one"
    with pytest.raises(ProblemError):
        await reconciliation.settle_open_refunds(
            tenant_id, now=datetime.now(UTC) + timedelta(days=15)
        )
    assert await _refund_rows(tenant_id) == [Decimal("-1000.0000")]
    assert raised == ["razorpay_reconciliation_credited", "razorpay_refund_unsettled"]


async def test_the_daily_job_reads_each_client_and_says_when_one_could_not_be_read(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.workers import razorpay_jobs
    from arq import Retry

    good, bad = uuid4(), uuid4()
    asked: list[UUID] = []
    alarms: list[str] = []

    async def settle(tenant_id: UUID) -> object | None:
        asked.append(tenant_id)
        if tenant_id == bad:
            raise RuntimeError("x")
        return object() if tenant_id == good else None

    async def these(_walk: str, _items: Any, _budget: Any) -> Any:
        for tenant_id in (bad, good):
            yield tenant_id

    monkeypatch.setattr(razorpay_jobs, "settle_open_refunds", settle)
    monkeypatch.setattr(razorpay_jobs, "resumed_walk", these)
    monkeypatch.setattr(razorpay_jobs, "alert", lambda _s, code, **_k: alarms.append(code))
    with pytest.raises(Retry):
        await razorpay_jobs.settle_waiting_refunds({"job_try": 1})
    assert alarms == []
    done = await razorpay_jobs.settle_waiting_refunds({"job_try": 3})
    assert (done["waiting"], done["failed"]) == (1, 1)
    assert asked == [bad, good, bad, good]
    assert alarms == ["razorpay_reconciliation_failed"]

    class _Off:
        creates_orders = False

    monkeypatch.setattr(razorpay_jobs, "payment_capability", _Off)
    assert await razorpay_jobs.settle_waiting_refunds({}) == {"skipped": 1}


# --- one bad row ------------------------------------------------------------------------------


async def test_a_dispute_that_cannot_be_recorded_does_not_end_the_reconciliation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A state Razorpay adds is refused by our table's own check. Raised, it ended the pass with
    the next dispute unread and nothing said."""
    from apps.api.billing import reconciliation

    tenant_id = await _tenant()
    pid = _payment_id("DISP")
    await _fund(tenant_id, payment_id=pid, amount_inr="2500.00")
    notes = {payments.NOTES_TENANT_KEY: str(tenant_id)}

    def dispute(did: str, status: str) -> dict[str, Any]:
        return {
            "id": did,
            "payment_id": pid,
            "amount": 100000,
            "currency": "INR",
            "status": status,
            "phase": "chargeback",
            "reason_code": "goods_not_received",
            "created_at": int(datetime.now(UTC).timestamp()),
        }

    unheard, opened = f"disp_{uuid4().hex[:12]}", f"disp_{uuid4().hex[:12]}"

    class _Disputes(FakeApi):
        async def fetch_payment(self, payment_id: str) -> ProviderPayment:
            return _paid(payment_id, notes)

        async def list_disputes(self, **_: Any) -> list[dict[str, Any]]:
            return [dispute(unheard, "state_of_tomorrow"), dispute(opened, "open")]

    raised: list[str] = []
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: _Disputes())
    monkeypatch.setattr(reconciliation, "alert", lambda _s, code, **_k: raised.append(code))
    report = await reconciliation.reconcile()
    assert report.unexplained == [f"dispute_unread:{unheard}"]
    assert report.disputes_recorded_late == [opened]
    assert raised == ["razorpay_reconciliation_credited", "razorpay_reconciliation_unexplained"]


async def test_a_payment_or_refund_that_cannot_be_applied_is_reported_and_passed_over(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.billing import reconciliation

    tenant_id = await _tenant()
    pid, bad, good = _payment_id("ROWS"), _refund_id("ROWSBAD"), _refund_id("ROWSGOOD")
    await _fund(tenant_id, payment_id=pid, amount_inr="2500.00")
    notes = {payments.NOTES_TENANT_KEY: str(tenant_id)}
    write = reconciliation.credit_refund

    async def credit(session: Any, *, refund: Any) -> Any:
        if refund.refund_id == bad:
            raise RuntimeError("x")
        return await write(session, refund=refund)

    async def broken(*_: Any, **__: Any) -> None:
        raise RuntimeError("x")

    fake = FakeApi(
        payments=[_paid(pid, notes)],
        refunds=[_row(bad, pid, "processed", notes), _row(good, pid, "processed", notes)],
    )
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: fake)
    monkeypatch.setattr(reconciliation, "alert", lambda *a, **k: None)
    monkeypatch.setattr(reconciliation, "credit_refund", credit)
    monkeypatch.setattr(reconciliation, "_check_payment", broken)
    report = await reconciliation.reconcile()
    assert report.unexplained == [f"payment_unread:{pid}", f"refund_unread:{bad}"]
    assert report.refunds_recorded_late == [good]
    await _assert_wallet(tenant_id, "1500.00")


# --- an operator's correction never repeats what the refund's own outcome does --------------


async def test_a_set_aside_cannot_be_credited_back_by_hand(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Credited back on the corrections route, the ₹1,000 came back a second time when the
    refund failed; when it went through, the client had the money and the credit."""
    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="BYHAND")
    async with tenant_session(tenant_id) as session:
        hold_id = (
            await session.execute(
                text(
                    "SELECT id FROM credit_ledger WHERE tenant_id = :t "
                    "AND meta->>'kind' = 'refund_hold'"
                ),
                {"t": tenant_id},
            )
        ).scalar_one()
    with pytest.raises(ProblemError) as refused:
        await credit_routes.record_adjustment(
            tenant_id,
            credit_routes.AdjustmentIn(
                corrects_entry_id=hold_id, amount_inr=Decimal("1000.00"), reason="give it back"
            ),
            _request(),
            _admin(),
            step_up=StepUp(present=False, verified_at=None),
        )
    assert refused.value.code == "entry_is_set_aside"

    listed = await credit_routes.read_credits(tenant_id, _admin(), _request(), limit=50)
    offered = {entry.id: entry.reversible_inr for entry in listed.entries}
    assert offered[hold_id] == Decimal("0.00"), "the console offers no correction either"

    failed = _ours("refund.failed", refund_id=rid, payment_id=pid, tenant_id=tenant_id)
    await payment_events.apply_refund_failed(failed)
    await _assert_wallet(tenant_id, "2500.00")


async def _offered(tenant_id: UUID) -> dict[str, Decimal]:
    """What the console offers to correct, by what each entry is."""
    listed = await credit_routes.read_credits(tenant_id, _admin(), _request(), limit=50)
    async with tenant_session(tenant_id) as session:
        kinds = {
            row[0]: str(row[1] or row[2])
            for row in (
                await session.execute(text("SELECT id, meta->>'kind', reason FROM credit_ledger"))
            ).all()
        }
    return {kinds[entry.id]: entry.reversible_inr for entry in listed.entries}


@pytest.mark.parametrize("processed", [True, False])
async def test_no_half_of_a_settled_refund_can_be_corrected_by_hand(
    monkeypatch: pytest.MonkeyPatch, processed: bool
) -> None:
    """The refund went through and the money is with the client: crediting its entry back gives
    them the credit too. The entry that ends the set-aside is the other half of a pair: taking
    it back takes the client's own credit."""
    tenant_id, pid, rid = await _pending_refund(monkeypatch, tag="HALVES")
    name = "refund.processed" if processed else "refund.failed"
    event = _ours(name, refund_id=rid, payment_id=pid, tenant_id=tenant_id)
    if processed:
        await payment_events.apply_refund_processed(event, event=name, event_id=None, ip=None)
    else:
        await payment_events.apply_refund_failed(event)

    offered = await _offered(tenant_id)
    halves = (
        {"refund_hold", "refund_hold_settled", "refund"}
        if processed
        else {"refund_hold", "refund_hold_released"}
    )
    assert halves <= set(offered)
    assert {offered[half] for half in halves} == {Decimal("0.00")}
