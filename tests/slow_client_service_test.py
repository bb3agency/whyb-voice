"""A client's own service that answers slowly during a call never holds every database connection:
other clients' calls, and the pages, always have some left."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any
from weakref import WeakKeyDictionary, WeakValueDictionary

import pytest
from apps.api.actions import in_call
from apps.api.actions.execution import CallFacts, ExecutionResult
from apps.api.actions.service import LoadedTool
from apps.api.core.settings import get_settings


class _Services:
    """Every client's own service, answering when `open` is set."""

    def __init__(self) -> None:
        self.open = asyncio.Event()
        self.asked: list[uuid.UUID] = []

    async def execute(self, _session: Any, *, tool: LoadedTool, **_: Any) -> ExecutionResult:
        self.asked.append(tool.tenant_id)
        await self.open.wait()
        return ExecutionResult(ok=True, payload={"stock": "3"}, status="ok")


@pytest.fixture
async def services(monkeypatch: pytest.MonkeyPatch) -> _Services:
    services = _Services()

    async def in_call_tool(_session: Any, *, agent_id: uuid.UUID, **_: Any) -> LoadedTool:
        # Each test client has one agent, and its action carries the client's id.
        return LoadedTool(
            id=uuid.uuid4(),
            tenant_id=agent_id,
            agent_id=agent_id,
            kind="custom_api",
            provider=None,
            name="check_stock",
            description="Reads the shop's own stock.",
            pre_call_message=None,
            trigger="in_call",
            enabled=True,
            credential_id=None,
            config={},
            params=[],
        )

    monkeypatch.setattr(in_call, "in_call_tool", in_call_tool)
    monkeypatch.setattr(in_call, "execute_action", services.execute)
    monkeypatch.setattr(in_call, "PLACE_WAIT_S", 0.3)
    # The places are counted once for a process, from its pool; every test shares one loop.
    monkeypatch.setattr(in_call, "_places", WeakKeyDictionary())
    monkeypatch.setattr(in_call, "_client_places", WeakValueDictionary())
    return services


def _ask(client: uuid.UUID) -> asyncio.Task[in_call.InCallAnswer]:
    return asyncio.create_task(
        in_call.run_in_call_action(
            tenant_id=client,
            agent_id=client,
            name="check_stock",
            args={},
            call=CallFacts(call_ref=f"pc-{uuid.uuid4()}", caller_e164="+919876500021"),
            job=None,
        )
    )


async def test_one_clients_slow_service_leaves_room_for_everybody_else(
    services: _Services, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "db_pool_size", 6)
    slow, other = uuid.uuid4(), uuid.uuid4()
    held = [_ask(slow) for _ in range(5)]
    await asyncio.sleep(0.1)
    assert services.asked == [slow, slow], "one client waits for its service twice at most"

    theirs = _ask(other)
    refused = [task for task in held if (await asyncio.wait([task], timeout=1))[0]]
    assert services.asked.count(other) == 1, "another client's call is not kept waiting"
    said = [task.result() for task in refused]
    assert [one.status for one in said] == ["busy"] * 3
    assert {one.say for one in said} == {in_call.NOT_AVAILABLE_SAY}

    services.open.set()
    assert (await theirs).status == "ok"
    assert [(await task).status for task in held].count("ok") == 2
    assert (await _ask(slow)).status == "ok", "its places are free again"


async def test_all_clients_together_leave_two_connections(
    services: _Services, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "db_pool_size", 6)
    asked = [_ask(uuid.uuid4()) for _ in range(9)]
    await asyncio.sleep(0.6)
    assert len(services.asked) == 4
    services.open.set()
    statuses = [(await task).status for task in asked]
    assert (statuses.count("ok"), statuses.count("busy")) == (4, 5)
