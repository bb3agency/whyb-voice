"""A price is judged at what its calls are costed at (D-1324).

The rate card said a ₹4.50 Clear minute cost ₹5.09 and a ₹6.00 Studio one ₹7.39 while real calls
cost ₹3.79 and ₹4.57: its cost was struck at Sarvam's hearing where Plivo's hears, at the dearest
Cartesia overage where the meter uses the attested price, and at a model reading every token afresh.
"""

from __future__ import annotations

import uuid
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from apps.api.billing import engine_minutes, floor_inputs, own_model_prompt
from apps.api.billing.cost_attestations import AttestedCost
from apps.api.billing.credit_packs import card_margins, one_price_card
from apps.api.billing.engine_minutes import EngineMinutePrice
from apps.api.billing.rates import (
    ASSUMED_SPEAKING_RATE,
    FloorInputs,
    cost_floor_inr_per_min,
    studio_tts_inr_per_min,
)
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from sqlalchemy import text

NOW = datetime(2026, 12, 29, tzinfo=UTC)

#: Production's figures of 29 Dec 2026.
REAL = FloorInputs(
    speaking_rate=replace(ASSUMED_SPEAKING_RATE, chars_per_call_minute=Decimal("557.3964")),
    usd_inr=Decimal("93.15"),
    usd_inr_source="test",
    gateway_fee=Decimal("0.0236"),
    loop_hosted=True,
    loop_session_usd_min=Decimal("0.01"),
    clear_minute_inr=Decimal("2.749"),
    studio_minute_inr=Decimal("1.579"),
    studio_voice_inr_per_kchar=Decimal("4.84"),
    own_model_inr_per_min=Decimal("0.6500"),
)


def _cost(value: str) -> AttestedCost:
    return AttestedCost("x", Decimal(value), NOW, NOW, None, "test")


def _minute(value: str, *, hosting: bool) -> EngineMinutePrice:
    return EngineMinutePrice(
        "pipecat", "studio", Decimal(value), NOW, NOW, "op", "test", includes_hosting=hosting
    )


HEARING = {
    "sarvam_hearing_inr_min": _cost("0.578"),
    "mayna_hearing_inr_min": _cost("0.177"),
}


def test_todays_prices_sell_above_what_a_minute_costs() -> None:
    card = one_price_card((("starter", Decimal(2000)),), clear=Decimal("4.50"), studio=Decimal(6))
    judged = {voice: v for _, voice, v in card_margins(card, engine="pipecat", inputs=REAL)}
    # 2.749 + 0.65 + 2.36% of 4.50, and 1.579 + 0.65 + 4.84 x 557.3964 / 1000 + 2.36% of 6.
    assert judged["clear"].cost == Decimal("3.5052")
    assert judged["studio"].cost == Decimal("5.0684")
    assert not judged["clear"].below_cost
    assert not judged["studio"].below_cost


def test_a_model_named_by_the_caller_is_not_given_the_defaults_measured_cost() -> None:
    other = "gemini-2.5-flash-lite"
    assert other != get_settings().in_call_model_default
    named = cost_floor_inr_per_min("clear", engine="pipecat", own_model=other, inputs=REAL)
    assert named != cost_floor_inr_per_min("clear", engine="pipecat", inputs=REAL)


def test_with_nothing_attested_the_floor_stays_at_published_prices() -> None:
    bare = replace(
        REAL,
        clear_minute_inr=None,
        studio_minute_inr=None,
        studio_voice_inr_per_kchar=None,
        own_model_inr_per_min=None,
    )
    assert studio_tts_inr_per_min(bare) > studio_tts_inr_per_min(REAL)
    for voice in ("clear", "studio"):
        assert cost_floor_inr_per_min(
            voice, engine="pipecat", inputs=bare
        ) > cost_floor_inr_per_min(voice, engine="pipecat", inputs=REAL)


@pytest.mark.parametrize(
    ("engine", "enabled", "told", "expected"),
    [
        ("pipecat", True, True, "2.749"),
        ("pipecat", False, True, "3.15"),
        ("pipecat", True, False, "3.15"),
        ("bolna", True, True, "3.15"),
    ],
)
def test_the_minute_moves_to_who_hears_every_client(
    engine: str, enabled: bool, told: bool, expected: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "mayna_hearing_enabled", enabled)
    monkeypatch.setattr(get_settings(), "mayna_hearing_disclosed", told)
    minute = floor_inputs._minute_now(
        _minute("3.15", hosting=True), HEARING, engine=engine, hosting_inr=Decimal("0.93")
    )
    assert minute == Decimal(expected)


def test_hosting_is_added_only_to_a_price_that_leaves_it_out() -> None:
    apart = floor_inputs._minute_now(
        _minute("2.20", hosting=False), {}, engine="pipecat", hosting_inr=Decimal("0.93")
    )
    assert apart == Decimal("3.13")
    assert floor_inputs._minute_now(None, {}, engine="pipecat", hosting_inr=None) is None


async def test_the_inputs_are_read_from_what_is_recorded(monkeypatch: pytest.MonkeyPatch) -> None:
    async def prices(session: object, *, engine: str, at: datetime) -> dict[str, EngineMinutePrice]:
        return {
            engine_minutes.clear_rate_key(engine): _minute("3.15", hosting=True),
            engine_minutes.own_voice_rate_key(engine): _minute("1.98", hosting=True),
        }

    async def basis() -> own_model_prompt.PromptBasis:
        return own_model_prompt.PromptBasis(9_000, "measured", 44, 1, NOW, Decimal("0.5432"), 44)

    monkeypatch.setattr(floor_inputs, "attested_minute_prices", prices)
    monkeypatch.setattr(floor_inputs, "floor_prompt_basis", basis)
    async with untenanted_session() as session:
        # The table is append-only, so what this test records is taken back with the transaction.
        operator = uuid.uuid4()
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Costs', 'super_admin', now(), now())"
            ),
            {"id": operator},
        )
        await session.execute(
            text(
                "INSERT INTO platform_tts_prices (provider, inr_per_1k_chars, effective_from, "
                "attested_by, source_note) VALUES ('cartesia', 4.84, :at, :by, 'test')"
            ),
            {"at": NOW, "by": operator},
        )
        read = await floor_inputs.floor_inputs(session, engine="pipecat", at=NOW)
        none = await floor_inputs.floor_inputs(session, engine="fake", at=NOW)
        await session.rollback()
    assert (read.clear_minute_inr, read.studio_minute_inr) == (Decimal("3.15"), Decimal("1.98"))
    assert read.own_model_inr_per_min == Decimal("0.5432")
    assert read.studio_voice_inr_per_kchar == Decimal("4.84")
    assert (none.clear_minute_inr, none.studio_minute_inr) == (None, None)
