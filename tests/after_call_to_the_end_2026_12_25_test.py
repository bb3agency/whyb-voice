"""A finished call is charged, and gets every step after its lead, whatever fails on the way.

The meter needs only what is stored before the reading, so a reading that fails every time costs
the client's call its lead for now and never its charge; and a pipeline that stopped after the
artefacts the poller used to ask for is run again until it reaches its last step.
"""

from __future__ import annotations

import json
import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine
from apps.workers import campaign_dispatch, extraction_reread, pipeline
from apps.workers.retention import REDACTED_MARK
from arq import Retry
from sqlalchemy import text
from tests.extraction_reread_test import _provider_fails
from tests.pipeline_audit_test import _completed_call, _outbox_rows, _run_pipeline
from tests.poller_guarantee_test import (
    _age,
    _age_beyond_the_listing_window,
    _artifacts,
    _drain,
    _ingest_only,
    _Repairs,
    _staged,
    _stub_storage,
    _sweep_one_tenant,
    repairs,
)
from tests.postcall_crm_events_test import reads_as, subscribe

__all__ = ["_stub_storage", "repairs"]


async def _post_call(tenant_id: UUID, call_id: UUID, execution_id: str, attempt: int = 1) -> str:
    return await pipeline.run_post_call_pipeline(
        {"job_try": attempt},
        {
            "tenant_id": str(tenant_id),
            "call_id": str(call_id),
            "engine": "fake",
            "execution_id": execution_id,
        },
    )


async def _reached_the_end(tenant_id: UUID, call_id: UUID) -> bool:
    """The last transaction ran: the client's Follow-ups heard, and the events feed."""
    async with untenanted_session() as session:
        follow_ups = await session.scalar(
            text("SELECT EXISTS (SELECT 1 FROM outbox_messages WHERE dedupe_key = :k)"),
            {"k": f"follow-up-call-ended:{call_id}"},
        )
    async with tenant_session(tenant_id) as session:
        feed = await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM integration_events WHERE call_id = :c "
                "AND event_type = 'call.completed')"
            ),
            {"c": call_id},
        )
    assert follow_ups == feed
    return bool(feed)


async def _broken(*args: Any, **kwargs: Any) -> Any:
    raise RuntimeError("a script that no longer loads")


async def test_a_call_whose_reading_fails_every_time_is_charged_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_ref, execution_id = await _staged("unreadable")
    await _ingest_only(tenant_id, agent_ref, execution_id)
    call_id = (await _artifacts(tenant_id, execution_id))["call"]
    with monkeypatch.context() as broken:
        broken.setattr(pipeline, "_extract_stage", _broken)
        for attempt in (1, 2):
            with pytest.raises(Retry):
                await _post_call(tenant_id, call_id, execution_id, attempt)
        with pytest.raises(RuntimeError):
            await _post_call(tenant_id, call_id, execution_id, 3)
    charged = await _artifacts(tenant_id, execution_id)
    assert charged["usage"] > 0 and charged["leads"] == 0, charged

    # Once it can be read, the rest follows and the charge stands as it was.
    assert await _post_call(tenant_id, call_id, execution_id) == "ok"
    after = await _artifacts(tenant_id, execution_id)
    assert (after["usage"], after["leads"]) == (charged["usage"], 1), after


async def test_a_charge_that_fails_costs_the_client_no_lead(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_ref, execution_id = await _staged("uncharged")
    await _ingest_only(tenant_id, agent_ref, execution_id)
    call_id = (await _artifacts(tenant_id, execution_id))["call"]
    with monkeypatch.context() as broken:
        broken.setattr(pipeline, "_meter", _broken)
        with pytest.raises(Retry):
            await _post_call(tenant_id, call_id, execution_id)
    state = await _artifacts(tenant_id, execution_id)
    assert (state["usage"], state["leads"]) == (0, 1), state
    assert await _reached_the_end(tenant_id, call_id)

    assert await _post_call(tenant_id, call_id, execution_id, 2) == "ok"
    state = await _artifacts(tenant_id, execution_id)
    assert state["usage"] > 0 and state["leads"] == 1, state


@pytest.mark.parametrize("sweep", ["listing", "outstanding"])
async def test_a_pipeline_that_stopped_after_the_lead_is_run_to_its_end(
    monkeypatch: pytest.MonkeyPatch, repairs: _Repairs, sweep: str
) -> None:
    """No connected system on this account, so the call's own artefacts all look finished."""
    tenant_id, agent_ref, execution_id = await _staged(f"stopped_{sweep}")
    await _ingest_only(tenant_id, agent_ref, execution_id)
    call_id = (await _artifacts(tenant_id, execution_id))["call"]
    with monkeypatch.context() as broken:
        broken.setattr(campaign_dispatch, "resolve_campaign_contact", _broken)
        with pytest.raises(RuntimeError):
            await _post_call(tenant_id, call_id, execution_id, 3)
    state = await _artifacts(tenant_id, execution_id)
    assert state["usage"] and state["extractions"] and state["leads"], state
    assert not await _reached_the_end(tenant_id, call_id)

    if sweep == "listing":
        await _age(tenant_id, execution_id, minutes=18)
    else:
        await _age_beyond_the_listing_window(tenant_id, execution_id)

    async def tick() -> None:
        repairs.forget()
        if sweep == "listing":
            await pipeline.reconcile_executions({})
        else:
            await _sweep_one_tenant(monkeypatch, tenant_id)

    await tick()
    assert execution_id in repairs.executions()
    await _drain(repairs)
    assert await _reached_the_end(tenant_id, call_id)
    assert await _artifacts(tenant_id, execution_id) == state

    await tick()
    assert execution_id not in repairs.executions()


async def test_an_erased_call_is_never_run_again_for_its_last_step() -> None:
    tenant_id, agent_ref, execution_id = await _staged("erased_end")
    await _ingest_only(tenant_id, agent_ref, execution_id)
    call_id = (await _artifacts(tenant_id, execution_id))["call"]
    assert await _post_call(tenant_id, call_id, execution_id) == "ok"
    await _age(tenant_id, execution_id, minutes=18)
    snapshot = await get_engine().get_execution(execution_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("DELETE FROM integration_events WHERE call_id = :c"), {"c": call_id}
        )
    assert await pipeline._pipeline_settled("fake", snapshot) == "unfinished_pipeline"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET erased_subject_ref = :ref, summary = NULL, recording_url = NULL "
                "WHERE id = :c"
            ),
            {"ref": uuid.uuid4().hex, "c": call_id},
        )
        await session.execute(
            text(
                "UPDATE transcript_turns SET text = :mark, text_redacted = :mark WHERE call_id = :c"
            ),
            {"mark": REDACTED_MARK, "c": call_id},
        )
    assert await pipeline._pipeline_settled("fake", snapshot) == "settled"


