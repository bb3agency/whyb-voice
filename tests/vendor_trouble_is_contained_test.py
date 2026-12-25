"""One outside service that hangs holds up nobody who is not waiting for it."""

from __future__ import annotations

import asyncio
import contextlib
import socket
import threading
import time
from typing import Any

import httpx
import pytest
from apps.api.core.errors import ProblemError
from apps.api.engine import vendor_http
from apps.api.integrations import egress_guard
from apps.workers import storage
from botocore.exceptions import ClientError, EndpointConnectionError


async def _others_go_on(started: threading.Semaphore, blocked: list[asyncio.Task[Any]]) -> float:
    """How long a short piece of work on the loop's own threads waits (a password check)."""
    until = time.monotonic() + 1
    running = 0
    while running < len(blocked) and time.monotonic() < until:
        running += started.acquire(blocking=False)
        await asyncio.sleep(0.005)
    begun = time.monotonic()
    await asyncio.wait_for(asyncio.to_thread(time.sleep, 0.01), timeout=5)
    return time.monotonic() - begun


async def test_a_file_store_that_hangs_stops_no_sign_in(monkeypatch: pytest.MonkeyPatch) -> None:
    release, started = threading.Event(), threading.Semaphore(0)

    def hangs() -> None:
        started.release()
        release.wait(20)

    monkeypatch.setattr(storage, "STORE_CALL_DEADLINE_S", 30.0)
    calls = [asyncio.create_task(storage._in_thread(hangs, deadline_s=30.0)) for _ in range(12)]
    try:
        assert await asyncio.wait_for(_others_go_on(started, calls), timeout=8) < 2
    finally:
        release.set()
        await asyncio.gather(*calls, return_exceptions=True)


async def test_a_name_server_that_never_answers_stops_no_sign_in(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    release, started = threading.Event(), threading.Semaphore(0)

    def never(*_a: Any, **_k: Any) -> list[Any]:
        started.release()
        release.wait(20)
        return []

    monkeypatch.setattr(socket, "getaddrinfo", never)
    monkeypatch.setattr(egress_guard, "DNS_TIMEOUT_S", 15.0)
    asked = [
        asyncio.create_task(egress_guard.resolve_addresses("names-that-hang.in", 443))
        for _ in range(12)
    ]
    try:
        assert await asyncio.wait_for(_others_go_on(started, asked), timeout=8) < 2
    finally:
        release.set()
        await asyncio.gather(*asked, return_exceptions=True)


async def test_an_answer_that_never_ends_is_no_answer(monkeypatch: pytest.MonkeyPatch) -> None:
    class Dripping(httpx.AsyncByteStream):
        async def __aiter__(self) -> Any:
            while True:
                yield b" "
                await asyncio.sleep(0.01)

    monkeypatch.setattr(vendor_http, "WHOLE_ANSWER_EXTRA_S", 0.2, raising=False)
    async with httpx.AsyncClient(
        base_url="https://vendor.example",
        timeout=0.1,
        transport=httpx.MockTransport(lambda _r: httpx.Response(200, stream=Dripping())),
    ) as client:
        asked = vendor_http.vendor_request(client, "GET", "/x", engine="pipecat", route="/x")
        with pytest.raises(ProblemError) as raised:
            await asyncio.wait_for(asked, timeout=5)
    assert raised.value.code == vendor_http.ENGINE_UNREACHABLE_CODE
    assert not vendor_http.request_never_sent(raised.value), "it may have been done"


async def test_a_file_store_that_keeps_failing_is_said_once_and_so_is_its_recovery(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Every caller had its own words for it, and nobody was told that the store itself is down."""
    said: list[str] = []
    monkeypatch.setattr(storage, "alert", lambda _stage, code, **_kw: said.append(code))
    monkeypatch.setattr(storage, "resolve_alert", lambda _stage, code: said.append(f"-{code}"))
    monkeypatch.setattr(storage, "_store_failures", 0)

    def missing() -> None:
        raise ClientError({"Error": {"Code": "NoSuchKey"}}, "GetObject")

    def down() -> None:
        raise EndpointConnectionError(endpoint_url="https://store.example")

    async def call(work: Any) -> None:
        with contextlib.suppress(ClientError, EndpointConnectionError):
            await storage._in_thread(work, deadline_s=5)

    for _ in range(storage.STORE_ALARM_AFTER + 1):
        await call(missing)
    await call(down)
    await call(down)
    assert said == []
    await call(down)
    assert said == ["object_store_failing"]
    await call(lambda: None)
    await call(lambda: None)
    assert said == ["object_store_failing", "-object_store_failing"]
