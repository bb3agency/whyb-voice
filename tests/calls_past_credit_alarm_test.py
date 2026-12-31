"""Our team is alarmed once when a client's calls run it further past its credit than the console's
figure, and again only after it has had credit again (D-1375). Nobody was told: a call under way
is not cut when credit runs out, so the debt grew in silence."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing.lots import CallDemand
from apps.api.billing.number_rental import RENTAL_CHARGE_META_KIND
from apps.api.billing.service import (
    CALLS_PAST_CREDIT_JOB,
    PLAYED_CALL_META_KIND,
    LotRates,
    charge_for_call,
    record_entry,
)
from apps.api.core import alerting
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import inbound_cutover, wallet_alerts
from sqlalchemy import text
from tests.alarm_about_one_client_test import Inbox, inbox
from tests.credit_topup_test import _tenant

__all__ = ["inbox"]


async def _move(
    tenant_id: UUID, amount: str, reason: str = "usage", kind: str | None = None
) -> None:
    async with tenant_session(tenant_id) as session:
        await record_entry(
            session,
            tenant_id=tenant_id,
            delta=Decimal(amount),
            reason=reason,  # type: ignore[arg-type]
            ref=str(uuid.uuid4()),
            meta=None if kind is None else {"kind": kind},
            allow_negative=True,
        )


async def _promised(tenant_id: UUID) -> list[str]:
    async with untenanted_session() as session:
        rows = await session.scalars(
            text(
                "SELECT payload->>'balance_inr' FROM outbox_messages WHERE job = :j "
                "AND payload->>'tenant_id' = :t ORDER BY created_at, id"
            ),
            {"j": CALLS_PAST_CREDIT_JOB, "t": str(tenant_id)},
        )
        return [f"{Decimal(row):.2f}" for row in rows]


async def test_calls_that_settle_one_after_another_alarm_once_until_there_is_credit_again() -> None:
    tenant_id = await _tenant()
    await _move(tenant_id, "100", "topup")
    # Exactly 600 past is not more than 600 past.
    for _ in range(7):
        await _move(tenant_id, "-100")
    assert await _promised(tenant_id) == []
    await _move(tenant_id, "-0.01")
    assert await _promised(tenant_id) == ["-600.01"]
    await _move(tenant_id, "-200")

    # Part of the debt paid, and run past it again: still the same debt.
    await _move(tenant_id, "500", "topup")
    await _move(tenant_id, "-400")
    assert await _promised(tenant_id) == ["-600.01"]

    # Credit again, and a new one.
    await _move(tenant_id, "1000", "topup")
    await _move(tenant_id, "-950", kind=PLAYED_CALL_META_KIND)
    assert await _promised(tenant_id) == ["-600.01", "-650.01"]


async def test_a_real_call_charge_alarms_at_the_figure_in_the_console(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "calls_past_credit_alarm_inr", Decimal("50.00"))
    tenant_id = await _tenant()
    rates = LotRates(clear_inr_per_min=Decimal("5"), studio_inr_per_min=Decimal("6"))
    async with tenant_session(tenant_id) as session:
        await charge_for_call(
            session,
            tenant_id=tenant_id,
            call_id=uuid.uuid4(),
            demand=CallDemand(minutes=Decimal("12"), voice_tier="clear", fallback_rates=rates),
        )
    assert await _promised(tenant_id) == ["-60.00"]


@pytest.mark.parametrize(
    ("reason", "kind"),
    [("adjustment", None), ("refund", None), ("usage", RENTAL_CHARGE_META_KIND)],
)
async def test_what_is_not_a_call_is_not_alarmed_as_one(reason: str, kind: str | None) -> None:
    tenant_id = await _tenant()
    await _move(tenant_id, "-700", reason, kind)
    # Nor is the next small call blamed for a debt that was there before it.
    await _move(tenant_id, "-5")
    assert await _promised(tenant_id) == []


async def test_the_alarm_is_mailed_names_the_client_and_closes_when_credit_is_back(
    inbox: Inbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert wallet_alerts.alarm_calls_past_credit.__name__ == CALLS_PAST_CREDIT_JOB
    tenant_id = await _tenant()
    payload: dict[str, Any] = {"tenant_id": str(tenant_id), "balance_inr": "-612.5000"}
    assert await wallet_alerts.alarm_calls_past_credit({}, payload) == "alarmed"
    assert alerting.flush_alerts(timeout=5.0)
    (mail,) = inbox.sent
    assert "Topup Clinic" in mail["body"]
    assert "\u20b9612.50 past its credit" in mail["body"] and "told at \u20b9600" in mail["body"]

    async def _open() -> int:
        async with untenanted_session() as session:
            return int(
                await session.scalar(
                    text(
                        "SELECT count(*) FROM platform_alerts WHERE code = 'calls_past_credit' "
                        "AND ids->>'tenant_id' = :t AND cleared_at IS NULL"
                    ),
                    {"t": str(tenant_id)},
                )
                or 0
            )

    # Still nothing to pay with: the phone job runs, and the alarm stays open.
    await inbound_cutover.apply_inbound_credit_state({}, {"tenant_id": str(tenant_id)})
    assert alerting.flush_alerts(timeout=5.0)
    assert await _open() == 1
    await _move(tenant_id, "700", "topup")
    await inbound_cutover.apply_inbound_credit_state({}, {"tenant_id": str(tenant_id)})
    assert alerting.flush_alerts(timeout=5.0)
    assert await _open() == 0


async def test_an_invoiced_account_pays_from_no_wallet_and_is_not_alarmed(inbox: Inbox) -> None:
    tenant_id = await _tenant("managed")
    payload = {"tenant_id": str(tenant_id), "balance_inr": "-700"}
    assert await wallet_alerts.alarm_calls_past_credit({}, payload) == "not_prepaid"
    assert alerting.flush_alerts(timeout=5.0)
    assert inbox.sent == []
