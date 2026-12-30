"""Which voice no agent can be put on, on this deployment: the one answer every price and every
count of minutes is held to.

A voice that is not open is not quoted (D-1361). The rate card says which one that is and why, and
the wallet, the low-credit email and the page credit is added on leave its minutes out, because an
owner cannot spend a minute on it."""

from __future__ import annotations

from datetime import datetime
from typing import Final

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.hosted_voices import rungs_awaiting_setup
from apps.api.agents.studio_voices import studio_open_to
from apps.api.billing.engine_minutes import (
    BAND_SOLD_ENGINES,
    attested_rate_keys,
    client_rungs,
    own_voice_rate_key,
)
from apps.api.billing.rates import VALUE_VOICE_TIER, VOICE_TIERS, VoiceTier
from apps.api.core.settings import get_settings

#: Client-facing (billing, pricing page): short, and naming no supplier (D-679).
_UNPRICED_VOICE_NOTICE: Final = (
    "Not open yet: we are still confirming what this voice costs to run. Credit you buy "
    "today keeps its rate, and moving an agent onto it later costs nothing."
)
#: On an engine whose own voices are sold by band (D-681), a rung no band is sold as.
_NOT_YET_OPENED_NOTICE: Final = (
    "Not open yet. Credit you buy today keeps its rate, and moving an agent "
    "onto it later costs nothing."
)


def voice_tier_not_offered(engine: str, *, studio_ready: bool) -> tuple[VoiceTier, str] | None:
    """The rung no agent can be put on under `engine`, with the sentence a page shows.

    On an engine that sells its own voices by band, the rungs those bands are sold as are the
    ones on offer (`engine_minutes.client_rungs`), less a rung whose voices wait on a setup
    step: the Studio rung until our Cartesia key is held and its minute is attested
    (`studio_ready`, D-688).
    Everywhere else the cheaper rung is unpriced.
    """
    sold = client_rungs(engine)
    if sold is not None:
        waiting = rungs_awaiting_setup(engine, studio_ready=studio_ready)
        held = [tier for tier in VOICE_TIERS if tier not in set(sold.values()) or tier in waiting]
        return (held[0], _NOT_YET_OPENED_NOTICE) if held else None
    return VALUE_VOICE_TIER, _UNPRICED_VOICE_NOTICE


async def studio_on_sale(session: AsyncSession, *, engine: str, at: datetime) -> bool:
    """On an engine whose voices are sold by band: is Studio open on this deployment
    (`studio_voices.studio_open_to`) and its minute attested? False elsewhere, where the
    answer is not asked."""
    if engine not in BAND_SOLD_ENGINES:
        return False
    if own_voice_rate_key(engine) not in await attested_rate_keys(session, engine=engine, at=at):
        return False
    return await studio_open_to(session, tenant_id=None)


async def voice_not_open(session: AsyncSession, *, at: datetime) -> tuple[VoiceTier, str] | None:
    """`voice_tier_not_offered` for the engine new calls run on now."""
    engine = get_settings().engine
    return voice_tier_not_offered(
        engine, studio_ready=await studio_on_sale(session, engine=engine, at=at)
    )


__all__ = ["studio_on_sale", "voice_not_open", "voice_tier_not_offered"]
