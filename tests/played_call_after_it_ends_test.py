"""What a call that played a message owes after it ends, beyond its record and its charge."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.engine.fake import FakeEngine
from apps.workers import pipeline
from tests.erasure_late_arrival_test import _erase, _open_requests
from tests.played_message_test import (
    _all,
    _daytime,
    _message,
    _Remembers,
    _running,
    _settle_what_this_module_started,
    _tick,
    engine,
)
from tests.postcall_crm_events_test import _events, subscribe

__all__ = ["_daytime", "_settle_what_this_module_started", "engine"]
pytestmark = [pytest.mark.rls]

PHONE = "9876690021"


async def _rung(tenant: UUID, campaign: UUID) -> Any:
    await _message(tenant, campaign)
    assert (await _tick(tenant, campaign))["dialled"] == 1
    [call] = await _all(
        tenant, "SELECT id, engine_call_id FROM calls WHERE campaign_id = :c", c=campaign
    )
    return call


async def _ended(tenant: UUID, call: Any) -> None:
    await pipeline.ingest_engine_event({}, {"engine": "fake", "execution_id": call.engine_call_id})
    await pipeline.run_post_call_pipeline(
        {},
        {
            "tenant_id": str(tenant),
            "call_id": str(call.id),
            "engine": "fake",
            "execution_id": call.engine_call_id,
        },
    )


async def test_somebody_erased_while_it_played_is_erased_again(engine: _Remembers) -> None:
    """The phone company's document of the call, with the number in it, is stored when it ends."""
    tenant, campaign = await _running(PHONE)
    call = await _rung(tenant, campaign)
    await _erase(tenant, f"+91{PHONE}")
    assert await _open_requests(tenant) == []
    await _ended(tenant, call)
    [row] = await _all(tenant, "SELECT engine_payload_ref FROM calls WHERE id = :c", c=call.id)
    assert row.engine_payload_ref is not None, "nothing was stored, so nothing is proved"
    assert len(await _open_requests(tenant)) == 1


@pytest.mark.parametrize("status", ["no_answer", "voicemail"])
async def test_a_message_nobody_heard_is_told_and_tried_again_like_any_such_call(
    engine: _Remembers, monkeypatch: pytest.MonkeyPatch, status: str
) -> None:
    tenant, campaign = await _running(PHONE)
    await subscribe(tenant, ["call.not_connected", "call.completed"])
    call = await _rung(tenant, campaign)
    read = FakeEngine.get_execution

    async def unheard(self: FakeEngine, call_id: str) -> Any:
        return (await read(self, call_id)).model_copy(update={"status": status})

    monkeypatch.setattr(_Remembers, "get_execution", unheard, raising=False)
    await _ended(tenant, call)
    await _ended(tenant, call)
    [told] = await _events("call.not_connected", {"call_id": str(call.id)})
    assert (told["reason"], told["campaign_id"], told["lead_id"]) == (
        status,
        str(campaign),
        None,
    )
    assert await _events("call.completed", {"call_id": str(call.id)}) == []
    [person] = await _all(
        tenant,
        "SELECT status, attempts, next_attempt_at > now() AS later FROM campaign_contacts "
        "WHERE campaign_id = :c",
        c=campaign,
    )
    assert (person.status, person.attempts, person.later) == ("pending", 1, True)


async def test_a_message_that_was_heard_tells_other_systems_nothing(engine: _Remembers) -> None:
    tenant, campaign = await _running(PHONE)
    await subscribe(tenant, ["call.not_connected", "call.completed"])
    call = await _rung(tenant, campaign)
    await _ended(tenant, call)
    for event in ("call.not_connected", "call.completed"):
        assert await _events(event, {"call_id": str(call.id)}) == []
