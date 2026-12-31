"""Calls on a voice of a company beside Sarvam (`clear_companies`), seen from the API: the places
our account has, who speaks when they are taken, what the operator is told, and what a call costs us
and its client. The list, the offer and the first session are `koyal_voices_test.py`."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.billing import own_stack_costs
from apps.api.billing.attribution import period_attribution
from apps.api.billing.cost_attestations import KOYAL_VOICE_SUBJECT
from apps.api.core.alerting import alert_scope
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine.clear_companies import KOYAL
from apps.api.engine.own_stack import ran_on
from apps.api.engine.pipecat import _voices_apart
from apps.api.ops.engine_minute_routes import _cost_row
from apps.api.worker import voice_places
from apps.workers import pipeline
from redis.exceptions import RedisError
from tests.call_fixtures import usage_rows as _usage
from tests.company_voice_support import call_report, metered_apart, opened, told
from tests.koyal_voices_test import MAN, account, koyal_price, switched_on
from tests.own_call_loop_test import carrier, loop, make_place
from tests.own_key_engine_money_test import _attest, _call_on, _snapshot, clean_prices
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.events import CallBilling
from whyb_shared.voice_session import CallSpend

#: Fixtures of other files, used here by name.
__all__ = ["account", "carrier", "clean_prices", "koyal_price", "loop", "switched_on"]

pytestmark = pytest.mark.rls


@pytest.fixture(autouse=True)
async def _no_places_taken() -> AsyncIterator[None]:
    async def clear() -> None:
        redis = get_redis()
        for key in await redis.keys("whyb:voice:plivo:*"):
            await redis.delete(key)

    await clear()
    yield
    await clear()


# --- the places our account has -------------------------------------------------------------


async def test_the_call_past_the_accounts_limit_is_given_the_stand_in(
    carrier: FakeCarrier,
    loop: httpx.AsyncClient,
    switched_on: None,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "koyal_connection_limit", 2)
    monkeypatch.setattr(get_settings(), "koyal_connections_spare", 1)
    place = await make_place(engine_voice_id=MAN)
    with alert_scope() as raised:
        first = await opened(loop, place)
        second = await opened(loop, place)
        third = await opened(loop, place)
    assert first["speaking"]["provider"] == "plivo"
    assert [s["speaking"]["provider"] for s in (second, third)] == ["sarvam", "sarvam"]
    # Once for being nearly full and once for being full, however many calls meet it today.
    assert raised == ["koyal_places_short", "koyal_places_short"]
    # A call that opened on the stand-in stays on it, whatever has come free since.
    await told(loop, first["engine_call_id"])
    assert await voice_places.live(KOYAL) == 0
    again = await opened(loop, place, call=second["_call"])
    assert again["speaking"]["provider"] == "sarvam"
    assert (await opened(loop, place))["speaking"]["provider"] == "plivo"


async def test_a_call_gives_its_place_back_when_it_ends_or_moves_to_the_stand_in(
    carrier: FakeCarrier, loop: httpx.AsyncClient, switched_on: None
) -> None:
    place = await make_place(engine_voice_id=MAN)
    ref = (await opened(loop, place))["engine_call_id"]
    await told(loop, ref, "so-far")
    assert await voice_places.live(KOYAL) == 1, "it goes on"
    await told(loop, ref, "so-far", stand_in_why="slow")
    assert await voice_places.live(KOYAL) == 0, "its socket is closed"
    with alert_scope() as raised:
        await told(loop, ref, stand_in_why="slow")
    assert raised == ["koyal_voice_stood_in"]
    other = await opened(loop, place)
    with alert_scope() as raised:
        await told(loop, other["engine_call_id"], stand_in_why="slow")
    assert raised == [], "told once a day for each reason"


async def test_a_call_that_dies_without_a_word_loses_its_place_by_itself(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "koyal_connection_limit", 1)
    monkeypatch.setattr(get_settings(), "koyal_connections_spare", 0)
    monkeypatch.setattr(voice_places, "_lapses", lambda _s: datetime.now(UTC).timestamp() + 1)
    assert await voice_places.take(KOYAL, "pipecat:a:1", time_limit_s=600)
    assert not await voice_places.take(KOYAL, "pipecat:a:2", time_limit_s=600)
    await asyncio.sleep(1.1)
    assert await voice_places.take(KOYAL, "pipecat:a:2", time_limit_s=600)
    # A late word from the dead one gives it no place.
    await voice_places.still_on(KOYAL, "pipecat:a:1", time_limit_s=600)
    assert await voice_places.live(KOYAL) == 1


async def test_calls_opening_at_once_never_take_more_places_than_there_are(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "koyal_connection_limit", 5)
    monkeypatch.setattr(get_settings(), "koyal_connections_spare", 0)
    given = await asyncio.gather(
        *(voice_places.take(KOYAL, f"pipecat:a:{n}", time_limit_s=600) for n in range(20))
    )
    assert sum(given) == 5


def test_a_place_outlasts_the_longest_quiet_and_no_longer_than_the_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def left(time_limit_s: int) -> int:
        return round(voice_places._lapses(time_limit_s) - datetime.now(UTC).timestamp())

    monkeypatch.setattr(get_settings(), "own_loop_idle_seconds", 300)
    assert (left(600), left(120)) == (360, 180)
    monkeypatch.setattr(get_settings(), "own_loop_idle_seconds", 0)
    assert left(600) == 660


async def test_with_redis_not_answering_every_call_may_try_and_nothing_breaks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class Down:
        def __getattr__(self, _name: str) -> Any:
            async def refuse(*_a: Any, **_kw: Any) -> None:
                raise RedisError("down")

            return refuse

    monkeypatch.setattr(voice_places, "get_redis", Down)
    assert await voice_places.take(KOYAL, "pipecat:a:1", time_limit_s=600)
    await voice_places.still_on(KOYAL, "pipecat:a:1", time_limit_s=600)
    await voice_places.give_back(KOYAL, "pipecat:a:1")
    assert await voice_places.live(KOYAL) is None
    with alert_scope() as raised:
        await voice_places.note_stand_in(KOYAL, call_report(stand_in_why="key"))
    assert raised == ["koyal_voice_stood_in"], "told twice rather than never"


# --- money ----------------------------------------------------------------------------------


async def _metered(characters: int, stand_in: int = 0) -> tuple[UUID, UUID]:
    tenant_id, call_id, ref = await _call_on("pipecat", "studio")
    spend = CallSpend(spoken_characters=characters, stand_in_characters=stand_in)
    report = call_report(spend=spend)
    snapshot = _snapshot("pipecat", ref, call_id, 65).model_copy(
        update={
            "billing": ran_on("plivo"),
            "tts_characters": characters,
            "backup_usage": _voices_apart({"spokenBy": "plivo", "spokenModel": "koyal-v1"}, report),
        }
    )
    assert await pipeline._meter(tenant_id, call_id, snapshot) > 0
    assert await pipeline._meter(tenant_id, call_id, snapshot) == 0, "and once"
    return tenant_id, call_id


@pytest.mark.parametrize(
    "billing",
    [ran_on("sarvam"), CallBilling.model_validate({"keys": "llm", "voice_plan": "studio"}), None],
    ids=["a new call", "a call recorded before Koyal", "a call that says nothing of its voice"],
)
async def test_a_sarvam_call_costs_the_clear_minute_recorded_for_it_as_before(
    clean_prices: None, koyal_price: Decimal, switched_on: None, billing: CallBilling | None
) -> None:
    """The figures recorded in production: Clear's minute holds Sarvam's voice, Studio's none. With
    Koyal priced and on, a call Sarvam speaks is still one row at Clear's whole minute."""
    await _attest("pipecat", "studio", "3.15")
    await _attest("pipecat", "byok_llm_voice", "1.98")
    tenant_id, call_id, ref = await _call_on("pipecat", "studio")
    snapshot = _snapshot("pipecat", ref, call_id, 60).model_copy(update={"billing": billing})
    assert await pipeline._meter(tenant_id, call_id, snapshot) > 0
    qty, unit, meta = (await _usage(tenant_id, call_id))["platform_min"]
    assert unit is not None and (qty, unit) == (1, Decimal("3.15"))
    assert meta["voice_tier"] == "clear"
    assert await metered_apart(tenant_id, call_id) == []

    studio, call, ref = await _call_on("pipecat", "byok_llm_voice")
    spoken = _snapshot("pipecat", ref, call, 60).model_copy(update={"billing": ran_on("cartesia")})
    await pipeline._meter(studio, call, spoken)
    qty, unit, meta = (await _usage(studio, call))["platform_min"]
    assert (qty, unit, meta["voice_tier"]) == (1, Decimal("1.98"), "studio")


