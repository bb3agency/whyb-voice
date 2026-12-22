"""What keeps a client's actions quick and few: connections kept between requests, one token
refresh at a time, a sheet saved with one read, a CRM record found once, and all of it made
ready as the call opens."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from typing import Any
from urllib.parse import parse_qsl

import httpx
import pytest
from apps.api.actions import execution, ready
from apps.api.actions import sheets as gsheets
from apps.api.actions.credentials import ResolvedCredential
from apps.api.actions.execution import CallFacts
from apps.api.actions.schema import CrmConfig, SheetsConfig
from apps.api.actions.service import LoadedTool
from apps.api.core.redis import close_redis
from apps.api.core.settings import get_settings
from apps.api.integrations import egress_guard
from apps.api.integrations.egress_guard import close_egress, egress_client

ZOHO_API = "https://www.zohoapis.in"


@pytest.fixture(autouse=True)
async def _clean() -> AsyncIterator[None]:
    execution.reset_access_cache()
    yield
    execution.reset_access_cache()
    await close_egress()
    await close_redis()


@pytest.fixture
def vendors(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _public(host: str, port: int) -> tuple[str, ...]:
        return ("142.250.183.10",)

    monkeypatch.setattr(egress_guard, "resolve_addresses", _public)
    for name in ("google", "zoho", "hubspot"):
        monkeypatch.setattr(get_settings(), f"{name}_oauth_client_id", "id")
        monkeypatch.setattr(get_settings(), f"{name}_oauth_client_secret", "secret")
        monkeypatch.setattr(get_settings(), f"{name}_oauth_redirect_uri", "https://app.test/cb")


# --------------------------------------------------------------------- connections ----


class _Server:
    def __init__(self) -> None:
        self.connections = 0
        self.requests: list[str] = []

    async def serve(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        self.connections += 1
        while head := await reader.readuntil(b"\r\n\r\n"):
            self.requests.append(head.decode())
            writer.write(
                b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nSet-Cookie: who=first; Path=/\r\n\r\nok"
            )
            await writer.drain()


@asynccontextmanager
async def _server() -> AsyncIterator[tuple[_Server, str]]:
    held = _Server()

    async def quiet(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            await held.serve(reader, writer)
        except (asyncio.IncompleteReadError, ConnectionError):
            pass
        finally:
            writer.close()

    server = await asyncio.start_server(quiet, "127.0.0.1", 0)
    try:
        yield held, f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}/"
    finally:
        await close_egress()
        server.close()


async def test_a_second_client_uses_the_first_ones_connection_and_none_of_its_cookies() -> None:
    async with _server() as (server, url):
        for _ in range(3):
            async with egress_client(timeout=5) as client:
                assert (await client.get(url)).text == "ok"
        assert server.connections == 1
        assert len(server.requests) == 3
        assert not any("cookie" in head.lower() for head in server.requests)


async def test_a_connection_the_other_side_closed_is_not_used_again() -> None:
    async with _server() as (server, url):
        async with egress_client(timeout=5) as client:
            await client.get(url)
        idle = egress_guard._kept().of(httpx.URL(url))._pool.connections
        assert len(idle) == 1
        await idle[0].aclose()
        async with egress_client(timeout=5) as client:
            assert (await client.get(url)).status_code == 200
        assert server.connections == 2


async def test_a_connection_is_kept_as_long_as_who_is_at_the_other_end_allows() -> None:
    def idle_s(url: str) -> float | None:
        return egress_guard._kept().of(httpx.URL(url))._pool._keepalive_expiry

    assert idle_s("https://graph.facebook.com/x") == 45.0
    assert idle_s("https://www.zohoapis.in/crm") == 20.0
    for own in ("https://crm.example/", "https://graph.facebook.com.evil.example/"):
        assert idle_s(own) == egress_guard.OTHER_KEEPALIVE_S


# -------------------------------------------------------------------------- tokens ----


def _account(kind: str = "google_calendar") -> ResolvedCredential:
    return ResolvedCredential(kind=kind, secret="refresh", non_secret={}, version=1)


async def test_calls_that_start_together_ask_for_one_token(vendors: None) -> None:
    asked = 0

    async def handler(request: httpx.Request) -> httpx.Response:
        nonlocal asked
        asked += 1
        await asyncio.sleep(0.02)
        return httpx.Response(200, json={"access_token": f"at{asked}", "expires_in": 3600})

    cid = uuid.uuid4()
    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        got = await asyncio.gather(
            *(execution._access_token(_account(), credential_id=cid, client=http) for _ in range(8))
        )
        assert asked == 1
        assert {g[0] for g in got if g} == {"at1"}
        assert len(execution._REFRESHING) == 0


async def test_a_token_about_to_lapse_is_renewed_ahead_of_need(vendors: None) -> None:
    cid = uuid.uuid4()
    execution._ACCESS[(str(cid), 1)] = ("old", time.monotonic() + 60, {})

    async def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"access_token": "new", "expires_in": 3600})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
        now = await execution._access_token(_account(), credential_id=cid, client=http)
        early = await execution.access_for_call(
            _account(), credential_id=cid, client=http, min_left_s=600
        )
    assert now is not None and now[0] == "old"
    assert early is not None and early[0] == "new"


def _renewals(asked: list[str]) -> httpx.AsyncClient:
    """HubSpot's token endpoint, giving another refresh token with every access token."""

    async def handler(request: httpx.Request) -> httpx.Response:
        asked.append(dict(parse_qsl(request.content.decode()))["refresh_token"])
        n = len(asked)
        return httpx.Response(
            200, json={"access_token": f"at{n}", "expires_in": 1800, "refresh_token": f"r{n}"}
        )

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


