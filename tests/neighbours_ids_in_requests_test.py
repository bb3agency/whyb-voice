"""Every id a client's request can carry in its body or address, sent with ANOTHER client's
real one (hard rule 1).

`adversarial_pass_test` drives the ids in a route's path and a hand-written list of bodies.
Here the fields are read from the live schema, so a new one is driven the day it exists. The
body is the smallest the schema allows, so a route may refuse it for another reason; what has
to hold is what may never happen whatever the answer is: something of the neighbour in the
answer, a change to a row of theirs, or their id kept on a row of the caller's.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Iterator
from typing import Any
from uuid import UUID

import pytest
from apps.api.core import ratelimit
from apps.api.db.session import tenant_session
from apps.api.main import app
from sqlalchemy import text
from tests.adversarial_pass_test import (
    _IDOR_ROUTES,
    _JOB_PATHS,
    _client,
    _make_member,
    _make_org,
    _seed_one_of_everything,
)

pytestmark = [pytest.mark.rls]

Schema = dict[str, Any]
Path = tuple[str, ...]

#: What a field is called in a request, by the seeded row it names.
_ROW_OF = {
    "action_id": "setup_id",
    "agent_ids": "agent_id",
    "answer": "turn_id",
    "assign_to": "user_id",
    "assigned_to": "user_id",
    "attachments": "file_id",
    "callback_ids": "callback_id",
    "campaign_ids": "campaign_id",
    "contact_ids": "left_out_contact_id",
    "deletion_request_id": "request_id",
    "expected_version_id": "script_version_id",
    "inbound_line_id": "line_id",
    "inbound_line_ids": "line_id",
    "instead_of": "endpoint_id",
    "lead_ids": "lead_id",
    "proposal_id": "line_proposal_id",
    "question": "turn_id",
    "replaces": "credential_id",
    "retest_of": "run_id",
    "source_ids": "source_id",
    "to_campaign_id": "campaign_id",
    "whyb_number_id": "number_id",
}
#: Fields named only `id` or `ids`, or for a row the seed does not make: any of the
#: neighbour's rows serves, so theirs is the lead unless the route says which.
_ROW_ON = {
    "/v1/copilot/pins/order": "pin_id",
    "/v1/kb/facts/pinned-order": "fact_id",
    "/v1/calls/live": "call_id",
    "/v1/campaigns/{campaign_id}/script/copy": "line_id",
    "/v1/integrations/endpoints/sheets": "line_id",
    "/v1/lead-fields/draft/review": "line_id",
    "/v1/lead-fields/replace": "line_id",
}
#: Where the caller's own row may hold an id that names nothing of theirs. Each is a filter or
#: an unpublished draft, read back under the caller's own policy, and a Follow-up is checked
#: id by id before it can be switched on (`follow_ups/service.problems_of`).
_MAY_KEEP = {"follow_ups", "lead_saved_views"}


def _schemas() -> dict[str, Schema]:
    found: dict[str, Schema] = app.openapi()["components"]["schemas"]
    return found


def _resolve(schema: Schema) -> Schema:
    while "$ref" in schema:
        schema = _schemas()[schema["$ref"].rsplit("/", 1)[1]]
    return schema


def _id_fields(schema: Schema, at: Path = (), inside: Path = ()) -> Iterator[Path]:
    if (ref := schema.get("$ref")) is not None:
        if ref in inside:
            return
        inside = (*inside, ref)
        schema = _resolve(schema)
    for kind in ("anyOf", "oneOf", "allOf"):
        for option in schema.get(kind, []):
            yield from _id_fields(option, at, inside)
    if schema.get("type") == "array":
        yield from _id_fields(schema.get("items", {}), (*at, "[]"), inside)
    for key, value in schema.get("properties", {}).items():
        yield from _id_fields(value, (*at, key), inside)
    if schema.get("format") == "uuid":
        yield at


def _smallest(schema: Schema, own: dict[str, str], to: Path | None, theirs: str, key: str) -> Any:
    """The smallest value `schema` takes, with the neighbour's id at `to`."""
    if to == ():
        return theirs
    schema = _resolve(schema)
    for kind in ("anyOf", "oneOf", "allOf"):
        if kind in schema:
            options = [option for option in schema[kind] if option.get("type") != "null"]
            if to is not None:
                options = [o for o in options if to in set(_id_fields(o))] or options
            return _smallest(options[0], own, to, theirs, key)
    if "const" in schema:
        return schema["const"]
    if "enum" in schema:
        return schema["enum"][0]
    if "properties" in schema:
        body = {}
        for name, value in schema["properties"].items():
            onward = to[1:] if to is not None and to[0] == name else None
            if onward is not None or name in schema.get("required", []):
                body[name] = _smallest(value, own, onward, theirs, name)
        return body
    if schema.get("type") == "array":
        onward = to[1:] if to is not None else None
        count = 1 if onward is not None else schema.get("minItems", 0)
        return [_smallest(schema["items"], own, onward, theirs, key) for _ in range(count)]
    if schema.get("format") == "uuid":
        return own.get(_ROW_OF.get(key, key), str(uuid.uuid4()))
    if schema.get("type") in ("integer", "number"):
        return max(schema.get("minimum", 1), 1)
    if schema.get("type") == "boolean":
        return True
    if schema.get("type") == "string":
        if "phone" in key or key == "number":
            return "+919000012345"
        return ("abc" * 20)[: max(3, schema.get("minLength", 3))][: schema.get("maxLength", 60)]
    return {}


