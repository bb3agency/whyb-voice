"""Input that used to end as an unexplained error on the accounts, API-key and public
surfaces: each now gets the answer its route promises."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime

import pytest
from apps.api.authn.sessions import issue_session
from apps.api.core import health as health_module
from apps.api.core.settings import get_settings
from apps.api.db.session import credential_session, tenant_session, untenanted_session
from apps.api.main import app
from apps.api.security import routes as csp_routes
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import text
from tests.api_keys_test import bearer, make_key
from tests.lead_dial_routes_test import _client, _dialable_tenant, _outbound_calls

CSP_PATH = "/reports/v1/csp"
OUR_PAGE = "https://app.whybvoice.com/c/a-business"


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    from tests.one_call_test import _DAYTIME

    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: _DAYTIME)


def _number() -> str:
    return f"9876{uuid.uuid4().int % 1000000:06d}"


async def _report(fields: dict[str, object]) -> Response:
    body = {
        "csp-report": {
            "document-uri": OUR_PAGE,
            "effective-directive": "script-src",
            "blocked-uri": "inline",
            **fields,
        }
    }
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        return await http.post(
            CSP_PATH,
            content=json.dumps(body).encode(),
            headers={"content-type": "application/csp-report"},
        )


@pytest.mark.parametrize(
    "fields",
    [
        {"blocked-uri": "http://["},
        {"document-uri": "https://[app.whybvoice.com/"},
        {"source-file": "https://ex\u2100ample.com/a.js"},
        {"line-number": "\u00b2"},
        {"line-number": "9" * 5000},
    ],
)
async def test_a_report_that_cannot_be_parsed_is_answered_204(fields: dict[str, object]) -> None:
    response = await _report(fields)
    assert response.status_code == 204, response.text


async def test_an_unreadable_part_does_not_lose_the_rest_of_the_report(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    raised: list[str] = []
    monkeypatch.setattr(csp_routes, "alert", lambda _stage, _code, *, detail: raised.append(detail))
    assert (await _report({"blocked-uri": "http://[", "line-number": "\u00b2"})).status_code == 204
    assert len(raised) == 1 and "script-src|-" in raised[0]


async def test_a_sender_cannot_put_words_of_its_own_in_the_alarm(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Nobody signs in to post a report, and an operator reads what the alarm says."""
    raised: list[str] = []
    monkeypatch.setattr(csp_routes, "alert", lambda _stage, _code, *, detail: raised.append(detail))
    response = await _report(
        {
            "disposition": "call this number to restore service",
            "source-file": "https://call this number@app.whybvoice.com/a.js",
        }
    )
    assert response.status_code == 204
    assert len(raised) == 1 and "call this number" not in raised[0]


async def test_an_operator_signed_in_with_the_console_cookie_is_told_why(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The console sends its session as a cookie and no Authorization header."""
    monkeypatch.setattr(
        health_module, "readiness_missing_keys", lambda _service, _settings: ["A_MISSING_KEY"]
    )
    cookies: dict[str, str] = {}
    for role in ("superadmin", "operator"):
        admin_id = uuid.uuid4()
        async with untenanted_session() as session:
            await session.execute(
                text(
                    "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                    "VALUES (:id, 'Ops', :role, now(), now())"
                ),
                {"id": admin_id, "role": role},
            )
        async with credential_session() as session:
            issued = await issue_session(
                session, realm="admin", subject_id=admin_id, mfa_verified_at=datetime.now(UTC)
            )
        cookies[role] = f"__Host-whyb_admin_session={issued.token}"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="https://api") as http:
        told = await http.get("/healthz/ready", headers={"cookie": cookies["superadmin"]})
        not_entitled = await http.get("/healthz/ready", headers={"cookie": cookies["operator"]})
        stranger = await http.get(
            "/healthz/ready", headers={"cookie": "__Host-whyb_admin_session=not-a-session"}
        )
    assert "A_MISSING_KEY" in told.text
    assert "A_MISSING_KEY" not in not_entitled.text
    assert "A_MISSING_KEY" not in stranger.text and stranger.status_code == 503


async def test_a_key_named_with_spaces_only_is_refused_with_a_reason() -> None:
    _t, _a, slug, headers = await _dialable_tenant()
    async with _client() as http:
        response = await http.post(
            "/v1/api-keys",
            json={"name": "   ", "scopes": ["org:read"]},
            headers={**headers, "X-Confirm-Action": f"create_api_key:{slug}"},
        )
    assert response.status_code == 422, response.text
    assert response.json()["fields"][0]["field"] == "name"


async def test_a_contact_named_with_spaces_only_is_refused_with_a_reason() -> None:
    _t, _a, _slug, headers = await _dialable_tenant()
    async with _client() as http:
        response = await http.patch(
            "/v1/business-profile",
            json={"contacts": [{"label": "  ", "phone_e164": f"+91{_number()}"}]},
            headers=headers,
        )
    assert response.status_code == 422, response.text
    assert "label" in response.json()["fields"][0]["field"]


async def test_a_retry_of_the_last_call_of_the_day_gets_the_first_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The first attempt spent the last of the budget and rang the person. Its retry must say
    so; refusing it reads as "not placed" and invites a second call tomorrow."""
    monkeypatch.setattr(get_settings(), "api_daily_calls_paid", 1)
    monkeypatch.setattr(get_settings(), "api_daily_calls_trial", 1)
    tenant_id, agent_id, slug, headers = await _dialable_tenant()
    key = bearer(await make_key(headers, slug))
    body = {"phone": _number(), "agent_id": str(agent_id), "reason": "Confirm the visit"}
    async with _client() as http:
        first, again, other_body, fresh = [
            await http.post("/api/v1/calls", json=sent, headers={**key, "Idempotency-Key": idem})
            for sent, idem in (
                (body, "last-of-the-day"),
                (body, "last-of-the-day"),
                ({**body, "reason": "Something else"}, "last-of-the-day"),
                (body, "a-new-attempt"),
            )
        ]
    assert first.json()["status"] == "queued", first.text
    assert again.status_code == 200, again.text
    assert again.json()["call_id"] == first.json()["call_id"]
    assert again.headers["Idempotent-Replayed"] == "true"
    assert other_body.status_code == 409, other_body.text
    assert fresh.status_code == 429, fresh.text
    assert len(await _outbound_calls(tenant_id)) == 1


async def test_a_retry_of_a_follow_up_past_the_budget_gets_the_first_answer(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id, slug, headers = await _dialable_tenant()
    key = bearer(await make_key(headers, slug))
    body = {"phone": _number(), "agent_id": str(agent_id), "reason": "Confirm the visit"}
    async with _client() as http:
        placed = await http.post(
            "/api/v1/calls", json=body, headers={**key, "Idempotency-Key": "origin"}
        )
        call_id = placed.json()["call_id"]
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE calls SET status = 'completed', ended_at = now() WHERE id = :id"),
                {"id": call_id},
            )
        monkeypatch.setattr(get_settings(), "api_daily_calls_paid", 2)
        monkeypatch.setattr(get_settings(), "api_daily_calls_trial", 2)
        follow = {"follow_up_of": call_id}
        first, again = [
            await http.post(
                "/api/v1/calls", json=follow, headers={**key, "Idempotency-Key": "follow"}
            )
            for _ in range(2)
        ]
    assert first.json()["status"] == "queued", first.text
    assert again.status_code == 200, again.text
    assert again.json()["call_id"] == first.json()["call_id"]
