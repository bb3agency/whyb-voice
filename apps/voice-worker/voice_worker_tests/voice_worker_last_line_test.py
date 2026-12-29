"""A line that may not be cut off is said, whatever the caller talked over just before it."""

from __future__ import annotations

import asyncio
import time

import pytest

from voice_worker_tests.conftest import Stand, report_of, said_by

LONG = (
    "It opens at nine and closes at six, every day of the week except Sunday, when the shop is "
    "shut, and on the first Saturday of the month it opens at ten and closes at two."
)


@pytest.mark.parametrize("voice", ["sarvam", "cartesia", "gnani", "plivo"])
async def test_talking_over_the_sentence_before_it_does_not_lose_the_last_line(
    stand: Stand, voice: str
) -> None:
    """The time is up while a long sentence is being said, so the last line waits behind it when the
    caller cuts the sentence off. The loop is told that the time is up once the sentence sounds:
    waited for by the clock, a slow machine reached the limit before the model had answered."""
    key, call = stand.call(
        LONG,
        words=("when do you open", "hello hello are you listening to me"),
        voice=voice,
        manners={"end_after_silence_s": None},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_speaks()
    (live,) = stand.board.live
    await live.conductor.finish("time_limit", "time_up")
    phone.say(1.5)
    await asyncio.wait_for(phone.closed.wait(), 30)
    quiet = time.monotonic() - phone.last_sound_at
    report = await report_of(call)
    heard = said_by(report, "agent")
    assert len(heard) == 3, heard
    assert LONG.startswith(heard[1]) and heard[1] != LONG, "what they talked over was cut"
    assert report["end_reason"] == "time_limit"
    assert quiet < 5
