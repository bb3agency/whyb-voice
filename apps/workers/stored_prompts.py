"""One set of instructions, kept by Google for the calls of a rehearsal that all send it.

A rehearsed call sends the agent's instructions and tools again on every turn, and that was most of
what a script draft cost: about 6,500 of the 7,000 tokens of a request on real calls (23 Oct and
27 Dec 2026), at full price, some thirty times. Google keeps them once and charges a tenth each
time they are named. Our own call loop does the same for one call (`voice_worker/prompt_store`,
D-1260); here one copy serves every caller of a round, who all meet the same draft.

What was read of it on 2 Jan 2027:

- `POST /v1beta/cachedContents` takes `model`, `systemInstruction`, `tools` and `ttl`, none of which
  but the last can be changed after, answers `name` and `usageMetadata.totalTokenCount`, and
  `DELETE /v1beta/{name}` takes it away (aistudio.google.com/api-reference/caching). A request names
  it as `cachedContent` and then carries `contents` alone (aistudio.google.com/docs/caching).
- gemini-3.1-flash-lite: $0.25 a million tokens read, $0.025 named, and $1.00 a million an hour of
  keeping (aistudio.google.com/docs/pricing).
- "Requests need at least 4,096 input tokens on Gemini 4 and Gemini 3 models" (docs/caching, which
  does not name this model). A shorter one is refused, and is sent whole. A small business's agent
  is near that line, so `prompt_stored` and `prompt_not_stored` in the log say which it was.
- The OpenAI-compatible page lists `cached_content` with no request shape (docs/openai), so these
  requests go to the native address. That is also the one a real call uses.

Keeping is charged for the time asked for (docs/caching, read 27 Dec 2026), so it is asked for two
minutes, which a round ends inside. NOTHING HERE MAY COST A REHEARSAL MORE THAN MONEY: whatever goes
wrong, the same request goes whole.
"""

from __future__ import annotations

import asyncio
import json
import time
from collections.abc import Mapping, Sequence
from typing import Any, Final

import httpx
from whyb_shared.engine import google_native_base_url

from apps.api.core.logging import get_logger
from apps.workers import gemini_native
from apps.workers.call_sim.loop import Spend
from apps.workers.chat import ChatLeg, ChatMessage, ChatOutcome, pooled_client

log = get_logger(__name__)

KEPT_FOR_S: Final = 120
#: Longer than one answer takes, so a request never names what is about to be gone.
_GONE_BEFORE_S: Final = 30.0
MADE_WITHIN_S: Final = 10.0
ANSWER_S: Final = 40.0
#: An hour's keeping of a token over the price of reading one ($1.00 and $0.25 a million). The
#: ledger has no unit for keeping, so it is counted as the tokens it would buy.
KEEPING_IN_READINGS: Final = 4
#: Statuses worth one more try, and how many tries a request gets.
_BUSY: Final = frozenset({429, 500, 503})
_TRIES: Final = 3

_Key = tuple[str, str]


