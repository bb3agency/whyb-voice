"""A call back they picked up to silence, because of a fault of ours, is no promise kept."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.callbacks import service as callbacks
from apps.api.crm import service as crm
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.callback_on_call_test import _booked_call, _says
from tests.pipeline_audit_test import _stub_storage
from whyb_shared.events import CallEnding

_stub_storage = _stub_storage


async def _rang(
    tenant_id: uuid.UUID, callback_id: uuid.UUID, ending: CallEnding | None, status: str
) -> uuid.UUID:
    """The call the call back became, over and with how it ended on it."""
    call_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "status, ending, created_at, updated_at) SELECT :id, tenant_id, agent_id, :ecid, "
                "'outbound', phone_e164, :status, CAST(:ending AS jsonb), now(), now() "
                "FROM scheduled_callbacks WHERE id = :cb"
            ),
            {
                "id": call_id,
                "ecid": f"rang_{call_id}",
                "status": status,
                "ending": ending.model_dump_json() if ending is not None else None,
                "cb": callback_id,
            },
        )
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET status = 'dialing', last_call_id = :call, "
                "updated_at = now() WHERE id = :cb"
            ),
            {"call": call_id, "cb": callback_id},
        )
    return call_id


async def _settled(tenant_id: uuid.UUID, callback_id: uuid.UUID) -> tuple[Any, ...]:
    async with tenant_session(tenant_id) as session:
        assert await callbacks.settle_dialled(session) == 1
        row = await session.execute(
            text("SELECT status, last_refusal_reason FROM scheduled_callbacks WHERE id = :cb"),
            {"cb": callback_id},
        )
        return tuple(row.one())


@pytest.mark.parametrize(
    "ending",
    [
        CallEnding(how="provider_failed", agent_spoke=False),
        CallEnding(how="report_lost", agent_spoke=False, cut_short=True),
    ],
)
async def test_nobody_there_when_they_picked_up_goes_back_to_the_owner(ending: CallEnding) -> None:
    assert ending.unserved
    tenant_id, _, call_id, callback_id = await _booked_call(f"cb_{ending.how}")
    await _rang(tenant_id, callback_id, ending, "completed")
    assert await _settled(tenant_id, callback_id) == ("failed", callbacks.NOBODY_THERE_REASON)
    outcome, step, by = await _says(tenant_id, call_id)
    assert (outcome, by) == ("needs_you", "business")
    assert str(step).startswith("Call them back (we missed ")
    async with tenant_session(tenant_id) as session:
        assert await crm._refuse_when_call_back_booked(session, call_id) is True, "may be rung now"


@pytest.mark.parametrize(
    ("ending", "status"),
    [
        (CallEnding(how="provider_failed", agent_spoke=True, cut_short=True), "completed"),
        (CallEnding(how="caller_hung_up", agent_spoke=False), "completed"),
        (None, "no_answer"),
    ],
)
async def test_one_they_heard_or_did_not_take_was_placed(
    ending: CallEnding | None, status: str
) -> None:
    tenant_id, _, call_id, callback_id = await _booked_call(f"cb_placed_{uuid.uuid4().hex[:6]}")
    await _rang(tenant_id, callback_id, ending, status)
    assert await _settled(tenant_id, callback_id) == ("completed", None)
    assert (await _says(tenant_id, call_id))[0] == "call_back_booked"


async def test_a_campaigns_is_named_once_on_the_campaigns_own_list() -> None:
    tenant_id, _, call_id, callback_id = await _booked_call("cb_campaign")
    rang = await _rang(
        tenant_id, callback_id, CallEnding(how="provider_failed", agent_spoke=False), "completed"
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "WITH c AS (INSERT INTO campaigns (id, tenant_id, agent_id, name, status, "
                "classification, created_at, updated_at) SELECT gen_random_uuid(), tenant_id, "
                "agent_id, 'Offer', 'running', 'service', now(), now() FROM calls "
                "WHERE id = :id RETURNING id) "
                "UPDATE calls SET campaign_id = c.id FROM c WHERE calls.id = :id"
            ),
            {"id": rang},
        )
    assert (await _settled(tenant_id, callback_id))[0] == "completed"
    assert (await _says(tenant_id, call_id))[0] == "call_back_booked"
