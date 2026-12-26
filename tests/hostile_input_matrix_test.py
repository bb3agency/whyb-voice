"""Every JSON route of the two consoles, sent what nobody would type.

The routes, their fields and the shapes they take are read from the live OpenAPI, so a new route
is in here the day it is mounted. Each is asked once as a person would, then once per field with a
value that is wrong for it: a NUL, half an emoji, a number no column holds, a day that does not
exist, the first and the last instant there is, a list where a word belongs. Whatever the answer
is, it is one of ours: a 5xx is a page for an operator and "something went wrong" for a person who
could have been told what to change.

`_ENTERED_AT_LEAST` is what keeps the walk honest. A route that answers "not found" or "that is not
the right shape" to the plain request was never entered, and a matrix of refusals proves nothing.
"""

from __future__ import annotations

import json
import random
import re
import uuid
from collections import defaultdict
from collections.abc import Iterator
from typing import Any, Final
from urllib.parse import quote

import pytest
from apps.api.core import ratelimit, stepup
from apps.api.db.session import tenant_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import text
from tests import (
    adversarial_pass_test,
    body_reference_matrix_test,
    operator_wrong_client_matrix_test,
)
from tests.body_reference_matrix_test import _filled, _shape, _two_clients
from tests.impersonation_grant_test import _make_admin

#: Never answered or ending the session they are asked with.
_LEFT_OUT: Final = re.compile(
    r"^/v1/(auth|admin/auth|live|admin/live)\b|/events$|/stream$|/content$"
)
#: Done last: afterwards the row other routes need is gone, stopped or closed.
_ENDS: Final = re.compile(
    r"/(archive|close|closure|account-closure|discard|withdraw|disconnect|stop|cancel|revoke|"
    r"deactivate|erasure|status|engine-switch|halt|release|end)\b"
)

#: What an operator may change here. The rest is the platform's own (its halt, its prices, its
#: keys), and every other test runs on that.
_ONE_CLIENTS: Final = re.compile(r"/v1/admin/(tenants/\{tenant_id\}|organizations/\{org_id\})")
#: Two routes call two kinds of row by one name.
_ROW_OF: Final = {
    ("forwarding", "line_id"): "forwarded_line_id",
    ("calls", "view_id"): "calls_view_id",
}

_WORDS: Final = (
    "\x00",
    "a\ud83d",
    "9" * 400,
    " ",
    "2026-13-45",
    "0001-01-01T00:00:00+14:00",
    "9999-12-31T23:59:59-12:00",
    "https://[",
    "1e999",
)
_NUMBERS: Final = (2**63, -1, 10**30, 1.5)
_LISTS: Final[tuple[Any, ...]] = ([], [None], [{}])
_OTHERS: Final[tuple[Any, ...]] = (None, [], "x")
_FIELDS_PER_ROUTE: Final = 8

_ENTERED_AT_LEAST: Final = {"client": 0.88, "admin": 0.85}


def _deref(schema: dict[str, Any], named: dict[str, Any]) -> dict[str, Any]:
    while "$ref" in schema:
        schema = named[schema["$ref"].rsplit("/", 1)[1]]
    return schema


def _word(schema: dict[str, Any], name: str, own: dict[str, str]) -> str:
    form, called = schema.get("format"), name.lower()
    if form == "uuid":
        return own.get(name) or own.get(f"{name}_id") or str(uuid.uuid4())
    if form == "date-time":
        return "2026-12-28T12:00:00+05:30"
    if form == "date":
        return "2026-12-20"
    if form == "email" or "email" in called:
        return f"x{uuid.uuid4().hex[:6]}@example.com"
    if form in ("uri", "url") or "url" in called:
        return "https://example.com/x"
    if name in own:
        return own[name]
    if "phone" in called or "number" in called or "e164" in called:
        return "+919876543210"
    if re.search(r"inr|amount|price|rate", called):
        return "150.00"
    if called in ("start", "opens", "from") or called.endswith("_from"):
        return "10:00"
    if called in ("end", "closes", "to") or called.endswith("_to"):
        return "18:00"
    if called == "month":
        return "2026-12"
    if "lang" in called:
        return "te-IN"
    if "key" in called or (called == "name" and schema.get("pattern")):
        return "budget"
    most = min(schema.get("maxLength", 40), 40)
    return ("Ask what a visit costs. " * 3)[: max(schema.get("minLength", 1), most)].strip()


