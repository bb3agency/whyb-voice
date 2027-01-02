"""A voice with a Sarvam stand-in behind it (`linked_voice.py`), on whole calls and alone: which
sentence costs what, who takes over and when the call is given back. What Plivo's own messages do is
`voice_worker_koyal_test.py`. Each voice of the doubles has its own pitch, so who spoke is read from
the sound."""

from __future__ import annotations

import asyncio
import time

import pytest
from voice_worker.linked_voice import left_to_say
from voice_worker.providers import koyal_link
from voice_worker.voice_links import KoyalLink, VoiceLostError
from whyb_shared import voice_lines
from whyb_shared.voice_session import VoiceSession

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by, worker_settings
from voice_worker_tests.doubles import RATE, Reply
from voice_worker_tests.voice_worker_koyal_test import (
    FIRST,
    SECOND,
    TURNS,
    answered,
    ask,
    over,
    seconds_of,
    who_spoke,
)

TROUBLE = voice_lines.said("trouble", "te-IN").text


# -- working --------------------------------------------------


async def test_the_silence_its_sound_begins_with_is_not_played(stand: Stand) -> None:
    key, call = stand.call(voice="plivo")
    call.koyal_lead_in_s = 0.6
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    assert phone.heard_seconds < seconds_of(OPENING) + 0.3
    assert (await over(call, phone))["stand_in_why"] == ""


# -- the caller cuts in --------------------------------------------------


async def test_what_the_stand_in_was_cut_off_in_is_never_heard_in_the_next_reply(
    stand: Stand,
) -> None:
    """Sarvam has no message that stops a request, so its socket with an unfinished one is given up
    and a new one is opened behind it at once."""
    long = "This is a long answer that goes on and on about all our opening hours in every season."
    key, call = stand.call(Reply([long]), SECOND, words=TURNS, voice="plivo")
    call.koyal_refuses.extend([(503, "at_capacity")] * 20)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    sockets = call.speech_sockets
    # Slow enough that the request is unfinished when the caller speaks over it.
    phone.say(0.6)
    await phone.until_agent_speaks()
    phone.say(1.0)
    while not phone.clears:  # noqa: ASYNC110 - the phone counts, it does not signal
        await asyncio.sleep(0.01)
    while len(call.spoken) < 3:  # noqa: ASYNC110 - the double counts, it does not signal
        await asyncio.sleep(0.01)
    before = len(phone.received)
    await phone.until_agent_stops()
    heard = len(phone.received) - before
    report = await over(call, phone)
    assert call.spoken[-1] == SECOND
    assert call.speech_sockets == sockets + 1
    assert heard / (RATE * 2) < seconds_of(SECOND) + 0.3, "and nothing of the one before"
    assert who_spoke(bytes(phone.received[before:])) == ["sarvam"]
    assert report["interruptions"] == 1 and said_by(report, "agent")[-1] == SECOND


