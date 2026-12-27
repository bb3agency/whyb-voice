"""Keep the businesses' own phones where voice-runtime finds them with the database away
(`reliability/kept_phones`)."""

from __future__ import annotations

from typing import Any, Final

from apps.api.core.logging import get_logger
from apps.api.db.holding import clients_holding
from apps.api.db.session import admin_session, enter_tenant, untenanted_session
from apps.api.reliability.kept_phones import REFRESHED_EVERY_MIN, keep_phones
from apps.api.reliability.untaken_callers import phones_kept_for

log = get_logger(__name__)

KEEP_MINUTES: Final = set(range(3, 60, REFRESHED_EVERY_MIN))
KEEP_SECOND: Final = 21


async def keep_business_phones(ctx: dict[str, Any]) -> str:
    """A pass that fails leaves the one before it kept."""
    del ctx
    async with admin_session() as directory:
        holding = await clients_holding(directory, "numbers")
    phones: dict[str, str] = {}
    async with untenanted_session() as session:
        for tenant_id in sorted(holding):
            await enter_tenant(session, tenant_id)
            phones |= await phones_kept_for(session)
    await keep_phones(phones)
    return f"kept={len(phones)}"


__all__ = ["KEEP_MINUTES", "KEEP_SECOND", "keep_business_phones"]