async def test_a_replaced_refresh_token_outlives_a_save_that_failed(
    vendors: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    tool = _tool("crm", "hubspot", {})
    assert tool.credential_id is not None
    cred = _account("hubspot")
    saved: list[str] = []
    down = True

    @asynccontextmanager
    async def _session(_: Any) -> AsyncIterator[object]:
        if down:
            raise TimeoutError
        yield object()

    async def _rotate(session: Any, *, secret: str, **_: Any) -> None:
        saved.append(secret)

    monkeypatch.setattr(ready, "tenant_session", _session)
    monkeypatch.setattr(execution, "rotate_credential", _rotate)
    asked: list[str] = []
    async with _renewals(asked) as http:
        with pytest.raises(TimeoutError):
            await ready._renew(uuid.uuid4(), tool, cred, http)
        # The vendor may have ended the first token already: the next renewal uses its successor.
        await execution._access_token(
            cred, credential_id=tool.credential_id, client=http, force=True
        )
        assert asked == ["refresh", "r1"]
        down = False
        await ready._renew(uuid.uuid4(), tool, cred, http)
    assert saved == ["r2"]


async def test_a_saved_replacement_keeps_the_access_token_for_that_account_only(
    vendors: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _rotate(session: Any, **_: Any) -> None:
        return None

    monkeypatch.setattr(execution, "rotate_credential", _rotate)
    tool = _tool("crm", "hubspot", {})
    cid = tool.credential_id
    assert cid is not None
    asked: list[str] = []

    def row(secret: str, version: int) -> ResolvedCredential:
        return ResolvedCredential(kind="hubspot", secret=secret, non_secret={}, version=version)

    async with _renewals(asked) as http:
        link = await execution._access_token(row("refresh", 1), credential_id=cid, client=http)
        await execution.keep_replaced_refresh(
            object(),  # type: ignore[arg-type]
            tool=tool,
            cred=row("refresh", 1),
        )
        running = await execution._access_token(row("refresh", 1), credential_id=cid, client=http)
        after = await execution._access_token(row("r1", 2), credential_id=cid, client=http)
        assert link and running and after
        assert {link[0], running[0], after[0]} == {"at1"}
        # The save was rolled back, and the owner connected another account in its place.
        other = await execution._access_token(row("other", 2), credential_id=cid, client=http)
    assert other is not None and other[0] == "at2"
    assert asked == ["refresh", "other"]


# -------------------------------------------------------------------------- sheets ----


class _Sheet:
    def __init__(self) -> None:
        self.rows: list[list[str]] = [["Name"]]
        self.reads = 0

    def _range(self, a1: str) -> dict[str, Any]:
        part = a1.split("!")[1]
        if part == "1:1":
            return {"values": [self.rows[0]]} if self.rows[0] else {}
        at = ord(part[0]) - ord("A")
        return {"values": [[row[at]] if at < len(row) else [] for row in self.rows]}

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if request.method == "GET":
            self.reads += 1
            if path.endswith(":batchGet"):
                asked = request.url.params.get_list("ranges")
                return httpx.Response(200, json={"valueRanges": [self._range(a) for a in asked]})
            return httpx.Response(200, json=self._range(path.rsplit("/", 1)[1]))
        body = json.loads(request.content)
        if path.endswith(":append"):
            self.rows.append(body["values"][0])
            return httpx.Response(200, json={})
        for item in body["data"]:
            cell = item["range"].split("!")[1]
            row, at = self.rows[int(cell[1:]) - 1], ord(cell[0]) - ord("A")
            row.extend([""] * (at + 1 - len(row)))
            row[at] = item["values"][0][0]
        return httpx.Response(200, json={})


async def _save(sheet: _Sheet, ref: str, name: str) -> str:
    config = SheetsConfig(
        operation="record",
        spreadsheet_id="s" * 30,
        worksheet="Leads",
        columns=[{"header": "Name", "param": "name"}],  # type: ignore[list-item]
    )
    async with httpx.AsyncClient(transport=httpx.MockTransport(sheet)) as http:
        result = await execution._sheet_record(
            config,
            values={"name": name},
            token="at",
            client=http,
            call=CallFacts(call_ref=ref, caller_e164=None),
        )
    return result.status


async def test_after_the_first_save_a_sheet_is_read_once(vendors: None) -> None:
    sheet = _Sheet()
    assert await _save(sheet, "c1", "Asha") == "row_added"
    sheet.reads = 0
    assert await _save(sheet, "c2", "Ravi") == "row_added"
    assert sheet.reads == 1
    assert await _save(sheet, "c1", "Asha K") == "row_updated"
    assert sheet.rows == [
        ["Name", gsheets.CALL_COLUMN_HEADER],
        ["Asha K", "c1"],
        ["Ravi", "c2"],
    ]


async def test_a_moved_column_is_found_again_and_nothing_is_written_to_the_wrong_one(
    vendors: None,
) -> None:
    sheet = _Sheet()
    await _save(sheet, "c1", "Asha")
    sheet.rows = [[row[1], "note", row[0]] for row in sheet.rows]
    assert await _save(sheet, "c1", "Asha K") == "row_updated"
    assert sheet.rows[1] == ["c1", "note", "Asha K"]
    assert gsheets.call_column("s" * 30, "Leads") == 0


async def test_a_sheet_with_our_old_column_beside_the_new_is_still_keyed_by_the_old(
    vendors: None,
) -> None:
    sheet = _Sheet()
    await _save(sheet, "c1", "Asha")
    sheet.rows = [
        ["Name", gsheets.CALL_COLUMN_HEADER, gsheets.LEGACY_CALL_COLUMN_HEADER],
        ["Asha", "", "c1"],
    ]
    assert await _save(sheet, "c1", "Asha K") == "row_updated"
    assert sheet.rows[1] == ["Asha K", "", "c1"]


# ----------------------------------------------------------------------------- crm ----


class _Zoho:
    """A Zoho whose search has not caught up with what was just written."""

    def __init__(self) -> None:
        self.made: list[str] = []
        self.gone: set[str] = set()
        self.notes: list[str] = []
        self.bad_value = "not-allowed"
        self.searches = 0

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            self.searches += 1
            return httpx.Response(204)
        sent = json.loads(request.content)["data"][0]
        refused = httpx.Response(400, json={"data": [{"code": "INVALID_DATA"}]})
        if sent.get("First_Name") == self.bad_value:
            return refused
        if request.url.path.endswith("/Notes"):
            on = sent["Parent_Id"]["id"]
            if on in self.gone:
                return refused
            self.notes.append(on)
            return httpx.Response(200, json={"data": [{"code": "SUCCESS", "details": {"id": "n"}}]})
        if request.method == "PUT" and request.url.path.rsplit("/", 1)[1] in self.gone:
            return refused
        if request.method == "POST":
            self.made.append(f"z{len(self.made) + 1}")
        found = self.made[-1] if request.method == "POST" else request.url.path.rsplit("/", 1)[1]
        return httpx.Response(200, json={"data": [{"code": "SUCCESS", "details": {"id": found}}]})


def _tool(kind: str, provider: str | None, config: dict[str, Any], **kw: Any) -> LoadedTool:
    return LoadedTool(
        id=uuid.uuid4(),
        tenant_id=uuid.uuid4(),
        agent_id=uuid.uuid4(),
        kind=kind,
        provider=provider,
        name="act",
        description="Act.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=kw.get("credential_id", uuid.uuid4()),
        config=config,
        params=kw.get("params", []),
    )


async def test_a_caller_just_saved_is_not_saved_as_a_second_person(
    vendors: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _resolve(session: Any, **_: Any) -> ResolvedCredential:
        return ResolvedCredential(
            kind="zoho_crm", secret="r", non_secret={"api_domain": ZOHO_API}, version=1
        )

    monkeypatch.setattr(execution, "resolve_credential", _resolve)
    tool = _tool(
        "crm",
        "zoho",
        CrmConfig(
            module="Leads",
            fields=[{"crm_field": "First_Name", "param": "name"}],  # type: ignore[list-item]
        ).model_dump(),
        params=[{"name": "name", "source": "ai", "description": "Name"}],
    )
    execution._ACCESS[(str(tool.credential_id), 1)] = (
        "at",
        time.monotonic() + 3000,
        {"api_domain": ZOHO_API},
    )
    zoho = _Zoho()

    async def save(phone: str = "+919876500011", name: str | None = "Asha") -> str:
        async with httpx.AsyncClient(transport=httpx.MockTransport(zoho)) as http:
            result = await execution.execute_action(
                object(),  # type: ignore[arg-type]
                tool=tool,
                received={"name": name} if name else {},
                source="background",
                client=http,
                audit=False,
                call=CallFacts(call_ref="c1", caller_e164=phone),
            )
        return f"{result.status}:{result.payload.get('record')}"

    assert await save() == "crm_saved:created"
    assert await save() == "crm_saved:updated"
    assert (zoho.made, zoho.searches) == (["z1"], 1)
    # Another caller is another record.
    assert await save("+919876500012") == "crm_saved:created"
    # One the client deleted is looked for again, and made again.
    zoho.gone.add("z1")
    assert await save() == "crm_saved:created"
    assert zoho.made == ["z1", "z2", "z3"]
    # A value Zoho will not take says nothing about the record: it is still the one remembered.
    assert (await save(name=zoho.bad_value)).startswith("crm_error")
    assert await save() == "crm_saved:updated"
    assert zoho.made == ["z1", "z2", "z3"]

    # A call with nothing to save but its note, on a record the client has since deleted.
    async def _note(*_: Any) -> tuple[str, datetime]:
        return "Incoming call", datetime.now(UTC)

    monkeypatch.setattr(execution, "_call_note", _note)
    assert await save(name=None) == "crm_saved:updated"
    zoho.gone.add("z3")
    assert await save(name=None) == "crm_saved:created"
    assert (zoho.made[-1], zoho.notes) == ("z4", ["z3", "z4"])


def test_a_remembered_record_belongs_to_one_account() -> None:
    cid = uuid.uuid4()

    def key(kind: str, version: int, **non_secret: Any) -> str:
        cred = ResolvedCredential(kind=kind, secret="r", non_secret=non_secret, version=version)
        link = execution._CrmLink(
            cred,
            credential_id=cid,
            client=object(),  # type: ignore[arg-type]
            token="at",
            extras={},
            keep=object(),  # type: ignore[arg-type]
        )
        return execution._crm_record_key(link, "contacts", "+919876500011")

    assert key("hubspot", 1, hub_id="7") == key("hubspot", 2, hub_id="7")
    assert key("hubspot", 1, hub_id="7") != key("hubspot", 2, hub_id="8")
    assert key("zoho_crm", 1) != key("zoho_crm", 2)


# --------------------------------------------------------------------------- ready ----


async def test_a_call_opening_renews_the_token_and_opens_the_connection_without_a_credential(
    vendors: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    calendar = _tool("calendar", "google", {})
    link = _tool("payment_link", "razorpay", {"message": {"provider": "interakt"}})
    own = _tool("custom_api", None, {"url": "https://crm.example/x"}, credential_id=None)
    sent: list[httpx.Request] = []

    async def handler(request: httpx.Request) -> httpx.Response:
        sent.append(request)
        if request.url.host == "api.razorpay.com":
            raise httpx.ConnectError("down")
        return httpx.Response(200, json={"access_token": "at", "expires_in": 3600})

    @asynccontextmanager
    async def _session(_: Any) -> AsyncIterator[object]:
        yield object()

    async def _tools(session: Any, *, agent_id: Any, job: Any) -> list[LoadedTool]:
        return [calendar, link, own]

    async def _resolve(session: Any, *, tenant_id: Any, credential_id: Any) -> ResolvedCredential:
        kind = "google_calendar" if credential_id == calendar.credential_id else "razorpay"
        return _account(kind)

    monkeypatch.setattr(ready, "tenant_session", _session)
    monkeypatch.setattr(ready, "in_call_tools", _tools)
    monkeypatch.setattr(ready, "resolve_credential", _resolve)
    monkeypatch.setattr(
        ready,
        "egress_client",
        lambda **_: httpx.AsyncClient(transport=httpx.MockTransport(handler)),
    )
    await ready.make_ready(uuid.uuid4(), uuid.uuid4(), None)

    opened = {r.url.host: r for r in sent if r.method == "HEAD"}
    assert set(opened) == {"www.googleapis.com", "api.razorpay.com", "api.interakt.ai"}
    assert not any("authorization" in r.headers for r in opened.values())
    assert [r.url.host for r in sent if r.method == "POST"] == ["oauth2.googleapis.com"]
    assert execution._ACCESS[(str(calendar.credential_id), 1)][0] == "at"


async def test_getting_ready_never_breaks_the_call(monkeypatch: pytest.MonkeyPatch) -> None:
    def _down(_: Any) -> Any:
        raise RuntimeError("no database")

    monkeypatch.setattr(ready, "tenant_session", _down)
    await ready.make_ready(uuid.uuid4(), uuid.uuid4(), None)
    ready.make_ready_soon(uuid.uuid4(), uuid.uuid4(), None)
    await asyncio.gather(*ready._READYING)
