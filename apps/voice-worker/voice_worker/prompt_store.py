"""An agent's instructions and tools, held by Google for the length of one call.

Every reply sends them again, and they are most of what is sent. Google charges a tenth for what it
has read before, but by itself it recognises only whole blocks of it: on the two real calls of
27 Dec 2026 half was charged in full. Text held under a name is charged a tenth whole.

What it costs is one full reading when it is made and rent for the time asked for, used or not
("billed based on the TTL duration of cached token count"), so it is asked for a few minutes at a
time. What is sent beside it is charged in full: "Implicit caching doesn't apply when a request uses
an explicit cache". A conversation that has grown long is therefore cheaper without it
(`_WORTH_IT_UNTIL`). Both sentences: aistudio.google.com/docs/caching, read 27 Dec 2026.

NOTHING HERE MAY COST A CALL ANYTHING BUT MONEY. It is made while the opening plays, no reply waits
for it, and whatever goes wrong the request is sent whole, as it always was. The second request for
one answer (`gemini_turns.Asking`) is always whole: one that named the same thing would be as slow
or fail alike, and two replies lost so end a call.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Callable
from typing import Any, Final

from google.genai import errors
from google.genai.types import CreateCachedContentConfig, UpdateCachedContentConfig
from loguru import logger

#: Most calls are over in this, and a longer one asks for as much again.
_HELD_FOR_S: Final = 300
#: Longer than any one answer takes, so a request never names what is about to be gone.
_ASK_AGAIN_BEFORE_S: Final = 60.0
#: Making it is one short request. One that takes longer than this is not coming.
_MADE_WITHIN_S: Final = 10.0
#: Tokens of conversation beside it. Google's own recognition left about 3,000 of each request to
#: be charged in full on the calls measured, so past that it is the cheaper of the two again.
_WORTH_IT_UNTIL: Final = 3_000
#: So many answers that came from the whole request, because the one naming what is held failed or
#: was slower, and it is left. One is chance: a tenth of all answers are slow.
_PASSED_OVER_MOST: Final = 2
#: An hour's rent of a token over the price of reading one ($1.00 and $0.25 a million for the model
#: calls run on, aistudio.google.com/docs/pricing, 27 Dec 2026). The bill has no unit for rent, so
#: it is counted as the tokens it would buy.
_RENT_IN_READINGS: Final = 4
#: The parts of a request that are held, and that one naming them may not carry again.
_HELD_PARTS: Final = ("system_instruction", "tools")


class PromptStore:
    def __init__(self, client: Any, model: str, *, spent: Callable[[int], None]) -> None:
        """`spent`: told of tokens charged in full."""
        self._client, self._model, self._spent = client, model, spent
        self._parts: dict[str, Any] = {}
        self._name: str | None = None
        self._tokens = 0
        self._until = 0.0
        self._work: asyncio.Task[None] | None = None
        self._closed = False
        self._passed_over = 0

    def hold(self, config: dict[str, Any]) -> None:
        """Begins to; nothing waits for it."""
        self._parts = _held_parts(config)
        self._work = asyncio.create_task(self._make(), name="prompt-store")

    def used_by(self, model: str, config: dict[str, Any]) -> dict[str, Any]:
        """`config` naming what is held in place of sending it, or as it is where that is not
        ready, or is not exactly what this request would have sent."""
        left = self._until - time.monotonic()
        if (
            self._name is None
            or model != self._model
            or left <= 0
            or "tool_config" in config
            or _held_parts(config) != self._parts
        ):
            return config
        if left < _ASK_AGAIN_BEFORE_S and (self._work is None or self._work.done()):
            self._work = asyncio.create_task(self._keep(self._name), name="prompt-store")
        rest = {name: part for name, part in config.items() if name not in _HELD_PARTS}
        return {**rest, "cached_content": self._name}

    def answered(self, asked: int) -> None:
        """How long the last request was, all of it."""
        if self._name is not None and asked - self._tokens > _WORTH_IT_UNTIL:
            self.give_up("conversation_long")

    def passed_over(self) -> None:
        """A request that named what is held was made, and the whole one beside it spoke."""
        self._passed_over += 1
        if self._passed_over >= _PASSED_OVER_MOST:
            self.give_up("passed_over")

    def give_up(self, why: str) -> None:
        name = self._name
        if name is not None:
            logger.bind(why=why).info("prompt_store_left")
            self._name = None
            self._work = asyncio.create_task(self._forget(name), name="prompt-store")

    async def close(self) -> None:
        """The call is over: nothing of it is left with Google."""
        self._closed = True
        if self._work is not None and not self._work.done():
            await asyncio.wait({self._work}, timeout=_MADE_WITHIN_S)
        name = self._name
        if name is not None:
            self._name = None
            await self._forget(name)

    async def _make(self) -> None:
        try:
            async with asyncio.timeout(_MADE_WITHIN_S):
                made = await self._client.aio.caches.create(
                    model=self._model,
                    config=CreateCachedContentConfig(ttl=f"{_HELD_FOR_S}s", **self._parts),
                )
        except Exception as exc:
            # Too short a prompt is refused too, and is no loss: it is sent whole.
            logger.bind(error=type(exc).__name__, status=_status(exc)).info("prompt_not_stored")
            return
        self._tokens = (made.usage_metadata.total_token_count or 0) if made.usage_metadata else 0
        self._spent(self._tokens + self._rent())
        self._until = time.monotonic() + _HELD_FOR_S
        self._name = made.name
        logger.bind(tokens=self._tokens).info("prompt_stored")

    async def _keep(self, name: str) -> None:
        try:
            async with asyncio.timeout(_MADE_WITHIN_S):
                await self._client.aio.caches.update(
                    name=name, config=UpdateCachedContentConfig(ttl=f"{_HELD_FOR_S}s")
                )
        except Exception as exc:
            logger.bind(error=type(exc).__name__, status=_status(exc)).info("prompt_store_ends")
            return
        self._spent(self._rent())
        self._until = time.monotonic() + _HELD_FOR_S

    async def _forget(self, name: str) -> None:
        try:
            async with asyncio.timeout(_MADE_WITHIN_S):
                await self._client.aio.caches.delete(name=name)
        except Exception as exc:
            # It is gone by itself when its time is up.
            logger.bind(error=type(exc).__name__, status=_status(exc)).info("prompt_store_kept")

    def _rent(self) -> int:
        return round(self._tokens * _HELD_FOR_S / 3600 * _RENT_IN_READINGS)


def _held_parts(config: dict[str, Any]) -> dict[str, Any]:
    return {name: config[name] for name in _HELD_PARTS if name in config}


def _status(exc: BaseException) -> int | None:
    return exc.code if isinstance(exc, errors.APIError) else None


def not_there(exc: BaseException) -> bool:
    """Google would not answer a request that named what it held, which may be only that it is
    gone. A key refused or an account without credit is not that."""
    return isinstance(exc, errors.ClientError) and exc.code in (400, 403, 404)


__all__ = ["PromptStore", "not_there"]
