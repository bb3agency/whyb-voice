"""After-call actions retry a transient failure, and the re-run sends nothing twice."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from apps.api.actions.execution import ExecutionResult
from apps.api.core.queue import WORKER_MAX_TRIES
from apps.api.db.session import tenant_session
from apps.workers import client_actions
from arq import Retry
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist


class _Session:
    def __init__(self, agent_id: uuid.UUID) -> None:
        self._row = (
            *(agent_id, "exec_1", "inbound", "+911140000000", "+911140000001", {}, None),
            *(False, None, False),
        )

    async def execute(self, *_a: Any, **_kw: Any) -> Any:
        return SimpleNamespace(first=lambda: self._row, scalar=lambda: False)

    async def scalar(self, *_a: Any, **_kw: Any) -> None:
        return None


def _tool(kind: str) -> Any:
    return SimpleNamespace(
        id=uuid.uuid4(), name=f"{kind}_tool", kind=kind, enabled=True, trigger="after_call"
    )


@pytest.fixture
def wired(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    agent_id = uuid.uuid4()
    message, record = _tool("whatsapp"), _tool("crm")
    state: dict[str, Any] = {"sent": [], "crm_fails": 1, "alarms": []}

    @asynccontextmanager
    async def _session(_tenant_id: uuid.UUID) -> AsyncIterator[_Session]:
        yield _Session(agent_id)

    async def _enabled(_s: Any, **_kw: Any) -> bool:
        return True

    async def _tools(_s: Any, **_kw: Any) -> list[Any]:
        return [message, record]

    async def _execute(_s: Any, *, tool: Any, **_kw: Any) -> ExecutionResult:
        state["sent"].append(tool.kind)
        if tool.kind == "crm" and state["crm_fails"]:
            state["crm_fails"] -= 1
            return ExecutionResult(
                ok=False, payload={"error": "crm_error", "status_code": 503}, status="crm_error"
            )
        return ExecutionResult(ok=True, payload={"status": "sent"}, status="delivered")

    monkeypatch.setattr(client_actions, "tenant_session", _session)
    monkeypatch.setattr(client_actions, "actions_enabled", _enabled)
    monkeypatch.setattr(client_actions, "tools_for", _tools)
    monkeypatch.setattr(client_actions, "execute_action", _execute)
    monkeypatch.setattr(
        client_actions, "alert", lambda _st, code, **_kw: state["alarms"].append(code)
    )
    return state


def _payload() -> dict[str, str]:
    return {"tenant_id": str(uuid.uuid4()), "call_id": str(uuid.uuid4())}


async def test_a_transient_failure_retries_and_the_rerun_skips_what_went_out(
    wired: dict[str, Any],
) -> None:
    payload = _payload()
    with pytest.raises(Retry):
        await client_actions.run_after_call_actions({"job_try": 1}, payload)
    assert wired["sent"] == ["whatsapp", "crm"]

    assert await client_actions.run_after_call_actions({"job_try": 2}, payload) == "delivered"
    assert wired["sent"] == ["whatsapp", "crm", "crm"], "the message is not sent twice"
    assert wired["alarms"] == []


@pytest.mark.parametrize("rule", ["calling_hours", "big_red_switch", "platform_maintenance"])
async def test_a_message_refused_at_night_or_in_a_halt_goes_when_it_may(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch, rule: str
) -> None:
    """A caller at ten at night who agreed to a WhatsApp never got it: the refusal was taken as
    the action done."""
    wired["crm_fails"] = 0
    blocked = {"rule": rule}
    queued: list[tuple[dict[str, Any], str, datetime]] = []
    execute = client_actions.execute_action

    async def _execute(session: Any, *, tool: Any, **kw: Any) -> ExecutionResult:
        if tool.kind == "whatsapp" and blocked["rule"]:
            code = f"whatsapp_blocked_{blocked['rule']}"
            return ExecutionResult(ok=False, payload={"error": code}, status="blocked")
        return await execute(session, tool=tool, **kw)

    async def _enqueue(
        _job: str, payload: dict[str, Any], *, job_id: str, _defer_until: datetime
    ) -> str:
        queued.append((payload, job_id, _defer_until))
        return job_id

    monkeypatch.setattr(client_actions, "execute_action", _execute)
    monkeypatch.setattr(client_actions, "enqueue", _enqueue)
    asked = datetime.now(UTC)
    await client_actions.run_after_call_actions({"job_try": 1}, _payload())
    [(payload, _job_id, due)] = queued
    assert asked < due <= asked + timedelta(hours=24)

    blocked["rule"] = ""
    assert await client_actions.run_after_call_actions({"job_try": 1}, payload) == "delivered"
    assert wired["sent"] == ["crm", "whatsapp"], "what was done is not done twice"
    assert (len(queued), wired["alarms"]) == (1, [])

    # A day after the call it is no longer worth sending, however often it was refused.
    blocked["rule"] = rule
    old = {**_payload(), "since": (asked - timedelta(hours=25)).isoformat()}
    assert "blocked" in await client_actions.run_after_call_actions({"job_try": 1}, old)
    assert len(queued) == 1


async def test_a_message_the_person_must_not_get_is_not_asked_again(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _refuse(_s: Any, **_kw: Any) -> ExecutionResult:
        return ExecutionResult(
            ok=False, payload={"error": "whatsapp_blocked_dnc"}, status="blocked"
        )

    async def _never(*_a: Any, **_kw: Any) -> str:
        raise AssertionError("queued again")

    monkeypatch.setattr(client_actions, "execute_action", _refuse)
    monkeypatch.setattr(client_actions, "enqueue", _never)
    assert await client_actions.run_after_call_actions({"job_try": 1}, _payload()) == (
        "blocked,blocked"
    )


async def test_a_record_waits_a_day_for_the_clients_own_system(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every caller of an hour in which the client's CRM was away was never saved there."""
    queued: list[dict[str, Any]] = []

    async def _enqueue(_job: str, payload: dict[str, Any], **when: Any) -> str:
        assert when["_defer_until"] > datetime.now(UTC)
        queued.append(payload)
        return "id"

    monkeypatch.setattr(client_actions, "enqueue", _enqueue)
    wired["crm_fails"] = 2
    last = {"job_try": WORKER_MAX_TRIES}
    payload: dict[str, Any] = _payload()
    for _ in range(2):
        await client_actions.run_after_call_actions(last, payload)
        payload = queued.pop()
        assert wired["alarms"] == [], "nobody is asked to do what is about to be done"
    assert await client_actions.run_after_call_actions(last, payload) == "delivered"
    assert wired["sent"] == ["whatsapp", "crm", "crm", "crm"], "the message went once"
    assert (queued, wired["alarms"]) == ([], [])

    wired["crm_fails"] = 1
    old = {**_payload(), "since": (datetime.now(UTC) - timedelta(hours=25)).isoformat()}
    assert await client_actions.run_after_call_actions(last, old) == "delivered,crm_error"
    assert (queued, wired["alarms"]) == ([], ["client_action_not_completed"])


