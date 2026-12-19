"""Which live calls hold one of our connections at Gnani or Koyal, and who gets the next one
(`engine/clear_companies.ClearCompany`; each has a count of its own).

A company lets an account hold so many sockets at once and refuses the one past it. The loop
survives a refusal, by speaking with the stand-in (`voice_worker/gnani.py`), but only after asking,
and the account is worth nothing to anybody if every call asks. So the API counts: a call that opens
when the places are taken is given its stand-in's voice in the session, and speaks from its first
word like any Sarvam call.

THE COUNT HEALS ITSELF. A place is a member of one sorted set, scored with when it lapses, and
every count drops the lapsed ones first. The loop's accounts of a call (`voice_service.keep_so_far`)
push its place on; a process that dies stops sending them, and its calls' places lapse. With Redis
not answering nothing is counted and every call may try the company: the loop's own answer to a
refusal is then the only guard, which costs a caller at most one late sentence.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Final
from zoneinfo import ZoneInfo

from whyb_shared.voice_session import CallReport

from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.engine.clear_companies import ClearCompany

log = get_logger(__name__)

#: A caller is waiting while a call opens.
_LOOK_S: Final = 0.3
#: How long past its last account a call is still counted. An account is sent when something was
#: said, so a quiet call sends none for as long as the loop lets one be quiet
#: (`own_loop_idle_seconds`).
_GRACE_S: Final = 60
_DAY_S: Final = 24 * 3600
#: From this share of the places on, an operator is told.
_NEARLY_FULL: Final = 0.8
_IST: Final = ZoneInfo("Asia/Kolkata")

#: Drops the lapsed, then gives the call a place if it has one already or one is free. Returns
#: whether it has one and how many are taken. One script, so two calls never take the last place.
_TAKE: Final = """
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', ARGV[1])
local held = redis.call('ZSCORE', KEYS[1], ARGV[2])
local taken = redis.call('ZCARD', KEYS[1])
if not held and taken >= tonumber(ARGV[4]) then return {0, taken} end
redis.call('ZADD', KEYS[1], ARGV[3], ARGV[2])
redis.call('EXPIRE', KEYS[1], 86400)
if not held then taken = taken + 1 end
return {1, taken}
"""


def _key(company: ClearCompany) -> str:
    return f"whyb:voice:{company.provider}:live"


def _lapses(time_limit_s: int) -> float:
    idle = get_settings().own_loop_idle_seconds
    quiet = min(idle, time_limit_s) if idle else time_limit_s
    return datetime.now(UTC).timestamp() + quiet + _GRACE_S


def places(company: ClearCompany) -> int:
    """How many calls may hold a connection at once."""
    settings = get_settings()
    limit: int = getattr(settings, company.connection_limit)
    spare: int = getattr(settings, company.connections_spare)
    return max(0, limit - spare)


async def take(company: ClearCompany, ref: str, *, time_limit_s: int) -> bool:
    """May this call speak with `company`? Asked again for the same call it gives the same answer
    while the call goes on."""
    most = places(company)
    try:
        async with asyncio.timeout(_LOOK_S):
            given, taken = await get_redis().eval(  # type: ignore[misc]
                _TAKE,
                1,
                _key(company),
                str(datetime.now(UTC).timestamp()),
                ref,
                str(_lapses(time_limit_s)),
                str(most),
            )
    except Exception as exc:
        log.warning(
            "voice_places_uncounted",
            extra={"company": company.provider, "error": type(exc).__name__},
        )
        return True
    about = "full" if not int(given) else "nearly"
    if (about == "full" or int(taken) >= most * _NEARLY_FULL) and await _first_today(
        company, about
    ):
        alert(
            "CORE_LOGIC",
            company.short_code,
            episode=about,
            detail=f"{int(taken)} of the {most} calls that may speak with {company.name} "
            "at once are live"
            + (
                ", so the newest call is speaking in its Sarvam stand-in. "
                if not int(given)
                else ". The calls after them speak in a Sarvam voice. "
            )
            + f"Ask {company.name} for a higher connection limit, then set it in Platform "
            "configuration.",
        )
    return bool(int(given))


async def still_on(company: ClearCompany, ref: str, *, time_limit_s: int) -> None:
    """This call goes on and holds its place. Nothing for a call that has none."""
    try:
        async with asyncio.timeout(_LOOK_S):
            await get_redis().zadd(_key(company), {ref: _lapses(time_limit_s)}, xx=True)
    except Exception as exc:
        log.warning("voice_place_not_kept", extra={"error": type(exc).__name__})


async def give_back(company: ClearCompany, ref: str) -> None:
    """Its call ended, or has moved to the stand-in for good. Never raises: an unreturned place
    lapses."""
    try:
        async with asyncio.timeout(_LOOK_S):
            await get_redis().zrem(_key(company), ref)
    except Exception as exc:
        log.warning("voice_place_not_returned", extra={"error": type(exc).__name__})


async def live(company: ClearCompany) -> int | None:
    """How many calls hold a connection now; None while nobody can say."""
    try:
        async with asyncio.timeout(_LOOK_S):
            return int(
                await get_redis().zcount(_key(company), datetime.now(UTC).timestamp(), "+inf")
            )
    except Exception as exc:
        log.warning("voice_places_unread", extra={"error": type(exc).__name__})
        return None


#: What the loop's word for a failure (`CallReport.stand_in_why`) means to an operator.
_WHY: Final[dict[str, str]] = {
    "key": "{name} refused our key, or the account is out of credit. Check the {name} key under "
    "Keys and secrets",
    "credit": "our {name} account is out of money or past its monthly limit. Add credit, or raise "
    "the limit in its console",
    "busy": "{name} said we are over our limit while we still counted a place. Check the account's "
    "connection limit against Platform configuration",
    "refused": "{name}'s socket could not be opened",
    "slow": "{name} had made no sound inside the time Platform configuration allows",
    "error": "{name} answered with an error",
    "lost": "{name}'s socket closed in the middle of a sentence",
}


#: Nobody has to do anything about it: the caller changed language, and the voice has only one.
_NO_FAULT: Final = "language"


async def note_stand_in(company: ClearCompany, report: CallReport) -> None:
    """Tell an operator that callers are hearing the stand-in, once a day for each reason."""
    why = report.stand_in_why
    if not why or why == _NO_FAULT or not await _first_today(company, why):
        return
    alert(
        "CORE_LOGIC",
        company.stood_in_code,
        episode=why,
        detail=f"a call's {company.name} voice gave way to its Sarvam stand-in: "
        f"{_WHY.get(why, why).format(name=company.name)}. The caller heard the whole of what was "
        f"said. If it goes on, switch {company.name} voices off in Platform configuration until "
        "they work again",
    )


async def _first_today(company: ClearCompany, about: str) -> bool:
    """Has nobody been told of this yet today, IST?"""
    today = datetime.now(_IST).date().isoformat()
    try:
        async with asyncio.timeout(_LOOK_S):
            told = f"whyb:voice:{company.provider}:told:{about}:{today}"
            return bool(await get_redis().set(told, "1", nx=True, ex=_DAY_S))
    except Exception as exc:
        # Counting what was told is what failed, so it may be told twice and never not at all.
        log.warning("voice_alarm_uncounted", extra={"error": type(exc).__name__})
        return True


__all__ = ["give_back", "live", "note_stand_in", "places", "still_on", "take"]
