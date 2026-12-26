"""One caller, followed through our own loop from the first ring to what the owner reads.

The caller asks to be rung back, rings again and asks never to be called: at every step the
owner's screens, the wallet and the client's systems have to tell one story. Everything goes
through the routes the loop, the agent and the owner's browser use, and the jobs the workers run.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterator
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import reset_engine_cache
from apps.api.engine import voice_records as records
from apps.api.engine.in_call_actions import CALL_ID_HEADER, SECRET_HEADER
from apps.api.main import app
from apps.workers import pipeline
from sqlalchemy import text
from tests.own_call_loop_test import (
    SECRET,
    Place,
    carrier,
    loop,
    make_place,
    report,
    rings,
)
from tests.own_loop_fakes import FakeCarrier
from tests.postcall_crm_events_test import subscribe
from whyb_shared.extraction import ExtractionOutput
from whyb_shared.voice_session import ReportedTurn

__all__ = ["carrier", "loop"]

pytestmark = pytest.mark.rls

CALLER = "+919876500077"


@pytest.fixture(autouse=True)
def _our_loop_selected(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(get_settings(), "engine", "pipecat")
    reset_engine_cache()
    yield
    reset_engine_cache()


@pytest.fixture
async def place(carrier: FakeCarrier) -> Place:
    return await make_place()


@pytest.fixture
async def owner(place: Place) -> AsyncIterator[httpx.AsyncClient]:
    user = uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, created_at, updated_at) "
                "VALUES (:id, :email, now(), now())"
            ),
            {"id": user, "email": f"{user}@example.com"},
        )
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (gen_random_uuid(), :tid, :uid, 'owner', now(), now())"
            ),
            {"tid": place.tenant, "uid": user},
        )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="http://api",
        headers={"Authorization": f"Bearer dev:client:{user}"},
    ) as client:
        yield client


async def _asks(
    loop: httpx.AsyncClient, place: Place, handle: str, tool: str, **said: str
) -> dict[str, Any]:
    answer = await loop.post(
        f"/v1/worker/engine-actions/pipecat/{tool}",
        params={"agent": place.ref},
        json=said,
        headers={SECRET_HEADER: SECRET, CALL_ID_HEADER: handle},
    )
    assert answer.status_code == 200, answer.text
    return dict(answer.json())


async def _read(owner: httpx.AsyncClient, path: str, body: dict[str, Any] | None = None) -> Any:
    """`body`: the routes that are asked with one, the Leads table above all."""
    answer = await (owner.get(path) if body is None else owner.post(path, json=body))
    assert answer.status_code == 200, f"{path}: {answer.text}"
    return answer.json()


async def _workers(monkeypatch: pytest.MonkeyPatch, handle: str) -> None:
    """What the workers do with one report: the ingest and the pipeline it queues."""
    queued: list[tuple[str, dict[str, Any]]] = []

    async def _hold(job: str, payload: dict[str, Any], **_kw: Any) -> str:
        queued.append((job, payload))
        return job

    monkeypatch.setattr(pipeline, "enqueue", _hold)
    done = await pipeline.ingest_engine_event(
        {}, {"engine": "pipecat", "execution_id": handle, "source": "voice_call"}
    )
    assert done == "pipeline_enqueued"
    for job, payload in queued:
        if job == pipeline.POSTCALL_JOB:
            assert await pipeline.run_post_call_pipeline({}, payload) == "ok"


async def _rows(tenant: UUID, sql: str, **params: Any) -> list[Any]:
    async with tenant_session(tenant) as session:
        return list((await session.execute(text(sql), params)).all())


def _said(*turns: tuple[str, str]) -> list[ReportedTurn]:
    return [
        ReportedTurn(speaker=who, text=words, start_ms=n * 4000, end_ms=n * 4000 + 2500)  # type: ignore[arg-type]
        for n, (who, words) in enumerate(turns)
    ]


def _reads(monkeypatch: pytest.MonkeyPatch, **answer: Any) -> None:
    async def _extraction(*_a: Any, **_kw: Any) -> ExtractionOutput:
        return ExtractionOutput(sentiment="neutral", outcome_tag="answered", **answer)

    monkeypatch.setattr(pipeline, "extract_call", _extraction)


async def test_a_call_back_agreed_then_called_off_reads_the_same_everywhere(
    place: Place,
    loop: httpx.AsyncClient,
    owner: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await subscribe(place.tenant, ["call.completed", "call.updated"])

    # --- the first call: on the owner's screen while it lasts
    opened = await rings(loop, place.e164, caller=CALLER)
    first = opened["engine_call_id"]
    call_id = str(records.parse_call_ref(first)[1])
    (row,) = await _read(owner, "/v1/calls")
    assert (row["id"], row["status"]) == (call_id, "in_progress")

    day = (datetime.now(UTC) + timedelta(days=2)).date().isoformat()
    agreed = {"callback_date": day, "callback_time": "4:00 PM", "confirmed": "yes"}
    assert (await _asks(loop, place, first, "callback", **agreed))["status"] == "booked"
    turns = _said(
        ("agent", "Hello, this is an AI assistant and the call is recorded."),
        ("caller", "I am Ravi. I want a teak bench. Call me later."),
        ("agent", "We will call you at four."),
        ("caller", "Okay, thank you."),
    )
    assert (await report(loop, first, turns=turns, recorded=False)).is_success
    _reads(monkeypatch, data={"name": "Ravi"}, summary="Ravi asked for a teak bench.")
    await _workers(monkeypatch, first)

    page = await _read(owner, f"/v1/calls/{call_id}")
    assert page["outcome_tag"] == "call_back_booked"
    assert page["next_step"].startswith("Call back booked for")
    assert [t["speaker"] for t in page["transcript"]] == ["agent", "caller", "agent", "caller"]
    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert (lead["name"], lead["phone_e164"], lead["call_count"]) == ("Ravi", CALLER, 1)
    debits = "SELECT ref, delta FROM credit_ledger WHERE reason = 'usage' ORDER BY id"
    ((ref, charged),) = await _rows(place.tenant, debits)
    assert ref == call_id and Decimal(charged) < 0
    refused = (await owner.get(f"/v1/calls/{call_id}/callback")).json()
    assert (refused["eligible"], refused["rule"]) == (False, "callback_already_booked")

    # The same word of it again, late: nothing is counted, charged or told twice.
    await _workers(monkeypatch, first)
    assert len(await _rows(place.tenant, debits)) == 1
    told = "SELECT event_type, data ->> 'outcome' FROM integration_events WHERE call_id = :c"
    told += " AND event_type LIKE 'call.%ed' ORDER BY created_at, id"
    assert [tuple(r) for r in await _rows(place.tenant, told, c=call_id)] == [
        ("call.completed", "call_back_booked")
    ]

    # --- they ring again and want no more calls
    second = (await rings(loop, place.e164, caller=CALLER))["engine_call_id"]
    again = str(records.parse_call_ref(second)[1])
    stop = await _asks(loop, place, second, "opt-out", reason="do not call me again")
    assert stop["status"] == "recorded"
    turns = _said(
        ("agent", "Hello again, this is an AI assistant and the call is recorded."),
        ("caller", "Please do not call me again."),
        ("agent", "You will not be called again. Goodbye."),
    )
    assert (await report(loop, second, turns=turns, recorded=False)).is_success
    _reads(
        monkeypatch,
        data={},
        summary="They asked not to be called.",
        refusal_reason="other",
    )
    await _workers(monkeypatch, second)

    page = await _read(owner, f"/v1/calls/{call_id}")
    assert page["outcome_tag"] == "answered", "nothing is owed for a call back they called off"
    assert not page["next_step"]
    assert [tuple(r) for r in await _rows(place.tenant, told, c=call_id)] == [
        ("call.completed", "call_back_booked"),
        ("call.updated", "answered"),
    ]
    (lead,) = (await _read(owner, "/v1/leads/search", {}))["items"]
    assert (lead["name"], lead["call_count"], lead["last_call_id"]) == ("Ravi", 2, again)
    assert {r[0] for r in await _rows(place.tenant, debits)} == {call_id, again}
    standing = "SELECT status FROM scheduled_callbacks"
    assert [r[0] for r in await _rows(place.tenant, standing)] == ["cancelled"]
    waiting = await _read(owner, "/v1/attention")
    assert not {call_id, again} & {item["id"] for item in waiting["items"]}
    for one in (call_id, again):
        assert (await owner.get(f"/v1/calls/{one}/callback")).json()["eligible"] is False
