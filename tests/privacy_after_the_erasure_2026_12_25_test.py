"""What a job that is still running leaves behind when a person's erasure completes beside it."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from apps.api.compliance.deletion import refile_erasure_for_late_records, request_erasure
from apps.api.crm.attention import delivery_why
from apps.api.db.session import tenant_session
from apps.api.engine.document import engine_document
from apps.api.integrations import service
from apps.workers import pipeline, retention, storage
from apps.workers.outbound_webhooks import deliver_outbound_webhook
from apps.workers.retention import execute_deletion_request
from sqlalchemy import text
from tests.campaigns_test import _ready_campaign
from tests.conftest import FakeS3
from tests.delivery_body_retention_test import (
    _erasure_fixture,
    _payload_ref,
    _receiver,
    _run_delivery,
    _tenant_with_endpoint,
)
from tests.erasure_late_arrival_test import _call_in_flight, _open_requests, _snapshot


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


async def test_a_body_delivered_while_the_erasure_ran_is_not_kept(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The post to the client's own system is on its way when the person is erased. The copy we
    keep of it is stored afterwards, past the one listing the erasure makes."""
    tenant_id, endpoint_id = await _tenant_with_endpoint()
    lead_id, _call, request_id = await _erasure_fixture(tenant_id, _phone())
    _receiver(monkeypatch)
    real = service.deliver

    async def _erased_meanwhile(**kwargs: Any) -> service.DeliveryResult:
        answer = await real(**kwargs)
        await execute_deletion_request(
            {}, {"tenant_id": str(tenant_id), "request_id": str(request_id)}
        )
        return answer

    monkeypatch.setattr(service, "deliver", _erased_meanwhile)
    delivery_id, outcome = await _run_delivery(
        tenant_id, endpoint_id, data={"lead_id": str(lead_id), "name": "Priya"}
    )
    assert outcome == "delivered 200"
    assert s3.objects == {}, "the erased person's details are on file again"
    assert await _payload_ref(tenant_id, delivery_id) is None


async def test_a_store_that_refuses_leaves_the_late_body_findable(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, endpoint_id = await _tenant_with_endpoint()
    lead_id, _call, request_id = await _erasure_fixture(tenant_id, _phone())
    await execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(request_id)})
    _receiver(monkeypatch)

    async def _refuses(_keys: Any) -> int:
        raise storage.StorageUnavailableError("down")

    monkeypatch.setattr(storage, "delete_objects", _refuses)
    delivery_id, _outcome = await _run_delivery(
        tenant_id, endpoint_id, data={"lead_id": str(lead_id), "name": "Priya"}
    )
    kept = await _payload_ref(tenant_id, delivery_id)
    assert kept is not None and set(s3.objects) == {kept}


@pytest.mark.parametrize("store_refuses", [False, True])
async def test_a_call_document_that_lands_after_the_erasure_does_not_stay(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch, store_refuses: bool
) -> None:
    """The after-call job runs twice for one call; the second time, the erasure passes between
    the note on the call and the file itself."""
    tenant_id, agent_id, _campaign = await _ready_campaign(phones=("9000000004",))
    phone = _phone()
    execution_id = f"exec_{uuid.uuid4().hex[:12]}"
    call_id = await _call_in_flight(tenant_id, agent_id, execution_id=execution_id, phone=phone)
    real = pipeline.archive_payload

    async def _erase() -> None:
        async with tenant_session(tenant_id) as session:
            made = await request_erasure(session, tenant_id=tenant_id, phone_e164=phone)
        await execute_deletion_request(
            {}, {"tenant_id": str(tenant_id), "request_id": str(made.id)}
        )

    async def _erased_first(**kwargs: Any) -> str | None:
        await _erase()
        return await real(**kwargs)

    async def _refuses(_keys: Any) -> int:
        raise storage.StorageUnavailableError("down")

    snapshot = _snapshot(execution_id, "agent", phone).model_copy(
        update={"raw_document": engine_document({"to": phone}, engine="fake")}
    )
    archive = (tenant_id, call_id, execution_id, snapshot)
    assert await pipeline._archive_engine_document(*archive) == "archived"

    monkeypatch.setattr(pipeline, "archive_payload", _erased_first)
    if store_refuses:
        monkeypatch.setattr(pipeline, "delete_objects", _refuses)
    assert await pipeline._archive_engine_document(*archive) == "erased_meanwhile"
    if store_refuses:
        # Still named by the call, so the next erasure or the nightly sweep finds it.
        assert len(s3.objects) == 1
        await _erase()
    assert s3.objects == {}


async def test_a_first_try_that_was_held_does_not_send_what_was_erased_since(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A destination was paused or left alone: what waited for it has not been tried yet."""
    tenant_id, endpoint_id = await _tenant_with_endpoint()
    lead_id, _call, request_id = await _erasure_fixture(tenant_id, _phone())
    seen = _receiver(monkeypatch)
    await execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(request_id)})
    outcome = await deliver_outbound_webhook(
        {"job_try": 1},
        {
            "tenant_id": str(tenant_id),
            "endpoint_id": str(endpoint_id),
            "event": "lead.created",
            "data": {"lead_id": str(lead_id), "name": "Priya"},
            "delivery_id": str(uuid.uuid4()),
            "attempt": 1,
        },
    )
    assert (outcome, seen) == ("skipped person_erased", [])


async def test_a_calls_first_document_that_lands_after_the_erasure_does_not_stay(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The erasure passes while the first file is on its way: it finds the reference and no file."""
    tenant_id, agent_id, _campaign = await _ready_campaign(phones=("9000000004",))
    phone = _phone()
    execution_id = f"exec_{uuid.uuid4().hex[:12]}"
    call_id = await _call_in_flight(tenant_id, agent_id, execution_id=execution_id, phone=phone)
    real = pipeline.archive_payload

    async def _erased_first(**kwargs: Any) -> str | None:
        async with tenant_session(tenant_id) as session:
            made = await request_erasure(session, tenant_id=tenant_id, phone_e164=phone)
        await execute_deletion_request(
            {}, {"tenant_id": str(tenant_id), "request_id": str(made.id)}
        )
        return await real(**kwargs)

    monkeypatch.setattr(pipeline, "archive_payload", _erased_first)
    snapshot = _snapshot(execution_id, "agent", phone).model_copy(
        update={"raw_document": engine_document({"to": phone}, engine="fake")}
    )
    outcome = await pipeline._archive_engine_document(tenant_id, call_id, execution_id, snapshot)
    assert outcome == "erased_meanwhile" and s3.objects == {}


async def test_a_second_try_does_not_send_what_was_erased_since(
    s3: FakeS3, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, endpoint_id = await _tenant_with_endpoint()
    lead_id, _call, request_id = await _erasure_fixture(tenant_id, _phone())
    seen = _receiver(monkeypatch, status_code=503)
    data = {"lead_id": str(lead_id), "name": "Priya"}
    delivery_id, _outcome = await _run_delivery(tenant_id, endpoint_id, data=data)
    assert len(seen) == 1
    await execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(request_id)})
    _same, outcome = await _run_delivery(
        tenant_id, endpoint_id, data=data, delivery_id=delivery_id, attempt=2
    )
    assert outcome == "skipped person_erased"
    why = delivery_why(
        status="skipped", kind="webhook", source=None, reason="person_erased", attempts=2
    )
    assert why == "This person asked for their details to be deleted, so this was not sent."
    assert len(seen) == 1, "sent again after the certificate"
    assert s3.objects == {}
