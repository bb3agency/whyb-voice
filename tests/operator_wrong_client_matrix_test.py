"""An operator's request that names one client in its path and another client's row beside it.

An operator may open every client, so this is not about what they may see. It is about where the
act lands: the page they act from names a client, the audit row and the bill follow that name,
and a row of somebody else's must not be reached, changed or attached under it. A stale tab or a
copied link is all it takes. Every such route answers as if the row did not exist.
"""

from __future__ import annotations

import re
import uuid
from typing import Any, Final

import pytest
from apps.api.core import ratelimit
from apps.api.db.session import tenant_session
from apps.api.main import app
from sqlalchemy import text
from tests.adversarial_pass_test import _client
from tests.body_reference_matrix_test import _filled, _kept_ids, _said, _two_clients
from tests.impersonation_grant_test import _make_admin

pytestmark = [pytest.mark.rls]

A: Final = "/v1/admin/tenants/{own:tenant_id}"
G: Final = f"{A}/agents/{{their:agent_id}}"
C: Final = f"{A}/campaigns/{{their:campaign_id}}"
L: Final = f"{A}/inbound-lines/{{their:line_id}}"
F: Final = {"fields": [{"key": "budget", "label": "Budget", "type": "text"}]}

_ROWS: Final[tuple[tuple[str, str, Any], ...]] = (
    ("DELETE", A + "/invitations/{their:invitation_id}", None),
    ("POST", A + "/invitations/{their:invitation_id}/resend", {}),
    *[
        ("POST", A + "/kb/{their:source_id}/" + v, b)
        for v, b in (("approve", None), ("reject", {"reason": "Not right"}), ("publish", None))
    ],
    (
        "POST",
        A + "/numbers",
        {
            "e164": "+9180{n}5678",
            "series": "standard",
            "provider": "plivo",
            "direction": "inbound",
            "agent_id": "{their:agent_id}",
        },
    ),
    ("POST", A + "/numbers/{their:number_id}/dlt-status", {"dlt_status": "registered"}),
    ("POST", A + "/numbers/{their:number_id}/agent", {"agent_id": None}),
    ("POST", A + "/numbers/{own:number_id}/agent", {"agent_id": "{their:agent_id}"}),
    ("POST", A + "/dlt-templates/{their:dlt_template_id}/status", {"status": "rejected"}),
    (
        "POST",
        "/v1/admin/numbers/tenants/{own:tenant_id}/{their:number_id}/engine-ref",
        {"engine_number_ref": "x{n}"},
    ),
    ("POST", "/v1/admin/numbers/tenants/{own:tenant_id}/{their:number_id}/release", None),
    (
        "POST",
        A + "/credits/adjustments",
        {
            "amount_inr": "5",
            "corrects_entry_id": "{their:ledger_entry_id}",
            "reason": "Typed twice",
        },
    ),
    ("POST", A + "/trial/test-call", {"agent_id": "{their:agent_id}", "number": "+919000012345"}),
    ("GET", G + "/prompt", None),
    ("POST", G + "/prompt", {"body": "You answer the phone for a shop."}),
    ("GET", G + "/prompt/versions/1", None),
    ("POST", G + "/prompt/rollback", {"version": 1}),
    ("GET", G + "/prompt/layers", None),
    ("POST", G + "/experiment/conclude", {"experiment_id": "{their:experiment_id}"}),
    (
        "POST",
        A + "/agents/{own:agent_id}/experiment/conclude",
        {"experiment_id": "{their:experiment_id}"},
    ),
    ("POST", G + "/apply", {}),
    ("POST", G + "/undo", None),
    ("PATCH", G + "/call-cap", {"max_call_duration_s": 300}),
    ("POST", G + "/publish", None),
    ("GET", G + "/call-handling", None),
    ("PATCH", G + "/call-handling", {"nudge_count": 1}),
    ("POST", G + "/call-handling/give-callers-time", None),
    ("GET", G + "/turn-detection", None),
    ("PUT", G + "/turn-detection", {"turn_detection": "timer"}),
    ("GET", G + "/voice-tuning", None),
    ("PATCH", G + "/voice-tuning", {"speed": "1.0"}),
    ("POST", G + "/voice-tuning/preview", {}),
    ("GET", G + "/reply-length", None),
    ("PATCH", G + "/reply-length", {"max_reply_tokens": 300}),
    *[
        (m, H + s, b)
        for H in (C, L)
        for m, s, b in (
            ("GET", "/lead-suggestions", None),
            ("POST", "/lead-suggestions/check", None),
            ("POST", "/lead-suggestions/accept", {"ids": ["0123456789abcdef"]}),
            ("POST", "/lead-suggestions/0123456789abcdef/accept", None),
            ("POST", "/lead-suggestions/0123456789abcdef/dismiss", None),
            ("GET", "/notes", None),
            ("PUT", "/notes", F),
        )
    ],
    (
        "POST",
        A + "/lead-fields/replace",
        {"jobs": [{"kind": "campaign", "id": "{their:campaign_id}", "digest": "x"}]},
    ),
    (
        "POST",
        A + "/lead-fields/replace",
        {"jobs": [{"kind": "line", "id": "{their:line_id}", "digest": "x"}]},
    ),
    ("POST", "/v1/admin/new-numbers/{own:tenant_id}/numbers/{their:number_id}/release", None),
    (
        "POST",
        "/v1/admin/organizations/{own:tenant_id}/call-lines/requests/{their:line_request_id}/decline",
        {"reason": "Not now"},
    ),
    (
        "POST",
        "/v1/admin/organizations/{own:tenant_id}/client-requests/{their:client_request_id}/approve",
        {},
    ),
    (
        "POST",
        "/v1/admin/organizations/{own:tenant_id}/client-requests/{their:client_request_id}/decline",
        {"reason": "Not now"},
    ),
    (
        "POST",
        C + "/preference-scrub",
        {
            "provider": "trai",
            "scrub_ref": "r{n}",
            "scrubbed_at": "2026-12-01T00:00:00+00:00",
            "blocked_numbers": [],
        },
    ),
    ("GET", A + "/erasure/{their:erasure_id}", None),
    ("POST", C + "/archive", {"reason": "Old one"}),
    ("POST", C + "/restore", None),
    ("DELETE", C, {"reason": "Old one"}),
    ("PATCH", A + "/members/{their:user_id}", {"role": "staff", "expected_role": "owner"}),
    ("DELETE", A + "/members/{their:user_id}", None),
    ("GET", A + "/kyc/documents/{their:document_id}", None),
    ("POST", A + "/platform-fee/{their:charge_id}/payments", {"reference": "UTR{n}"}),
    ("POST", "/v1/ops/tenants/{own:tenant_id}/calls/{their:call_id}/recording/recopy", None),
    (
        "POST",
        "/v1/ops/engine-setup/bolna/agents",
        {"tenant_id": "{own:tenant_id}", "agent_id": "{their:agent_id}"},
    ),
    ("POST", "/v1/ops/vendor-deletions/{own:tenant_id}/{their:task_id}/sent", {}),
    (
        "POST",
        "/v1/ops/vendor-deletions/{own:tenant_id}/{their:task_id}/answered",
        {"outcome": "confirmed", "note": "Done by email"},
    ),
)

