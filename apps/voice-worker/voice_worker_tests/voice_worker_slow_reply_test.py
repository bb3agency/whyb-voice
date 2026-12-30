"""A model or a voice that stops in the middle of an answer: what the caller hears, and what is kept
of it."""

from __future__ import annotations

import asyncio

import pytest
from pipecat.processors.aggregators.llm_context import LLMContext
from voice_worker.ledger import CallLedger

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by
from voice_worker_tests.doubles import VOICE_CHARS_PER_S, Reply, was_sent

#: Between two pieces of an answer. A voice is given three seconds, the model four.
LONG_PAUSE_S = 3.7
NEVER_S = 30.0


async def _answered(stand: Stand, *replies: Reply | str) -> tuple[dict[str, object], list[str]]:
    key, call = stand.call(*replies, words=("till when",))
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.5)
    await phone.hang_up()
    return await report_of(call), call.spoken


async def test_half_a_sentence_is_not_said_and_the_model_is_asked_again(stand: Stand) -> None:
    report, _ = await _answered(
        stand, Reply(["We are open till fi", "ve."], gap_s=NEVER_S), "We are open till five."
    )
    assert said_by(report, "agent") == [OPENING, "We are open till five."]
    assert report["failed_provider"] == "", "the caller was answered"


async def test_whole_sentences_before_it_are_said_once(stand: Stand) -> None:
    report, spoken = await _answered(
        stand, Reply(["We are open. The price for it is fif", "ty."], gap_s=NEVER_S)
    )
    assert said_by(report, "agent") == [OPENING, "We are open."]
    assert [each.strip() for each in spoken] == [OPENING, "We are open."]


async def test_an_answer_cut_at_its_longest_ends_on_a_whole_sentence(stand: Stand) -> None:
    long = Reply(["We are open every day. On Sundays we clo"], finish="MAX_TOKENS")
    report, _ = await _answered(stand, long)
    assert said_by(report, "agent") == [OPENING, "We are open every day."]


async def test_one_long_sentence_cut_at_its_longest_is_still_an_answer(stand: Stand) -> None:
    report, _ = await _answered(stand, Reply(["We are open every day and"], finish="MAX_TOKENS"))
    assert said_by(report, "agent") == [OPENING, "We are open every day and"]


async def test_a_short_sentence_before_a_pause_is_heard_once(stand: Stand) -> None:
    whole = "We are open. What would you like to buy from us today?"
    report, spoken = await _answered(
        stand, Reply(["We are open. What", whole[17:]], gap_s=LONG_PAUSE_S)
    )
    assert said_by(report, "agent") == [OPENING, whole]
    assert " ".join(spoken).count("We are open.") == 1


@pytest.mark.parametrize("voice", ["sarvam", "cartesia"])
async def test_what_comes_after_a_pause_can_be_cut_off(stand: Stand, voice: str) -> None:
    """The model and the record were told that the caller had heard all of it."""
    first = "We are open on every day of the week but not on Sunday."
    rest = "On the other days we close at six and we do not open again before nine in the morning."
    key, call = stand.call(
        Reply([f"{first} On", rest[2:]], gap_s=LONG_PAUSE_S),
        "Yes.",
        words=("till when", "and on Sunday"),
        voice=voice,
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops()
    await phone.until_agent_speaks()
    await asyncio.sleep(1.0)
    phone.say(1.0)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert report["interruptions"] == 1
    heard = " ".join(said for who, said in was_sent(call.asked[1])[2:] if who == "model")
    assert heard.startswith(f"{first} On the")
    assert not heard.endswith("morning.")
    assert heard in " ".join(said_by(report, "agent"))


LONG = (
    "We are open on every day of the week but not on Sunday. This call is recorded, and on the "
    "other days we close at six and open again at nine."
)


@pytest.mark.parametrize("voice", ["sarvam", "cartesia"])
@pytest.mark.parametrize("how", ["speech_drops", "speech_errors"])
@pytest.mark.parametrize("opening", [True, False])
async def test_what_a_failing_voice_left_unsaid_is_said(
    stand: Stand, voice: str, opening: bool, how: str
) -> None:
    """The caller heard a second and a half of it and then nothing, and the record and the model
    were told that they had heard it all, the notices of an opening included."""
    if opening:
        key, call = stand.call(voice=voice, first_words=LONG)
        getattr(call, how).append(1.6)
        phone, before = await stand.phone(key), 0.0
    else:
        key, call = stand.call(LONG, words=("till when",), voice=voice)
        phone = await stand.phone(key)
        await phone.until_agent_stops()
        getattr(call, how).append(1.6)
        before = phone.heard_seconds
        phone.say(0.6)
    await phone.until_agent_stops(quiet_s=2.5)
    heard_s = phone.heard_seconds - before
    await phone.hang_up()
    report = await report_of(call)
    # A word or two is said twice, because where the sound had got to is an estimate.
    assert 0 <= heard_s - len(LONG) / VOICE_CHARS_PER_S < 1.5
    assert said_by(report, "agent")[-1] == LONG
    assert report["failed_provider"] == ""
    assert report["end_reason"] == "caller_hung_up"


async def test_a_caller_who_cuts_in_is_not_told_what_the_lost_socket_left(stand: Stand) -> None:
    key, call = stand.call(LONG, "Yes.", words=("till when", "and on Sunday"))
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    call.speech_drops.append(1.6)
    phone.say(0.6)
    await phone.until_agent_speaks()
    await asyncio.sleep(2.2)
    phone.say(1.0)
    await phone.until_agent_stops(quiet_s=2.0)
    await phone.hang_up()
    report = await report_of(call)
    said = " ".join(said_by(report, "agent"))
    assert said.endswith("Yes.")
    assert "nine" not in said


def test_a_line_lost_at_its_first_word_leaves_no_empty_turn() -> None:
    """The model was told that the agent had taken a turn and said nothing in it."""
    ledger = CallLedger(LLMContext(messages=[{"role": "user", "content": "till when"}]))
    ledger.sent("first", "We are open till nine.", kind="line", anchor=1, interruptible=True)
    ledger.received("first", 1600)
    assert ledger.break_off(["first"])
    for text, kind, anchor in ledger.take_unsaid():
        ledger.sent("again", text, kind=kind, anchor=anchor, interruptible=True)
    said = [message["content"] for message in ledger.context.messages]
    assert said == ["till when", "We are open till nine."]
