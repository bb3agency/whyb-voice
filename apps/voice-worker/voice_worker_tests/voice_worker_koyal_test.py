"""A Koyal voice on a whole call, against a double that follows Plivo's documented messages: what
the caller hears when it works, when it is cut off, and when it fails in each of the ways it can.
Each voice of the doubles has its own pitch, so who spoke is read from the sound."""

from __future__ import annotations

import asyncio
import time
from itertools import pairwise
from typing import Any

import numpy as np
import pytest
from voice_worker.providers import in_own_voice, koyal_link, last_words
from voice_worker.voice_links import KoyalLink, VoiceLostError
from whyb_shared import voice_lines
from whyb_shared.voice_session import VoiceSession

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by, worker_settings
from voice_worker_tests.doubles import (
    KOYAL_HERTZ,
    RATE,
    SARVAM_HERTZ,
    VOICE_CHARS_PER_S,
    CallWorld,
    Reply,
)
from voice_worker_tests.fake_carrier import FakePhone
from voice_worker_tests.voice_worker_delay_test import opening_sound
from voice_worker_tests.voice_worker_first_calls_test import (
    ANSWER,
    FEE,
    GOODBYE,
    ON_THE_LINE,
    PATIENT,
    PLACED,
    UNANSWERED,
    USES_IT,
)
from voice_worker_tests.voice_worker_first_calls_test import OPENING as CALLS_THEM

TROUBLE = voice_lines.said("trouble", "te-IN").text
#: What the founder played in Plivo's console, 19 Dec 2026.
MIXED = "మీ ఫోన్ లో Chrome బ్రౌజర్ ని ఓపెన్ చెయ్యండి."
FIRST = "We are open from nine to six on every day of the week."
SECOND = "You can also come in on Sunday morning."
LONG = "This is a long answer that goes on and on about all our opening hours in every season."
TURNS = ("when are you open", "only sunday please")
_WINDOW = RATE // 50


def who_spoke(sound: bytes) -> list[str]:
    samples = np.frombuffer(bytes(sound), dtype=np.int16).astype(np.int32)
    heard: list[str] = []
    for at in range(0, len(samples) - _WINDOW, _WINDOW):
        window = samples[at : at + _WINDOW]
        if np.abs(window).max() < 2000:
            continue
        hertz = np.count_nonzero(np.diff(np.signbit(window))) * 25
        name = "koyal" if abs(KOYAL_HERTZ - hertz) < abs(SARVAM_HERTZ - hertz) else "sarvam"
        if not heard or heard[-1] != name:
            heard.append(name)
    return heard


def seconds_of(text: str) -> float:
    return len(text) / VOICE_CHARS_PER_S


async def answered(
    stand: Stand, *replies: Reply | str, words: tuple[str, ...] = TURNS[:1], **session: Any
) -> tuple[CallWorld, FakePhone]:
    key, call = stand.call(*replies, words=words, voice="plivo", **session)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    return call, phone


async def ask(phone: FakePhone) -> tuple[float, bytes]:
    phone.say(0.6)
    before, asked = len(phone.received), time.monotonic()
    await phone.until_agent_speaks()
    took = time.monotonic() - asked
    await phone.until_agent_stops()
    return took, bytes(phone.received[before:])


async def over(call: CallWorld, phone: FakePhone) -> dict[str, Any]:
    await phone.hang_up()
    return await report_of(call)


# -- working --------------------------------------------------