async def test_a_caller_who_cuts_in_after_the_sound_was_made_costs_no_socket(
    stand: Stand,
) -> None:
    """The doubles make sound faster than it is heard, as the real voices do: a sentence is all
    here while most of it is still to be played, and nothing is left to drop."""
    key, call = stand.call(
        FIRST, SECOND, words=("when are you open", "only sunday please"), voice="plivo"
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_speaks()
    await asyncio.sleep(seconds_of(FIRST) * 0.75)
    phone.say(0.8)
    await phone.until_agent_stops()
    await over(call, phone)
    assert phone.clears and call.koyal_sockets == 1


# -- failing --------------------------------------------------


async def test_a_late_sentence_costs_nothing_while_the_last_one_is_still_heard(
    stand: Stand,
) -> None:
    long = f"{FIRST} {FIRST}".replace(". We", " and we")
    call, phone = await answered(stand, Reply([f"{long} {SECOND}"]), loop={"first_sound_ms": 500})
    # The second sentence is slower than the limit, and still in time for the end of the first.
    call.koyal_waits.extend([0.0, 1.2])
    _, sound = await ask(phone)
    report = await over(call, phone)
    assert who_spoke(sound) == ["koyal"] and report["stand_in_why"] == ""


async def test_a_stand_in_that_fails_gives_the_call_back(stand: Stand) -> None:
    key, call = stand.call(
        FIRST, SECOND, words=("when are you open", "only sunday please"), voice="plivo"
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    call.koyal_errors.append("internal_error")
    _, first = await ask(phone)
    call.drop_speech = 1
    _, second = await ask(phone)
    report = await over(call, phone)
    assert (who_spoke(first), who_spoke(second)) == (["sarvam"], ["koyal"])
    assert said_by(report, "agent") == [OPENING, FIRST, SECOND]
    assert report["failed_provider"] == ""


async def test_neither_voice_can_speak_and_the_last_line_is_still_said(stand: Stand) -> None:
    key, call = stand.call(voice="plivo")
    call.koyal_refuses.extend([(503, "at_capacity")] * 20)
    call.refuse_speech = True
    phone = await stand.phone(key)
    await asyncio.wait_for(phone.closed.wait(), 25)
    report = await report_of(call)
    assert (report["end_reason"], report["failed_provider"]) == ("provider_failed", "speaking")
    assert report["failure_category"] == "authentication", "what stopped the stand-in"
    assert report["stand_in_why"] == "refused", "and what stopped the agent's own voice"
    assert call.spoken_http == [TROUBLE] and who_spoke(bytes(phone.received)) == ["sarvam"]


async def test_with_the_stand_in_switched_off_it_is_tried_once_more_itself(stand: Stand) -> None:
    call, phone = await answered(stand, FIRST, loop={"voice_failover": False})
    call.koyal_errors.append("internal_error")
    _, sound = await ask(phone)
    report = await over(call, phone)
    assert who_spoke(sound) == ["koyal"] and not call.speech_sockets
    assert said_by(report, "agent") == [OPENING, FIRST]
    assert report["stand_in_why"] == ""


async def test_the_call_over_the_accounts_limit_speaks_with_the_stand_in(stand: Stand) -> None:
    stand.world.koyal_limit = 1
    _, first = await answered(stand, FIRST)
    second, phone = await answered(stand, FIRST)
    assert who_spoke(bytes(first.received)) == ["koyal"]
    assert who_spoke(bytes(phone.received)) == ["sarvam"]
    assert (await over(second, phone))["stand_in_why"] == "busy"


async def test_the_place_in_the_accounts_limit_is_given_back(stand: Stand) -> None:
    """When the call ends, and when it has moved to the stand-in."""
    call, phone = await answered(stand, FIRST)
    assert stand.world.koyal_open == 1
    call.koyal_errors.append("internal_error")
    await ask(phone)
    await asyncio.sleep(0.3)
    assert stand.world.koyal_open == 0
    await over(call, phone)
    call, phone = await answered(stand, FIRST)
    await over(call, phone)
    await asyncio.sleep(0.3)
    assert stand.world.koyal_open == 0


# -- the parts --------------------------------------------------


def _link(stand: Stand, key: str) -> KoyalLink:
    call = stand.world.calls[key]
    return koyal_link(worker_settings(stand.doubles), VoiceSession.model_validate(call.session))


async def _all_of(link: KoyalLink, text: str, *, within_s: float = 2.0) -> bytes:
    by = time.monotonic() + within_s
    until = asyncio.get_running_loop().time() + (by - time.monotonic())

    async def sent() -> None: ...

    return b"".join([s async for s in link.say(text, "te-IN", by=lambda: until, sent=sent)])


async def test_a_socket_the_provider_closes_is_opened_again_without_being_asked(
    stand: Stand,
) -> None:
    key, call = stand.call(voice="plivo")
    link = _link(stand, key)
    link.open()
    await _all_of(link, "One.")
    assert link._socket is not None
    await asyncio.sleep(1.1)
    await link._socket.close()
    for _ in range(100):
        if call.koyal_sockets == 2:
            break
        await asyncio.sleep(0.02)
    assert call.koyal_sockets == 2
    assert await _all_of(link, "Two.")
    link.close()


async def test_a_refused_socket_is_said_at_once_and_tried_again_behind_it(stand: Stand) -> None:
    key, call = stand.call(voice="plivo")
    call.koyal_refuses.append((503, "at_capacity"))
    link = _link(stand, key)
    link.open()
    began = time.monotonic()
    with pytest.raises(VoiceLostError, match="refused"):
        await _all_of(link, "One.")
    assert time.monotonic() - began < 1
    await asyncio.sleep(0.8)
    assert await _all_of(link, "One.")
    link.close()


async def test_a_refused_key_is_not_tried_again(stand: Stand) -> None:
    key, call = stand.call(voice="plivo")
    call.koyal_refuses.append((401, "unauthorized"))
    link = _link(stand, key)
    for _ in range(2):
        with pytest.raises(VoiceLostError, match="key"):
            await _all_of(link, "One.")
    assert call.koyal_sockets == 1
    link.close()


async def test_a_socket_that_takes_too_long_to_open_is_not_waited_for(stand: Stand) -> None:
    key, call = stand.call(voice="plivo")
    call.koyal_open_wait_s = 3.0
    link = _link(stand, key)
    began = time.monotonic()
    with pytest.raises(VoiceLostError, match="slow"):
        await _all_of(link, "One.", within_s=0.3)
    assert time.monotonic() - began < 1
    link.close()


@pytest.mark.parametrize(
    ("heard_s", "left"),
    [
        (0.0, "Come to the shop on Monday morning."),
        (1.0, "the shop on Monday morning."),
        (60.0, "Monday morning."),
    ],
)
def test_a_broken_sentence_is_taken_up_a_word_before_it_broke(heard_s: float, left: str) -> None:
    assert left_to_say("Come to the shop on Monday morning.", heard_s, 14.0) == left


def test_a_number_read_out_digit_by_digit_is_begun_again() -> None:
    line = "Our number is 9 8 7 6 5, 4 3 2 1 0."
    assert left_to_say(line, 2.2, 14.0) == "9 8 7 6 5, 4 3 2 1 0."
    spoken = "Our number is nine eight seven six five, four three two one zero."
    assert left_to_say(spoken, 3.5, 14.0) == spoken.removeprefix("Our number is ")


@pytest.mark.parametrize("slow", [False, True])
async def test_waiting_for_the_model_is_never_taken_for_a_slow_voice(
    stand: Stand, slow: bool
) -> None:
    """The model is asked twice and its second answer takes longer than a voice is given to make
    its first sound. The thinking line covers it, in the agent's own voice, and the voice's time
    runs only from when the answer is sent to it."""
    line, answer, wait = (
        "There is free parking behind the shop.",
        "Shall I put your name down for a visit?",
        "One moment please.",
    )
    key, call = stand.call(
        line,
        line,
        Reply([answer], wait_s=2.2),
        words=("I will come by car", "okay that is nice to know"),
        voice="plivo",
        speaking={"language": "en-IN"},
        speech={
            "repeats": True,
            "steps": True,
            "wording": True,
            "guesses": True,
            "ask_again_limit_ms": 4000,
            "ask_again_filler_ms": 300,
        },
        manners={"filler_after_ms": 9000, "filler_lines": [wait]},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops()
    if slow:
        # The thinking line is spoken at once, and the answer after it never.
        call.koyal_waits.extend([0.0, None])
    phone.say(0.6)
    await phone.until_agent_speaks(8)
    before = len(phone.received)
    await phone.until_agent_stops(quiet_s=3.0)
    report = await over(call, phone)
    assert " ".join(said_by(report, "agent")) == f"{OPENING} {line} {wait} {answer}"
    assert report["fillers"] == [wait]
    heard = who_spoke(bytes(phone.received[before:]))
    if slow:
        assert report["stand_in_why"] == "slow" and heard == ["koyal", "sarvam"]
        assert call.spoken.count(answer) == 1 and wait not in call.spoken
    else:
        assert report["stand_in_why"] == "" and heard == ["koyal"]
        assert call.koyal_sockets == 1
