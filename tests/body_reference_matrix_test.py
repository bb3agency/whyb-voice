"""An id in the BODY or the QUERY of a client's own request that belongs to another client.

`tests/adversarial_pass_test.py` drives every id in a client PATH, and that test asks the live
route table whether it missed one. The ids a request carries in its body or its query had no
such question, and a foreign key accepts them: PostgreSQL checks it without row security. So
three claims are made here, over every such field of the client console's API:

* a neighbour's id is answered exactly as an id nobody has, so the answer never says that it
  exists somewhere else;
* nothing of the neighbour's id is kept in the caller's rows;
* a new route with an id in its body or query cannot be added without a row here.
"""

from __future__ import annotations

import json
import os
import re
import uuid
from collections.abc import Iterator
from typing import Any, Final

import pytest
from apps.api.core import ratelimit
from apps.api.db.session import tenant_session
from apps.api.main import app
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine
from tests.adversarial_pass_test import _client, _make_member, _make_org, _seed_one_of_everything

pytestmark = [pytest.mark.rls]

_SHEET: Final = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg"
_DIGEST: Final = "0" * 32
_API_TOOL: Final = {
    "kind": "custom_api",
    "name": "body_ref_tool",
    "description": "Body reference",
    "credential_id": "{their:credential_id}",
    "config": {"url": "https://example.com/x", "method": "POST"},
}
_BULK: Final = {"scope": "filter", "action": "status", "status": "hot", "expected_count": 0}
_WAIT: Final = {"id": "w1", "kind": "wait", "minutes": 5}
_LINE: Final = {
    "line_kind": "mobile",
    "carrier": "airtel",
    "mode": "conditional",
    "ring_seconds": 20,
    "whyb_number_id": "{their:number_id}",
}


def _lens(prefix: dict[str, Any], **more: Any) -> Iterator[dict[str, Any]]:
    """One body per lens filter that names a row."""
    for field, key in (
        ("agent_id", "agent_id"),
        ("assigned_to", "user_id"),
        ("campaign_id", "campaign_id"),
        ("inbound_line_id", "line_id"),
    ):
        named = {field: f"{{their:{key}}}"}
        yield {**prefix, "lens": named, **more} if prefix or more else named


def _follow_up(trigger: dict[str, Any], step: dict[str, Any]) -> Iterator[tuple[str, str, Any]]:
    body = {"trigger": trigger, "steps": [step]}
    yield "POST", "/v1/follow-ups", {"name": "Body ref {n}", **body}
    yield "PUT", "/v1/follow-ups/{own:follow_up_id}/draft", {**body, "settings": {}}


