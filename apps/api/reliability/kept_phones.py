"""The phones businesses gave for callers their agent cannot take, kept where voice-runtime can read
them while the database is away.

Each number's phone is a question to the database (`untaken_callers.phone_for`), and the database
away is when every caller of every client needs it: our API can open no call. They heard our
sentence and were hung up on, the business's own phone beside them silent. So the workers keep the
answers every few minutes (`workers/kept_phones`), sealed, because these are phone numbers of
people. Only what the database last said is kept, and it is read only when the database cannot be
asked: a phone taken away, an agent switched off or a number put on hold is followed within
`REFRESHED_EVERY_MIN`.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Final

from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.reliability.engine_intake_keys import open_business_phones, seal_business_phones

log = get_logger(__name__)

KEY: Final = "whyb:voice:business_phones"
REFRESHED_EVERY_MIN: Final = 5
#: Longer than a database outage we would live through; nothing refreshes it in one.
KEPT_S: Final = 24 * 3600


async def keep_phones(phones: Mapping[str, str]) -> None:
    """Replace what is kept."""
    sealed = seal_business_phones(json.dumps(dict(phones)))
    await get_redis().set(KEY, json.dumps(sealed), ex=KEPT_S)


async def kept_phone(number: str) -> str | None:
    """The phone kept for this number. None when there is none, or it cannot be said."""
    try:
        held = await get_redis().get(KEY)
        opened = None if held is None else open_business_phones(json.loads(held))
        phones = {} if opened is None else json.loads(opened)
        phone = phones.get(number)
    except Exception as exc:
        log.warning("kept_phones_unread", extra={"error": type(exc).__name__})
        return None
    return None if phone is None else str(phone)


__all__ = ["KEPT_S", "KEY", "REFRESHED_EVERY_MIN", "keep_phones", "kept_phone"]
