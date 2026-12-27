"""An account is erased while its last call is still being written up.

The write-up asks first whether the account is being erased. One that asked a moment before the
erasure was filed is by then at the transcriber or the model, and what it writes lands under the
certificate, on an account nobody can open: the hourly pass over erased accounts empties it.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.db.session import tenant_session
from apps.api.engine import reset_engine_cache
from apps.api.engine.fake import FakeEngine
from apps.workers import pipeline, retention
from sqlalchemy import text
from tests.campaigns_test import _ready_campaign
from tests.erasure_late_arrival_test import (
    CALLER_LINE,
    _agent_ref,
    _call_in_flight,
    _records,
    _run_pipeline,
    _snapshot,
)
from tests.tenant_erasure_test import _churn


async def _erase_account(tenant_id: uuid.UUID) -> None:
    request_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO tenant_erasure_requests (id, tenant_id, reason, requested_at, "
                "created_at) VALUES (:i, :t, 'the client asked', now(), now())"
            ),
            {"i": request_id, "t": tenant_id},
        )
    await retention.execute_tenant_erasure(
        {}, {"tenant_id": str(tenant_id), "request_id": str(request_id)}
    )


async def test_what_the_last_call_wrote_after_the_certificate_is_emptied(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    reset_engine_cache()
    caller = f"+9198765{uuid.uuid4().int % 100000:05d}"
    tenant_id, agent_id, _campaign = await _ready_campaign(phones=("9000000001",))
    agent_ref = await _agent_ref(tenant_id, agent_id)
    execution_id = f"exec_{uuid.uuid4().hex[:12]}"

    async def _get(self: FakeEngine, call_id: str) -> Any:
        return _snapshot(execution_id, agent_ref, caller)

    monkeypatch.setattr(FakeEngine, "get_execution", _get)
    call_id = await _call_in_flight(tenant_id, agent_id, execution_id=execution_id, phone=caller)
    await _churn(tenant_id)
    await _erase_account(tenant_id)
    await _run_pipeline(tenant_id, call_id, execution_id)
    assert (await _records(tenant_id, call_id, caller))["leads"] == [], "it asked, and stopped"

    async def _asked_before_it_was_filed(_tenant: uuid.UUID) -> bool:
        return False

    monkeypatch.setattr(pipeline, "_under_erasure", _asked_before_it_was_filed)
    await _run_pipeline(tenant_id, call_id, execution_id)
    landed = await _records(tenant_id, call_id, caller)
    assert CALLER_LINE in landed["turns"], landed  # type: ignore[operator]
    assert landed["leads"] == [caller], landed

    async with tenant_session(tenant_id) as session:
        cleared = await retention.clear_erased_account(session, tenant_id=tenant_id)
    assert cleared["late_records"] >= 2

    after = await _records(tenant_id, call_id, caller)
    assert set(after["turns"]) == {retention.REDACTED_MARK}, after  # type: ignore[call-overload]
    assert after["leads"] == [], after
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM leads WHERE name IS NOT NULL")) == 0
        assert (
            await session.scalar(
                text("SELECT count(*) FROM call_extractions WHERE data <> '{}'::jsonb")
            )
            == 0
        )
        again = await retention.clear_erased_account(session, tenant_id=tenant_id)
    assert again["late_records"] == 0, "nothing is left to find"
