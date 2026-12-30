"""A client's rented number while its bank decides a payment dispute (D-1220): kept, its rent ours,
and D-860's days counted from the decision when the dispute is lost."""

from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

import pytest
from apps.api.billing.number_rental import ist_date, today_ist
from apps.api.billing.payment_admin_routes import read_disputes
from apps.api.billing.service import record_entry
from apps.api.billing.wallet_routes import read_wallet_summary
from apps.api.campaigns import number_holds as holds
from apps.api.campaigns.engine_numbers import next_renewal_date
from apps.api.core.context import Principal
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers import number_holds as jobs
from apps.workers import number_rental as rental_jobs
from sqlalchemy import text
from tests.after_the_first_payment_test import _dispute, _paid, _read, _spent
from tests.auto_recharge_flow_test import _configured, _id
from tests.number_holds_test import _hold_rows, _no_trial, _rented, _tenant
from tests.number_rental_charge_test import _close, _priced_number, _rental_rows

__all__ = ["_configured"]

pytestmark = [pytest.mark.rls]

NEGATIVE: Final = "wallet_negative"
WEEK = timedelta(days=7, minutes=1)


@pytest.fixture(autouse=True)
def _paying(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(holds, "trial_billing_active", _no_trial)


async def _disputed(*, spent: str = "900") -> tuple[UUID, UUID, str, str]:
    """₹1,000 paid, `spent` of it used, and the whole payment disputed."""
    tenant_id, agent_id = await _tenant()
    number_id = await _rented(tenant_id, agent_id)
    payment_id, did = await _paid(tenant_id, "1000"), _id("disp")
    await _spent(tenant_id, spent)
    await _dispute(tenant_id, payment_id, "open", "1000", did)
    return tenant_id, number_id, payment_id, did


async def _stopped(tenant_id: UUID, *, after: timedelta) -> str | None:
    async with tenant_session(tenant_id) as session:
        return await holds.stopped_reason(
            session, tenant_id=tenant_id, now=datetime.now(UTC) + after
        )


async def _decided_ago(tenant_id: UUID, did: str, ago: timedelta) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE payment_disputes SET updated_at = :at WHERE dispute_id = :did"),
            {"at": datetime.now(UTC) - ago, "did": did},
        )


async def test_a_wallet_only_a_dispute_keeps_below_zero_never_holds_the_number() -> None:
    tenant_id, _number, _payment, _did = await _disputed()
    assert await _stopped(tenant_id, after=timedelta(days=60)) is None


async def test_the_wallet_says_that_a_dispute_keeps_calls_waiting_until_it_is_decided() -> None:
    """Every screen reads it here: with credit left, or added since, calls out still wait."""
    tenant_id, _number, payment_id, did = await _disputed(spent="100")
    await _paid(tenant_id, "5000")
    owner = Principal(
        realm="client", user_id=uuid7(), tenant_id=tenant_id, role="owner", impersonating=False
    )
    wallet = await read_wallet_summary(owner)
    assert (wallet.outbound_stopped, wallet.payment_disputed) == (False, True)
    await _dispute(tenant_id, payment_id, "won", "1000", did)
    assert (await read_wallet_summary(owner)).payment_disputed is False


async def test_a_dispute_under_review_is_still_undecided() -> None:
    tenant_id, _number, payment_id, did = await _disputed()
    await _dispute(tenant_id, payment_id, "under_review", "1000", did)
    assert await _stopped(tenant_id, after=timedelta(days=60)) is None


async def _lost_today_after_a_month() -> tuple[UUID, UUID]:
    """₹1,000 paid, ₹900 used, the payment disputed a month ago and lost just now. Written as
    dated rows: the ledger cannot be moved back in time once written."""
    tenant_id, agent_id = await _tenant()
    number_id, did = await _rented(tenant_id, agent_id), _id("disp")
    entries = [
        ("1000", "topup", "1000", 40, {}),
        ("-900", "usage", "100", 35, {}),
        ("-1000", "adjustment", "-900", 30, {"kind": "dispute_hold", "dispute_ref": did}),
    ]
    async with tenant_session(tenant_id) as session:
        for delta, reason, after, days, meta in entries:
            await session.execute(
                text(
                    "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, balance_after, "
                    "meta, occurred_at, created_at) VALUES (:id, :tid, :delta, :reason, :ref, "
                    ":after, CAST(:meta AS jsonb), now() - make_interval(days => :days), now())"
                ),
                {
                    "id": uuid7(),
                    "tid": tenant_id,
                    "delta": Decimal(delta),
                    "reason": reason,
                    "ref": f"dispute_hold:{did}" if meta else _id("ref"),
                    "after": Decimal(after),
                    "meta": json.dumps(meta),
                    "days": days,
                },
            )
        await session.execute(
            text(
                "INSERT INTO payment_disputes (id, tenant_id, dispute_id, payment_id, amount_inr, "
                "status, phase, hold_inr) VALUES (:id, :tid, :did, :pid, 1000, 'open', "
                "'chargeback', 1000)"
            ),
            {"id": uuid7(), "tid": tenant_id, "did": did, "pid": _id("pay")},
        )
        await session.execute(
            text(
                "UPDATE payment_disputes SET status = 'lost', updated_at = now() "
                "WHERE dispute_id = :did"
            ),
            {"did": did},
        )
    return tenant_id, number_id