@pytest.mark.parametrize("read_first", [False, True])
async def test_the_clients_system_gets_the_details_of_a_call_read_late(
    monkeypatch: pytest.MonkeyPatch, read_first: bool
) -> None:
    """What the call came to was known from the call back it booked, so only the summary and the
    captured details are new, and a CRM told once would have kept a call with neither."""
    tenant_id, execution_id, call_id = await _completed_call(f"late_{read_first}")
    await subscribe(tenant_id, ["call.completed", "call.updated"])
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE outbound_webhooks SET mapping = CAST(:m AS jsonb) WHERE tenant_id = :t"),
            {"m": json.dumps({"include_captured_fields": True}), "t": tenant_id},
        )
        await session.execute(
            text(
                "INSERT INTO scheduled_callbacks (id, tenant_id, agent_id, source_call_id, "
                "source_execution_id, phone_e164, requested_at, booked_at, status, created_at, "
                "updated_at) SELECT gen_random_uuid(), tenant_id, agent_id, id, engine_call_id, "
                "from_e164, now() + interval '1 day', now(), 'scheduled', now(), now() "
                "FROM calls WHERE id = :c"
            ),
            {"c": call_id},
        )
    if read_first:
        reads_as(monkeypatch, None)
    else:
        monkeypatch.setattr(pipeline, "extract_call", _provider_fails)
    await _run_pipeline(tenant_id, call_id, execution_id)
    reads_as(monkeypatch, None)
    assert await extraction_reread.reread_extraction(tenant_id, call_id) == "reread"

    async def told(event: str) -> list[dict[str, Any]]:
        rows = await _outbox_rows(
            "deliver_outbound_webhook", {"event": event, "data": {"call_id": str(call_id)}}
        )
        return [row["data"] for row in rows]

    (first,) = await told("call.completed")
    assert first["outcome"] == "call_back_booked"
    updates = await told("call.updated")
    if read_first:
        assert first["summary"] and updates == [], "nothing new, so nothing is said"
        return
    assert not first["summary"] and not first["fields"]
    (update,) = updates
    assert (update["outcome"], update["fields"]["name"]) == ("call_back_booked", "Ravi")
    assert update["summary"]

    assert await extraction_reread.reread_extraction(tenant_id, call_id) == "reread"
    assert len(await told("call.updated")) == 1


async def test_a_doubt_only_the_late_reading_heard_reaches_the_owners_list(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, execution_id, call_id = await _completed_call("late_doubt")
    monkeypatch.setattr(pipeline, "extract_call", _provider_fails)
    await _run_pipeline(tenant_id, call_id, execution_id)
    reads_as(monkeypatch, None)

    async def _raised(*_a: Any, **_kw: Any) -> tuple[frozenset[int], list[tuple[int, int | None]]]:
        async with tenant_session(tenant_id) as session:
            failed = await session.scalar(
                text("SELECT errors ? '_model' FROM call_extractions WHERE call_id = :c"),
                {"c": call_id},
            )
        assert not failed, "asked before the new reading was stored"
        return frozenset(), [(1, 2)]

    async def gaps() -> list[str]:
        async with tenant_session(tenant_id) as session:
            rows = await session.execute(
                text("SELECT question_redacted FROM knowledge_gap_occurrences WHERE call_id = :c"),
                {"c": call_id},
            )
            return [str(r[0]) for r in rows]

    monkeypatch.setattr(pipeline, "_left_unanswered", _raised)
    before = await gaps()
    assert await extraction_reread.reread_extraction(tenant_id, call_id) == "reread"
    assert len(await gaps()) == len(before) + 1


async def test_a_call_of_a_business_closed_meanwhile_is_not_written_up() -> None:
    """The call was taken in before its business asked for erasure and is read after it: nothing of
    it may be written, or sent to anybody, once the erasure has been asked for."""
    tenant_id, agent_ref, execution_id = await _staged("closed_meanwhile")
    await _ingest_only(tenant_id, agent_ref, execution_id)
    call_id = (await _artifacts(tenant_id, execution_id))["call"]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO tenant_erasure_requests (id, tenant_id, reason, requested_at, "
                "created_at) VALUES (:id, :t, 'engagement ended', now(), now())"
            ),
            {"id": uuid.uuid4(), "t": tenant_id},
        )
    assert await _post_call(tenant_id, call_id, execution_id) == "account_erased"
    assert not await _reached_the_end(tenant_id, call_id)
    async with tenant_session(tenant_id) as session:
        read = await session.scalar(
            text("SELECT count(*) FROM call_extractions WHERE call_id = :c"), {"c": call_id}
        )
    assert read == 0