#: (method, path and query, body). `{their:x}` is the neighbour's row, `{own:x}` the caller's,
#: `{n}` a number that no two requests share.
_ROWS: Final[tuple[tuple[str, str, Any], ...]] = (
    (
        "POST",
        "/v1/trial/calls",
        {"agent_id": "{their:agent_id}", "number": "+919000012345", "number_is_mine": True},
    ),
    ("POST", "/v1/agents/{own:agent_id}/script/tests", {"retest_of": "{their:run_id}"}),
    (
        "POST",
        "/v1/improve/fixes/said_again/put-back",
        {
            "place": "campaign",
            "place_id": "{their:campaign_id}",
            "expects": "{their:script_version_id}",
        },
    ),
    (
        "PUT",
        "/v1/agents/{own:agent_id}/handoff",
        {"enabled": True, "members": [{"contact_id": "{their:contact_id}"}]},
    ),
    (
        "PATCH",
        "/v1/business-profile",
        {
            "contacts": [
                {"id": "{their:contact_id}", "label": "Front desk", "phone_e164": "+919000012345"}
            ]
        },
    ),
    # The caller's own draft, with a step of each kind the edits below change.
    (
        "PUT",
        "/v1/follow-ups/{own:follow_up_id}/draft",
        {
            "trigger": {"kind": "manual"},
            "steps": [
                {"id": "s1", "kind": "call"},
                {"id": "s2", "kind": "whatsapp", "template_id": "{own:template_id}"},
            ],
            "settings": {},
        },
    ),
    *(
        ("PATCH", "/v1/follow-ups/{own:follow_up_id}", {"step_edits": [edit]})
        for edit in (
            {"step_id": "s1", "agent_id": "{their:agent_id}"},
            {"step_id": "s2", "template_id": "{their:template_id}"},
        )
    ),
    *(
        ("POST", f"/v1/leads/bulk?{field}={{their:{key}}}", _BULK)
        for field, key in (("agent_id", "agent_id"), ("assigned_to", "user_id"))
    ),
    ("POST", "/v1/first-run/documents", {"upload_id": "{their:upload_id}"}),
    ("PUT", "/v1/appointments/settings", {"agent_id": "{their:agent_id}"}),
    (
        "PUT",
        "/v1/appointments/settings",
        {"calendar": {"credential_id": "{their:credential_id}", "calendar_id": "primary"}},
    ),
    (
        "POST",
        "/v1/team-alerts/contacts",
        {
            "channel": "whatsapp",
            "address": "+919000012345",
            "whatsapp": {
                "account_id": "{their:account_id}",
                "template": "t",
                "language": "en",
                "body_values": ["name", "phone", "why"],
            },
        },
    ),
    *(
        row
        for trigger in (
            {"kind": "new_lead", "source_ids": ["{their:webhook_id}"]},
            {"kind": "manual", "only_if": {"source_ids": ["{their:webhook_id}"]}},
            {"kind": "call_ended", "agent_ids": ["{their:agent_id}"]},
            {"kind": "call_ended", "campaign_ids": ["{their:campaign_id}"]},
            {"kind": "call_ended", "inbound_line_ids": ["{their:line_id}"]},
        )
        for row in _follow_up(trigger, _WAIT)
    ),
    *(
        row
        for step in (
            {"id": "s1", "kind": "call", "agent_id": "{their:agent_id}"},
            {"id": "s1", "kind": "whatsapp", "template_id": "{their:template_id}"},
            {"id": "s1", "kind": "assign", "user_id": "{their:user_id}"},
            {"id": "s1", "kind": "action", "action_id": "{their:tool_id}"},
        )
        for row in _follow_up({"kind": "manual"}, step)
    ),
    ("POST", "/v1/follow-ups/{own:follow_up_id}/start", {"lead_ids": ["{their:lead_id}"]}),
    ("GET", "/v1/follow-ups/people?follow_up_id={their:follow_up_id}", None),
    ("GET", "/v1/follow-ups/{own:follow_up_id}/try?lead_id={their:lead_id}", None),
    (
        "PUT",
        "/v1/follow-ups/situations/deciding",
        {"messages": [{"after_days": 3, "template_id": "{their:template_id}"}]},
    ),
    *(("POST", "/v1/follow-ups/{own:follow_up_id}/start", b) for b in _lens({"expected_count": 0})),
    ("POST", "/v1/agents/{own:agent_id}/first-words", {"line_id": "{their:line_id}"}),
    ("POST", "/v1/agents/{own:agent_id}/first-words", {"campaign_id": "{their:campaign_id}"}),
    ("GET", "/v1/agents/{own:agent_id}/first-words?line_id={their:line_id}", None),
    ("GET", "/v1/agents/{own:agent_id}/first-words?campaign_id={their:campaign_id}", None),
    ("GET", "/v1/trial/rings-from?agent_id={their:agent_id}", None),
    ("GET", "/v1/trial/rings-from?agent_id={own:agent_id}&line_id={their:line_id}", None),
    ("GET", "/v1/trial/rings-from?agent_id={own:agent_id}&campaign_id={their:campaign_id}", None),
    ("GET", "/v1/agents/engine-catalogue?agent_id={their:agent_id}", None),
    (
        "POST",
        "/v1/lead-fields/draft/review",
        {"keep": [], "jobs": [{"kind": "campaign", "id": "{their:campaign_id}", "digest": "x"}]},
    ),
    (
        "POST",
        "/v1/lead-fields/replace",
        {"jobs": [{"kind": "campaign", "id": "{their:campaign_id}", "digest": "x"}]},
    ),
    (
        "POST",
        "/v1/campaigns",
        {"agent_id": "{their:agent_id}", "name": "Body ref {n}", "classification": "service"},
    ),
    (
        "POST",
        "/v1/campaigns",
        {
            "agent_id": "{own:agent_id}",
            "name": "Body ref {n}",
            "classification": "service",
            "number_id": "{their:number_id}",
        },
    ),
    (
        "POST",
        "/v1/campaigns",
        {
            "agent_id": "{own:agent_id}",
            "name": "Body ref {n}",
            "classification": "service",
            "dlt_template_id": "{their:dlt_template_id}",
        },
    ),
    ("PATCH", "/v1/campaigns/{own:campaign_id}", {"agent_id": "{their:agent_id}"}),
    ("PATCH", "/v1/campaigns/{own:campaign_id}", {"number_id": "{their:number_id}"}),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/contacts/from-leads",
        {"lead_ids": ["{their:lead_id}"]},
    ),
    *(
        ("POST", "/v1/campaigns/{own:campaign_id}/contacts/from-leads", b)
        for b in _lens({"expected_count": 0})
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/contacts/include",
        {"contact_ids": ["{their:left_out_contact_id}"], "included": False},
    ),
    ("GET", "/v1/campaigns/{own:campaign_id}/contacts?list_id={their:list_id}", None),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/contacts/remove",
        {"contact_ids": ["{their:contact_id}"]},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/contacts/move",
        {"contact_ids": ["{their:contact_id}"], "to_campaign_id": "{their:campaign_id}"},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/sorted/again",
        {"contact_ids": ["{their:contact_id}"], "aim": "Ask about it", "when": "asked"},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/sorted/share",
        {"contact_ids": ["{their:contact_id}"], "user_ids": ["{their:user_id}"]},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/sorted/share",
        {"contact_ids": ["{own:contact_id}"], "user_ids": ["{their:user_id}"]},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/contacts/people.csv",
        {"list_id": "{their:list_id}"},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/lists/google-sheet",
        {"credential_id": "{their:credential_id}", "spreadsheet_id": _SHEET, "name": "Body ref"},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/forms/google-sheet/read",
        {"credential_id": "{their:credential_id}", "spreadsheet_id": _SHEET},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/forms/google-sheet/link",
        {
            "credential_id": "{their:credential_id}",
            "spreadsheet_id": _SHEET,
            "worksheet": "Form responses 1",
            "name": "Body ref",
            "phone": "Mobile",
        },
    ),
    ("POST", "/v1/lead-sources", {"source": "website_form", "campaign_id": "{their:campaign_id}"}),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/left-out/put-back",
        {"contact_ids": ["{their:left_out_contact_id}"]},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/script/restore-before-pip",
        {"expected_version_id": "{their:script_version_id}"},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/script/versions/{own:script_version_id}/restore",
        {"expected_version_id": "{their:script_version_id}"},
    ),
    (
        "PUT",
        "/v1/campaigns/{own:campaign_id}/script",
        {
            "script": {"opening_line": "Hello"},
            "expected_digest": _DIGEST,
            "proposal_id": "{their:proposal_id}",
        },
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/script/copy",
        {"kind": "campaign", "id": "{their:campaign_id}"},
    ),
    (
        "POST",
        "/v1/campaigns/{own:campaign_id}/script/copy",
        {"kind": "inbound_line", "id": "{their:line_id}"},
    ),
    ("PUT", "/v1/campaigns/{own:campaign_id}/sources", {"source_ids": ["{their:source_id}"]}),
    ("POST", "/v1/inbound-lines", {"agent_id": "{their:agent_id}", "name": "Taken"}),
    ("PATCH", "/v1/inbound-lines/{own:line_id}", {"agent_id": "{their:agent_id}"}),
    ("PUT", "/v1/inbound-lines/{own:line_id}/sources", {"source_ids": ["{their:source_id}"]}),
    (
        "PUT",
        "/v1/inbound-lines/{own:line_id}/script",
        {
            "script": {"opening_line": "Hello"},
            "expected_version": 1,
            "proposal_id": "{their:line_proposal_id}",
        },
    ),
    (
        "POST",
        "/v1/inbound-lines/{own:line_id}/script/restore-before-pip",
        {"expected_version_id": "{their:script_version_id}"},
    ),
    (
        "POST",
        "/v1/inbound-lines/{own:line_id}/script/versions/{own:script_version_id}/restore",
        {"expected_version_id": "{their:script_version_id}"},
    ),
    ("POST", "/v1/inbound-lines/{own:line_id}/numbers", {"number_id": "{their:number_id}"}),
    (
        "POST",
        "/v1/numbers/own/purchase",
        {
            "number": "+918012345678",
            "agent_id": "{their:agent_id}",
            "direction": "inbound",
            "request_key": "body-ref-{n}-000000",
            "inr_per_month": "100",
        },
    ),
    ("POST", "/v1/numbers/{own:number_id}/assign", {"agent_id": "{their:agent_id}"}),
    *(
        (method, path, {"name": "Body ref {n}", "filters": {field: f"{{their:{key}}}"}})
        for method, path in (
            ("POST", "/v1/calls/views"),
            ("PATCH", "/v1/calls/views/{own:calls_view_id}"),
        )
        for field, key in (
            ("agent_id", "agent_id"),
            ("campaign_id", "campaign_id"),
            ("inbound_line_id", "line_id"),
        )
    ),
    *(
        (method, path, {"name": "Body ref {n}", "filters": {field: f"{{their:{field}}}"}})
        for method, path in (
            ("POST", "/v1/leads/views"),
            ("PATCH", "/v1/leads/views/{own:view_id}"),
        )
        for field in ("agent_id", "campaign_id")
    ),
    *(
        ("POST", path, body)
        for path in ("/v1/leads/search", "/v1/leads/facets", "/v1/leads/export.csv")
        for body in _lens({})
    ),
    (
        "POST",
        "/v1/leads/bulk",
        {"scope": "ids", "ids": ["{their:lead_id}"], "action": "status", "status": "hot"},
    ),
    (
        "POST",
        "/v1/leads/bulk",
        {
            "scope": "ids",
            "ids": ["{own:lead_id}"],
            "action": "assign",
            "assign_to": "{their:user_id}",
        },
    ),
    *(
        ("POST", "/v1/leads/bulk", body)
        for body in _lens(
            {"scope": "filter", "action": "status", "status": "hot", "expected_count": 0}
        )
    ),
    ("PATCH", "/v1/leads/{own:lead_id}", {"assigned_to": "{their:user_id}"}),
    ("PUT", "/v1/leads/{own:lead_id}/with", {"user_id": "{their:user_id}"}),
    ("POST", "/v1/leads/{own:lead_id}/notes", {"body": "Note", "call_id": "{their:call_id}"}),
    (
        "POST",
        "/v1/one-calls",
        {"phone": "+919000012345", "agent_id": "{their:agent_id}", "reason": "Hi"},
    ),
    (
        "POST",
        "/v1/one-calls",
        {"lead_id": "{their:lead_id}", "agent_id": "{own:agent_id}", "reason": "Hi"},
    ),
    ("POST", "/v1/one-calls", {"call_id": "{their:call_id}"}),
    ("GET", "/v1/leads/{own:lead_id}/whatsapp?agent_id={their:agent_id}", None),
    (
        "POST",
        "/v1/leads/{own:lead_id}/whatsapp",
        {"template_id": "{their:template_id}", "values": []},
    ),
    (
        "POST",
        "/v1/leads/{own:lead_id}/whatsapp",
        {"template_id": "{own:template_id}", "values": [], "agent_id": "{their:agent_id}"},
    ),
    ("POST", "/v1/callbacks/bulk", {"action": "cancel", "callback_ids": ["{their:callback_id}"]}),
    ("PUT", "/v1/copilot/pins/order", {"ids": ["{their:pin_id}"]}),
    ("POST", "/v1/kb/links", {"agent_id": "{their:agent_id}", "url": "https://example.com/{n}"}),
    ("GET", "/v1/knowledge-gaps?agent_id={their:agent_id}", None),
    ("GET", "/v1/teach/questions?agent_id={their:agent_id}", None),
    ("POST", "/v1/kb/facts/pinned-order", {"ids": ["{their:fact_id}"]}),
    (
        "POST",
        "/v1/integrations/endpoints/sheets",
        {
            "spreadsheet": _SHEET,
            "credential_id": "{their:credential_id}",
            "events": ["lead.created"],
        },
    ),
    (
        "POST",
        "/v1/integrations/endpoints/sheets",
        {
            "spreadsheet": _SHEET,
            "credential_id": "{own:credential_id}",
            "events": ["call.completed"],
            "for_job": {"kind": "campaign", "id": "{their:campaign_id}"},
        },
    ),
    (
        "POST",
        "/v1/integrations/endpoints/sheets",
        {
            "spreadsheet": _SHEET,
            "credential_id": "{own:credential_id}",
            "events": ["call.completed"],
            "for_job": {
                "kind": "campaign",
                "id": "{own:campaign_id}",
                "instead_of": "{their:endpoint_id}",
            },
        },
    ),
    ("GET", "/v1/integrations/deliveries?endpoint_id={their:endpoint_id}", None),
    ("POST", "/v1/action-setups", _API_TOOL),
    ("PUT", "/v1/action-setups/{own:setup_id}", _API_TOOL),
    ("PUT", "/v1/job-integrations/line/{own:line_id}/actions/{own:tool_id}", _API_TOOL),
    (
        "POST",
        "/v1/compliance/messaging-consent",
        {
            "phone": "+919000000007",
            "status": "declined",
            "source": "inbound_call_verbal",
            "call_id": "{their:call_id}",
        },
    ),
    (
        "POST",
        "/v1/compliance/call-consent",
        {
            "phone": "+919000000007",
            "status": "declined",
            "source": "inbound_call_verbal",
            "call_id": "{their:call_id}",
        },
    ),
    ("POST", "/v1/forwarding/lines", {"number": "+91900001{n}", "attest": True, **_LINE}),
    ("PATCH", "/v1/forwarding/lines/{own:forwarded_line_id}", _LINE),
    (
        "POST",
        "/v1/whatsapp/templates",
        {
            "account_id": "{their:account_id}",
            "name": "body_ref",
            "language": "en",
            "category": "UTILITY",
            "body": "Hello",
        },
    ),
    (
        "POST",
        "/v1/whatsapp/wording",
        {"account_id": "{their:account_id}", "ask": "write", "language": "en", "purpose": "Hello"},
    ),
    (
        "PUT",
        "/v1/whatsapp/caller-messages/save_number/provider",
        {"credential_id": "{their:credential_id}", "template": "t", "language": "en"},
    ),
    (
        "POST",
        "/v1/api-keys",
        {"name": "Body ref {n}", "scopes": ["leads:read"], "agent_ids": ["{their:agent_id}"]},
    ),
    ("GET", "/v1/api-keys/activity?key_id={their:key_id}", None),
    *(
        ("GET", f"/v1/analytics/{report}?{field}={{their:{key}}}", None)
        for report in (
            "heatmap",
            "durations",
            "timeline",
            "stats",
            "call-groups",
            "summary",
            "last-hour",
        )
        for field, key in (
            ("agent_id", "agent_id"),
            ("campaign_id", "campaign_id"),
            ("line_id", "line_id"),
        )
    ),
    ("GET", "/v1/analytics/campaigns?campaign_id={their:campaign_id}", None),
    *(
        ("GET", f"{path}?{field}={{their:{key}}}", None)
        for path in ("/v1/calls", "/v1/calls/export.csv")
        for field, key in (
            ("agent_id", "agent_id"),
            ("campaign_id", "campaign_id"),
            ("inbound_line_id", "line_id"),
        )
    ),
    ("GET", "/v1/calls/live?ids={their:call_id}", None),
)


