"""One kept-open connection pool per source: a caller waits out a new TLS handshake, which costs
more than the question does."""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from typing import Any, Final

import httpx
from whyb_shared.provider_credit import PAYMENT_REQUIRED

from apps.api.public_lookup.sources import SourceError

#: Past the longest time an operator can allow a lookup, which is what bounds it in practice.
_TIMEOUT_S: Final = 6.0
_IDLE_S: Final = 300.0
#: A refused key is 422 at Brave (seen on a request with none, 20 Dec 2026).
_NEEDS_US: Final = frozenset({401, 402, 403, 422, 429})
_ANSWER_MAX: Final = 512 * 1024

#: The source's account there has nothing left.
NO_CREDIT: Final = "out_of_credit"

_clients: dict[str, tuple[asyncio.AbstractEventLoop, httpx.AsyncClient]] = {}


def _client(base_url: str) -> httpx.AsyncClient:
    loop = asyncio.get_running_loop()
    kept = _clients.get(base_url)
    if kept is not None and kept[0] is loop and not kept[1].is_closed:
        return kept[1]
    client = httpx.AsyncClient(
        base_url=base_url,
        timeout=_TIMEOUT_S,
        limits=httpx.Limits(keepalive_expiry=_IDLE_S),
        follow_redirects=False,
    )
    _clients[base_url] = (loop, client)
    return client


async def ask(
    base_url: str,
    path: str,
    *,
    params: Mapping[str, str | int] | None = None,
    body: Mapping[str, Any] | None = None,
    headers: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """The JSON object `path` answers with: a POST when there is a `body`, else a GET."""
    try:
        answered = await _client(base_url).request(
            "GET" if body is None else "POST",
            path,
            params=dict(params or {}),
            json=None if body is None else dict(body),
            headers=dict(headers or {}),
        )
    except httpx.HTTPError as failure:
        raise SourceError(type(failure).__name__) from None
    if answered.status_code == PAYMENT_REQUIRED:
        # Brave's CREDIT_EXHAUSTED and USAGE_LIMIT_EXCEEDED (api-dashboard.search.brave.com/
        # documentation/guides/rate-limiting, read 20 Dec 2026).
        raise SourceError(NO_CREDIT, needs_us=True)
    if not answered.is_success:
        raise SourceError(
            f"http_{answered.status_code}", needs_us=answered.status_code in _NEEDS_US
        )
    if len(answered.content) > _ANSWER_MAX:
        raise SourceError("answer_too_long")
    try:
        found = answered.json()
    except ValueError:
        raise SourceError("answer_not_json") from None
    if not isinstance(found, dict):
        raise SourceError("answer_not_an_object")
    return found


__all__ = ["NO_CREDIT", "ask"]
