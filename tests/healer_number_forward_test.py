"""A forwarded call is marked so (D-743).

SHARED DATABASE DISCIPLINE: every row is minted here and every assertion is scoped to it.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from apps.api.crm.service import get_call
from apps.api.db.session import tenant_session
from apps.workers import pipeline
from tests.smoke_pipeline_test import _seed_tenant
from whyb_shared.engine import ExecutionSnapshot


async def test_a_forwarded_call_is_marked_on_its_row_and_shown_as_forwarded() -> None:
    """The row says the call was forwarded, a later event that does not name the forward
    keeps the mark, and the call page reads it to say why there is no recording."""
    tenant_id, agent_id = await _seed_tenant(f"fwdrow_{uuid.uuid4().hex[:10]}")
    now = datetime.now(UTC)
    snapshot = ExecutionSnapshot(
        engine_call_id=f"fwd_{uuid.uuid4().hex}",
        direction="inbound",
        status="completed",
        raw_status="completed",
        terminal=True,
        billable_ready=True,
        started_at=now - timedelta(seconds=40),
        ended_at=now,
        duration_s=40,
        forwarded=True,
    )
    call_id = await pipeline._upsert_call(tenant_id, agent_id, snapshot, None)
    later = snapshot.model_copy(update={"forwarded": False})
    assert await pipeline._upsert_call(tenant_id, agent_id, later, None) == call_id
    async with tenant_session(tenant_id) as session:
        detail = await get_call(session, call_id)
    assert detail.forwarded_to_phone is True and detail.has_recording is False