#: Fields no row above drives, and why the id cannot reach a neighbour's row.
_ELSEWHERE: Final[dict[str, str]] = {
    "POST /v1/copilot/ask body.attachments[]": (
        "answered on a stream after Pip's consent; `copilot/attachments_test` drives another "
        "person's and another client's file"
    ),
    "GET /v1/billing/wallet/ledger query.before": (
        "refused until we opened the account's older entries (D-1225), then looked up as a row "
        "of the caller's own ledger, by the account in the query and by its row security"
    ),
    "POST /v1/copilot/ask body.turn_ids.question": "the browser's own new id for its question",
    "POST /v1/copilot/ask body.turn_ids.answer": "the browser's own new id for the answer",
    "POST /v1/integrations/oauth/{}/callback body.replaces": (
        "read after a state this browser was given; the connection it names is looked up under "
        "the caller's row security (`actions/routes.connect_callback`)"
    ),
    "POST /v1/dnc/{}/restore body.latest_evidence_id": (
        "compared with the newest record of the caller's own entry, never looked up"
    ),
    "POST /v1/compliance/rights-requests/{}/close body.deletion_request_id": (
        "read only for an erasure request; looked up under the caller's row security "
        "(`rights_desk._assert_erasure_answers`)"
    ),
    "POST /v1/kb/uploads body.agent_id": "a file upload; the agent is accepted and not kept",
    "GET /v1/kb/uploads query.agent_id": "accepted and not read: knowledge is the client's (D-689)",
}