async def test_a_mixed_reply_is_spoken_sentence_by_sentence_as_plivo_documents(
    stand: Stand,
) -> None:
    call, phone = await answered(stand, Reply([f"{MIXED} {SECOND}"]), speaking={"speed": 1.5})
    before = len(phone.arrivals)
    _, sound = await ask(phone)
    report = await over(call, phone)
    assert [asked["text"] for asked in call.koyal_asked] == [OPENING, MIXED, SECOND]
    asked = call.koyal_asked[1]
    assert {k: v for k, v in asked.items() if k != "context_id"} == {
        "type": "text",
        "text": MIXED,
        "finish": True,
        "voice_id": "voice-te-man",
        "model_id": "koyal-v1",
        "output_format": {"container": "raw", "encoding": "pcm_s16le", "sample_rate": RATE},
        "pace": 1.2,
    }, "the pace kept inside what Koyal takes, and nothing sent as null"
    assert len({a["context_id"] for a in call.koyal_asked}) == 3, "a name is never used twice"
    assert call.koyal_queries == [""] and call.koyal_sockets == 1
    assert who_spoke(sound) == ["koyal"]
    arrivals = phone.arrivals[before:]
    assert max(b - a for a, b in pairwise(arrivals)) < 0.25, "no gap between the sentences"
    assert said_by(report, "agent") == [OPENING, f"{MIXED} {SECOND}"]
    characters = len(OPENING) + len(MIXED) + len(SECOND)
    assert report["spend"]["spoken_characters"] == characters == call.koyal_billed
    assert report["service_spend"]["spoken_characters"] == characters
    assert report["stand_in_why"] == "" and report["spend"]["stand_in_characters"] == 0


async def test_a_waiting_line_and_the_goodbye_are_in_the_same_voice(stand: Stand) -> None:
    wait = "One moment please."
    key, call = stand.call(
        Reply([FIRST], wait_s=2.0),
        Reply(["Thank you, goodbye."], calls=[("end_call", {})]),
        words=("when are you open", "that is all thank you"),
        voice="plivo",
        manners={"filler_after_ms": 700, "filler_lines": [wait]},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops(quiet_s=2.0)
    phone.say(0.6)
    await asyncio.wait_for(phone.closed.wait(), 20)
    report = await report_of(call)
    said = [asked["text"] for asked in call.koyal_asked]
    assert said == [OPENING, wait, FIRST, "Thank you, goodbye."]
    assert who_spoke(bytes(phone.received)) == ["koyal"] and not call.spoken
    assert report["end_reason"] == "agent_finished" and report["stand_in_why"] == ""


# -- what the first real calls changed (D-1150) --------------------------------------------------


async def test_the_opening_made_ahead_is_played_and_the_answer_is_in_its_voice(
    stand: Stand,
) -> None:
    key, call = stand.call(FIRST, words=TURNS[:1], voice="plivo", opening=opening_sound(2.0))
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    assert call.koyal_asked == [], "already paid for"
    _, sound = await ask(phone)
    report = await over(call, phone)
    assert report["first_word"]["made_ahead"] is True
    assert [asked["text"] for asked in call.koyal_asked] == [FIRST]
    assert who_spoke(sound) == ["koyal"] and report["stand_in_why"] == ""
    assert report["spend"]["spoken_characters"] == len(FIRST)


async def test_whoever_answers_in_silence_is_spoken_to_asked_after_and_let_go(
    stand: Stand,
) -> None:
    waits = {"wait_to_open_ms": 2000, **PATIENT, **UNANSWERED}
    key, call = stand.call(voice="plivo", manners=waits, **PLACED)
    phone = await stand.phone(key)
    await asyncio.wait_for(phone.closed.wait(), 35)
    report = await report_of(call)
    first = report["first_word"]
    assert 1900 <= first["first_sound_ms"] - first["ready_ms"] < 3000
    assert said_by(report, "agent") == [CALLS_THEM, ON_THE_LINE, ON_THE_LINE]
    assert [asked["text"] for asked in call.koyal_asked][-2:] == [ON_THE_LINE] * 2
    assert call.spoken == [] and call.koyal_sockets == 1
    assert (report["end_reason"], report["stand_in_why"]) == ("silence", "")


async def test_a_goodbye_to_a_worry_is_never_sent_to_plivo(stand: Stand) -> None:
    bye = Reply([GOODBYE], calls=[("end_call", {})])
    key, call = stand.call(
        USES_IT, bye, ANSWER, words=("అవును చెప్పండి", FEE), voice="plivo", **PLACED
    )
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.0)
    assert not phone.closed.is_set()
    report = await over(call, phone)
    assert said_by(report, "agent") == [CALLS_THEM, USES_IT, ANSWER]
    asked = "".join(message["text"] for message in call.koyal_asked)
    assert GOODBYE not in asked and "సెలవు" not in asked, "nor paid for"
    assert call.spoken == [] and report["stand_in_why"] == ""


