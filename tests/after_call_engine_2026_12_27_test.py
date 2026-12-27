"""What a finished call says stays true when the call is read again (D-1264)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session
from apps.workers import extraction_reread
from sqlalchemy import text
from tests.pipeline_audit_test import _completed_call, _outbox_rows, _run_pipeline, _stub_storage
from tests.postcall_crm_events_test import (
    BROWSING,
    READY,
    give_agent_outcomes,
    on_a_line,
    reads_as,
    subscribe,
)

_stub_storage = _stub_storage


async def _told(call_id: UUID) -> list[tuple[str, Any]]:
    """What the client's CRM was told of the call's result, oldest first."""
    rows = [
        (event, row["data"]["business_outcome"])
        for event in ("call.completed", "call.updated")
        for row in await _outbox_rows(
            "deliver_outbound_webhook", {"event": event, "data": {"call_id": str(call_id)}}
        )
    ]
    return rows


@pytest.mark.parametrize("again", ["run_again", "read_again"])
async def test_a_result_taken_off_the_list_is_not_withdrawn_from_the_clients_crm(
    monkeypatch: pytest.MonkeyPatch, again: str
) -> None:
    tenant_id, execution_id, call_id = await _completed_call(f"unlisted_{again}")
    await on_a_line(tenant_id, call_id)
    await give_agent_outcomes(tenant_id, [READY, BROWSING])
    await subscribe(tenant_id, ["call.completed", "call.updated"])
    reads_as(monkeypatch, "browsing")
    await _run_pipeline(tenant_id, call_id, execution_id)
    assert await _told(call_id) == [("call.completed", "browsing")]

    await give_agent_outcomes(tenant_id, [READY])
    if again == "run_again":
        await _run_pipeline(tenant_id, call_id, execution_id)
    else:
        assert await extraction_reread.reread_extraction(tenant_id, call_id) == "reread"

    async with tenant_session(tenant_id) as session:
        shown = (
            await session.execute(
                text("SELECT business_outcome, business_outcome_label FROM calls WHERE id = :c"),
                {"c": call_id},
            )
        ).one()
    assert tuple(shown) == ("browsing", "Just looking")
    assert await _told(call_id) == [("call.completed", "browsing")]
