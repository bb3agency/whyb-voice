"""The forwarding verification call on the engines that run on our own keys (D-1098): placed as
the business's own call on our loop, and paid for by us."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

import httpx
import pytest
from apps.api.core.alerting import alert_scope
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine import reset_engine_cache
from apps.api.engine import voice_records as records
from apps.api.engine.forwarding_probe import (
    TEST_CALL_MAX_SECONDS,
    TEST_CALL_PURPOSE,
    ForwardingLegReport,
)
from apps.api.forwarding import testing
from apps.workers import pipeline
from sqlalchemy import text
from tests.forwarding_fixtures import TRIAL_NUMBER, add_line, owner
from tests.own_call_loop_test import carrier as carrier
from tests.own_call_loop_test import loop as loop
from tests.own_call_loop_test import make_place, open_placed, report, rings
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.engine import TRUTHFUL_ANSWER_MARKER
from whyb_shared.events import CallLlmUsage


@pytest.fixture
def on_our_loop(monkeypatch: pytest.MonkeyPatch, carrier: FakeCarrier) -> Iterator[None]:
    cfg = get_settings()
    monkeypatch.setattr(cfg, "engine", "pipecat")
    monkeypatch.setattr(cfg, "trial_caller_number", TRIAL_NUMBER)
    monkeypatch.setattr(cfg, "forwarding_test_second_number", None)
    monkeypatch.setattr(
        testing, "ist_wall_clock", lambda _now: datetime(2026, 12, 3, 11, 0, tzinfo=UTC)
    )

    async def queued(job: str, *_: Any, **__: Any) -> str:
        return job

    monkeypatch.setattr(testing, "enqueue", queued)
    reset_engine_cache()
    yield
    reset_engine_cache()


async def test_a_test_on_our_loop_rings_arrives_and_settles(
    on_our_loop: None, carrier: FakeCarrier, loop: httpx.AsyncClient
) -> None:
    place = await make_place()
    async with tenant_session(place.tenant) as session:
        await session.execute(text("UPDATE phone_numbers SET engine_owned = true"))
    line = await add_line(place.tenant)
    assert testing.forwarding_calls_ready()
    async with tenant_session(place.tenant) as session:
        test = await testing.start_test(
            session,
            principal=owner(place.tenant),
            tenant_id=place.tenant,
            line_id=line.id,
            ip=None,
        )
    assert (test.status, test.legs_placed, test.failure_code) == ("ringing", 1, None)
    (dialled,) = carrier.dials
    assert (dialled["to"], dialled["caller_id"]) == (line.e164, TRIAL_NUMBER)
    leg = str(dialled["ref"])
    assert records.parse_call_ref(leg)[0] == place.tenant

    heard = await open_placed(loop, leg)
    assert heard["first_words"] == TEST_CALL_PURPOSE
    assert TRUTHFUL_ANSWER_MARKER in heard["system_prompt"]
    assert "may be recorded" not in heard["system_prompt"]
    assert heard["recording_url"] is None and heard["tools"] == []
    assert heard["manners"]["max_call_seconds"] == TEST_CALL_MAX_SECONDS

    # The phone company forwards it to the business's number of ours, which our loop answers.
    await rings(loop, place.e164, caller=TRIAL_NUMBER)
    assert await testing.hang_up_legs(place.tenant, test.id) == 1
    assert len(carrier.hung_up) == 1
    with alert_scope() as raised:
        assert (
            await report(loop, leg, recorded=False, prompt_sha256=heard["prompt_sha256"])
        ).status_code < 300
    assert raised == [], "a leg we do not record lost no recording"
    ingested = await pipeline.ingest_engine_event({}, {"engine": "pipecat", "execution_id": leg})
    assert ingested == "forwarding_test_leg"
    assert await testing.settle_test(place.tenant, test.id) == "arrived"
    async with tenant_session(place.tenant) as session:
        found = (
            await session.execute(
                text("SELECT status, caller_id_finding FROM forwarded_lines WHERE id = :l"),
                {"l": line.id},
            )
        ).one()
        legs = (
            await session.execute(
                text("SELECT status, answered, seconds FROM forwarding_test_legs")
            )
        ).one()
        metered = (
            await session.execute(
                text("SELECT qty FROM usage_events WHERE unit_type = 'forwarding_test_min'")
            )
        ).scalar_one()
        billed = (
            await session.execute(text("SELECT count(*) FROM calls WHERE direction = 'outbound'"))
        ).scalar_one()
    assert tuple(found) == ("working", "caller_shown")
    assert tuple(legs) == ("ended", True, 42)
    assert metered == Decimal("1.0000"), "42 seconds in 30-second steps"
    assert billed == 0, "the leg is ours and never a call of the client's"


def test_a_leg_costs_its_model_too_and_an_unpriced_model_leaves_it_unpriced(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    usage = CallLlmUsage(
        input_tokens=2000, output_tokens=500, cached_input_tokens=0, input_tokens_estimated=False
    )
    leg = ForwardingLegReport(ended=True, answered=True, seconds=20, llm_usage=usage, llm_model="m")
    monkeypatch.setattr(testing, "llm_price_is_billable", lambda _m: True)
    monkeypatch.setattr(
        testing, "llm_inr_per_ktok", lambda _m: {"in": Decimal("0.01"), "out": Decimal("0.04")}
    )
    assert testing._model_inr(leg) == Decimal("0.04")
    monkeypatch.setattr(testing, "llm_price_is_billable", lambda _m: False)
    assert testing._model_inr(leg) is None
    assert testing._model_inr(ForwardingLegReport(ended=True, answered=True, seconds=20)) == 0