def _requests() -> list[tuple[str, str, str, Schema, Path]]:
    """(method, route, `body` or `query`, schema, the id field) for the client's own routes."""
    found = []
    for route, methods in app.openapi()["paths"].items():
        # The public API answers a key, not a session (`public_api_test` walks it with one).
        if route.startswith(("/v1/admin", "/v1/ops", "/api/v1", "/v1/copilot/ask")):
            continue
        for method, operation in methods.items():
            for parameter in operation.get("parameters", []):
                if parameter["in"] == "query" and any(_id_fields(parameter["schema"])):
                    found.append((method, route, "query", {}, (parameter["name"],)))
            content = operation.get("requestBody", {}).get("content", {})
            schema = content.get("application/json", {}).get("schema")
            if schema is not None:
                found += [
                    (method, route, "body", schema, at) for at in dict.fromkeys(_id_fields(schema))
                ]
    return found


class _Books:
    """Every row an account has, as one digest a table."""

    def __init__(self, tables: list[str]) -> None:
        self._digests = " UNION ALL ".join(
            f"SELECT '{t}', md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) "
            f'FROM "{t}" x WHERE tenant_id = :t'
            for t in tables
        )
        self._naming = " UNION ALL ".join(
            f"SELECT '{t}' FROM (SELECT 1 FROM \"{t}\" x WHERE tenant_id = :t "
            "AND x::text ~ :ids LIMIT 1) held"
            for t in tables
        )

    async def of(self, tenant_id: UUID) -> dict[str, str]:
        async with tenant_session(tenant_id) as session:
            rows = (await session.execute(text(self._digests), {"t": tenant_id})).all()
        return {str(table): str(digest) for table, digest in rows}

    async def naming(self, tenant_id: UUID, ids: set[str]) -> set[str]:
        async with tenant_session(tenant_id) as session:
            rows = await session.execute(text(self._naming), {"t": tenant_id, "ids": "|".join(ids)})
            return {str(table) for table in rows.scalars()}


async def _tables() -> list[str]:
    async with tenant_session(uuid.uuid4()) as session:
        rows = await session.execute(
            text(
                "SELECT c.table_name FROM information_schema.columns c "
                "JOIN information_schema.tables t USING (table_schema, table_name) "
                "WHERE c.column_name = 'tenant_id' AND table_schema = 'public' "
                "AND t.table_type = 'BASE TABLE' ORDER BY 1"
            )
        )
        return [str(name) for name in rows.scalars()]


async def _account() -> tuple[UUID, str, str, dict[str, str]]:
    org = await _make_org()
    tenant_id = UUID(str(org["id"]))
    user_id, token = await _make_member(tenant_id)
    return tenant_id, str(org["slug"]), token, await _seed_one_of_everything(tenant_id, user_id)


async def test_no_id_field_of_a_request_reaches_another_clients_rows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    them, _slug, _token, theirs = await _account()
    us, slug, token, own = await _account()
    # One person on both teams: naming our account, their place on the other opens nothing.
    async with tenant_session(them) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (gen_random_uuid(), :t, :u, 'owner', now(), now())"
            ),
            {"t": them, "u": own["user_id"]},
        )
    secret = {value for value in theirs.values() if re.fullmatch(r"[0-9a-f-]{36}", value)}
    books = _Books(await _tables())
    before = await books.of(them)
    sent_with = {(method.lower(), route): headers for method, route, _b, headers in _IDOR_ROUTES}
    prefix = ratelimit.KEY_PREFIX
    requests = _requests()
    assert len(requests) > 100, f"only {len(requests)} id fields found"
    faults: list[str] = []

    async with _client() as http:
        for index, (method, route, where, schema, at) in enumerate(requests):
            name = [part for part in at if part != "[]"][-1]
            row = _ROW_ON.get(route) if name in ("id", "ids") else _ROW_OF.get(name, name)
            theirs_id = theirs.get(row or "lead_id", theirs["lead_id"])
            path = route
            if route.startswith(_JOB_PATHS):
                path = path.replace("{kind}/{job_id}", f"line/{own['line_id']}")
            for key, value in own.items():
                path = path.replace("{" + key + "}", value)
            headers = {
                "Authorization": f"Bearer {token}",
                "X-Org-Slug": slug,
                "Idempotency-Key": f"walk-{uuid.uuid4().hex}",
                **{
                    key: value.replace("{caller_slug}", slug)
                    for key, value in sent_with.get((method, route), {}).items()
                },
            }
            monkeypatch.setattr(ratelimit, "KEY_PREFIX", f"{prefix}:w{index}")
            if where == "query":
                answer = await http.request(method, path, headers=headers, params={name: theirs_id})
            else:
                body = _smallest(schema, own, at, theirs_id, name)
                answer = await http.request(method, path, headers=headers, json=body)
            asked = f"{method} {route} {'.'.join(at)} -> {answer.status_code}"
            shown = {found for found in secret - {theirs_id} if found in answer.text}
            if shown:
                faults.append(f"{asked}: the answer shows {json.dumps(sorted(shown))}")
            if method == "get":
                continue
            after = await books.of(them)
            changed = sorted(table for table in after if after[table] != before.get(table))
            if changed:
                faults.append(f"{asked}: changed their {changed}")
                before = after
            if answer.status_code < 300:
                kept = await books.naming(us, {theirs_id}) - _MAY_KEEP
                if kept:
                    faults.append(f"{asked}: our {sorted(kept)} now name their row")
    assert not faults, "\n".join(faults)