async def test_a_lost_dispute_starts_the_days_at_the_decision() -> None:
    tenant_id, _number = await _lost_today_after_a_month()
    assert await _stopped(tenant_id, after=timedelta(days=6)) is None
    assert await _stopped(tenant_id, after=WEEK) == "wallet_negative"


async def test_a_lost_report_told_twice_does_not_start_the_days_again() -> None:
    tenant_id, _number, payment_id, did = await _disputed()
    await _dispute(tenant_id, payment_id, "lost", "1000", did)
    await _decided_ago(tenant_id, did, timedelta(days=5))
    await _dispute(tenant_id, payment_id, "lost", "1000", did)
    async with tenant_session(tenant_id) as session:
        decided = await session.scalar(
            text("SELECT updated_at FROM payment_disputes WHERE dispute_id = :did"), {"did": did}
        )
    assert decided < datetime.now(UTC) - timedelta(days=4)


async def test_a_wallet_below_zero_without_the_dispute_follows_the_ordinary_rule() -> None:
    tenant_id, _number, _payment, _did = await _disputed(spent="1100")
    assert await _stopped(tenant_id, after=timedelta(days=6)) is None
    assert await _stopped(tenant_id, after=WEEK) == "wallet_negative"


async def test_the_days_count_from_when_it_went_below_zero_without_the_dispute() -> None:
    tenant_id, _number, _payment, _did = await _disputed()
    async with tenant_session(tenant_id) as session:
        assert await holds.negative_since(session, tenant_id=tenant_id) is None
    before = datetime.now(UTC)
    await _spent(tenant_id, "200")
    async with tenant_session(tenant_id) as session:
        since = await holds.negative_since(session, tenant_id=tenant_id)
    assert since is not None and since >= before - timedelta(seconds=5)
    assert await _stopped(tenant_id, after=WEEK) == "wallet_negative"


async def test_a_won_dispute_leaves_everything_as_before() -> None:
    tenant_id, _number, payment_id, did = await _disputed()
    await _dispute(tenant_id, payment_id, "won", "1000", did)
    assert await _stopped(tenant_id, after=timedelta(days=60)) is None


async def test_a_second_open_dispute_keeps_the_number_after_the_first_is_lost() -> None:
    tenant_id, agent_id = await _tenant()
    await _rented(tenant_id, agent_id)
    first, second = await _paid(tenant_id, "1000"), await _paid(tenant_id, "1000")
    await _spent(tenant_id, "500")
    lost, still_open = _id("disp"), _id("disp")
    await _dispute(tenant_id, first, "open", "1000", lost)
    await _dispute(tenant_id, second, "open", "1000", still_open)
    await _dispute(tenant_id, first, "lost", "1000", lost)
    assert await _stopped(tenant_id, after=timedelta(days=60)) is None
    await _dispute(tenant_id, second, "lost", "1000", still_open)
    assert await _stopped(tenant_id, after=timedelta(days=6)) is None
    assert await _stopped(tenant_id, after=WEEK) == "wallet_negative"


async def test_a_closed_account_is_stopped_whatever_the_bank_says() -> None:
    tenant_id, _number, _payment, _did = await _disputed()
    await _close(tenant_id)
    assert await _stopped(tenant_id, after=timedelta()) == "account_closed"
    async with tenant_session(tenant_id) as session:
        assert not await holds.keeps_for_dispute(
            session, tenant_id=tenant_id, now=datetime.now(UTC)
        )


async def test_the_sweep_does_not_take_the_number_the_day_the_dispute_is_lost() -> None:
    tenant_id, _number = await _lost_today_after_a_month()
    await jobs.settle_tenant(tenant_id)
    assert await _hold_rows(tenant_id) == []


async def test_a_number_already_held_comes_back_when_only_a_dispute_keeps_it_down() -> None:
    tenant_id, _number, _payment, _did = await _disputed()
    async with tenant_session(tenant_id) as session:
        assert len(await holds.place_holds(session, tenant_id=tenant_id, reason=NEGATIVE)) == 1
    await jobs.settle_tenant(tenant_id)
    [hold] = await _hold_rows(tenant_id)
    assert hold.end_reason == "resumed"


# --- the rent ------------------------------------------------------------------------------