async def test_what_the_stand_in_said_is_sarvams_beside_the_companys_own(
    clean_prices: None, koyal_price: Decimal
) -> None:
    await _attest("pipecat", "byok_llm_voice", "2.90")
    tenant_id, call_id = await _metered(200, stand_in=400)
    assert [(row[0], row[2]) for row in await metered_apart(tenant_id, call_id)] == [
        ("plivo", Decimal("0.2")),
        ("sarvam", Decimal("0.4")),
    ]
    # The spend page counts each company's characters, not a sum of unlike "other" rows.
    async with tenant_session(tenant_id) as session:
        month = await period_attribution(session, tenant_id=tenant_id)
    units = {unit.unit_type: unit.qty for unit in month.by_unit}
    assert units["plivo_voice_kchars"] == Decimal("0.2")
    assert units["sarvam_voice_kchars"] == Decimal("0.4") and "other" not in units


async def test_an_unattested_price_is_no_cost_and_an_alarm_never_a_zero(
    clean_prices: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def nobody(*_a: Any, **_kw: Any) -> None:
        return None

    alarms: list[str] = []
    monkeypatch.setattr(pipeline, "attested_cost", nobody)
    monkeypatch.setattr(pipeline, "alert", lambda _stage, code, **_: alarms.append(code))
    await _attest("pipecat", "studio", "3.90")
    tenant_id, call_id = await _metered(600)
    assert await metered_apart(tenant_id, call_id) == [("plivo", "kchars", Decimal("0.6"), None)]
    assert "backup_voice_unpriced" in alarms
    # The minute without a voice was not attested either, and is not quietly costed at Clear's.
    assert "engine_minute_rate_unattested" in alarms


async def test_the_published_price_is_shown_beside_the_attested_one_and_never_metered() -> None:
    row = _cost_row(KOYAL_VOICE_SUBJECT, None)
    assert (row.value, row.unit) == (None, "inr_per_kchar")
    assert row.published_read_on == "2026-12-19" and row.published_source
    assert _cost_row("sarvam_voice_inr_kchar", None).published is None
    # The Clear floor is struck on Sarvam's voice, so it holds only while Koyal's is no dearer.
    sarvam = min(own_stack_costs.SARVAM_SPEECH_INR_PER_KCHAR.values())
    assert sarvam >= own_stack_costs.KOYAL_SPEECH_INR_PER_KCHAR