class StoredPrompts:
    """Answers as the agent of one draft, its instructions kept by Google while the draft is
    tried. Its `ask` takes the place of `simulate.google_ask` for the agent's side alone."""

    def __init__(
        self,
        api_key: str,
        model: str,
        spend: Spend,
        *,
        temperature: float | None,
        client: httpx.AsyncClient | None = None,
    ) -> None:
        self._model, self._spend, self._temperature = model, spend, temperature
        self._http = client
        self._headers = {"x-goog-api-key": api_key}
        self._leg = ChatLeg(
            url=f"{google_native_base_url()}/models/{model}:streamGenerateContent?alt=sse",
            api_key=api_key,
            wire_model=model,
            dialect="google",
        )
        self._kept: dict[_Key, tuple[str, float]] = {}
        #: Instructions Google would not keep: too short, or refused. Not asked again.
        self._never: set[_Key] = set()
        self._making: dict[_Key, asyncio.Lock] = {}

    async def ask(
        self,
        messages: Sequence[ChatMessage],
        max_tokens: int,
        tools: Sequence[Mapping[str, Any]] | None,
    ) -> ChatOutcome:
        system = "\n\n".join(str(m.get("content") or "") for m in messages if m["role"] == "system")
        if not tools:
            return await self._without_tools(system, messages, max_tokens)
        key = (system, json.dumps(list(tools), ensure_ascii=False, sort_keys=True))
        name = await self._named(key, tools)
        if name is not None:
            try:
                return await self._answer(messages, max_tokens, tools, name)
            except httpx.HTTPStatusError as refused:
                if refused.response.status_code in _BUSY:
                    raise
                log.info("prompt_store_lost", extra={"status": refused.response.status_code})
                self._kept.pop(key, None)
                self._never.add(key)
        return await self._answer(messages, max_tokens, tools, None)

    async def _without_tools(
        self, system: str, messages: Sequence[ChatMessage], max_tokens: int
    ) -> ChatOutcome:
        """The loop asking once more for words. What is kept holds the tools too, so an answer that
        used one is no answer here, and the request goes again as it was meant."""
        held = [
            name
            for (kept, _tools), (name, until) in self._kept.items()
            if kept == system and until - time.monotonic() > _GONE_BEFORE_S
        ]
        if held:
            try:
                outcome = await self._answer(messages, max_tokens, None, held[0])
            except httpx.HTTPStatusError as refused:
                log.info("prompt_store_lost", extra={"status": refused.response.status_code})
            else:
                if outcome.content.strip() and not outcome.tool_calls:
                    return outcome
                if outcome.usage is not None:
                    self._spend.add(self._model, outcome.usage)
        return await self._answer(messages, max_tokens, None, None)

    async def _answer(
        self,
        messages: Sequence[ChatMessage],
        max_tokens: int,
        tools: Sequence[Mapping[str, Any]] | None,
        name: str | None,
    ) -> ChatOutcome:
        for attempt in range(_TRIES):
            outcome: ChatOutcome | None = None
            try:
                async for event in gemini_native.stream(
                    self._leg,
                    messages,
                    timeout_s=ANSWER_S,
                    temperature=self._temperature,
                    tools=tools,
                    max_tokens=max_tokens,
                    client=self._http,
                    thinking="minimal",
                    cached=name,
                ):
                    outcome = event.outcome or outcome
            except httpx.HTTPStatusError as refused:
                if refused.response.status_code not in _BUSY or attempt == _TRIES - 1:
                    raise
                await asyncio.sleep(2 ** (attempt + 1))
                continue
            if outcome is None:
                raise RuntimeError("the stream ended with no outcome")
            return outcome
        raise RuntimeError("unreachable")

    async def _named(self, key: _Key, tools: Sequence[Mapping[str, Any]] | None) -> str | None:
        """The name Google keeps `key` under, made once however many callers ask at a time."""
        async with self._making.setdefault(key, asyncio.Lock()):
            name, until = self._kept.get(key, ("", 0.0))
            if name and until - time.monotonic() > _GONE_BEFORE_S:
                return name
            if key in self._never:
                return None
            return await self._make(key, tools)

    async def _make(self, key: _Key, tools: Sequence[Mapping[str, Any]] | None) -> str | None:
        system: list[ChatMessage] = [{"role": "system", "content": key[0]}]
        whole = gemini_native.request_body(system, tools=tools, temperature=None, max_tokens=None)
        body: dict[str, Any] = {k: whole[k] for k in ("systemInstruction", "tools") if k in whole}
        body["model"], body["ttl"] = f"models/{self._model}", f"{KEPT_FOR_S}s"
        try:
            answer = await self._client.post(
                f"{google_native_base_url()}/cachedContents",
                headers=self._headers,
                json=body,
                timeout=MADE_WITHIN_S,
            )
            answer.raise_for_status()
            made = answer.json()
            name = str(made["name"])
            tokens = int(made["usageMetadata"]["totalTokenCount"])
        except (httpx.HTTPError, KeyError, TypeError, ValueError) as refused:
            log.info("prompt_not_stored", extra={"error": type(refused).__name__})
            self._never.add(key)
            return None
        keeping = round(tokens * KEPT_FOR_S / 3600 * KEEPING_IN_READINGS)
        self._spend.add_kept(self._model, tokens + keeping)
        self._kept[key] = (name, time.monotonic() + KEPT_FOR_S)
        log.info("prompt_stored", extra={"input_count": tokens})
        return name

    @property
    def _client(self) -> httpx.AsyncClient:
        return self._http or pooled_client()

    async def close(self) -> None:
        """The round is over: what was kept is taken away. Left alone it goes by itself."""
        kept, self._kept = self._kept, {}
        for name, _until in kept.values():
            try:
                await self._client.delete(
                    f"{google_native_base_url()}/{name}",
                    headers=self._headers,
                    timeout=MADE_WITHIN_S,
                )
            except httpx.HTTPError as refused:
                log.info("prompt_store_kept", extra={"error": type(refused).__name__})


__all__ = ["KEEPING_IN_READINGS", "KEPT_FOR_S", "StoredPrompts"]
