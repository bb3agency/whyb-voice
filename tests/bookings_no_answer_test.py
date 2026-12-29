"""A service that cannot be reached at all is an answer to every sender, never a crash; and a
list being read keeps no database connection."""

from __future__ import annotations

import uuid
from types import SimpleNamespace
from typing import Any

import httpx
import pytest
from apps.api.actions import execution
from apps.api.appointments import calendar_sync, routes
from apps.api.core.settings import get_settings
from apps.api.crm import swipe
from apps.api.db.session import get_engine
from apps.api.team_alerts import whatsapp as team_whatsapp
from apps.api.whatsapp import caller_messages
from apps.workers import read_apart
from apps.workers.appointments import pull_calendar, push_appointment
from arq import Retry
from tests.appointments_calendar_test import _channel
from tests.appointments_routes_test import BASE, _keeps
from tests.appointments_support import Calendar, book, clinic, google, soon
from tests.lead_columns_test import _client

__all__ = ["google"]

UNREACHED = [
    httpx.ConnectError("refused"),
    httpx.ConnectTimeout("slow"),
    httpx.ReadError("dropped"),
    httpx.RemoteProtocolError("closed"),
    TimeoutError(),
]


def _down(monkeypatch: pytest.MonkeyPatch, error: Exception) -> None:
    async def send(*_: Any, **__: Any) -> httpx.Response:
        raise error

    monkeypatch.setattr(execution, "_send", send)


@pytest.mark.parametrize("error", UNREACHED, ids=lambda e: type(e).__name__)
@pytest.mark.parametrize("token_held", [True, False])
async def test_google_dropping_the_line_is_tried_again(
    google: Calendar, monkeypatch: pytest.MonkeyPatch, error: Exception, token_held: bool
) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    channel = await _channel(tenant_id)
    if not token_held:
        monkeypatch.setattr(execution, "_ACCESS", {})
        for name in ("client_id", "client_secret", "redirect_uri"):
            monkeypatch.setattr(get_settings(), f"google_oauth_{name}", "https://app.test/x")
    monkeypatch.setattr(calendar_sync, "_address", lambda: "https://api.example.in/hook")
    _down(monkeypatch, error)
    ids = {"tenant_id": str(tenant_id)}
    with pytest.raises(Retry):
        await push_appointment({"job_try": 1}, {**ids, "appointment_id": str(row.id)})
    with pytest.raises(Retry):
        await pull_calendar({"job_try": 1}, {**ids, "channel_row_id": str(channel)})
    with pytest.raises(calendar_sync.CalendarUnavailableError):
        await calendar_sync.keep_channel(tenant_id, channel)


@pytest.mark.parametrize("error", UNREACHED, ids=lambda e: type(e).__name__)
async def test_whatsapp_dropping_the_line_is_an_answer(
    monkeypatch: pytest.MonkeyPatch, error: Exception
) -> None:
    _down(monkeypatch, error)
    request: Any = SimpleNamespace()
    assert await swipe._send(request) is None
    route = caller_messages.Route("interakt", uuid.uuid4(), "t", "en")
    not_sent = isinstance(error, httpx.ConnectError | httpx.ConnectTimeout)
    answer = await caller_messages.put(route, request)
    assert answer.outcome == ("retry" if not_sent else "unanswered")

    async def key(*_: Any, **__: Any) -> Any:
        return SimpleNamespace(kind="aisensy", secret="k", non_secret={})

    monkeypatch.setattr(team_whatsapp, "resolve_credential", key)
    sent = await team_whatsapp.send(
        None,  # type: ignore[arg-type]
        tenant_id=uuid.uuid4(),
        credential_id=uuid.uuid4(),
        number_e164="+919876543210",
        template="t",
        language="en",
        number_id=None,
        body_values=["a"],
    )
    assert sent is False


async def test_a_list_too_large_is_told_what_to_do_with_a_list() -> None:
    t = await _keeps()
    heavy = b"Name,Phone,Time\n" + b" " * routes.LIST_MAX_BYTES
    async with _client() as http:
        refused = await http.post(
            f"{BASE}/list/read", files={"file": ("a.csv", heavy, "text/csv")}, headers=t.headers
        )
    assert refused.status_code == 413, refused.text
    told = refused.json()
    assert "voice" not in told["remediation"] and "4 MB" in told["detail"]
    assert "list" in told["remediation"]


async def test_a_list_being_read_holds_no_database_connection(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: people waiting on slow files take every connection the API has."""
    t = await _keeps()
    held: list[int] = []
    real = read_apart.read_apart

    async def reading(*args: Any, **kwargs: Any) -> Any:
        held.append(int(get_engine().pool.checkedout()))  # type: ignore[attr-defined]
        return await real(*args, **kwargs)

    monkeypatch.setattr(read_apart, "read_apart", reading)
    file = f"Name,Phone,Date,Time\nRavi,9876543210,{soon():%d/%m/%Y},4:30 pm\n".encode()
    async with _client() as http:
        read = await http.post(
            f"{BASE}/list/read", files={"file": ("a.csv", file, "text/csv")}, headers=t.headers
        )
    assert read.status_code == 200, read.text
    assert len(read.json()["rows"]) == 1
    assert held == [0]