#: Where the caller's own words are kept as sent. A draft is checked when it is published and a
#: saved view when it is opened, each under the caller's row security.
_KEPT_AS_SENT: Final = frozenset({"follow_ups", "lead_saved_views", "audit_log"})

_STEP_UP: Final[dict[str, str]] = {
    "/v1/integrations/endpoints/sheets": "create_endpoint",
    "/v1/forwarding/lines": "add_forwarded_number",
    "/v1/numbers/own/purchase": "buy_number",
    "/v1/api-keys": "create_api_key",
    "/v1/leads/export.csv": "export_leads",
    "/v1/campaigns/{own:campaign_id}/contacts/people.csv": "export_leads",
    "/v1/calls/export.csv": "export_calls",
}


def _filled(value: Any, theirs: dict[str, str], own: dict[str, str], n: int) -> Any:
    if isinstance(value, str):
        value = re.sub(r"\{their:(\w+)\}", lambda m: theirs[m[1]], value)
        value = re.sub(r"\{own:(\w+)\}", lambda m: own[m[1]], value)
        return value.replace("{n}", str(n))
    if isinstance(value, list):
        return [_filled(item, theirs, own, n) for item in value]
    if isinstance(value, dict):
        return {key: _filled(item, theirs, own, n) for key, item in value.items()}
    return value


