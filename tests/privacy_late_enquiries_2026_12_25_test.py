"""A form or portal enquiry that reaches us late keeps the date the person sent it: it neither
undoes a no they said since, nor puts back a person who was erased since."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from apps.api.compliance.consent import record_call_consent
from apps.api.compliance.deletion import request_erasure
from apps.api.compliance.service import person_level_refusal
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers.retention import execute_deletion_request
from sqlalchemy import text
from tests.lead_source_portals_test import (
    _daytime,  # noqa: F401  (autouse: a call may be placed now)
    _indiamart,
    _ist_text,
    _leads,
    _push,
    _tenant_with_source,
)


def _mobile() -> tuple[str, str]:
    ten = f"98766{uuid.uuid4().int % 100000:05d}"
    return f"+91-{ten}", f"+91{ten}"


async def _refusal(tenant_id: uuid.UUID, phone: str) -> str | None:
    async with tenant_session(tenant_id) as session:
        found = await person_level_refusal(session, tenant_id=tenant_id, phone_e164=phone)
    return None if found is None else found.rule


async def test_an_enquiry_sent_before_the_person_said_no_does_not_undo_it() -> None:
    tenant_id, _agent, webhook_id = await _tenant_with_source("indiamart")
    typed, phone = _mobile()
    async with tenant_session(tenant_id) as session:
        await record_call_consent(
            session,
            tenant_id=tenant_id,
            raw_phone=phone,
            status="withdrawn",
            source="staff_recorded_request",
        )
    yesterday = datetime.now(UTC) - timedelta(days=1)
    answer = await _push(webhook_id, _indiamart(mobile=typed, query_time=_ist_text(yesterday)))
    assert answer.json()["accepted"] == 1
    assert await _refusal(tenant_id, phone) == "no_consent"


async def test_a_new_enquiry_after_the_no_is_the_newer_answer() -> None:
    tenant_id, _agent, webhook_id = await _tenant_with_source("indiamart")
    typed, phone = _mobile()
    async with tenant_session(tenant_id) as session:
        await record_call_consent(
            session,
            tenant_id=tenant_id,
            raw_phone=phone,
            status="withdrawn",
            source="staff_recorded_request",
        )
    later = datetime.now(UTC) + timedelta(seconds=2)
    await _push(webhook_id, _indiamart(mobile=typed, query_time=_ist_text(later)))
    assert await _refusal(tenant_id, phone) is None


async def _erase(tenant_id: uuid.UUID, phone: str) -> None:
    async with tenant_session(tenant_id) as session:
        made = await request_erasure(session, tenant_id=tenant_id, phone_e164=phone)
    await execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(made.id)})


@pytest.mark.parametrize(("sent", "saved"), [(timedelta(hours=-2), False), (None, True)])
async def test_an_enquiry_sent_before_the_erasure_does_not_bring_the_person_back(
    sent: timedelta | None, saved: bool
) -> None:
    tenant_id, _agent, webhook_id = await _tenant_with_source("indiamart")
    typed, phone = _mobile()
    await _erase(tenant_id, phone)
    at = datetime.now(UTC) + (sent if sent is not None else timedelta(seconds=2))
    query = str(uuid.uuid4().int % 10**10)
    answer = await _push(
        webhook_id, _indiamart(query_id=query, mobile=typed, query_time=_ist_text(at))
    )
    assert answer.status_code == 200, "the portal must not switch the push off"
    assert [row[0] for row in await _leads(tenant_id)] == ([phone] if saved else [])
    if not saved:
        assert answer.json()["refused"] == 1
        async with untenanted_session() as session:
            why = await session.scalar(
                text("SELECT last_error FROM webhook_inbox_events WHERE event_key LIKE :k"),
                {"k": f"%{query}"},
            )
        assert why == "ingest_person_erased"
