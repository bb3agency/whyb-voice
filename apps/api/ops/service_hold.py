"""Nobody is rung by an agent that cannot think or hear (D-1168).

20 Dec 2026: our Gemini credit ran out and a person was rung, heard an opening, and was then told
twice that they had not been heard. A provider a call cannot go on without stops calls here the
moment it says that our account is empty or our key is refused, by the same hold an engine that does
not answer is under (`engine/outage`): campaigns, call backs, follow-ups and new leads wait and
spend no attempt, and the client's screens say that calls are paused. A caller who rings in is put
through to the business's own phone, as when our loop is down (`reliability/loop_reading`).

BEFORE A DIAL. An account that ran dry in a quiet hour has told nobody. So when a needed service has
not been seen to work for `service_ask_every_minutes`, it is asked for the least it sells before
anybody is dialled (`service_ask`). One process asks and the others wait for its answer.

STARTING AGAIN. `workers/balances` asks every minute while a service refuses us, and the first real
answer lifts the hold.

Only a service's own refusal does this. Our estimate of what is left never stops a call, and a
service we could not reach has said nothing about our account.
"""

from __future__ import annotations

import asyncio
import time
from dataclasses import replace
from datetime import UTC, datetime
from typing import Final

from whyb_shared.config import OWN_KEY_ENGINES

from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.engine import acting_engine_name
from apps.api.ops import service_ask
from apps.api.ops.balance_registry import needed_for_calls, services
from apps.api.ops.service_changes import (
    Judged,
    Why,
    close_alarm,
    locked_state,
    raise_alarm,
    refused_now,
    settle,
)
from apps.api.reliability.loop_reading import keep_reading, kept_reading
from apps.api.reliability.service_refusals import (
    keep_refusing,
    note_worked,
    refusing,
    worked_at,
)

log = get_logger(__name__)

_ASKING: Final = "whyb:services:asking:{key}"
#: One question a minute at most, whatever came back.
_ASKED_FOR_S: Final = 60
_POLL_S: Final = 0.2


def _needed() -> frozenset[str]:
    """Of the calls placed now, and set up: a key not saved is the engine set-up page's matter."""
    engine = acting_engine_name()
    if engine not in OWN_KEY_ENGINES:
        return frozenset()
    cfg = get_settings()
    return frozenset(
        key for key in needed_for_calls(engine) if services()[key].set_up(cfg, typed=True)
    )


async def calls_wait_for() -> frozenset[str]:
    """The services that keep calls from being placed now. Asks nobody."""
    return _needed() & (await refusing()).keys()


async def _mirror() -> None:
    await keep_refusing({key: why for key, (why, _) in (await refused_now()).items()})


async def note_refusal(key: str, why: Why) -> None:
    """`key` itself said that our account is empty or our key is refused."""
    now = datetime.now(UTC)
    async with untenanted_session() as session:
        held = await locked_state(session, key)
        if held.refused_why is None:
            held.refused_since = now
        held.refused_why, held.asked_at = why, now
        await session.flush()
        await settle(
            session,
            key,
            Judged(
                "out",
                why,
                left_inr=held.left_inr,
                left_text=held.left_text,
                pace_inr_per_day=held.pace_inr_per_day,
                as_of=held.as_of,
            ),
            now=now,
        )
    await _mirror()
    stops = key in _needed()
    if stops:
        from apps.api.engine.outage import hold_now

        await hold_now()
        reading = await kept_reading()
        if reading is not None:
            # A phone that rings before the next reading goes by this one.
            await keep_reading(replace(reading, standing="down"))
    raise_alarm(key, why, calls_stopped=stops)


async def note_serving(key: str) -> bool:
    """`key` did real work for us. True when it had been refusing us until now."""
    await note_worked(key)
    if key not in await refusing():
        return False
    now = datetime.now(UTC)
    async with untenanted_session() as session:
        held = await locked_state(session, key)
        if held.refused_why is None:
            was_refusing = False
        else:
            was_refusing = True
            held.refused_why = held.refused_since = None
            held.asked_at = now
            await session.flush()
            # What is left is worked out again next (`workers/balances`); until then it is unknown.
            await settle(session, key, Judged("not_known"), now=now)
    await _mirror()
    if was_refusing:
        close_alarm(key)
        log.warning("service_serves_again", extra={"service": key})
    return was_refusing


async def ask_now(key: str) -> service_ask.Answer:
    """Ask `key` and act on what it says."""
    answer = await service_ask.ask(key)
    if answer == "works":
        await note_serving(key)
    elif answer == "credit" or answer == "key_refused":
        await note_refusal(key, answer)
    return answer


async def _ask_once(key: str) -> None:
    """One process asks; the rest wait for it."""
    marker, redis = _ASKING.format(key=key), get_redis()
    if await redis.set(marker, "asking", nx=True, ex=_ASKED_FOR_S):
        try:
            await ask_now(key)
        finally:
            await redis.set(marker, "asked", ex=_ASKED_FOR_S)
        return
    for _ in range(int(service_ask.TIMEOUT_S / _POLL_S)):
        if await redis.get(marker) not in ("asking", b"asking"):
            return
        await asyncio.sleep(_POLL_S)


async def unproven() -> list[str]:
    """The services calls need that nobody has seen work for a while."""
    minutes = get_settings().service_ask_every_minutes
    if not minutes:
        return []
    seen, since = await worked_at(), time.time() - minutes * 60
    return sorted(
        key for key in _needed() if service_ask.can_ask(key) and seen.get(key, 0.0) < since
    )


async def prove_before_a_dial() -> frozenset[str]:
    """What keeps a call from being placed now, asking first where there is doubt. Fails open: the
    call then meets the refusal itself."""
    held = await calls_wait_for()
    if held:
        return held
    try:
        doubtful = await unproven()
        if not doubtful:
            return held
        await asyncio.gather(*(_ask_once(key) for key in doubtful))
    except Exception as exc:
        log.warning("service_hold_unavailable", extra={"error": type(exc).__name__})
    return await calls_wait_for()


__all__ = [
    "ask_now",
    "calls_wait_for",
    "note_refusal",
    "note_serving",
    "prove_before_a_dial",
    "unproven",
]
