"""Nobody is rung by an agent that cannot think or hear (D-1168).

20 Dec 2026: our Gemini credit ran out and a person was rung, heard an opening, and was then told
twice that they had not been heard. A provider a call cannot go on without stops calls here the
moment it says that our account is empty or our key is refused, by the same hold an engine that does
not answer is under (`engine/outage`): campaigns, call backs, follow-ups and new leads wait and
spend no attempt, and the client's screens say that calls are paused. A caller who rings in is put
through to the business's own phone, as when our loop is down (`reliability/loop_reading`).

WHAT STOPS EVERY CLIENT'S CALLS is one of two answers to our own question (`service_ask`): 402, or a
refused key twice with `_CONFIRM_AFTER_S` between, because a key is refused for a moment while it is
replaced. A refusal met on a call is the reason to ask, and the first of the two. Too many requests,
a time-out, a fault of theirs and our estimate of what is left never stop a call.

IN A QUIET HOUR an account that ran dry has told nobody. So `workers/balances` asks a needed service
that has not been seen to work for `service_ask_every_minutes`, within the minute, whether or not
anybody is being dialled. A dial only reads what is known: asked there, a slow service would hold up
the tick that places every client's calls.

STARTING AGAIN. `workers/balances` asks every minute while a service refuses us, and the first real
answer lifts the hold. A call that ends well does not: it may have had its answers before.
"""

from __future__ import annotations

import time
from dataclasses import replace
from datetime import UTC, datetime
from typing import Final

from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.ops import service_ask, service_changes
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
    doubt,
    doubt_soon,
    keep_refusing,
    note_silent,
    note_worked,
    refusing,
    worked_at,
)

log = get_logger(__name__)

#: When a key was first refused, until a second answer settles it.
_KEY_REFUSED: Final = "whyb:services:key-refused:{key}"
_CONFIRM_AFTER_S: Final = 20
_CONFIRM_WITHIN_S: Final = 600


async def calls_wait_for() -> frozenset[str]:
    """The services that keep calls from being placed now. Asks nobody."""
    return service_changes.needed_now() & (await refusing()).keys()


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
    stops = key in service_changes.needed_now()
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
        # What is left there is worked out now and not at the next hour.
        await doubt(key)
    return was_refusing


async def note_seen_serving(key: str) -> None:
    """A call that is over had work done by `key`. One that refuses us now is asked: the call may
    have had its answers before the account ran dry."""
    if service_ask.can_ask(key) and key in await refusing():
        await ask_now(key)
    else:
        await note_serving(key)


async def _refused_twice(key: str) -> bool:
    """This refusal of our key follows another, far enough apart not to be the same moment."""
    redis, name, now = get_redis(), _KEY_REFUSED.format(key=key), time.time()
    if await redis.set(name, str(now), nx=True, ex=_CONFIRM_WITHIN_S):
        return False
    first = await redis.get(name)
    return first is not None and now - float(first) >= _CONFIRM_AFTER_S


async def ask_now(key: str, *, after_refusal: bool = False) -> service_ask.Answer:
    """Ask `key` and act on what it says. `after_refusal`: a call has just met the same refusal, so
    this answer is the second. A key refused for the first time is "unknown" and asked about again
    within the minute."""
    answer = await service_ask.ask(key)
    if answer == "key_refused" and not (
        after_refusal or key in await refusing() or await _refused_twice(key)
    ):
        await doubt_soon(key)
        return "unknown"
    if answer == "works":
        await get_redis().delete(_KEY_REFUSED.format(key=key))
        await note_serving(key)
    elif answer == "credit" or answer == "key_refused":
        await note_refusal(key, answer)
    else:
        await note_silent(key)
    return answer


async def unproven() -> list[str]:
    """The services calls need that nobody has seen work for a while."""
    minutes = get_settings().service_ask_every_minutes
    if not minutes:
        return []
    seen, since = await worked_at(), time.time() - minutes * 60
    return sorted(
        key
        for key in service_changes.needed_now()
        if service_ask.can_ask(key) and seen.get(key, 0.0) < since
    )


__all__ = [
    "ask_now",
    "calls_wait_for",
    "note_refusal",
    "note_seen_serving",
    "note_serving",
    "unproven",
]