def _said(status: int, body: str, n: int) -> tuple[int, str]:
    """What the caller can read from an answer: ids, instants and the request's own number
    out, and of a refusal everything but its trace id."""
    if status >= 400:
        refusal = json.loads(body)
        refusal.pop("trace_id", None)
        body = json.dumps(refusal, sort_keys=True)
    body = re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", "<id>", body)
    return status, re.sub(r"20\d\d-\d\d-\d\dT[^\"]*", "<at>", body).replace(str(n), "<n>")


async def _two_clients() -> tuple[dict[str, str], uuid.UUID, dict[str, str], dict[str, str]]:
    """The neighbour's ids, then the caller's tenant, its ids and its request headers."""
    org_a, org_b = await _make_org(), await _make_org()
    tenant_a, tenant_b = uuid.UUID(str(org_a["id"])), uuid.UUID(str(org_b["id"]))
    user_a, _ = await _make_member(tenant_a)
    user_b, token = await _make_member(tenant_b)
    theirs = await _seed_one_of_everything(tenant_a, user_a)
    own = await _seed_one_of_everything(tenant_b, user_b)
    own["forwarded_line_id"], own["calls_view_id"] = str(uuid.uuid4()), str(uuid.uuid4())
    theirs["dlt_template_id"], theirs["tenant_id"] = str(uuid.uuid4()), str(tenant_a)
    async with tenant_session(tenant_a) as session:
        await session.execute(
            text(
                "INSERT INTO dlt_templates (id, tenant_id, classification, body, status) "
                "VALUES (:i, :t, 'service', 'Hi', 'approved')"
            ),
            {"i": uuid.UUID(theirs["dlt_template_id"]), "t": tenant_a},
        )
        # So a sheet's connection is refused for being another client's, not for its kind.
        await session.execute(text("UPDATE integration_credentials SET kind = 'google_sheets'"))
    async with tenant_session(tenant_b) as session:
        await session.execute(text("UPDATE phone_numbers SET engine_owned = true"))
        await session.execute(
            text(
                "INSERT INTO forwarded_lines (id, tenant_id, e164, line_kind, carrier, mode, "
                "ring_seconds, status, attested_at) VALUES (:i, :t, :e, 'mobile', 'airtel', "
                "'conditional', 20, 'untested', now())"
            ),
            {
                "i": uuid.UUID(own["forwarded_line_id"]),
                "t": tenant_b,
                "e": f"+9190{uuid.uuid4().int % 10**8:08d}",
            },
        )
        await session.execute(
            text(
                "INSERT INTO lead_saved_views (id, tenant_id, user_id, name, screen) "
                "VALUES (:i, :t, :u, 'My calls', 'calls')"
            ),
            {"i": uuid.UUID(own["calls_view_id"]), "t": tenant_b, "u": user_b},
        )
    return (
        theirs,
        tenant_b,
        own,
        {"Authorization": f"Bearer {token}", "X-Org-Slug": str(org_b["slug"])},
    )


