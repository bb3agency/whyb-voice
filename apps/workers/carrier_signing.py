"""Keep Plivo's signing token where voice-runtime can check Plivo's requests with it
(`reliability/carrier_signing`). The workers hold every credential the console resolved; the
receiver holds none but this one, sealed under the engine intake key."""

from __future__ import annotations

from typing import Any, Final

from sqlalchemy import text

from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.reliability.carrier_signing import keep_plivo_token

log = get_logger(__name__)

#: Every minute: how long a new token takes to reach voice-runtime, beside its own `HELD_S`.
KEEP_SECONDS: Final = {47}


#: Whether a token is saved in the console now: the newest version of it, unless that removed it.
_SAVED_SQL: Final = text(
    "SELECT NOT removed FROM platform_secrets WHERE key = 'plivo_auth_token' "
    "ORDER BY version DESC LIMIT 1"
)


async def _is_saved() -> bool:
    """True also when the database cannot say."""
    try:
        async with untenanted_session() as session:
            return bool(await session.scalar(_SAVED_SQL))
    except Exception as exc:
        log.warning("carrier_signing_token_unread", extra={"error": type(exc).__name__})
        return True


async def keep_carrier_signing(ctx: dict[str, Any]) -> str:
    """`kept`, `rotated`, `unread`, or `none` where this deployment has no Plivo token, which then
    refuses every Plivo request rather than one forged under a token left behind.

    `unread`: this process holds no token and one is saved, or the database cannot say. A worker
    started while the database was away knows no credential of the console's, and clearing what is
    kept then would refuse every caller of every client until it came back, while voice-runtime
    answers them without it."""
    del ctx
    token = get_settings().plivo_auth_token
    if not token and await _is_saved():
        return "unread"
    return await keep_plivo_token(token)


__all__ = ["KEEP_SECONDS", "keep_carrier_signing"]
