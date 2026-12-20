"""What one request of a call shares with the one before it: Google charges a tenth for the part it
has read already, and that part ends at the first difference."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import itertools
import json
from typing import Any

from pipecat.processors.aggregators.llm_context import LLMContext
from voice_worker.gemini_turns import GeminiTurns

from voice_worker_tests.conftest import Stand, report_of
from voice_worker_tests.doubles import CLOCK, Reply

NOTE = "For this reply only:"
#: How a second request for one reply says why the first answer was not said.
ASKED_AGAIN = ("You were about to say", "You only reacted.")
#: As long as a real agent's, so the share printed below is a real call's.
PROMPT = "\n".join(f"Rule {n}: answer in one short sentence and ask one thing." for n in range(500))


def _answer(name: str) -> Reply:
    tail = "And here is the rest of it, which goes on for a little while longer?"
    return Reply([f"This is answer {name}. ", tail], signature=_signature(name))


def _signature(name: str) -> str:
    return base64.b64encode(name.encode() * 8).decode()


def _pieces(body: dict[str, Any]) -> list[str]:
    """A request in the order Google reads it: tools, instructions, conversation."""
    said = [
        json.dumps([turn["role"], part], ensure_ascii=False)
        for turn in body["contents"]
        for part in turn["parts"]
    ]
    return [json.dumps(body.get("tools")), json.dumps(body["systemInstruction"]), *said]


def _shared(before: list[str], now: list[str]) -> int:
    pairs = zip(before, now, strict=False)
    return next((at for at, (a, b) in enumerate(pairs) if a != b), min(len(before), len(now)))


async def test_a_request_begins_with_all_of_the_one_before_it(stand: Stand) -> None:
    """Through two actions, two interruptions and the notes about single turns, only a turn's own
    note is not read again, and the time with the one line it stands in front of (D-1163)."""
    replies = [
        *(_answer(name) for name in "ab"),
        Reply(
            ["I will look at that now. "],
            calls=[("book_visit", {"day": "Friday"})],
            signature=_signature("friday"),
        ),
        _answer("c"),
        Reply(calls=[("book_visit", {"day": "Monday"})], signature=_signature("monday")),
        *(_answer(name) for name in "def"),
    ]
    said = tuple(f"the caller asks for thing number {n}" for n in range(6))
    key, call = stand.call(
        *replies,
        words=said,
        system_prompt=PROMPT,
        prompt_sha256=hashlib.sha256(PROMPT.encode()).hexdigest(),
        speech={"repeats": True, "steps": True, "wording": True, "guesses": True},
    )
    call.session["tools"] = [
        {
            "name": "book_visit",
            "description": "Book.",
            "properties": {"day": {"type": "string", "description": "The day"}},
            "required": ["day"],
            "url": f"{stand.doubles}/tools/{key}/book_visit",
            "headers": {},
        }
    ]
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    for turn in range(len(said)):
        phone.say(0.6)
        if turn in (1, 4):
            await phone.until_agent_speaks(8)
            await asyncio.sleep(1.2)
        else:
            await phone.until_agent_stops(quiet_s=1.5)
    await phone.hang_up()
    report = await report_of(call)
    assert report["interruptions"] >= 1 and len(call.tools) == 2
    assert len(call.asked) >= 8 and any(NOTE in json.dumps(body) for body in call.asked)

    requests = [_pieces(body) for body in call.asked]
    lost = []
    for before, now in itertools.pairwise(requests):
        left = before[_shared(before, now) :]
        left = [piece for piece in left if not any(n in piece for n in (NOTE, *ASKED_AGAIN))]
        lost += left[2:] if left and CLOCK in left[0] else left
    assert lost == []
    whole = sum(len("".join(each)) for each in requests[1:])
    read_again = sum(
        len("".join(now[: _shared(before, now)])) for before, now in itertools.pairwise(requests)
    )
    print(f"{len(requests)} requests; {read_again / whole:.1%} of each read before")


async def test_a_signature_stays_with_the_answer_it_came_with() -> None:
    """An answer cut to words the next one also begins with was never signed, and is not signed
    later: that would change a turn already sent."""
    adapter = GeminiTurns()

    def signed(name: str, text: str) -> Any:
        held = {"type": "thought_signature", "signature": name, "bookmark": {"text": text}}
        return adapter.create_llm_specific_message(held)

    context = LLMContext(
        [
            {"role": "user", "content": "one"},
            {"role": "assistant", "content": "This is"},
            {"role": "user", "content": "two"},
        ]
    )
    before = (await adapter.get_llm_invocation_params(context))["messages"]
    context.add_message({"role": "assistant", "content": "This is the answer."})
    context.add_message(signed("c2ln", "This is the answer."))
    # Its words were changed before they were said, so it has no turn to go to.
    context.add_message({"role": "user", "content": "three"})
    context.add_message({"role": "assistant", "content": "Something else."})
    context.add_message(signed("b3Ro", "This"))
    after = (await adapter.get_llm_invocation_params(context))["messages"]
    assert after[: len(before)] == before
    marks = [part.thought_signature for turn in after for part in turn.parts or ()]
    assert [mark is not None for mark in marks] == [False, False, False, True, False, False]


async def test_a_signature_before_any_answer_is_left_out() -> None:
    adapter = GeminiTurns()
    held = {"type": "thought_signature", "signature": "c2ln", "bookmark": {"text": "Hello"}}
    context = LLMContext([adapter.create_llm_specific_message(held)])
    context.add_message({"role": "user", "content": "one"})
    context.add_message({"role": "assistant", "content": "Hello"})
    turns = (await adapter.get_llm_invocation_params(context))["messages"]
    assert [part.thought_signature for turn in turns for part in turn.parts or ()] == [None, None]