# -- the caller cuts in --------------------------------------------------


async def test_an_interruption_stops_it_at_once_and_its_late_sound_is_never_heard(
    stand: Stand,
) -> None:
    call, phone = await answered(stand, Reply([LONG]), SECOND, words=TURNS)
    call.koyal_late_pieces = 40
    phone.say(0.6)
    await phone.until_agent_speaks()
    phone.say(1.0)
    while not phone.clears:  # noqa: ASYNC110 - the phone counts, it does not signal
        await asyncio.sleep(0.01)
    while len(call.koyal_asked) < 3:  # noqa: ASYNC110 - the double counts, it does not signal
        await asyncio.sleep(0.01)
    before = len(phone.received)
    await phone.until_agent_stops()
    heard = len(phone.received) - before
    report = await over(call, phone)
    assert call.koyal_cancelled == [call.koyal_asked[1]["context_id"]]
    assert call.koyal_sockets == 1, "the socket is kept"
    assert heard / (RATE * 2) < seconds_of(SECOND) + 0.3
    assert who_spoke(bytes(phone.received[before:])) == ["koyal"]
    assert report["interruptions"] == 1 and report["stand_in_why"] == ""
    # Plivo charges all the text it took, cancelled or not, and so do our books.
    characters = len(OPENING) + len(LONG) + len(SECOND)
    assert report["spend"]["spoken_characters"] == characters == call.koyal_billed


# -- failing --------------------------------------------------


@pytest.mark.parametrize(
    ("status", "code", "why"),
    [
        (401, "unauthorized", "key"),
        (400, "insufficient_balance", "credit"),
        (403, "usage_limit_exceeded", "credit"),
        (429, "concurrency_limit", "busy"),
        (503, "at_capacity", "refused"),
    ],
)
async def test_a_socket_refused_at_the_start_leaves_the_call_to_the_stand_in(
    stand: Stand, status: int, code: str, why: str
) -> None:
    key, call = stand.call(FIRST, words=TURNS[:1], voice="plivo")
    call.koyal_refuses.extend([(status, code)] * 20)
    phone = await stand.phone(key)
    await phone.until_agent_speaks(2.0)
    await phone.until_agent_stops()
    _, sound = await ask(phone)
    report = await over(call, phone)
    assert who_spoke(bytes(phone.received)) == ["sarvam"] == who_spoke(sound)
    assert said_by(report, "agent") == [OPENING, FIRST] and call.spoken == [OPENING, FIRST]
    assert report["stand_in_why"] == why and report["end_reason"] == "caller_hung_up"
    assert report["spend"]["spoken_characters"] == 0


@pytest.mark.parametrize(
    ("how", "why"),
    [
        ("slow", "slow"),
        ("silent", "slow"),
        ("concurrency_limit", "busy"),
        ("insufficient_balance", "credit"),
        ("internal_error", "error"),
    ],
)
async def test_a_sentence_it_does_not_say_is_said_once_by_the_stand_in(
    stand: Stand, how: str, why: str
) -> None:
    call, phone = await answered(stand, Reply([f"{FIRST} {SECOND}"]), loop={"first_sound_ms": 600})
    if how in ("slow", "silent"):
        call.koyal_waits.append(1.0 if how == "slow" else None)
    else:
        call.koyal_errors.append(how)
    took, sound = await ask(phone)
    report = await over(call, phone)
    assert who_spoke(sound) == ["sarvam"], "never both"
    assert call.spoken == [FIRST, SECOND], "each once, and the call stays with the stand-in"
    assert said_by(report, "agent") == [OPENING, f"{FIRST} {SECOND}"]
    assert report["stand_in_why"] == why and took < 4


