"""One business's events go to a limited number of places, counted per business."""

from __future__ import annotations

import uuid

import pytest
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.integrations import service
from sqlalchemy import text
from tests.api_security_test import _make_tenant

pytestmark = [pytest.mark.rls]


async def _add(tenant_id: uuid.UUID) -> uuid.UUID:
    async with tenant_session(tenant_id) as session:
        made = await service.create_webhook_endpoint(
            session,
            tenant_id=tenant_id,
            url="https://crm.example/hook",
            events=["lead.created"],
            include_recording_url=False,
            include_transcript=False,
            include_raw_transcript=False,
            role="owner",
        )
    return made.id


async def test_a_business_past_its_limit_is_told_and_one_removed_makes_room(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service, "MAX_LIVE_ENDPOINTS", 2)
    ours, _, _ = await _make_tenant("owner")
    theirs, _, _ = await _make_tenant("owner")
    first, _second = await _add(ours), await _add(ours)

    with pytest.raises(ProblemError) as refused:
        await _add(ours)
    assert refused.value.code == "endpoint_limit"
    assert refused.value.remediation == "Remove one you no longer use, then add this one."
    await _add(theirs)

    async with tenant_session(ours) as session:
        await session.execute(
            text("UPDATE outbound_webhooks SET active = false WHERE id = :id"), {"id": first}
        )
    await _add(ours)
