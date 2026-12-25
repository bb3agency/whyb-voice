"""A save is committed before its answer is sent.

FastAPI closes a `yield` dependency after the response unless the route asks for
`scope="function"`. A session closed that late commits after the person was told "saved": a
commit that fails is never heard of, and whoever reads again on the answer can read the old
value.
"""

from __future__ import annotations

import inspect
import json
from collections.abc import Iterator
from typing import Any

from apps.api.core.rbac import iter_api_routes
from apps.api.db.session import tenant_session
from apps.api.main import app
from fastapi.dependencies.models import Dependant
from sqlalchemy import text
from tests.lead_fields_test import _tenant
from tests.lead_stage_names_test import _app


async def test_the_new_value_is_there_when_the_answer_starts() -> None:
    tenant, token = await _tenant("real_estate")
    body = json.dumps({"labels": {"hot": "App installed"}}).encode()
    seen: list[tuple[int, Any]] = []

    async def receive() -> dict[str, Any]:
        return {"type": "http.request", "body": body, "more_body": False}

    async def send(message: Any) -> None:
        if message["type"] != "http.response.start":
            return
        async with tenant_session(tenant) as other:
            stored = await other.scalar(text("SELECT lead_stage_labels FROM organizations"))
        seen.append((message["status"], stored))

    await _app()(
        {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "method": "PUT",
            "scheme": "http",
            "path": "/v1/lead-stages",
            "raw_path": b"/v1/lead-stages",
            "root_path": "",
            "query_string": b"",
            "headers": [
                (b"host", b"api"),
                (b"authorization", f"Bearer {token}".encode()),
                (b"content-type", b"application/json"),
            ],
            "client": ("127.0.0.1", 1),
            "server": ("api", 80),
        },
        receive,
        send,
    )

    assert seen == [(200, {"hot": "App installed"})]


def _under(dependant: Dependant) -> Iterator[Dependant]:
    for child in dependant.dependencies:
        yield child
        yield from _under(child)


def test_every_route_closes_what_it_opened_before_it_answers() -> None:
    opened: set[str] = set()
    late: set[str] = set()
    for route in iter_api_routes(app):
        for used in _under(route.dependant):
            if used.call is None or not inspect.isasyncgenfunction(used.call):
                continue
            opened.add(used.call.__name__)
            if used.scope != "function":
                late.add(f"{route.path}: {used.call.__name__}")
    assert {"db", "admin_db", "global_db", "key_db"} <= opened
    assert late == set()