async def test_a_socket_dropped_in_the_middle_of_a_sentence_loses_none_of_it(stand: Stand) -> None:
    call, phone = await answered(stand, FIRST)
    call.koyal_drops.append((1.0, 1011))
    _, sound = await ask(phone)
    report = await over(call, phone)
    assert who_spoke(sound) == ["koyal", "sarvam"]
    (rest,) = call.spoken
    assert FIRST.endswith(rest) and 0 < len(rest) < len(FIRST)
    assert said_by(report, "agent") == [OPENING, FIRST] and report["stand_in_why"] == "lost"


async def test_a_caller_who_changes_language_is_answered_by_the_stand_in_from_then_on(
    stand: Stand,
) -> None:
    hindi = "हम सुबह नौ बजे से शाम छह बजे तक खुले हैं।"
    call, phone = await answered(
        stand, hindi, SECOND, words=TURNS, speaking={"other_languages": ["hi-IN", "en-IN"]}
    )
    _, first = await ask(phone)
    _, second = await ask(phone)
    report = await over(call, phone)
    assert (who_spoke(first), who_spoke(second)) == (["sarvam"], ["sarvam"])
    assert report["stand_in_why"] == "language"
    assert said_by(report, "agent") == [OPENING, hindi, SECOND]


# -- the socket alone --------------------------------------------------


def _link(stand: Stand, key: str) -> KoyalLink:
    _, call = key, stand.world.calls[key]
    return koyal_link(worker_settings(stand.doubles), VoiceSession.model_validate(call.session))


async def _all_of(link: KoyalLink, text: str) -> bytes:
    until = asyncio.get_running_loop().time() + 3

    async def sent() -> None: ...

    return b"".join([s async for s in link.say(text, "te-IN", by=lambda: until, sent=sent)])


async def test_told_to_reconnect_between_sentences_it_does_so_and_nobody_hears(
    stand: Stand,
) -> None:
    """1013, after a second on the line, with nothing being said."""
    key, call = stand.call(voice="plivo")
    link = _link(stand, key)
    link.open()
    await _all_of(link, "One.")
    await asyncio.sleep(1.1)
    call.koyal_drops.append((0.0, 1013))
    with pytest.raises(VoiceLostError, match="lost"):
        await _all_of(link, "Two.")
    assert await _all_of(link, "Three.") and call.koyal_sockets == 2
    link.close()


async def test_a_quiet_socket_is_kept_open_by_a_message_that_does_nothing(stand: Stand) -> None:
    key, call = stand.call(voice="plivo")
    link = _link(stand, key)
    socket = await link.ready(asyncio.get_running_loop().time() + 2)
    await link._still_here(socket)
    assert await _all_of(link, "One.") and call.koyal_cancelled == []
    assert call.koyal_sockets == 1
    link.close()


async def test_text_is_sent_as_words_and_never_as_phonemes(stand: Stand) -> None:
    key, _ = stand.call(voice="plivo")
    assert _link(stand, key).pieces("Open {now} please.") == ["Open  now  please."]


async def test_the_last_line_and_a_line_alone_are_in_its_voice_over_http(stand: Stand) -> None:
    _, call = stand.call(voice="plivo")
    session = VoiceSession.model_validate(call.session)
    said = await last_words(worker_settings(stand.doubles), session, TROUBLE)
    assert said is not None and said.stand_in, "the voice the call had already moved to"
    dead = worker_settings(stand.doubles, sarvam_speech_http_url="http://127.0.0.1:9/none")
    own = await last_words(dead, session, TROUBLE)
    assert own is not None and not own.stand_in and who_spoke(own.sound) == ["koyal"]
    alone = await in_own_voice(dead, session, FIRST, "te-IN", timeout_s=5)
    assert who_spoke(alone) == ["koyal"]


