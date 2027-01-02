"""The line closes once the script's close has been said: the founder's calls of 2 Jan 2027, where
the model never hung up and the caller had to."""

from __future__ import annotations

import asyncio

from voice_worker_tests.conftest import Stand, report_of, said_by
from voice_worker_tests.voice_worker_caller_leads_test import ENGLISH

CLOSE = "Our team will call you to confirm the time. Thank you."
SCRIPT = f"""You answer for Lakeside Homes.

[CONVERSATION] What this call can help with.
1. Visit day: Ask which day they can visit. Otherwise: Go to 'Close'.
2. Close: Say the team will call, and thank them. Otherwise: End the call politely.

[SCENARIO SCRIPTS] What to say in each scenario.
Close:
English (India): "{CLOSE}"
"""


async def _closes(stand: Stand, *replies: str, words: tuple[str, ...]) -> list[str]:
    key, call = stand.call(
        *replies,
        words=words,
        **ENGLISH,
        system_prompt=SCRIPT,
        direction="outbound",
        first_words="Hello, this is Mira from Lakeside Homes. Which day can you visit?",
    )
    phone = await stand.phone(key)
    for _ in words:
        await phone.until_agent_stops()
        phone.say(0.6)
    await asyncio.wait_for(phone.closed.wait(), 9)
    report = await report_of(call)
    assert report["end_reason"] == "agent_finished"
    return said_by(report, "agent")


async def test_their_okay_after_the_close_ends_the_call(stand: Stand) -> None:
    """FAILS IF: nobody hangs up because the model did not."""
    goodbye = "Okay, thank you."
    heard = await _closes(stand, CLOSE, goodbye, words=("monday at five", "okay thank you"))
    assert heard[1] == CLOSE and len(heard) == 3, "one goodbye at most"


async def test_silence_after_the_close_ends_the_call(stand: Stand) -> None:
    heard = await _closes(stand, CLOSE, words=("monday at five",))
    assert heard[-1] == CLOSE, "nobody is asked whether they are there"


async def test_a_question_after_the_close_is_answered_first(stand: Stand) -> None:
    heard = await _closes(
        stand,
        CLOSE,
        "It is near the lake.",
        "Okay, bye.",
        words=("monday at five", "okay, where is the site", "okay good thank you"),
    )
    assert "It is near the lake." in heard
