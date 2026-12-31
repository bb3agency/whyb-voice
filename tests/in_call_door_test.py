"""The door our loop's in-call tools knock on (`worker/engine_actions`): whose call they may act
on, and what a caller hears when the knowledge search is slow or down.

Every row is minted here and every assertion is scoped to it, because the database is shared.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import httpx
import pytest
from apps.api.core.alerting import alert_scope
from apps.api.engine.in_call_actions import SECRET_HEADER
from apps.api.kb import service as kb_service
from apps.api.worker import in_call_knowledge
from apps.api.worker.engine_actions import CALL_ID_HEADER
from tests.own_call_loop_test import (  # noqa: F401  (fixtures)
    SECRET,
    Place,
    _teach,
    carrier,
    loop,
    make_place,
    place,
    report,
    rings,
)

pytestmark = [pytest.mark.rls]


async def _asks(
    door: httpx.AsyncClient, ref: str, tool: str, *, call: str | None, **said: str
) -> httpx.Response:
    named = {} if call is None else {CALL_ID_HEADER: call}
    return await door.post(
        f"/v1/worker/engine-actions/pipecat/{tool}",
        params={"agent": ref},
        json=said,
        headers={SECRET_HEADER: SECRET, **named},
    )


async def test_one_agents_secret_cannot_act_on_another_agents_call(
    place: Place,  # noqa: F811
    loop: httpx.AsyncClient,  # noqa: F811
) -> None:
    other = await make_place()
    theirs = (await rings(loop, other.e164))["engine_call_id"]
    answer = await _asks(loop, place.ref, "opt-out", call=theirs, reason="stop")
    assert answer.json()["status"] == "caller_not_matched"
    refused = await loop.post(
        "/v1/worker/engine-actions/pipecat/opt-out",
        params={"agent": place.ref},
        json={"reason": "stop"},
        headers={SECRET_HEADER: "not-its-secret", CALL_ID_HEADER: theirs},
    )
    assert refused.status_code == 401


async def test_a_call_that_ended_is_not_acted_on(
    place: Place,  # noqa: F811
    loop: httpx.AsyncClient,  # noqa: F811
) -> None:
    over = (await rings(loop, place.e164))["engine_call_id"]
    await report(loop, over)
    answer = await _asks(loop, place.ref, "opt-out", call=over, reason="stop")
    assert answer.json()["status"] == "caller_not_matched"


async def test_a_request_that_names_no_call_does_nothing_and_is_an_alarm(
    place: Place,  # noqa: F811
    loop: httpx.AsyncClient,  # noqa: F811
) -> None:
    await rings(loop, place.e164)
    with alert_scope() as raised:
        answer = await _asks(loop, place.ref, "opt-out", call=None, reason="stop")
    assert answer.json()["status"] == "caller_not_matched"
    assert "engine_action_call_unnamed" in raised


async def test_a_slow_meaning_search_is_answered_by_the_words_in_about_a_second(
    place: Place,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def _no_republish(*_args: object, **_kwargs: object) -> int:
        return 0

    monkeypatch.setattr(kb_service, "_refresh_agents", _no_republish)
    await _teach(place.tenant, "Hours", "The showroom opens at ten on Sundays.")

    async def stuck(*_args: object, **_kwargs: object) -> Any:
        await asyncio.sleep(30)

    monkeypatch.setattr(in_call_knowledge, "_vector", stuck)
    monkeypatch.setattr(in_call_knowledge, "ABANDON_S", 1.5)
    started = asyncio.get_running_loop().time()
    answer = await in_call_knowledge.search_knowledge(
        tenant_id=place.tenant, question="showroom opens Sundays"
    )
    assert answer["status"] == "found" and "ten on Sundays" in answer["facts"]
    assert asyncio.get_running_loop().time() - started < 2.5


async def test_a_meaning_search_that_fails_after_the_caller_was_answered_is_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """The caller hears the words' answer; the meaning search that broke later is not lost."""
    from whyb_shared.retrieval import RetrievalResult

    released = asyncio.Event()

    async def late_failure(*_args: object, **_kwargs: object) -> Any:
        await released.wait()
        raise RuntimeError("store went away")

    async def words(*_args: object, **_kwargs: object) -> RetrievalResult:
        return RetrievalResult(
            passages=(), requested_tier="t3", served_tier="t3", provider="pgvector"
        )

    monkeypatch.setattr(in_call_knowledge, "_full", late_failure)
    monkeypatch.setattr(in_call_knowledge, "_words", words)
    monkeypatch.setattr(in_call_knowledge, "FULL_SEARCH_S", 0.05)
    caplog.set_level("WARNING", logger=in_call_knowledge.__name__)
    answer = await in_call_knowledge.search_knowledge(tenant_id=uuid.uuid4(), question="hours")
    assert answer["status"] == "nothing_found"

    released.set()
    running = asyncio.get_running_loop()
    ours = [t for t in in_call_knowledge._finishing if t.get_loop() is running]
    await asyncio.gather(*ours, return_exceptions=True)
    # Other tests' abandoned searches may finish inside this one: only ours is counted.
    failed = [
        r
        for r in caplog.records
        if r.getMessage() == "in_call_knowledge_failed"
        and r.__dict__.get("error") == "RuntimeError"
    ]
    assert [r.__dict__.get("search") for r in failed] == ["full"]


async def test_a_store_that_is_down_is_said_plainly(monkeypatch: pytest.MonkeyPatch) -> None:
    async def down(*_args: object, **_kwargs: object) -> Any:
        raise RuntimeError("down")

    monkeypatch.setattr(in_call_knowledge, "_full", down)
    monkeypatch.setattr(in_call_knowledge, "_words", down)
    answer = await in_call_knowledge.search_knowledge(tenant_id=uuid.uuid4(), question="hours")
    assert answer["status"] == "unavailable"