@pytest.mark.parametrize("missing", ["plivo_id", "plivo_token"])
async def test_a_koyal_voice_without_its_account_is_refused_by_name(
    stand: Stand, missing: str
) -> None:
    _, call = stand.call(voice="plivo", keys={missing: None})
    session = VoiceSession.model_validate(call.session)
    with pytest.raises(ValueError, match="Plivo speech account"):
        koyal_link(worker_settings(stand.doubles), session)
    with pytest.raises(ValueError, match="Plivo speech account"):
        await in_own_voice(worker_settings(stand.doubles), session, FIRST, "te-IN", timeout_s=5)


# -- the names it is taught --------------------------------------------------

TAUGHT = "pd_2bb70cb1eea545e08c83a98076802c8f"


async def test_every_reply_names_the_dictionary_and_one_without_it_names_none(
    stand: Stand,
) -> None:
    key, call = stand.call(
        FIRST, words=TURNS[:1], voice="plivo", speaking={"dictionary_id": TAUGHT}
    )
    call.koyal_dictionaries.add(TAUGHT)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    await ask(phone)
    await over(call, phone)
    assert [a["text"] for a in call.koyal_asked] == [OPENING, FIRST]
    assert {a["pronunciation_dictionary_id"] for a in call.koyal_asked} == {TAUGHT}
    plain, phone = await answered(stand, FIRST)
    await over(plain, phone)
    assert all("pronunciation_dictionary_id" not in a for a in plain.koyal_asked)


async def test_a_dictionary_plivo_no_longer_has_costs_the_caller_nothing(stand: Stand) -> None:
    call, phone = await answered(stand, FIRST, speaking={"dictionary_id": TAUGHT})
    _, sound = await ask(phone)
    report = await over(call, phone)
    assert who_spoke(sound) == ["koyal"] and call.spoken == [], "not the stand-in"
    assert [a["text"] for a in call.koyal_asked] == [OPENING, FIRST]
    assert all("pronunciation_dictionary_id" not in a for a in call.koyal_asked)
    assert call.koyal_sockets == 1 and report["stand_in_why"] == ""
    assert said_by(report, "agent") == [OPENING, FIRST]
    assert report["spend"]["spoken_characters"] == len(OPENING) + len(FIRST) == call.koyal_billed


async def test_an_interruption_while_asking_again_leaves_nothing_behind(stand: Stand) -> None:
    key, call = stand.call(voice="plivo", speaking={"dictionary_id": TAUGHT})
    link = _link(stand, key)
    until = asyncio.get_running_loop().time() + 3

    async def sent() -> None: ...

    sounds = link.say(LONG, "te-IN", by=lambda: until, sent=sent)
    assert await anext(sounds)
    await sounds.aclose()
    await asyncio.sleep(0.2)
    assert call.koyal_cancelled == [call.koyal_asked[0]["context_id"]]
    assert await _all_of(link, "Two.") and call.koyal_sockets == 1
    link.close()


async def test_over_http_the_words_are_said_without_a_dictionary_that_is_gone(
    stand: Stand,
) -> None:
    _, call = stand.call(voice="plivo", speaking={"dictionary_id": TAUGHT})
    session = VoiceSession.model_validate(call.session)
    cfg = worker_settings(stand.doubles)
    assert who_spoke(await in_own_voice(cfg, session, FIRST, "te-IN", timeout_s=5)) == ["koyal"]
    named = [body.get("pronunciation_dictionary_id") for body in call.koyal_http_asked]
    assert named == [TAUGHT, None] and call.spoken_http == [FIRST]
    call.koyal_dictionaries.add(TAUGHT)
    await in_own_voice(cfg, session, FIRST, "te-IN", timeout_s=5)
    assert call.koyal_http_asked[-1]["pronunciation_dictionary_id"] == TAUGHT
    assert len(call.koyal_http_asked) == 3
