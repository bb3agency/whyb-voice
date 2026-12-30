"""A voice that is not open is quoted nowhere a client reads minutes (D-1361): the wallet, the
purchases behind it, the voice comparison and the low-credit email. The bar and the page credit is
added on read the first two and the rate card (`apps/web/tests/topup.test.tsx`)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal

import pytest
from apps.api.billing import open_voices
from apps.api.billing.tier_routes import voice_tiers
from apps.api.billing.wallet import tier_minutes
from apps.api.billing.wallet_routes import read_wallet_lots, read_wallet_summary
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.workers import wallet_alerts
from tests.credit_lots_helpers import add_lot
from tests.lot_and_price_wire_test import _owner, _tenant

pytestmark = [pytest.mark.rls]


async def _quoted(tenant_id: uuid.UUID) -> dict[str, dict[str, int]]:
    """The minutes on each voice, by the place a client reads them."""
    owner = _owner(tenant_id)
    wallet = await read_wallet_summary(owner)
    lots = await read_wallet_lots(owner)
    async with tenant_session(tenant_id) as session:
        compared = await voice_tiers(session, owner)
    return {
        "wallet": {t.voice_tier: t.minutes for t in wallet.minutes_left or []},
        "purchases": {t.voice_tier: int(t.minutes_left or 0) for t in lots.tiers},
        "comparison": {
            t.tier: t.minutes_left for t in compared.tiers if t.minutes_left is not None
        },
    }


async def _email(tenant_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        left = await tier_minutes(session, tenant_id=tenant_id)
    return wallet_alerts.compose(
        level="low",
        balance_inr=Decimal("1000"),
        minutes_left=left,
        business="Example Traders",
        slug="example-traders",
    ).text


@pytest.mark.parametrize(
    ("studio_ready", "open_voices_minutes", "said", "unsaid"),
    [
        (False, {"clear": 250}, "250 more minutes of calling on Clear.", "Studio"),
        (True, {"clear": 250, "studio": 125}, "calling on Clear, or 125 on Studio.", None),
    ],
)
async def test_only_a_voice_that_is_open_is_quoted(
    monkeypatch: pytest.MonkeyPatch,
    studio_ready: bool,
    open_voices_minutes: dict[str, int],
    said: str,
    unsaid: str | None,
) -> None:
    async def on_sale(_session: object, *, engine: str, at: datetime) -> bool:
        assert engine == "pipecat" and at <= datetime.now(UTC)
        return studio_ready

    monkeypatch.setattr(get_settings(), "engine", "pipecat")
    monkeypatch.setattr(open_voices, "studio_on_sale", on_sale)
    tenant_id = await _tenant()
    await add_lot(tenant_id, credits_inr="1000", rates=(Decimal("4.00"), Decimal("8.00")))

    for place, minutes in (await _quoted(tenant_id)).items():
        assert minutes == open_voices_minutes, place
    mail = " ".join((await _email(tenant_id)).split())
    assert said in mail
    assert unsaid is None or unsaid not in mail
