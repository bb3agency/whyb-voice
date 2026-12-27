"""A dollar rate typed by hand is asked about when it is far from the last known one.

The field takes 1 to 1000, so a slipped digit (8.65 for 86.50) passed and moved every dollar cost.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from apps.api.core import platform_config as pc
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import untenanted_session
from apps.api.ops import fx_rates
from apps.api.ops.config_routes import config_confirmation, far_rate_confirmation
from apps.api.ops.fx_rates import FxObservation
from apps.workers.fx_pull import ist_today
from sqlalchemy import text
from tests.admin_security_test import _make_admin
from tests.platform_config_routes_test import _auth, _client, _etag

RATE, SWITCH = "usd_inr_rate", "usd_inr_rate_override"


@pytest.fixture(autouse=True)
async def _published(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    """86.50 is the newest published rate, whatever this database holds."""

    async def newest(_: object) -> FxObservation:
        return FxObservation(
            id=uuid7(),
            base_currency="USD",
            quote_currency="INR",
            rate=Decimal("86.500000"),
            as_of=ist_today() - timedelta(days=1),
            source="fbil:refrates",
            source_url="u",
            observed_at=datetime.now(UTC),
        )

    monkeypatch.setattr(fx_rates, "latest_observation", newest)
    yield
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM platform_settings WHERE key = ANY(:keys)"), {"keys": [RATE, SWITCH]}
        )
    pc.reset_for_test()
    await pc.refresh(force=True)


async def _put(token: str, key: str, value: object, confirm: str) -> tuple[int, str]:
    async with _client() as http:
        answer = await http.put(
            f"/v1/ops/config/{key}",
            headers=_auth(token, confirm, await _etag(key)),
            json={"value": value, "reason": "the bank's own rate"},
        )
    return answer.status_code, answer.text


async def test_a_slipped_digit_is_asked_about_and_saved_only_on_a_second_yes() -> None:
    token = await _make_admin()
    for typed in ("8.65", "865", "97"):
        status, said = await _put(token, RATE, typed, config_confirmation(RATE))
        assert (status, "dollar_rate_far_off" in said) == (409, True), said
        assert "₹86.5" in said and typed in said, "both figures are named"
    assert await _etag(RATE) == '"0"', "nothing was saved"

    assert (await _put(token, RATE, "88.10", config_confirmation(RATE)))[0] == 200
    assert (await _put(token, RATE, "97", far_rate_confirmation(RATE)))[0] == 200
    assert get_settings().usd_inr_rate == Decimal("97")


async def test_the_switch_that_puts_an_old_typed_rate_in_force_asks_too() -> None:
    token = await _make_admin()
    assert (await _put(token, RATE, "97", far_rate_confirmation(RATE)))[0] == 200
    status, said = await _put(token, SWITCH, True, config_confirmation(SWITCH))
    assert (status, "dollar_rate_far_off" in said) == (409, True), said
    assert (await _put(token, SWITCH, True, far_rate_confirmation(SWITCH)))[0] == 200
    assert (await _put(token, SWITCH, False, config_confirmation(SWITCH)))[0] == 200


async def test_saying_yes_opens_no_other_check() -> None:
    """The second confirmation is a yes to the figure, not a way round the field's own limits or
    round the confirmation of another key."""
    token = await _make_admin()
    assert (await _put(token, RATE, "5000", far_rate_confirmation(RATE)))[0] == 422
    assert (await _put(token, RATE, "86", far_rate_confirmation("engine")))[0] != 200
