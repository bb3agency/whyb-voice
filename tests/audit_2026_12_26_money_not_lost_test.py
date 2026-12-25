"""Money that a stopped worker or an early statement would leave out.

A voicemail is talk time on the client's bill like any call, so a sweep must find one whose
charge was never written. A month's statement is kept for good once issued, so it waits a little
for a call of that month still being settled. And Pip takes the same amounts the screens take."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing.caps import _refuse_looser
from apps.api.billing.disputes import DisputeFacts, apply_dispute_event
from apps.api.billing.invoice_series import UNSETTLED_WAIT
from apps.api.copilot.account_actions import _rupees
from apps.api.copilot.actions import WriteRefusedError
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from apps.workers import invoices
from sqlalchemy import text
from tests.invoice_series_test import MONTH, NOW, _billed_tenant
from tests.lapsed_credit_held_twice_test import _balance, _id, lapsed  # noqa: F401 (fixture)
from tests.poller_guarantee_test import (  # noqa: F401 (fixtures)
    _age_beyond_the_listing_window,
    _artifacts,
    _drain,
    _ingest_only,
    _Repairs,
    _staged,
    _stub_storage,
    _sweep_one_tenant,
    repairs,
)

pytestmark = [pytest.mark.rls]


async def _unmetered_voicemail(label: str, monkeypatch: pytest.MonkeyPatch) -> tuple[UUID, str]:
    """A voicemail whose pipeline wrote the outcome and then failed at its charge."""
    tenant_id, agent_ref, execution_id = await _staged(label)
    await _ingest_only(tenant_id, agent_ref, execution_id)
    get_engine()._calls[execution_id]["status"] = "voicemail"  # type: ignore[attr-defined]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET status = 'voicemail', outcome_tag = 'missed' "
                "WHERE engine_call_id = :e"
            ),
            {"e": execution_id},
        )
    engine = get_engine()
    real = engine.get_execution

    async def _settled(call_id: str) -> Any:
        """Our own loop's record: a settled voicemail is ready to be billed for its minutes."""
        snapshot = await real(call_id)
        cost = engine._cost_for(60)  # type: ignore[attr-defined]
        return snapshot.model_copy(
            update={"billable_ready": True, "transcript": [], "cost": cost, "duration_s": 60}
        )

    monkeypatch.setattr(engine, "get_execution", _settled)
    return tenant_id, execution_id


async def test_a_voicemail_that_was_never_charged_is_found_and_charged(
    repairs: _Repairs,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, execution_id = await _unmetered_voicemail("vmunpaid", monkeypatch)
    assert (await _artifacts(tenant_id, execution_id))["usage"] == 0
    await _age_beyond_the_listing_window(tenant_id, execution_id)
    repairs.forget()

    await _sweep_one_tenant(monkeypatch, tenant_id)
    assert execution_id in repairs.executions()
    await _drain(repairs)
    assert (await _artifacts(tenant_id, execution_id))["usage"] > 0

    repairs.forget()
    await _sweep_one_tenant(monkeypatch, tenant_id)
    assert execution_id not in repairs.executions(), "charged once, it is left alone"


async def _call_of_the_month(tenant_id: UUID, *, status: str) -> UUID:
    call_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "status, created_at, updated_at) SELECT :i, :t, a.id, :e, 'outbound', "
                "'+919876500001', :s, :at, :at FROM agents a WHERE a.tenant_id = :t LIMIT 1"
            ),
            {
                "i": call_id,
                "t": tenant_id,
                "e": f"exec_{call_id.hex}",
                "s": status,
                "at": NOW.replace(year=2026, month=11, day=30, hour=18, minute=20),
            },
        )
    return call_id


@pytest.mark.parametrize("status", ["in_progress", "completed"])
async def test_a_statement_waits_for_a_call_of_its_month_being_settled(
    monkeypatch: pytest.MonkeyPatch, status: str
) -> None:
    monkeypatch.setattr("apps.api.billing.invoice.SERIES_START_MONTH", "2000-01")
    monkeypatch.setattr("apps.api.billing.invoice_series.SERIES_START_MONTH", "2000-01")
    monkeypatch.setattr(invoices, "SERIES_START_MONTH", "2000-01")
    tenant_id = await _billed_tenant()
    call_id = await _call_of_the_month(tenant_id, status=status)
    closed = NOW.replace(year=2026, month=11, day=30, hour=18, minute=30)

    async def issue(after: timedelta) -> int:
        done = await invoices.issue_tenant(
            tenant_id, opened=MONTH, now=closed + after, delay_days=1
        )
        return done["issued"]

    assert await issue(timedelta(days=1, hours=9)) == 0, "its last call is not settled yet"
    if status == "completed":
        # Not for ever: a call nobody can settle does not keep the client's statement back.
        assert await issue(UNSETTLED_WAIT) == 1
        return
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET status = 'no_answer' WHERE id = :i"), {"i": call_id}
        )
    assert await issue(timedelta(days=1, hours=10)) == 1


def test_pip_takes_an_amount_to_the_paisa_as_the_screens_do() -> None:
    assert _rupees("₹1,499.95", field="cap_spend_inr") == Decimal("1499.95")
    with pytest.raises(WriteRefusedError):
        _rupees("1499.9999", field="cap_spend_inr")


@pytest.mark.parametrize("outcome", ["won", "lost"])
async def test_a_dispute_email_names_only_what_the_credit_lost(
    lapsed: tuple[UUID, str],  # noqa: F811
    outcome: str,
) -> None:
    """The disputed purchase had lapsed, so holding it took nothing from the credit still there."""
    tenant_id, payment_id = lapsed
    dispute_id = _id("disp")
    for status in ("open", outcome):
        async with tenant_session(tenant_id) as session:
            await apply_dispute_event(
                session,
                tenant_id=tenant_id,
                event=f"payment.dispute.{status}",
                dispute=DisputeFacts(
                    dispute_id=dispute_id,
                    payment_id=payment_id,
                    amount_inr=Decimal("1000"),
                    status=status,
                    phase="chargeback",
                    reason_code=None,
                    respond_by=None,
                ),
            )
    assert await _balance(tenant_id) == Decimal("1000"), "nothing moved"
    async with tenant_session(tenant_id) as session:
        said = await session.scalar(
            text(
                "SELECT payload->>'amount_inr' FROM outbox_messages WHERE payload->>'tenant_id' "
                "= :t AND payload->>'kind' = :k"
            ),
            {"t": str(tenant_id), "k": f"dispute_{outcome}"},
        )
    assert said == "0.00"


def test_a_plan_limit_is_said_as_rupees() -> None:
    with pytest.raises(ProblemError) as refused:
        _refuse_looser(kind="spend", admin=Decimal("4999.9500"), client=Decimal("6000"))
    assert "limit is ₹4,999.95." in str(refused.value.remediation)
    with pytest.raises(ProblemError) as minutes:
        _refuse_looser(kind="minute", admin=500, client=600)
    assert "limit is 500." in str(minutes.value.remediation)