def _heard(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    heard: list[dict[str, Any]] = []
    monkeypatch.setattr(
        rental_jobs,
        "alert",
        lambda _stage, code, **fields: heard.append({"code": code, **fields}),
    )
    return heard


async def _renews_while_disputed(*, spent: str = "900") -> tuple[UUID, UUID, date, str, str]:
    tenant_id, _agent = await _tenant()
    payment_id, did = await _paid(tenant_id, "1000"), _id("disp")
    number_id, anchor = await _priced_number(tenant_id, bought_days_ago=40)
    await _spent(tenant_id, spent)
    await _dispute(tenant_id, payment_id, "open", "1000", did)
    return tenant_id, number_id, anchor, payment_id, did


async def _charged_from(tenant_id: UUID, number_id: UUID) -> date | None:
    async with tenant_session(tenant_id) as session:
        return await session.scalar(
            text("SELECT rental_charged_from FROM phone_numbers WHERE id = :id"), {"id": number_id}
        )


async def test_we_pay_the_rent_while_the_bank_decides_and_the_admin_is_told(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    heard = _heard(monkeypatch)
    tenant_id, number_id, anchor, payment_id, did = await _renews_while_disputed()
    await rental_jobs.renew_number_rentals({})
    await rental_jobs.renew_number_rentals({})
    assert await _rental_rows(tenant_id, number_id) == []
    said = [
        h
        for h in heard
        if h["code"] == "number_rent_paid_by_us" and h["tenant_id"] == str(tenant_id)
    ]
    assert len(said) == 2 and said[0]["numbers"] == "1"

    # The month we paid is never charged afterwards, and the next one is.
    await _dispute(tenant_id, payment_id, "won", "1000", did)
    await rental_jobs.renew_number_rentals({})
    assert await _rental_rows(tenant_id, number_id) == []
    assert await _charged_from(tenant_id, number_id) == next_renewal_date(anchor, today_ist())


async def test_a_month_the_client_had_paid_is_not_called_ours(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    heard = _heard(monkeypatch)
    tenant_id, _agent = await _tenant()
    payment_id = await _paid(tenant_id, "2000")
    number_id, _anchor = await _priced_number(tenant_id, bought_days_ago=40)
    await rental_jobs.renew_number_rentals({})
    assert len(await _rental_rows(tenant_id, number_id)) == 1
    await _spent(tenant_id, "900")
    await _dispute(tenant_id, payment_id, "open", "2000", _id("disp"))
    await rental_jobs.renew_number_rentals({})
    assert len(await _rental_rows(tenant_id, number_id)) == 1
    assert await _charged_from(tenant_id, number_id) is None
    assert not [h for h in heard if h.get("tenant_id") == str(tenant_id)]


async def test_a_client_below_zero_without_the_dispute_is_charged_its_rent() -> None:
    tenant_id, number_id, _anchor, _payment, _did = await _renews_while_disputed(spent="1100")
    await rental_jobs.renew_number_rentals({})
    assert len(await _rental_rows(tenant_id, number_id)) == 1


# --- what the client reads -----------------------------------------------------------------


async def test_the_emails_say_the_number_is_kept_and_then_until_when(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _number, payment_id, did = await _disputed()
    opened = await _read(monkeypatch, tenant_id, "dispute_opened")
    assert "We keep your phone number for you until then, and you pay no rent meanwhile." in opened
    await _dispute(tenant_id, payment_id, "lost", "1000", did)
    lost = await _read(monkeypatch, tenant_id, "dispute_lost")
    by = datetime.now(UTC) + timedelta(days=7)
    assert "To keep your phone number, bring your balance back to zero or more by" in lost
    assert f"{ist_date(by).day} " in lost.split("zero or more by", 1)[1]


async def test_the_emails_promise_nothing_to_a_client_the_dispute_leaves_in_credit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _number, payment_id, did = await _disputed()
    async with tenant_session(tenant_id) as session:
        await record_entry(
            session,
            tenant_id=tenant_id,
            delta=Decimal("2000"),
            reason="grant",
            ref=_id("grant"),
        )
    assert "We keep your phone" not in await _read(monkeypatch, tenant_id, "dispute_opened")
    await _dispute(tenant_id, payment_id, "lost", "1000", did)
    assert "To keep your phone" not in await _read(monkeypatch, tenant_id, "dispute_lost")


async def test_the_disputes_page_says_which_dispute_keeps_a_number() -> None:
    kept, *_ = await _disputed()
    in_credit, *_ = await _disputed(spent="0")
    lost, _number, payment_id, did = await _disputed()
    await _dispute(lost, payment_id, "lost", "1000", did)

    staff = Principal(realm="admin", user_id=None, tenant_id=None, role="superadmin")
    listed = await read_disputes(staff, include_closed=True, limit=500)
    numbers = {row.tenant_id: row.kept_numbers for row in listed}
    assert (numbers[kept], numbers[in_credit], numbers[lost]) == (1, 0, 0)
