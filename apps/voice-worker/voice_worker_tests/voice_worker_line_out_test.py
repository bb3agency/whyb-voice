"""The agent's sound as the caller hears it: no holes in it when a piece is held up on the way, and
none of the office sound in front of an answer."""

from __future__ import annotations

import asyncio
import time

import pytest
from loguru import logger

from voice_worker_tests.conftest import Stand, report_of
from voice_worker_tests.fake_carrier import FakePhone

LONG = (
    "We open at nine in the morning and close at six in the evening on every day of the week "
    "except the second Sunday of the month, and on public holidays we close at one."
)
PIECE_S = 0.02


def holes_ms(arrivals: list[float]) -> list[int]:
    """The silences a carrier puts in when what it is to play next has not come."""
    holes, plays_until = [], arrivals[0]
    for at in arrivals:
        if at - plays_until > 0.005:
            holes.append(round((at - plays_until) * 1000))
        plays_until = max(plays_until, at) + PIECE_S
    return holes


async def _long_answer(stand: Stand) -> tuple[FakePhone, int]:
    """The phone, and which piece of sound the answer began with."""
    key, _ = stand.call(LONG, words=("when do you open", "hello wait a moment please"))
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    began = len(phone.arrivals)
    phone.say(0.6)
    await phone.until_agent_speaks()
    return phone, began


async def test_a_piece_held_up_on_the_way_leaves_no_hole(stand: Stand) -> None:
    phone, began = await _long_answer(stand)
    for _ in range(5):
        await asyncio.sleep(0.6)
        # Everything stands still, as it does behind a packet that has to be sent again.
        time.sleep(0.07)  # noqa: ASYNC251
    await phone.until_agent_stops()
    assert holes_ms(phone.arrivals[began:]) == []


async def test_a_caller_who_cuts_in_is_not_sent_what_was_ahead(stand: Stand) -> None:
    phone, _ = await _long_answer(stand)
    phone.say(1.2)
    before = len(phone.clears)
    async with asyncio.timeout(5):
        while len(phone.clears) == before:  # noqa: ASYNC110 - the phone keeps a list
            await asyncio.sleep(0.01)
    at = phone.clears[-1]
    await asyncio.sleep(0.3)
    assert len(phone.received) - at <= 2 * 320
    assert phone.checkpoints == ["said-1"], "what is dropped is not asked after"


async def test_the_office_sound_does_not_run_ahead(stand: Stand) -> None:
    key, _ = stand.call(manners={"background_sound": "office"})
    phone = await stand.phone(key)
    await asyncio.sleep(5)
    arrivals = phone.arrivals[-50:]
    sent = len(phone.arrivals) * PIECE_S
    assert sent - (arrivals[-1] - phone.arrivals[0]) < 0.08


@pytest.mark.parametrize("says", [True, False])
async def test_the_phone_company_is_asked_what_it_played(stand: Stand, says: bool) -> None:
    """So a caller who says they hear nothing can be told from one we sent nothing."""
    logged: list[str] = []
    sink = logger.add(
        lambda line: logged.append(str(line).strip()), format="{message} {extra[answered]}",
        filter=lambda record: "answered" in record["extra"],
    )  # fmt: skip
    try:
        key, call = stand.call("Yes.", "It is.", words=("are you open", "today as well"))
        phone = await stand.phone(key)
        phone.says_what_it_played = says
        await phone.until_agent_stops()
        for _ in range(2):
            phone.say(0.6)
            await phone.until_agent_stops()
        await phone.hang_up()
        await report_of(call)
        await asyncio.sleep(0.3)
    finally:
        logger.remove(sink)
    assert phone.checkpoints == ["said-1", "said-2", "said-3"]
    assert logged == (["agent_played 3"] if says else ["agent_not_played 0"])
