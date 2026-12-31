"""Nobody's file is taken in before we know who sends it, and one account sends a few at a time."""

from __future__ import annotations

import re
import uuid

import pytest
from apps.api.core import upload_route
from apps.api.core.middleware import ROUTE_BODY_LIMITS, ROUTE_BODY_PATTERN_LIMITS
from apps.api.core.rbac import iter_api_routes
from apps.api.core.upload_route import UploadRoute, takes_a_form
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from starlette.types import Message
from tests.api_security_test import _make_tenant

pytestmark = [pytest.mark.rls]

_FORMS = [
    (method, re.sub(r"\{[^}]+\}", lambda _: str(uuid.uuid4()), route.path))
    for route in iter_api_routes(app)
    if takes_a_form(route)
    for method in sorted(route.methods)
]


#: Every client and operator route that may be sent more than the usual 2 MiB.
_LARGE = [
    *(key for key in ROUTE_BODY_LIMITS if key[1].startswith("/v1/")),
    *(
        (method, pattern.pattern.replace("[^/]+", str(uuid.uuid4())))
        for method, pattern, _ in ROUTE_BODY_PATTERN_LIMITS
        if pattern.pattern.startswith("/v1/")
    ),
]


def test_the_walk_finds_the_uploads() -> None:
    assert len(_FORMS) >= 12
    assert ("POST", "/v1/kb/uploads") in _FORMS


@pytest.mark.parametrize(("method", "path"), _FORMS, ids=lambda value: str(value)[:40])
async def test_a_strangers_file_is_refused_without_being_read(method: str, path: str) -> None:
    assert await _a_strangers(method, path, b"multipart/form-data; boundary=x") == (401, 0)


@pytest.mark.parametrize("named", [b"application/json", None], ids=["json", "unnamed"])
@pytest.mark.parametrize(("method", "path"), _LARGE, ids=lambda value: str(value)[:40])
async def test_nor_is_one_that_says_it_is_something_else(
    method: str, path: str, named: bytes | None
) -> None:
    """JSON is read before the route, to refuse what the database cannot store."""
    assert await _a_strangers(method, path, named) == (401, 0)


async def _a_strangers(method: str, path: str, content_type: bytes | None) -> tuple[int, int]:
    """The answer to somebody not signed in, and how often the body was asked for."""
    asked = 0
    told: list[Message] = []

    async def receive() -> Message:
        nonlocal asked
        asked += 1
        return {"type": "http.request", "body": b"x" * 65_536, "more_body": asked < 20}

    async def send(message: Message) -> None:
        told.append(message)

    await app(
        {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": method,
            "scheme": "http",
            "path": path,
            "raw_path": path.encode(),
            "query_string": b"",
            "root_path": "",
            "headers": [
                (b"host", b"api"),
                *([(b"content-type", content_type)] if content_type else []),
            ],
            "client": (f"2001:db8:{uuid.uuid4().hex[:4]}::1", 1),
            "server": ("api", 80),
        },
        receive,
        send,
    )
    return told[0]["status"], asked


def test_every_route_with_a_form_asks_first() -> None:
    plain = [r.path for r in iter_api_routes(app) if takes_a_form(r) and type(r) is not UploadRoute]
    assert plain == [], "make its router with route_class=UploadRoute"


async def _sheet(slug: str, token: str) -> tuple[int, str]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        answered = await http.post(
            "/v1/campaigns/contacts/from-excel",
            files={"file": ("people.xlsx", b"no workbook")},
            headers={"Authorization": f"Bearer {token}", "X-Org-Slug": slug},
        )
    return answered.status_code, answered.json()["type"].rsplit("/", 1)[-1]


async def test_one_account_sends_a_few_files_at_a_time(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(upload_route, "WAIT_S", 0.0)
    busy_id, busy, busy_token = await _make_tenant("owner")
    _, other, other_token = await _make_tenant("owner")
    upload_route._sending[busy_id] = upload_route.AT_ONCE
    try:
        assert await _sheet(busy, busy_token) == (429, "uploads_in_progress")
        assert (await _sheet(other, other_token))[0] == 422
    finally:
        del upload_route._sending[busy_id]
    assert (await _sheet(busy, busy_token))[0] == 422
    assert not upload_route._sending, "a turn is given back whatever the route answers"
