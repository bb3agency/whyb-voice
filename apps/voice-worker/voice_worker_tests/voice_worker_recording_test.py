"""A phone company's recording at the start of a call we place is nobody greeting us (D-1170).

The founder's call of 20 Dec 2026: "the call has been forwarded to voice mail", then a person, with
the agent's model out of credit."""

from __future__ import annotations

import asyncio
import time
from typing import Any

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by

FORWARDED = "కాల్ హస్ బీన్ ఫార్వర్డెడ్ టు వాయిస్ మెయిల్."


def placed(*, checks: bool = True, **manners: Any) -> dict[str, Any]:
    return {
        "direction": "outbound",
        "manners": {
            "leave_on_voicemail": checks,
            "wait_to_open_ms": 400,
            "announcement_wait_ms": 2500,
            **manners,
        },
    }


async def test_a_recording_with_nobody_after_it_is_a_mailbox_and_no_model_is_asked(
    stand: Stand,
) -> None:
    key, call = stand.call(words=(FORWARDED,), **placed())
    call.machine.append("conversation")
    phone = await stand.phone(key)
    phone.say(1.0)
    await asyncio.wait_for(phone.closed.wait(), 12)
    report = await report_of(call)
    assert (report["end_reason"], report["answered_by"]) == ("voicemail", "machine")
    assert phone.heard_seconds == 0, "not a word of the opening reached the mailbox"
    assert not call.machine_asked
    assert said_by(report, "caller") == [FORWARDED], "it was said on the call, so it is on record"


async def test_a_person_who_comes_on_after_the_recording_hears_the_whole_opening(
    stand: Stand,
) -> None:
    key, call = stand.call(words=(FORWARDED, "hello who is this"), **placed())
    call.machine.append("conversation")
    phone = await stand.phone(key)
    phone.say(1.0)
    await asyncio.sleep(2.2)
    assert phone.first_sound_at is None, "the recording was not answered"
    phone.say(0.8)
    await phone.until_agent_stops(limit_s=12)
    await phone.hang_up()
    report = await report_of(call)
    assert report["answered_by"] == "person"
    assert said_by(report, "agent")[0].startswith(OPENING), "notices and all"


async def test_the_person_is_heard_also_when_the_model_cannot_judge(stand: Stand) -> None:
    key, call = stand.call(words=(FORWARDED, "hello who is this"), **placed())
    call.machine.append("no such answer")
    phone = await stand.phone(key)
    phone.say(1.0)
    await asyncio.sleep(2.2)
    phone.say(0.8)
    await phone.until_agent_speaks(limit_s=12)
    await phone.until_agent_stops(limit_s=12)
    await phone.hang_up()
    report = await report_of(call)
    assert report["answered_by"] == "person"
    assert said_by(report, "agent")[0].startswith(OPENING)


async def test_a_sound_after_the_recording_is_not_a_person(stand: Stand) -> None:
    """A tone, or a line that clicks: heard as speech, with no words in it."""
    key, call = stand.call(words=(FORWARDED, ""), **placed())
    phone = await stand.phone(key)
    phone.say(1.0)
    await asyncio.sleep(1.8)
    phone.say(0.4)
    await asyncio.wait_for(phone.closed.wait(), 12)
    report = await report_of(call)
    assert report["answered_by"] == "machine"
    assert phone.heard_seconds == 0


async def test_an_agent_that_checks_for_no_mailbox_still_does_not_answer_the_recording(
    stand: Stand,
) -> None:
    key, call = stand.call(words=(FORWARDED,), **placed(checks=False))
    phone = await stand.phone(key)
    phone.say(1.0)
    said_until = time.monotonic() + 1.0
    await phone.until_agent_speaks(limit_s=10)
    assert phone.first_sound_at is not None
    assert phone.first_sound_at - said_until >= 2.0, "it waited for a person first"
    await phone.until_agent_stops()
    await phone.hang_up()
    assert said_by(await report_of(call), "agent") == [OPENING]


async def test_on_a_call_we_answer_the_same_words_are_the_callers(stand: Stand) -> None:
    key, call = stand.call("Yes, I can help with that.", words=("forwarded to voice mail",))
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await phone.until_agent_speaks(limit_s=8)
    await phone.until_agent_stops()
    await phone.hang_up()
    assert said_by(await report_of(call), "agent")[-1] == "Yes, I can help with that."
