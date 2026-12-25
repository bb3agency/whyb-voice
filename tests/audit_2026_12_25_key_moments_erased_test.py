"""A call that gave no detail can still hold a key moment: a sentence on what the caller said.

It goes with the call's reading everywhere the reading is emptied: when its time is up, when the
person asks to be erased, and when the whole account is.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers import retention
from sqlalchemy import text
from tests.retention_scale_test import _call, _org

pytestmark = pytest.mark.anyio

MOMENT = {
    "kind": "complaint",
    "label": "Ravi was angry that his order came broken",
    "label_redacted": "Was angry that the order came broken",
    "turn_idx": 0,
    "source": "model",
}


async def _call_with_a_moment_only(
    tenant_id: uuid.UUID, agent_id: uuid.UUID, *, days_ago: int
) -> uuid.UUID:
    call_id = await _call(tenant_id, agent_id, days_ago=days_ago)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data, "
                "moments, valid, created_at, updated_at) VALUES (:i, :t, :c, 1, '{}'::jsonb, "
                "CAST(:m AS jsonb), true, :w, :w)"
            ),
            {
                "i": uuid7(),
                "t": tenant_id,
                "c": call_id,
                "m": json.dumps([MOMENT]),
                "w": datetime.now(UTC) - timedelta(days=days_ago),
            },
        )
    return call_id


async def _moments(tenant_id: uuid.UUID, call_id: uuid.UUID) -> object:
    async with tenant_session(tenant_id) as session:
        return (
            await session.execute(
                text("SELECT moments FROM call_extractions WHERE call_id = :c"), {"c": call_id}
            )
        ).scalar_one()


async def test_a_moment_goes_when_the_readings_time_is_up_and_not_before() -> None:
    tenant_id, agent_id = await _org()
    old = await _call_with_a_moment_only(tenant_id, agent_id, days_ago=1200)
    recent = await _call_with_a_moment_only(tenant_id, agent_id, days_ago=100)

    counts = await retention.sweep_tenant(tenant_id)

    assert await _moments(tenant_id, old) is None
    assert await _moments(tenant_id, recent) == [MOMENT]
    assert counts["extractions"] == 1
    assert (await retention.sweep_tenant(tenant_id))["extractions"] == 0, "visited again"


async def test_a_moment_goes_with_the_person_who_asked_to_be_erased() -> None:
    tenant_id, agent_id = await _org()
    call_id = await _call_with_a_moment_only(tenant_id, agent_id, days_ago=1)
    request_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO deletion_requests (id, tenant_id, subject_ref, phone_e164, "
                "requested_at) VALUES (:i, :t, 'ref', '+919876500021', now())"
            ),
            {"i": request_id, "t": tenant_id},
        )

    done = await retention.execute_deletion_request(
        {}, {"tenant_id": str(tenant_id), "request_id": str(request_id)}
    )

    assert done.startswith("erased")
    assert await _moments(tenant_id, call_id) is None


async def test_a_moment_goes_with_the_account() -> None:
    tenant_id, agent_id = await _org()
    call_id = await _call_with_a_moment_only(tenant_id, agent_id, days_ago=200)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE calls SET recording_url = NULL"))
        counts, _held = await retention._erase_tenant_calls(
            session, tenant_id=tenant_id, request_id=uuid7()
        )

    assert counts["call_extractions_erased"] == 1
    assert await _moments(tenant_id, call_id) is None


async def test_a_moment_left_by_an_earlier_erasure_goes_on_the_next_night() -> None:
    tenant_id, agent_id = await _org()
    call_id = await _call_with_a_moment_only(tenant_id, agent_id, days_ago=1)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET erased_subject_ref = 'ref', from_e164 = NULL WHERE id = :c"),
            {"c": call_id},
        )

    await retention.sweep_tenant(tenant_id)

    assert await _moments(tenant_id, call_id) is None