async def test_a_record_that_cannot_wait_is_told_to_us(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _no_queue(*_a: Any, **_kw: Any) -> str:
        raise ConnectionError

    monkeypatch.setattr(client_actions, "enqueue", _no_queue)
    wired["crm_fails"] = 1
    await client_actions.run_after_call_actions({"job_try": WORKER_MAX_TRIES}, _payload())
    assert wired["alarms"] == ["client_action_not_completed"]


async def test_what_the_agent_noted_in_a_call_waits_too_but_not_past_an_erasure(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    queued: list[dict[str, Any]] = []
    erased = {"yes": False}

    async def _enqueue(_job: str, payload: dict[str, Any], **_when: Any) -> str:
        queued.append(payload)
        return "id"

    async def _tool_for(_s: Any, **_kw: Any) -> Any:
        return _tool("crm")

    async def _caller(_s: Any, *, engine_call_id: str) -> None:
        return None

    async def _erased(_s: Any, payload: dict[str, Any], _call: Any) -> bool:
        return payload.get("since") is not None and erased["yes"]

    monkeypatch.setattr(client_actions, "enqueue", _enqueue)
    monkeypatch.setattr(client_actions, "tool_for", _tool_for)
    monkeypatch.setattr(client_actions, "caller_of_call", _caller)
    monkeypatch.setattr(client_actions, "_erased_since", _erased)
    wired["crm_fails"] = 2
    noted: dict[str, Any] = {
        **{"tenant_id": str(uuid.uuid4()), "tool_id": str(uuid.uuid4())},
        **{"call_ref": "exec_1", "args": {"name": "Ravi"}},
    }
    last = {"job_try": WORKER_MAX_TRIES}
    assert await client_actions.run_client_action(last, noted) == "later"
    assert queued[0]["args"] == {"name": "Ravi"}
    assert await client_actions.run_client_action(last, queued[0]) == "later"
    assert await client_actions.run_client_action(last, queued[1]) == "delivered"

    erased["yes"] = True
    sent = len(wired["sent"])
    assert await client_actions.run_client_action(last, queued[1]) == "person_erased"
    assert (len(wired["sent"]), wired["alarms"]) == (sent, [])


async def test_a_call_of_an_erased_person_is_known() -> None:
    tenant_id, call_id = await _call_of_an_erased_person()
    waited = {"since": datetime.now(UTC).isoformat()}
    async with tenant_session(tenant_id) as session:
        assert await client_actions._erased_since(session, waited, call_id)
        assert not await client_actions._erased_since(session, {}, call_id), "a first run goes"
        assert not await client_actions._erased_since(session, waited, None)


async def _call_of_an_erased_person() -> tuple[uuid.UUID, uuid.UUID]:
    org = await create_org_with_receptionist(
        name="Asha Dental",
        slug=f"gone-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email="owner@example.test",
        language="te-IN",
        created_by=None,
    )
    tenant_id, call_id = uuid.UUID(str(org["id"])), uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "erased_subject_ref) SELECT :id, :tid, id, 'gone-1', 'inbound', 'completed', "
                "'ref' FROM agents LIMIT 1"
            ),
            {"id": call_id, "tid": tenant_id},
        )
    return tenant_id, call_id


