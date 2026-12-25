"""One outside service that hangs holds up nobody who is not waiting for it."""

from __future__ import annotations

import asyncio
import socket
import threading
import time
from typing import Any

import pytest
from apps.api.integrations import egress_guard
from apps.workers import storage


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
