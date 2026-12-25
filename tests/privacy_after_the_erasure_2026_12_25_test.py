"""What a job that is still running leaves behind when a person's erasure completes beside it."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from apps.api.compliance.deletion import refile_erasure_for_late_records, request_erasure
from apps.api.db.session import tenant_session
from apps.workers import retention
from apps.workers.retention import execute_deletion_request
from sqlalchemy import text
from tests.campaigns_test import _ready_campaign
from tests.erasure_late_arrival_test import _call_in_flight, _open_requests


def _phone() -> str:
    return f"+9198766{uuid.uuid4().int % 100000:05d}"


async def _add_lead(tenant_id: uuid.UUID, agent_id: uuid.UUID, phone: str) -> uuid.UUID:
    lead_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "data, created_at, updated_at) VALUES (:id, :t, :a, :p, 'Ravi', 'inbound_call', "
                "'new', '{}'::jsonb, now(), now())"
            ),
            {"id": lead_id, "t": tenant_id, "a": agent_id, "p": phone},
        )
    return lead_id


async def test_a_lead_written_while_the_erasure_runs_is_erased_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The after-call job commits the lead, then asks whether an erasure covers the call. Both
    can happen while the erasure is still at the file store."""
    phone = _phone()
    tenant_id, agent_id, _campaign = await _ready_campaign(phones=("9000000003",))
    call_id = await _call_in_flight(
        tenant_id, agent_id, execution_id=f"exec_{uuid.uuid4().hex[:12]}", phone=phone
    )
    at_the_store, carry_on = asyncio.Event(), asyncio.Event()
    real = retention._erase_delivery_bodies

    async def _slow_store(*args: Any, **kwargs: Any) -> int:
        at_the_store.set()
        await carry_on.wait()
        return await real(*args, **kwargs)

    monkeypatch.setattr(retention, "_erase_delivery_bodies", _slow_store)

    async def _after_call_job() -> uuid.UUID | None:
        await _add_lead(tenant_id, agent_id, phone)
        async with tenant_session(tenant_id) as session:
            return await refile_erasure_for_late_records(
                session, tenant_id=tenant_id, call_id=call_id, phones=(phone,)
            )

    async with tenant_session(tenant_id) as session:
        made = await request_erasure(session, tenant_id=tenant_id, phone_e164=phone)
    erasure = asyncio.create_task(
        execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(made.id)})
    )
    await asyncio.wait_for(at_the_store.wait(), timeout=10)
    late = asyncio.create_task(_after_call_job())
    await asyncio.wait({late}, timeout=1.0)
    carry_on.set()
    await asyncio.wait_for(erasure, timeout=20)
    refiled = await asyncio.wait_for(late, timeout=20)

    assert refiled is not None, "nobody was left to erase the lead"
    assert await _open_requests(tenant_id) == [refiled]
    await execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(refiled)})
    async with tenant_session(tenant_id) as session:
        left = await session.scalar(
            text("SELECT count(*) FROM leads WHERE phone_e164 = :p OR name = 'Ravi'"), {"p": phone}
        )
    assert left == 0