def _sample(schema: dict[str, Any], named: dict[str, Any], own: dict[str, str], name: str) -> Any:
    """A value of this schema, as a person might send it."""
    schema = _deref(schema, named)
    if schema.get("examples"):
        return next(iter(schema["examples"]))
    for fixed in ("example", "const", "default"):
        if schema.get(fixed) is not None:
            return schema[fixed]
    if "enum" in schema:
        return schema["enum"][0]
    for many in ("anyOf", "oneOf", "allOf"):
        if many in schema:
            kinds = [k for k in schema[many] if _deref(k, named).get("type") != "null"]
            # Money may be a number or a string by its schema, and only the string is taken.
            kinds.sort(key=lambda k: _deref(k, named).get("type") != "string")
            return _sample(kinds[0], named, own, name) if kinds else None
    kind = schema.get("type")
    if kind == "object" or "properties" in schema:
        needed = schema.get("required", [])
        return {
            key: _sample(field, named, own, key)
            for key, field in schema.get("properties", {}).items()
            if key in needed
        }
    if kind == "array":
        return [_sample(schema.get("items", {}), named, own, name.removesuffix("s"))]
    if kind in ("integer", "number"):
        return schema.get("minimum", 1)
    if kind == "boolean":
        return True
    return _word(schema, name, own) if kind == "string" else {}


def _bodies(own: dict[str, str]) -> dict[tuple[str, str], Any]:
    """The bodies the other matrices already know to be right, by method and path."""
    known: dict[tuple[str, str], Any] = {}
    for method, path, body, _headers in adversarial_pass_test._IDOR_ROUTES:
        if body:
            known[method, path] = adversarial_pass_test._fill(body, own)
    rows = (*body_reference_matrix_test._ROWS, *operator_wrong_client_matrix_test._ROWS)
    for method, path, body in rows:
        if body is not None:
            known[method, _shape(path.partition("?")[0])] = _filled(body, own, own, 1)
    return known


def _places(value: Any, at: tuple[Any, ...] = ()) -> Iterator[tuple[tuple[Any, ...], Any]]:
    if isinstance(value, dict):
        for key, item in value.items():
            yield from _places(item, (*at, key))
    elif isinstance(value, list) and value:
        yield from _places(value[0], (*at, 0))
    yield at, value


def _with(value: Any, at: tuple[Any, ...], new: Any) -> Any:
    if not at:
        return new
    value = json.loads(json.dumps(value))
    inner = value
    for key in at[:-1]:
        inner = inner[key]
    inner[at[-1]] = new
    return value


def _wrong_for(value: Any) -> tuple[Any, ...]:
    if isinstance(value, str):
        return _WORDS
    if isinstance(value, int | float) and not isinstance(value, bool):
        return _NUMBERS
    return _LISTS if isinstance(value, list) else _OTHERS


