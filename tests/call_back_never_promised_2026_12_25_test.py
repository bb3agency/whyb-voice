"""A number we may never ring is not promised a call back, whichever door it would come through.

Promised, the dial gate refuses it at its time, the call it was booked on then reads as dealt
with, and nobody ever tells the caller or the owner that no call is coming.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import httpx
import pytest
from apps.api.compliance.service import add_to_dnc
from apps.api.db.session import tenant_session
from apps.api.engine.in_call_actions import CALL_ID_HEADER, SECRET_HEADER
from apps.workers.after_call_callbacks import book_requested_callback
from apps.workers.handoff import settle_handoff
from sqlalchemy import text
from tests.handoff_settlement_test import _fixture, _snapshot
from tests.own_call_loop_test import SECRET, Place, carrier, loop, place, rings
from whyb_shared.engine import HandoffLeg
from whyb_shared.extraction import ExtractionOutput

__all__ = ["carrier", "loop", "place"]

pytestmark = pytest.mark.rls


async def _promised(tenant: uuid.UUID) -> int:
    async with tenant_session(tenant) as session:
        return int(
            (await session.execute(text("SELECT count(*) FROM scheduled_callbacks"))).scalar_one()
        )


async def _never_call(tenant: uuid.UUID, phone: str) -> None:
    async with tenant_session(tenant) as session:
        await add_to_dnc(session, tenant_id=tenant, phone_e164=phone, source="manual")


@pytest.mark.parametrize(
    ("caller", "listed", "rule"),
    [
        ("+919876500033", True, "dnc"),
        ("+14155550123", False, "destination_not_india"),
        ("+919876500034", False, None),
    ],
)
async def test_the_agent_says_so_while_the_caller_is_there(
    place: Place, loop: httpx.AsyncClient, caller: str, listed: bool, rule: str | None
) -> None:
    if listed:
        await _never_call(place.tenant, caller)
    opened = await rings(loop, place.e164, caller=caller)
    day = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
    answer = await loop.post(
        "/v1/worker/engine-actions/pipecat/callback",
        params={"agent": place.ref},
        json={"callback_date": day, "callback_time": "4:00 PM", "confirmed": "yes"},
        headers={SECRET_HEADER: SECRET, CALL_ID_HEADER: opened["engine_call_id"]},
    )
    said = answer.json()
    if rule is None:
        assert said["status"] == "booked" and await _promised(place.tenant) == 1
        return
    assert (said["status"], await _promised(place.tenant)) == ("not_booked", 0)
    assert "cannot ring the number" in said["say"]


@pytest.mark.parametrize("listed", [True, False])
async def test_nor_after_the_call_nor_for_a_person_who_did_not_answer(listed: bool) -> None:
    tenant, agent, call, execution = await _fixture()
    if listed:
        await _never_call(tenant, "+919000005555")
    unreached = HandoffLeg(outcome="unreached", raw_status="no-answer", duration_s=None)
    async with tenant_session(tenant) as session:
        await settle_handoff(
            session, tenant_id=tenant, call_id=call, snapshot=_snapshot(execution, unreached)
        )
    assert await _promised(tenant) == (0 if listed else 1), "the caller asked for a person"
    async with tenant_session(tenant) as session:
        await session.execute(text("DELETE FROM scheduled_callbacks"))
        booked = await book_requested_callback(
            session,
            tenant_id=tenant,
            agent_id=agent,
            call_id=call,
            engine_call_id=execution,
            phone_e164="+919000005555",
            call_at=datetime.now(UTC),
            extraction=ExtractionOutput(callback_requested=True, next_step_by="business"),
            opted_out=False,
        )
    assert (booked is None) is listed
