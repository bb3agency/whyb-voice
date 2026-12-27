"""An agent's instructions held by Google for one call (`voice_worker/prompt_store.py`): what is
sent, what is charged, and that a call goes on whatever comes of it."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from voice_worker import prompt_store
from voice_worker.prompt_store import PromptStore

from voice_worker_tests.conftest import PROMPT, Stand, report_of, said_by
from voice_worker_tests.doubles import CallWorld

STORES = {"stores_prompt": True}
TOOL = {
    "name": "book_visit",
    "description": "Book.",
    "properties": {"day": {"type": "string", "description": "The day"}},
    "required": ["day"],
    "headers": {},
}


async def _talk(
    stand: Stand, *, turns: int = 2, thinking: dict[str, Any] = STORES, **world: Any
) -> tuple[CallWorld, dict[str, Any]]:
    said = tuple(f"the caller asks for thing number {n}" for n in range(turns))
    replies = [f"This is the answer to thing number {n}." for n in range(turns)]
    key, call = stand.call(*replies, words=said, thinking=thinking)
    call.session["tools"] = [{**TOOL, "url": f"{stand.doubles}/tools/{key}/book_visit"}]
    for name, value in world.items():
        setattr(call, name, value)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    for _ in range(turns):
        phone.say(0.6)
        await phone.until_agent_stops(quiet_s=1.0)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent")[1:] == replies, "the caller hears the same call"
    return call, report


async def test_a_reply_names_what_is_held_and_sends_only_the_conversation(stand: Stand) -> None:
    call, report = await _talk(stand)
    held = call.store_asked[0]
    assert held["systemInstruction"]["parts"][0]["text"] == PROMPT
    declared = held["tools"][0]
    names = [f["name"] for f in declared.get("functionDeclarations", ())]
    assert "book_visit" in names and "end_call" in names
    assert (held["ttl"], held.get("contents")) == ("300s", None)
    assert call.asked and call.refused == []
    for body in call.asked:
        assert body["cachedContent"].startswith("cachedContents/")
        assert "systemInstruction" not in body and "tools" not in body
        assert body["contents"] and "generationConfig" in body
    # Reading it once in full and five minutes of rent, on top of what each request was charged.
    asked = len(call.asked)
    assert report["spend"]["input_tokens"] == asked * 1000 + 900 + 300
    assert call.stored == {}, "nothing of the call stays there"


async def test_off_nothing_is_held(stand: Stand) -> None:
    call, _ = await _talk(stand, thinking={})
    assert call.store_asked == []
    assert all("systemInstruction" in body and "tools" in body for body in call.asked)


@pytest.mark.parametrize("status", [400, 429, 500])
async def test_a_call_whose_instructions_are_not_held_sends_them(stand: Stand, status: int) -> None:
    call, report = await _talk(stand, store_fails=[status] * 9)
    assert call.asked and all("systemInstruction" in body for body in call.asked)
    assert report["spend"]["input_tokens"] == len(call.asked) * 1000


async def test_what_is_gone_when_a_reply_is_due_costs_that_reply_nothing(stand: Stand) -> None:
    """Google drops it in the middle of the call: the same request goes again, whole."""
    said = ("the caller asks for one", "and for another", "and a third")
    replies = ["This is the first answer.", "Here is the second one.", "And that is the third."]
    key, call = stand.call(*replies, words=said, thinking=STORES)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.0)
    call.stored.clear()
    for _ in range(2):
        phone.say(0.6)
        await phone.until_agent_stops(quiet_s=1.0)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent")[1:] == replies and report["end_reason"] != "provider_failed"
    assert call.refused == ["no such cache"], "asked once, and not again by that name"
    assert "cachedContent" in call.asked[0]
    assert all("systemInstruction" in body for body in call.asked[1:])


@pytest.mark.parametrize("fault", [{"held_fails": 500}, {"held_wait_s": 5.0}])
async def test_an_answer_does_not_hang_on_what_google_holds(
    stand: Stand, fault: dict[str, Any]
) -> None:
    """Every request that names it fails, or is not answered: the second one is sent whole, and
    after two such answers none names it. Both used to name it, and the call ended so."""
    call, report = await _talk(
        stand, turns=4, thinking={**STORES, "second_after_ms": 500}, asked_beside=True, **fault
    )
    assert report["end_reason"] == "caller_hung_up" and report["failed_provider"] == ""
    assert report["second_requests_won"] == 2
    whole = [body for body in call.asked if "systemInstruction" in body]
    assert len(whole) == 4
    assert call.stored == {}


class _Google:
    """What `PromptStore` uses of Google's client."""

    def __init__(self) -> None:
        self.aio = self
        self.caches = self
        self.done: list[str] = []
        self.fails = False

    async def create(self, **asked: Any) -> Any:
        self.done.append(f"create {asked['config'].ttl}")
        usage = type("Usage", (), {"total_token_count": 6000})()
        return type("Held", (), {"name": "cachedContents/a", "usage_metadata": usage})()

    async def update(self, *, name: str, config: Any) -> None:
        self.done.append(f"update {name} {config.ttl}")
        if self.fails:
            raise RuntimeError("no")

    async def delete(self, *, name: str) -> None:
        self.done.append(f"delete {name}")
        if self.fails:
            raise RuntimeError("no")