@pytest.mark.parametrize("realm", ["client", "admin"])
async def test_no_input_is_answered_with_a_page_for_an_operator(
    realm: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The confirmation of a dangerous act is a fixed string and a code, and has its own tests.
    monkeypatch.setattr(stepup.StepUp, "require", lambda *_: None)
    monkeypatch.setattr(stepup.ActionCode, "require", _confirmed)
    theirs, tenant, own, headers = await _two_clients()
    # A few ids the seed does not make: those rows are asked for and not found.
    own = defaultdict(lambda: str(uuid.uuid4()), theirs | own, tenant_id=str(tenant))
    own["job_id"], own["dlt_template_id"] = own["campaign_id"], str(uuid.uuid4())
    own["org_id"] = str(tenant)
    if realm == "admin":
        _admin_id, token = await _make_admin("superadmin")
        headers = {"Authorization": f"Bearer {token}"}
    async with tenant_session(tenant) as session:
        # What the seed leaves out because its rows are only ever read.
        await session.execute(
            text("UPDATE action_tools SET config = CAST(:c AS jsonb)"),
            {"c": json.dumps({"url": "https://api.example.invalid/x", "method": "POST"})},
        )
        await session.execute(
            text("UPDATE outbound_webhooks SET secret_ref = 'signs' WHERE kind = 'webhook'")
        )
        await session.execute(
            text(
                "INSERT INTO dlt_templates (id, tenant_id, classification, body, status) "
                "VALUES (:i, :t, 'service', 'Hi', 'approved')"
            ),
            {"i": uuid.UUID(own["dlt_template_id"]), "t": tenant},
        )
    spec = app.openapi()
    named, known = spec["components"]["schemas"], _bodies(own)
    order = ("get", "put", "patch", "post", "delete")
    routes = sorted(
        (order.index(method), bool(_ENDS.search(path)), path, method, operation)
        for path, item in spec["paths"].items()
        if path.startswith("/v1/") and not _LEFT_OUT.search(path)
        if path.startswith(("/v1/admin", "/v1/ops")) == (realm == "admin")
        for method, operation in item.items()
        if method in order
        and (realm == "client" or method == "get" or _ONE_CLIENTS.match(path))
        and "multipart/form-data" not in operation.get("requestBody", {}).get("content", {})
    )
    prefix, asked, fell, entered = ratelimit.KEY_PREFIX, 0, [], {}

    async with AsyncClient(
        transport=ASGITransport(app=app, raise_app_exceptions=False), base_url="http://api"
    ) as http:

        async def ask(method: str, url: str, body: Any) -> Response:
            nonlocal asked
            asked += 1
            monkeypatch.setattr(ratelimit, "KEY_PREFIX", f"{prefix}:{realm}{asked}")
            sent = {**headers, "Idempotency-Key": f"hostile-{uuid.uuid4().hex}"}
            content = None
            if body is not None:
                # `json.dumps` writes half an emoji as its escape, which is how it arrives.
                content, sent["Content-Type"] = json.dumps(body).encode(), "application/json"
            return await http.request(method.upper(), url, headers=sent, content=content)

        for _rank, _last, path, method, operation in routes:
            fields = operation.get("parameters", [])
            url, named_in_path = path, []
            for field in fields:
                if field["in"] == "path":
                    name = field["name"]
                    row = _ROW_OF.get((path.split("/")[2], name), name)
                    value = own.get(row) or _sample(field["schema"], named, own, name)
                    if field["schema"].get("format") != "uuid":
                        named_in_path.append((name, quote(str(value), safe="")))
                    url = url.replace(f"{{{name}}}", quote(str(value), safe=""))
            needed = [
                f"{f['name']}={quote(str(_sample(f['schema'], named, own, f['name'])), safe='')}"
                for f in fields
                if f["in"] == "query" and f.get("required")
            ]
            if needed:
                url = f"{url}?{'&'.join(needed)}"
            shape = operation.get("requestBody", {}).get("content", {}).get("application/json")
            body = known.get((method.upper(), path))
            if body is None and shape is not None:
                body = _sample(shape["schema"], named, own, "")

            first = await ask(method, url, body)
            entered[f"{method.upper()} {path}"] = first
            tried: list[tuple[str, str, Any]] = [
                (f"{name}={word[:12]!r}", url.replace(f"/{value}", f"/{_escaped(word)}", 1), body)
                for name, value in named_in_path
                for word in _WORDS
            ]
            for field in fields:
                if field["in"] == "query":
                    joined = f"{url}{'&' if '?' in url else '?'}{field['name']}="
                    tried += [
                        (f"?{field['name']}={word[:12]!r}", joined + _escaped(word), body)
                        for word in (*_WORDS, "-1", "99999999999999999999")
                    ]
            if body is not None:
                places = list(_places(body))
                random.Random(path).shuffle(places)
                for at, value in places[:_FIELDS_PER_ROUTE]:
                    tried += [
                        (f"{'.'.join(map(str, at))}={str(new)[:12]!r}", url, _with(body, at, new))
                        for new in _wrong_for(value)
                    ]
            if first.status_code == 500:
                fell.append(f"{method.upper()} {path} as asked")
            for what, where, sent_body in tried:
                got = await ask(method, where, sent_body)
                if got.status_code == 500:
                    fell.append(f"{method.upper()} {path} {what}")

    out = [
        route
        for route, answer in entered.items()
        if answer.status_code == 404 or "/validation_failed" in answer.text
    ]
    assert not fell, "\n".join(fell)
    assert 1 - len(out) / len(entered) >= _ENTERED_AT_LEAST[realm], "\n".join(out)


async def _confirmed(*_: object) -> None:
    return None


def _escaped(word: str) -> str:
    return quote(word.encode("utf-8", "surrogatepass"), safe="")