async def _kept_ids(tenant_id: uuid.UUID, ids: dict[str, str]) -> list[str]:
    """Every row of `tenant_id` that holds one of `ids`, in any column, read past row security."""
    engine = create_async_engine(os.environ["ALEMBIC_DATABASE_URL"])
    found: list[str] = []
    try:
        async with engine.connect() as admin:
            tables = await admin.execute(
                text(
                    "SELECT c.relname FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid "
                    "AND a.attname = 'tenant_id' WHERE c.relkind = 'r' "
                    "AND c.relnamespace = 'public'::regnamespace"
                )
            )
            for table in sorted(set(tables.scalars()) - _KEPT_AS_SENT):
                rows = await admin.execute(
                    text(f"SELECT to_jsonb(r)::text FROM {table} r WHERE tenant_id = :t"),
                    {"t": tenant_id},
                )
                for row in rows.scalars():
                    found += [f"{table} holds their {k}" for k, v in ids.items() if v in row]
    finally:
        await engine.dispose()
    return found


async def test_a_neighbours_id_is_answered_like_an_id_nobody_has(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    theirs, tenant, own, headers = await _two_clients()
    prefix = ratelimit.KEY_PREFIX
    told: list[str] = []
    n = 1000
    async with _client() as http:
        for method, path, body in _ROWS:
            answers = []
            for ids in ({key: str(uuid.uuid4()) for key in theirs}, theirs):
                n += 1
                monkeypatch.setattr(ratelimit, "KEY_PREFIX", f"{prefix}:b{n}")
                extra = {"Idempotency-Key": f"body-ref-{n}"}
                if verb := _STEP_UP.get(path.partition("?")[0]):
                    extra["X-Confirm-Action"] = f"{verb}:{headers['X-Org-Slug']}"
                sent = {} if body is None else {"json": _filled(body, ids, own, n)}
                got = await http.request(
                    method, _filled(path, ids, own, n), headers={**headers, **extra}, **sent
                )
                answers.append(_said(got.status_code, got.text, n))
            absent, foreign = answers
            assert foreign[0] < 500, f"{method} {path} {body}: {foreign}"
            if absent != foreign:
                told.append(f"{method} {path} {body}: {absent} for no one's, {foreign} for theirs")
    assert not told, "\n".join(told)

    ids = {k: v for k, v in theirs.items() if re.fullmatch(r"[0-9a-f-]{36}", v)}
    assert not (kept := await _kept_ids(tenant, ids)), "\n".join(kept)


def _id_fields(schema: dict[str, Any], schemas: dict[str, Any], at: str) -> Iterator[str]:
    if "$ref" in schema:
        schema = schemas[schema["$ref"].rsplit("/", 1)[-1]]
    if schema.get("format") == "uuid":
        yield at
    for key in ("anyOf", "oneOf", "allOf"):
        for option in schema.get(key, []):
            yield from _id_fields(option, schemas, at)
    for name, inner in schema.get("properties", {}).items():
        yield from _id_fields(inner, schemas, f"{at}.{name}")
    if "items" in schema:
        yield from _id_fields(schema["items"], schemas, f"{at}[]")


def _named_in(value: Any, at: str) -> Iterator[str]:
    if isinstance(value, str) and "{their:" in value:
        yield at
    elif isinstance(value, list):
        for item in value:
            yield from _named_in(item, f"{at}[]")
    elif isinstance(value, dict):
        for key, item in value.items():
            yield from _named_in(item, f"{at}.{key}")


def _shape(path: str) -> str:
    return re.sub(r"\{[^}]*\}", "{}", path)


def test_every_id_in_a_body_or_a_query_is_driven() -> None:
    """Read from the live API, so a new field fails here until somebody drives it or says why
    it names nothing of a neighbour's. The console's own routes: the public API has
    `tests/public_api_test.py`, and no client reaches `/v1/admin` or `/v1/ops`."""
    spec = app.openapi()
    schemas = spec["components"]["schemas"]
    asked: set[str] = set()
    for path, methods in spec["paths"].items():
        if not path.startswith("/v1/") or path.startswith(("/v1/admin", "/v1/ops", "/v1/worker")):
            continue
        for method, route in methods.items():
            name = f"{method.upper()} {_shape(path)}"
            for parameter in route.get("parameters", []):
                if parameter["in"] == "query":
                    fields = _id_fields(parameter["schema"], schemas, parameter["name"])
                    asked |= {f"{name} query.{field.removesuffix('[]')}" for field in fields}
            for content in route.get("requestBody", {}).get("content", {}).values():
                asked |= {f"{name} {f}" for f in _id_fields(content["schema"], schemas, "body")}

    driven: set[str] = set()
    for method, path, body in _ROWS:
        route, _, query = path.partition("?")
        # A row may address a fixed member of an open path, such as one of two message names.
        shapes = {
            template
            for template, methods in spec["paths"].items()
            if method.lower() in methods
            and re.fullmatch(
                re.sub(r"\\\{[^}]*\\\}", "[^/]+", re.escape(template)),
                re.sub(r"\{own:\w+\}", "x", route),
            )
        }
        assert shapes, f"{method} {route} is not a route"
        for template in shapes:
            name = f"{method} {_shape(template)}"
            driven |= {f"{name} {field}" for field in _named_in(body, "body")}
            for pair in query.split("&"):
                field, _, value = pair.partition("=")
                if "{their:" in value:
                    driven.add(f"{name} query.{field}")

    undriven = sorted(asked - driven - set(_ELSEWHERE))
    assert not undriven, "drive these with a neighbour's id:\n" + "\n".join(undriven)
    assert sorted(set(_ELSEWHERE) - asked) == [], "these fields are gone"
    assert sorted(set(_ELSEWHERE) & driven) == [], "these are driven now"