_CONFIRM: Final = re.compile(r"X-Confirm-Action: ([^\s\"]+)")


async def _more_of_theirs(theirs: dict[str, str]) -> None:
    """The rows only an operator's screens name."""
    async with tenant_session(uuid.UUID(theirs["tenant_id"])) as session:
        theirs["ledger_entry_id"] = str(
            await session.scalar(text("SELECT id FROM credit_ledger LIMIT 1"))
        )
        for key, table, columns, values in (
            (
                "experiment_id",
                "prompt_experiments",
                "agent_id, name, conversion_metric, started_at",
                "(SELECT id FROM agents LIMIT 1), 'Theirs', 'lead_won', now()",
            ),
            ("line_request_id", "call_line_requests", "lines_at_request", "2"),
            ("client_request_id", "client_requests", "kind", "'phone_number'"),
            ("erasure_id", "tenant_erasure_requests", "reason", "'Asked'"),
            (
                "task_id",
                "processor_erasure_tasks",
                "request_ref, request_kind, processor",
                "gen_random_uuid(), 'tenant', 'speech'",
            ),
        ):
            theirs[key] = str(uuid.uuid4())
            await session.execute(
                text(f"INSERT INTO {table} (id, tenant_id, {columns}) VALUES (:i, :t, {values})"),
                {"i": uuid.UUID(theirs[key]), "t": uuid.UUID(theirs["tenant_id"])},
            )


async def test_another_clients_row_is_not_there_under_this_clients_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    theirs, tenant, own, _ = await _two_clients()
    own["tenant_id"] = str(tenant)
    await _more_of_theirs(theirs)
    _, token = await _make_admin("superadmin")
    prefix = ratelimit.KEY_PREFIX
    wrong: list[str] = []
    n = 1000
    async with _client() as http:
        for method, path, body in _ROWS:
            answers = []
            for ids in ({key: str(uuid.uuid4()) for key in theirs}, theirs):
                n += 1
                monkeypatch.setattr(ratelimit, "KEY_PREFIX", f"{prefix}:o{n}")
                headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": f"wrong-{n}"}
                sent = {} if body is None else {"json": _filled(body, ids, own, n)}
                url = _filled(path, ids, own, n)
                got = await http.request(method, url, headers=headers, **sent)
                if got.status_code == 403 and (asked := _CONFIRM.search(got.text)):
                    headers["X-Confirm-Action"] = asked[1]
                    got = await http.request(method, url, headers=headers, **sent)
                answers.append(_said(got.status_code, got.text, n))
            absent, foreign = answers
            if foreign[0] not in (404, 409, 422) or absent != foreign:
                wrong.append(f"{method} {path}: {absent} for no one's, {foreign} for theirs")
    assert not wrong, "\n".join(wrong)

    ids = {k: v for k, v in theirs.items() if re.fullmatch(r"[0-9a-f-]{36}", v)}
    assert not (kept := await _kept_ids(tenant, ids)), "\n".join(kept)


def test_every_route_that_names_a_client_and_another_row_is_driven() -> None:
    def shape(path: str) -> str:
        return re.sub(r"\{[^}]*\}", "{}", path)

    asked: set[str] = set()
    for path, methods in app.openapi()["paths"].items():
        if not path.startswith(("/v1/admin", "/v1/ops")):
            continue
        for method, route in methods.items():
            ids = {
                p["name"]
                for p in route.get("parameters", [])
                if p["in"] == "path" and p["schema"].get("format") == "uuid"
            }
            if ids & {"tenant_id", "org_id"} and len(ids) > 1:
                asked.add(f"{method.upper()} {shape(path)}")
    fixed = {"0123456789abcdef": "{}", "versions/1": "versions/{}"}
    driven: set[str] = set()
    for method, path, _ in _ROWS:
        for said, name in fixed.items():
            path = path.replace(said, name)
        driven.add(f"{method} {shape(path)}")
    missing = sorted(asked - driven)
    assert not missing, "drive these with another client's row:\n" + "\n".join(missing)