@pytest.mark.parametrize(
    "status",
    ["ReadError", "WriteError", "WriteTimeout", "PoolTimeout", "RemoteProtocolError"],
)
def test_a_dropped_connection_or_full_pool_is_retried(status: str) -> None:
    """`execute_action` names a transport failure by its httpx type; a connection dropped
    mid-exchange or a pool that was full is the vendor's blip, not a refusal."""
    assert client_actions.failed_in_passing(status, {"error": "unreachable"})


def test_an_unsupported_url_is_not_retried() -> None:
    assert not client_actions.failed_in_passing("UnsupportedProtocol", {"error": "unreachable"})


async def test_a_message_the_vendor_refused_for_its_rate_is_sent_on_the_next_try(
    wired: dict[str, Any], monkeypatch: pytest.MonkeyPatch
) -> None:
    """AiSensy and Interakt answer a 429 over their rate: nothing went out, so the thank-you
    message must be tried again rather than counted as done."""
    answers = iter(["http_429", "delivered", "delivered"])

    async def _execute(_s: Any, *, tool: Any, **_kw: Any) -> ExecutionResult:
        status = next(answers)
        wired["sent"].append((tool.kind, status))
        return ExecutionResult(ok=status == "delivered", payload={}, status=status)

    monkeypatch.setattr(client_actions, "execute_action", _execute)
    payload = _payload()
    with pytest.raises(Retry):
        await client_actions.run_after_call_actions({"job_try": 1}, payload)
    await client_actions.run_after_call_actions({"job_try": 2}, payload)
    assert wired["sent"] == [
        ("whatsapp", "http_429"),
        ("crm", "delivered"),
        ("whatsapp", "delivered"),
    ]
