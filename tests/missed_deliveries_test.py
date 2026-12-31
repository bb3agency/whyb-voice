"""D-1372: a client's own system that was down is one line in Needs attention, with how many things
it missed; each of them stays where it was, to be sent again once."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from apps.api.copilot.console_reads import _ATTENTION_ID
from apps.api.core.errors import ProblemError
from apps.api.crm.attention import attention_queue, failed_deliveries, missed_deliveries
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.integrations import service
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.sheets_sync_test import _tenant_with_sheet

#: The messages this file made: every dispatcher reads that queue whole, so none may stay.
_SEEDED: list[UUID] = []


@pytest.fixture(autouse=True)
async def _nothing_left_in_the_queue() -> AsyncIterator[None]:
    yield
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM outbox_messages WHERE id = ANY(:ids)"), {"ids": _SEEDED}
        )
    _SEEDED.clear()


async def _crm(session: AsyncSession, tenant_id: UUID) -> UUID:
    endpoint_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO outbound_webhooks (id, tenant_id, kind, url, events, active, created_at, "
            "updated_at) VALUES (:id, :tid, 'webhook', 'https://crm.example.com/hook', "
            "ARRAY['lead.created'], true, now(), now())"
        ),
        {"id": endpoint_id, "tid": tenant_id},
    )
    return endpoint_id


async def _failed(
    session: AsyncSession, tenant_id: UUID, endpoint_id: UUID, *, hours_ago: int, code: int = 503
) -> UUID:
    """One delivery that ran out of tries, with the message that carried it still held."""
    delivery_id, message_id = uuid7(), uuid7()
    _SEEDED.append(message_id)
    await session.execute(
        text(
            "INSERT INTO outbox_messages (id, job, payload, status) VALUES "
            "(:id, 'deliver_outbound_webhook', jsonb_build_object('tenant_id', "
            "CAST(:tid AS text)), 'published')"
        ),
        {"id": message_id, "tid": str(tenant_id)},
    )
    await service.record_delivery(
        session,
        delivery_id=delivery_id,
        endpoint_id=endpoint_id,
        event="lead.created",
        status="failed",
        attempts=8,
        status_code=code,
        channel="http",
        reason=f"HTTP {code}",
        outbox_message_id=message_id,
    )
    await session.execute(
        text("UPDATE webhook_deliveries SET last_at = :at WHERE id = :id"),
        {"id": delivery_id, "at": datetime.now(UTC) - timedelta(hours=hours_ago)},
    )
    return delivery_id


async def test_a_system_that_was_down_is_one_line_with_how_many_it_missed() -> None:
    """FAILS IF: every person and call a CRM missed has a line of its own, and those lines push the
    people waiting for a call down the page."""
    tenant_id, sheet = await _tenant_with_sheet()
    async with tenant_session(tenant_id) as session:
        crm = await _crm(session, tenant_id)
        missed = [
            await _failed(session, tenant_id, crm, hours_ago=hour, code=500 if hour == 5 else 503)
            for hour in range(1, 61)
        ]
        one = await _failed(session, tenant_id, sheet, hours_ago=3)
        source = await failed_deliveries(session)
        assert [(item.title, item.href, item.id) for item in source.items] == [
            ("60 updates did not reach your system", f"/integrations#missed-{crm}", str(crm)),
            (
                "A new person did not reach your spreadsheet",
                f"/integrations#missed-{sheet}",
                str(sheet),
            ),
        ]
        assert source.total == 2
        assert "HTTP 503" in source.items[0].detail
        queue = await attention_queue(session)
        assert queue["counts"]["delivery_failed"] == 2

        # Each one is still there by itself, and is sent again once.
        listed, in_all = await missed_deliveries(session, limit=5)
        assert in_all == 61 and [item.id for item in listed[:2]] == missed[:2]
        assert one in [item.id for item in listed]
        await service.resend_delivery(session, delivery_id=missed[0])
        with pytest.raises(ProblemError):
            await service.resend_delivery(session, delivery_id=missed[0])
        assert (await failed_deliveries(session)).items[0].title.startswith("59 updates")
        for left in missed[1:]:
            await service.resend_delivery(session, delivery_id=left)
        assert [item.id for item in (await failed_deliveries(session)).items] == [str(sheet)]
        # The sweep that sends what is due reads every account, so nothing is left waiting for it.
        await session.rollback()


async def test_a_line_is_never_another_accounts() -> None:
    tenant_id, sheet = await _tenant_with_sheet()
    other, _ = await _tenant_with_sheet()
    async with tenant_session(tenant_id) as session:
        await _failed(session, tenant_id, sheet, hours_ago=1)
    async with tenant_session(other) as session:
        assert (await failed_deliveries(session)).items == []
        assert await missed_deliveries(session, limit=5) == ([], 0)


def test_pip_does_not_take_a_place_for_one_thing_it_missed() -> None:
    """Pip sends one again by `delivery_id`; the line in Needs attention names a destination."""
    assert _ATTENTION_ID["delivery_failed"] == "endpoint"
