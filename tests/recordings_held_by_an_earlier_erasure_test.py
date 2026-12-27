"""One person, or one account, erased more than once while a recording waits for its floor.

The audio is scheduled by the erasure that met it first. Every later answer about the same person
or account, a second certificate, an export, the account's own certificate, has to count it.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from apps.api.compliance import deletion_proof, export
from apps.api.compliance.deletion import FLOOR_COUNT_KEY, FLOOR_OUTCOME, HOLD_UNTIL_KEY
from apps.api.db.session import tenant_session
from apps.workers import retention
from sqlalchemy import text
from tests.conftest import FakeS3
from tests.recording_erasure_test import (
    _call_with_recording,
    _file_request,
    _holds,
    _proof,
    _tenant,
)
from tests.tenant_erasure_test import _churn


def _phone() -> str:
    return f"+9198767{uuid.uuid4().int % 100000:05d}"


async def _erase(tenant_id: uuid.UUID, phone: str) -> uuid.UUID:
    request_id = await _file_request(tenant_id, phone)
    await retention.execute_deletion_request(
        {}, {"tenant_id": str(tenant_id), "request_id": str(request_id)}
    )
    return request_id


async def _export(tenant_id: uuid.UUID, phone: str) -> dict[str, object]:
    async with tenant_session(tenant_id) as session:
        document = await export.build_subject_export(session, tenant_id=tenant_id, phone_e164=phone)
    erasure = document["erasure"]
    assert isinstance(erasure, dict)
    return erasure


async def test_a_second_certificate_still_names_the_audio_the_first_one_scheduled(
    s3: FakeS3,
) -> None:
    """What a call left behind after the first erasure is erased by a second one
    (`refile_erasure_for_late_records`), and its certificate is the one handed on."""
    tenant_id, agent_id = await _tenant()
    phone = _phone()
    _call, key = await _call_with_recording(
        s3, tenant_id=tenant_id, agent_id=agent_id, days_ago=10, phone=phone
    )
    await _erase(tenant_id, phone)
    second = await _erase(tenant_id, phone)

    holds = await _holds(tenant_id)
    assert [hold[0] for hold in holds] == [key], "one file, one schedule"
    proof = await _proof(tenant_id, second)
    assert proof is not None
    scope = proof["scope"]
    assert isinstance(scope, dict)
    assert scope[FLOOR_COUNT_KEY] == 1
    assert datetime.fromisoformat(str(scope[HOLD_UNTIL_KEY])) == holds[0][1]

    shown = deletion_proof.certificate(proof)
    assert shown is not None
    audio = next(entry for entry in shown["not_erased"] if entry["outcome"] == FLOOR_OUTCOME)
    assert "None of those recordings" not in audio["why"]


async def test_an_export_counts_the_audio_every_erasure_of_this_person_holds(s3: FakeS3) -> None:
    """The person calls again after the first erasure and is erased again. That second erasure
    may hold nothing; the first one's recording is still there."""
    tenant_id, agent_id = await _tenant()
    phone = _phone()
    await _call_with_recording(s3, tenant_id=tenant_id, agent_id=agent_id, days_ago=10, phone=phone)
    await _erase(tenant_id, phone)
    first = await _export(tenant_id, phone)
    await _call_with_recording(
        s3, tenant_id=tenant_id, agent_id=agent_id, days_ago=300, phone=phone
    )
    await _erase(tenant_id, phone)

    again = await _export(tenant_id, phone)
    assert again["recordings_pending_destruction"] == 1
    assert again["recordings_destroyed_by"] == first["recordings_destroyed_by"]
    assert str(again["completed_at"]) > str(first["completed_at"]), "dated by the last erasure"


async def test_an_account_certificate_counts_the_audio_a_person_s_erasure_scheduled(
    s3: FakeS3,
) -> None:
    tenant_id, agent_id = await _tenant()
    phone = _phone()
    await _call_with_recording(s3, tenant_id=tenant_id, agent_id=agent_id, days_ago=10, phone=phone)
    await _erase(tenant_id, phone)
    await _churn(tenant_id)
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
    async with tenant_session(tenant_id) as session:
        proof = await session.scalar(
            text("SELECT proof FROM tenant_erasure_requests WHERE id = :i"), {"i": request_id}
        )
    (held,) = await _holds(tenant_id)
    scope = proof["scope"]
    assert scope[FLOOR_COUNT_KEY] == 1
    assert datetime.fromisoformat(str(scope[HOLD_UNTIL_KEY])) == held[1]