ONE = {"function_declarations": [{"name": "one", "description": "One."}]}
CONFIG = {"system_instruction": "Be kind.", "tools": [ONE], "temperature": 0.3}
NAMED = {"temperature": 0.3, "cached_content": "cachedContents/a"}


async def _settled() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


async def _held(google: _Google) -> tuple[PromptStore, list[int]]:
    spent: list[int] = []
    store = PromptStore(google, "gemini-x", spent=spent.append)
    store.hold(CONFIG)
    assert store.used_by("gemini-x", CONFIG) is CONFIG, "nobody waits for it"
    await _settled()
    return store, spent


async def test_only_the_same_instructions_and_tools_are_named() -> None:
    store, _ = await _held(_Google())
    assert store.used_by("gemini-x", {**CONFIG}) == NAMED
    for other in ({"system_instruction": "Be brief."}, {"tools": [ONE, ONE]}, {"tool_config": {}}):
        asked = {**CONFIG, **other}
        assert store.used_by("gemini-x", asked) is asked
    assert store.used_by("gemini-y", CONFIG) is CONFIG


async def test_a_long_call_asks_for_more_time_before_it_runs_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = [1000.0]
    monkeypatch.setattr(prompt_store.time, "monotonic", lambda: now[0])
    google = _Google()
    store, spent = await _held(google)
    assert spent == [6000 + 2000]
    now[0] += 250
    assert store.used_by("gemini-x", CONFIG) == NAMED
    assert store.used_by("gemini-x", CONFIG) == NAMED, "asked for once"
    await _settled()
    assert google.done == ["create 300s", "update cachedContents/a 300s"]
    assert spent == [8000, 2000]
    now[0] += 250
    google.fails = True
    assert store.used_by("gemini-x", CONFIG) == NAMED
    await _settled()
    now[0] += 60
    assert store.used_by("gemini-x", CONFIG) is CONFIG, "never one whose time is up"
    await store.close()


async def test_it_is_left_once_the_conversation_is_the_greater_part() -> None:
    google = _Google()
    store, _ = await _held(google)
    store.answered(9000)
    assert store.used_by("gemini-x", CONFIG) == NAMED
    store.answered(9001)
    assert store.used_by("gemini-x", CONFIG) is CONFIG
    await store.close()
    assert google.done[-1] == "delete cachedContents/a" and len(google.done) == 2


async def test_a_call_over_before_it_was_made_still_has_it_deleted() -> None:
    google = _Google()
    store = PromptStore(google, "gemini-x", spent=lambda _: None)
    store.hold(CONFIG)
    await store.close()
    assert google.done == ["create 300s", "delete cachedContents/a"]
    google.fails = True
    again = PromptStore(google, "gemini-x", spent=lambda _: None)
    again.hold(CONFIG)
    await again.close()
