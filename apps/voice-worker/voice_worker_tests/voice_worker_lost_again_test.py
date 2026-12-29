"""A voice or a model that fails a second time, or in the one line a call cannot do without: the
goodbye, the words before a hand-over, the opening the caller speaks over."""

from __future__ import annotations

import asyncio
import time

import pytest

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by
from voice_worker_tests.doubles import VOICE_CHARS_PER_S, Reply, was_sent

NEVER_S = 30.0
BREAKS = pytest.mark.parametrize(
    ("voice", "how"),
    [("sarvam", "speech_drops"), ("cartesia", "speech_errors")],
)
LONG = (
    "We are open on every day of the week but not on Sunday. This call is recorded, and on the "
    "other days we close at six and open again at nine."
)
GOODBYE = (
    "Thank you for calling the shop today, your table is kept for you on Friday at seven in the "
    "evening. Goodbye."
)
CONNECTING = (
    "I am putting you through to my colleague now, who knows all about this order. Please stay on "
    "the line for a moment."
)


def seconds(text: str) -> float:
    return len(text) / VOICE_CHARS_PER_S


@BREAKS
@pytest.mark.parametrize("opening", [True, False])
async def test_a_voice_that_fails_twice_in_one_line_still_says_all_of_it(
    stand: Stand, voice: str, how: str, opening: bool
) -> None:
    if opening:
        key, call = stand.call(voice=voice, first_words=LONG)
        getattr(call, how).extend([1.6, 1.4])
        phone, before = await stand.phone(key), 0.0
    else:
        key, call = stand.call(LONG, words=("till when",), voice=voice)
        phone = await stand.phone(key)
        await phone.until_agent_stops()
        getattr(call, how).extend([1.6, 1.4])
        before = phone.heard_seconds
        phone.say(0.6)
    await phone.until_agent_stops(quiet_s=3.0)
    heard_s = phone.heard_seconds - before
    await phone.hang_up()
    report = await report_of(call)
    assert not getattr(call, how), "it failed both times"
    assert 0 <= heard_s - seconds(LONG) < 2.5
    assert said_by(report, "agent")[-1] == LONG
    assert report["end_reason"] == "caller_hung_up"


@BREAKS
async def test_the_line_closes_after_the_whole_goodbye(stand: Stand, voice: str, how: str) -> None:
    key, call = stand.call(
        Reply([GOODBYE], calls=[("end_call", {})]), words=("that is all",), voice=voice
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    getattr(call, how).append(1.6)
    before = phone.heard_seconds
    phone.say(0.6)
    await asyncio.wait_for(phone.closed.wait(), 25)
    report = await report_of(call)
    assert not getattr(call, how)
    assert 0 <= phone.heard_seconds - before - seconds(GOODBYE) < 1.5
    assert said_by(report, "agent")[-1] == GOODBYE
    assert report["end_reason"] == "agent_finished"


@BREAKS
async def test_the_line_before_a_hand_over_is_said_whole(
    stand: Stand, voice: str, how: str
) -> None:
    key, call = stand.call(
        Reply(calls=[("transfer_call_to_team", {})]), words=("a person please",), voice=voice
    )
    call.session["hand_over"] = {"trigger": "When they ask.", "say_before": CONNECTING}
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    getattr(call, how).append(1.6)
    before = phone.heard_seconds
    phone.say(0.6)
    async with asyncio.timeout(20):
        while not call.handed_over:  # noqa: ASYNC110 - the double counts, it does not signal
            await asyncio.sleep(0.02)
    heard_s = phone.heard_seconds - before
    await asyncio.sleep(0.5)
    await phone.hang_up()
    report = await report_of(call)
    assert not getattr(call, how)
    assert 0 <= heard_s - seconds(CONNECTING) < 1.5, "all of it, before they are put through"
    assert said_by(report, "agent")[-1] == CONNECTING
    assert report["end_reason"] == "handed_over"


@BREAKS
@pytest.mark.parametrize("after_s", [0.0, 0.8])
async def test_a_caller_who_speaks_as_the_voice_is_lost_is_answered(
    stand: Stand, voice: str, how: str, after_s: float
) -> None:
    """Just as the sound breaks off: the answer to them is said, once, and the rest of the old
    line neither comes back over it nor is told to the model as heard."""
    key, call = stand.call(LONG, "Yes.", words=("till when", "and on Sunday"), voice=voice)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    getattr(call, how).append(1.6)
    phone.say(0.6)
    await phone.until_agent_speaks()
    await asyncio.sleep(1.0 + after_s)
    phone.say(1.0)
    await phone.until_agent_stops(quiet_s=2.5)
    await phone.hang_up()
    report = await report_of(call)
    assert not getattr(call, how)
    said = " ".join(said_by(report, "agent"))
    assert said.count("Yes.") == 1 and said.endswith("Yes.")
    assert "open again at nine" not in said
    heard = " ".join(text for who, text in was_sent(call.asked[-1])[1:] if who == "model")
    assert "open again at nine" not in heard
    assert report["end_reason"] == "caller_hung_up"


async def test_a_model_that_stops_in_mid_sentence_twice_does_not_leave_silence(
    stand: Stand,
) -> None:
    key, call = stand.call(
        Reply(["We are open till fi", "ve."], gap_s=NEVER_S),
        Reply(["We are open unt", "il five."], gap_s=NEVER_S),
        "We are open till five.",
        words=("till when", "hello"),
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    began = time.monotonic()
    await phone.until_agent_speaks(20)
    assert time.monotonic() - began < 14
    await phone.until_agent_stops(quiet_s=1.5)
    if not phone.closed.is_set():
        await phone.hang_up()
    report = await report_of(call)
    said = said_by(report, "agent")
    assert len(said) == 2 and "till fi" not in said[1] and "unt" not in said[1], said
    assert said[0] == OPENING


async def test_whole_sentences_and_then_half_twice_are_kept(stand: Stand) -> None:
    """Something whole was said each time, so the model is not asked again."""
    key, call = stand.call(
        Reply(["We are open. The price for it is fif", "ty."], gap_s=NEVER_S),
        Reply(["It is fifty. We also sell bre", "ad."], gap_s=NEVER_S),
        words=("till when", "how much"),
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    for _ in range(2):
        phone.say(0.6)
        await phone.until_agent_stops(quiet_s=5)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, "We are open.", "It is fifty."]
    assert len(call.asked) == 2
