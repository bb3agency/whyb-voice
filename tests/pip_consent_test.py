"""D-1363: Pip is on for a client account once its agreements say so, until its owner turns it
off, and it sends what it is given unmasked to its primary model — never to the standby, never to
a log.

Every test mints its own tenant.
"""

from __future__ import annotations

import hashlib
import json
import logging
import uuid
from collections.abc import AsyncIterator
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing import ai_quota
from apps.api.copilot import admin_routes, consent, service, tools
from apps.api.copilot.schemas import CopilotAskIn
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import credential_session, tenant_session, untenanted_session
from apps.api.legal import catalogue
from apps.api.main import app
from apps.workers import chat, copilot_jobs
from apps.workers.extraction import SARVAM_PROVIDER, AssistCapability
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.conftest import _owner_of, make_tenant_with_pip, turn_pip_on_for_tests
from tests.impersonation_grant_test import _headers as _view_as_headers
from tests.impersonation_grant_test import _make_admin, _make_org, _mint_over_http
from whyb_shared.engine import AZURE_OPENAI_DEFAULT_MODEL

ASK = "/v1/copilot/ask"
CONSENT = "/v1/copilot/consent"
CONVERSATION = "/v1/copilot/conversation"
NUMBER = "8019857559"

BODY: dict[str, Any] = {
    "screen": {"route": "/c/x/leads", "title": "Leads", "realm": "client"},
    "question": f"ok call this number {NUMBER}",
    "fields": [],
    "facts": [],
    "history": [],
}


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


def _headers(token: str, slug: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}


@pytest.fixture(autouse=True)
def _the_platform_brake_is_not_this_suites_business(monkeypatch: pytest.MonkeyPatch) -> None:
    async def not_tripped(*args: Any, **kwargs: Any) -> bool:
        return False

    monkeypatch.setattr(ai_quota, "platform_brake_tripped", not_tripped)


@pytest.fixture
def azure_leg(monkeypatch: pytest.MonkeyPatch) -> None:
    """Azure as the only tool-capable leg, so the fake `chat.stream` is what answers."""
    settings = get_settings()
    monkeypatch.setattr(settings, "azure_openai_resource", "whyb-test", raising=False)
    monkeypatch.setattr(settings, "azure_openai_api_key", "k", raising=False)
    monkeypatch.setattr(settings, "azure_openai_deployment", "dep", raising=False)
    monkeypatch.setattr(settings, "sarvam_api_key", None, raising=False)
    monkeypatch.setattr(settings, "platform_llm_model", AZURE_OPENAI_DEFAULT_MODEL, raising=False)
    monkeypatch.setattr(settings, "copilot_azure_fallback", True, raising=False)


def _model(monkeypatch: pytest.MonkeyPatch) -> list[list[Any]]:
    """Replace `chat.stream`; return every message list the model leg was sent."""
    sent: list[list[Any]] = []

    def _stream(leg: chat.ChatLeg, messages: Any, **kwargs: Any) -> AsyncIterator[chat.StreamEvent]:
        sent.append(list(messages))

        async def _iterate() -> AsyncIterator[chat.StreamEvent]:
            yield chat.StreamEvent(text="Calling now.")
            yield chat.StreamEvent(
                outcome=chat.ChatOutcome(
                    content="Calling now.",
                    tool_calls=(),
                    finish_reason="stop",
                    usage=chat.TokenUsage(prompt_tokens=10, output_tokens=5),
                )
            )

        return _iterate()

    monkeypatch.setattr(chat, "stream", _stream)
    return sent


async def _events(http: AsyncClient, path: str, headers: dict[str, str], body: Any) -> list[Any]:
    out: list[tuple[str, Any]] = []
    async with http.stream("POST", path, headers=headers, json=body) as response:
        assert response.status_code == 200, await response.aread()
        name: str | None = None
        async for line in response.aiter_lines():
            if line.startswith("event:"):
                name = line[len("event:") :].strip()
            elif line.startswith("data:") and name is not None:
                out.append((name, json.loads(line[len("data:") :].strip())))
                name = None
    return out


def _text_of(messages: list[Any]) -> str:
    return json.dumps(messages, ensure_ascii=False)


def _instructing_slugs() -> list[str]:
    return [spec.slug for spec, _ in catalogue.assistant_instructions()]


async def _accept_over_http(http: AsyncClient, headers: dict[str, str], slugs: list[str]) -> None:
    """The owner accepting documents on the Agreements page."""
    page = (await http.get("/v1/legal/readiness", headers=headers)).json()
    versions = {doc["slug"]: doc["version"] for doc in page["documents"]}
    for slug in slugs:
        done = await http.post(
            "/v1/legal/acceptances",
            headers=headers,
            json={
                "slug": slug,
                "version": versions[slug],
                "statement_version": page["acceptance_statement_version"],
            },
        )
        assert done.status_code == 201, done.text


async def _accepted_before(tenant_id: UUID, user_id: UUID) -> None:
    """An account that accepted every agreement at the revision before the one that turns Pip
    on, which no door records any more."""
    async with tenant_session(tenant_id) as session:
        for spec, revision in catalogue.assistant_instructions():
            older = spec.revisions[spec.revisions.index(revision) - 1].revision
            await session.execute(
                text(
                    "INSERT INTO legal_acceptances (id, tenant_id, document_slug, "
                    "document_version, statement_version, accepted_by_user_id, accepted_at) "
                    "VALUES (:i, :t, :s, :v, '1', :u, now() - interval '30 days')"
                ),
                {"i": uuid.uuid4(), "t": tenant_id, "s": spec.slug, "v": older, "u": user_id},
            )


async def _state(tenant_id: UUID) -> consent.ConsentState:
    async with tenant_session(tenant_id) as session:
        return await consent.read_consent(session, tenant_id=tenant_id)


# --- the gate -------------------------------------------------------------------------


async def test_pip_is_locked_until_the_agreements_let_it_read_the_account(
    azure_leg: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _tenant_id, slug, token = await _make_tenant()
    sent = _model(monkeypatch)

    async with _client() as http:
        events = await _events(http, ASK, _headers(token, slug), BODY)

    assert [name for name, _ in events] == ["error"]
    assert events[0][1]["type"].endswith("/copilot_consent_required")
    assert "accept our terms" in events[0][1]["detail"]
    assert sent == [], "a locked account must not reach a model"


async def _live_run(subject: UUID) -> None:
    """A live sign-in run for a dev token (`copilot_live_sync_test`'s idiom): the upload
    route checks the run before it checks anything else."""
    async with credential_session() as credentials:
        session_id = uuid.uuid4()
        await credentials.execute(
            text(
                "INSERT INTO auth_sessions (id, family_id, realm, subject_id, token_hash, "
                "last_seen_at, idle_expires_at, absolute_expires_at, created_at, updated_at) "
                "VALUES (:id, :fid, 'client', :sid, :hash, now(), now() + interval '1 hour', "
                "now() + interval '1 hour', now() - interval '1 minute', now())"
            ),
            {"id": session_id, "fid": uuid.uuid4(), "sid": subject, "hash": session_id.bytes},
        )


async def test_an_upload_is_refused_while_pip_is_not_on() -> None:
    _tenant_id, slug, token = await _make_tenant()
    await _live_run(UUID(token.rsplit(":", 1)[1]))
    async with _client() as http:
        refused = await http.post(
            "/v1/copilot/uploads",
            headers={
                **_headers(token, slug),
                "X-Upload-Name": "a.txt",
                "Content-Type": "text/plain",
            },
            content=b"hello",
        )
    assert refused.status_code == 403, refused.text
    assert refused.json()["type"].endswith("/copilot_consent_required")


def test_the_agreements_that_turn_pip_on_are_accepted_ones() -> None:
    """FAILS IF: no document carries the instruction (Pip on for nobody, or for everybody), or one
    that no client accepts does (Pip on for nobody)."""
    instructing = catalogue.assistant_instructions()
    assert {spec.slug for spec, _ in instructing} == {"terms", "privacy", "dpa"}
    for spec, revision in instructing:
        assert spec.blocking, spec.slug
        assert revision.material and revision.notified_on, spec.slug


async def test_an_account_on_older_terms_is_told_and_accepting_the_new_ones_turns_pip_on(
    azure_leg: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: an account that accepted before the instruction has Pip on, is not told what is
    missing, has it on after only some of the agreements, or stays off after the last."""
    tenant_id, slug, token = await _make_tenant()
    await _accepted_before(tenant_id, UUID(token.rsplit(":", 1)[1]))
    _model(monkeypatch)
    headers = _headers(token, slug)
    *first, last = _instructing_slugs()
    async with _client() as http:
        before = (await http.get(CONVERSATION, headers=headers)).json()["consent"]
        switched = await http.post(CONSENT, headers=headers)
        await _accept_over_http(http, headers, first)
        partly = (await http.get(CONSENT, headers=headers)).json()
        await _accept_over_http(http, headers, [last])
        after = (await http.get(CONSENT, headers=headers)).json()
        events = await _events(http, ASK, headers, BODY)

    assert before["status"] == "terms_due"
    assert before["can_accept"] is True and before["can_withdraw"] is False
    assert before["accepted_at"] is None
    assert switched.status_code == 403, switched.text
    assert switched.json()["type"].endswith("/copilot_consent_required")
    assert "accept our terms" in switched.json()["detail"]
    assert partly["status"] == "terms_due"
    assert after["status"] == "accepted" and after["accepted_at"] is not None
    assert after["can_accept"] is False and after["can_withdraw"] is True
    assert [name for name, _ in events][-1] == "done", events
    async with tenant_session(tenant_id) as session:
        rows = (await session.execute(text("SELECT count(*) FROM copilot_consents"))).scalar_one()
    assert rows == 0, "nothing is recorded as the owner's own switch"


async def test_the_day_pip_came_on_does_not_move_when_later_terms_are_accepted() -> None:
    tenant_id, slug, token = await _make_tenant()
    headers = _headers(token, slug)
    async with _client() as http:
        await _accept_over_http(http, headers, _instructing_slugs())
        first = (await _state(tenant_id)).accepted_at
        await _accept_over_http(http, headers, _instructing_slugs())
    assert first is not None and (await _state(tenant_id)).accepted_at == first


async def test_an_account_whose_owner_ticked_the_disclosure_stays_on() -> None:
    """FAILS IF: the owners who turned Pip on themselves lose it until they accept new terms."""
    tenant_id, _slug, token = await _make_tenant()
    owner = UUID(token.rsplit(":", 1)[1])
    await _accepted_before(tenant_id, owner)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO copilot_consents (id, tenant_id, kind, disclosure_version, "
                "text_sha256, accepted_by_user_id) VALUES (:i, :t, 'accepted', '1', :h, :u)"
            ),
            {
                "i": uuid.uuid4(),
                "t": tenant_id,
                "h": hashlib.sha256(consent.DISCLOSURE_TEXTS["1"].encode()).hexdigest(),
                "u": owner,
            },
        )
        state = await consent.read_consent(session, tenant_id=tenant_id)
        assert await consent.account_content_may_reach_models(session, tenant_id=tenant_id)
    assert state.status == "accepted"


async def test_a_row_this_build_does_not_know_leaves_the_question_to_the_agreements() -> None:
    tenant_id, slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO copilot_consents (id, tenant_id, kind, disclosure_version, "
                "text_sha256, accepted_by_user_id) VALUES (:i, :t, 'accepted', '999', :h, :u)"
            ),
            {
                "i": uuid.uuid4(),
                "t": tenant_id,
                "h": "0" * 64,
                "u": UUID(token.rsplit(":", 1)[1]),
            },
        )
    assert (await _state(tenant_id)).status == "terms_due"
    async with _client() as http:
        await _accept_over_http(http, _headers(token, slug), _instructing_slugs())
    assert (await _state(tenant_id)).status == "accepted"


async def test_turned_off_stays_off_after_the_agreements_are_accepted_again() -> None:
    """FAILS IF: accepting later terms undoes what the owner decided in Settings."""
    tenant_id, slug, token = await _make_tenant()
    headers = _headers(token, slug)
    async with _client() as http:
        await _accept_over_http(http, headers, _instructing_slugs())
        assert (await http.post(WITHDRAW, headers=headers)).status_code == 201
        await _accept_over_http(http, headers, _instructing_slugs())
        still = (await http.get(CONSENT, headers=headers)).json()
        on = await http.post(CONSENT, headers=headers)
        twice = await http.post(CONSENT, headers=headers)
    assert still["status"] == "withdrawn" and still["can_accept"] is True
    assert on.status_code == 201 and on.json()["status"] == "accepted"
    assert twice.status_code == 201 and twice.json()["status"] == "accepted"
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT kind, disclosure_version, text_sha256, accepted_by_user_id "
                    "FROM copilot_consents ORDER BY accepted_at, created_at"
                )
            )
        ).all()
    assert [row[0] for row in rows] == ["withdrawn", "accepted"], "a second press records nothing"
    assert rows[1][1] == consent.DISCLOSURE_VERSION
    assert rows[1][2] == consent.DISCLOSURE_TEXT_SHA256
    assert str(rows[1][3]) == token.rsplit(":", 1)[1]
    async with untenanted_session() as session:
        audited = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'copilot.consent_accepted'"
                ),
                {"t": str(tenant_id)},
            )
        ).scalar_one()
    assert audited == 1


async def test_a_staff_member_cannot_switch_pip_and_is_offered_nothing() -> None:
    tenant_id, slug, token = await _make_tenant(role="staff")
    headers = _headers(token, slug)
    async with _client() as http:
        due = (await http.get(CONVERSATION, headers=headers)).json()["consent"]
    await turn_pip_on_for_tests(tenant_id)
    async with tenant_session(tenant_id) as session:
        await consent.withdraw_consent(
            session, tenant_id=tenant_id, user_id=await _owner_of(tenant_id), ip=None
        )
    async with _client() as http:
        off = (await http.get(CONSENT, headers=headers)).json()
        refused = await http.post(CONSENT, headers=headers)

    assert due["status"] == "terms_due" and due["can_accept"] is False
    assert off["status"] == "withdrawn" and off["can_accept"] is False
    assert refused.status_code == 403, refused.text
    assert (await _state(tenant_id)).status == "withdrawn"


async def test_a_view_as_session_cannot_turn_pip_on() -> None:
    _admin_id, admin_token = await _make_admin()
    org = await _make_org()
    await turn_pip_on_for_tests(org["id"])
    async with tenant_session(org["id"]) as session:
        await consent.withdraw_consent(
            session, tenant_id=org["id"], user_id=await _owner_of(org["id"]), ip=None
        )
    async with _client() as http:
        grant = await _mint_over_http(http, admin_token, str(org["slug"]))
        refused = await http.post(
            CONSENT, headers=_view_as_headers(admin_token, str(org["slug"]), grant)
        )
    assert refused.status_code == 403, refused.text
    assert (await _state(org["id"])).status == "withdrawn"


async def test_a_consent_is_invisible_to_another_tenant() -> None:
    """Hard rule 1: zero rows across the tenant boundary."""
    tenant_a, _slug, _token = await _make_tenant()
    tenant_b, _slug_b, _token_b = await _make_tenant()
    await turn_pip_on_for_tests(tenant_a)

    async with tenant_session(tenant_b) as session:
        seen = (await session.execute(text("SELECT count(*) FROM copilot_consents"))).scalar_one()
        state = await consent.read_consent(session, tenant_id=tenant_a)
    assert seen == 0
    assert state.status == "terms_due"


def test_the_words_an_owner_ticked_are_kept_as_they_were() -> None:
    """A row names a version and the hash of its words: both must stay producible."""
    assert set(consent.DISCLOSURE_TEXTS) == {r.revision for r in consent.DISCLOSURE.revisions}
    assert (
        hashlib.sha256(consent.DISCLOSURE_TEXTS["1"].encode()).hexdigest()
        == "fe8423ccb1220b3d14ce31439f37d8a63ee5962a555a51b6dbb585d218c26acf"
    )
    assert catalogue.reacceptance_required(consent.DISCLOSURE, "1") is False


# --- unmasked after consent -----------------------------------------------------------


async def test_a_number_in_the_question_reaches_the_model_as_typed(
    azure_leg: None, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    _tenant_id, slug, token = await make_tenant_with_pip()
    sent = _model(monkeypatch)

    with caplog.at_level(logging.DEBUG):
        async with _client() as http:
            events = await _events(http, ASK, _headers(token, slug), BODY)

    assert [name for name, _ in events][-1] == "done", events
    assert sent and NUMBER in _text_of(sent[0])
    # Hard rule 6: the number reached the model and no log line.
    assert NUMBER not in caplog.text


async def _lead(tenant_id: UUID, phone: str) -> UUID:
    async with tenant_session(tenant_id) as session:
        agent_id = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        lead_id = uuid.uuid4()
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "data, created_at, updated_at) VALUES (:i, :t, :a, :p, 'Ravi', 'inbound_call', "
                "'new', CAST(:d AS jsonb), now(), now())"
            ),
            {"i": lead_id, "t": tenant_id, "a": agent_id, "p": phone, "d": '{"city": "Guntur"}'},
        )
    return lead_id


def _context(tenant_id: UUID, *, unmasked: bool, role: str = "owner") -> tools.ToolContext:
    actor = Principal(realm="client", user_id=None, tenant_id=tenant_id, role=role)
    return tools.ToolContext(
        tenant_id=tenant_id,
        role=role,
        unmasked=tools.Unmasked(actor=actor, ip="203.0.113.9") if unmasked else None,
    )


async def test_a_tool_result_carries_the_raw_number_only_when_unmasked() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    await _lead(tenant_id, f"+91{NUMBER}")
    registry = service._read_tool_registry("client")
    args = json.dumps({"status": None, "search": NUMBER[-4:], "limit": None})

    unmasked = await tools.run_read_tool(
        "leads_search", args, context=_context(tenant_id, unmasked=True), registry=registry
    )
    masked = await tools.run_read_tool(
        "leads_search", args, context=_context(tenant_id, unmasked=False), registry=registry
    )

    assert f"+91{NUMBER}" in unmasked and "Ravi" in unmasked
    assert NUMBER not in masked and "[phone ••59]" in masked


async def test_lead_detail_shows_captured_values_only_when_unmasked() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    lead_id = await _lead(tenant_id, f"+91{NUMBER}")
    registry = service._read_tool_registry("client")
    args = json.dumps({"lead_id": str(lead_id)})

    unmasked = await tools.run_read_tool(
        "lead_detail", args, context=_context(tenant_id, unmasked=True), registry=registry
    )
    masked = await tools.run_read_tool(
        "lead_detail", args, context=_context(tenant_id, unmasked=False), registry=registry
    )

    assert "City: Guntur" in unmasked and NUMBER in unmasked
    assert "Guntur" not in masked and NUMBER not in masked


async def test_call_detail_reads_the_raw_transcript_and_audits_it() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    call_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        agent_id = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, created_at, updated_at) VALUES (:i, :t, :a, :e, 'inbound', "
                "'completed', '+919876500000', now(), now())"
            ),
            {"i": call_id, "t": tenant_id, "a": agent_id, "e": f"pc_{call_id.hex[:10]}"},
        )
        await session.execute(
            text(
                "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                "text_redacted, created_at, updated_at) VALUES (:id, :t, :c, 0, 'caller', "
                "'naa number 9876543210', 'naa number [phone ••10]', now(), now())"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "c": call_id},
        )
    registry = service._read_tool_registry("client")
    args = json.dumps({"call_id": str(call_id)})

    owner = await tools.run_read_tool(
        "call_detail", args, context=_context(tenant_id, unmasked=True), registry=registry
    )
    masked = await tools.run_read_tool(
        "call_detail", args, context=_context(tenant_id, unmasked=False), registry=registry
    )
    # Consent unmasks Pip; it does not hand `staff` the `calls:read_raw` the raw route
    # refuses them (hard rule 5), so their read stays redacted and is not a raw read.
    staff = await tools.run_read_tool(
        "call_detail",
        args,
        context=_context(tenant_id, unmasked=True, role="staff"),
        registry=registry,
    )

    assert "naa number 9876543210" in owner
    assert "9876543210" not in masked and "[phone ••10]" in masked
    assert "9876543210" not in staff and "[phone ••10]" in staff
    async with untenanted_session() as session:
        audited = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'transcript.read_raw' AND object_id = :c"
                ),
                {"t": str(tenant_id), "c": str(call_id)},
            )
        ).scalar_one()
    assert audited == 1, "only the unmasked read is audited, and it is"


# --- the admin console is exempt --------------------------------------------------------


async def test_the_admin_consoles_pip_sends_the_number_as_typed(
    azure_leg: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )

    async def _gate(_session: Any) -> None:
        return None

    monkeypatch.setattr(admin_routes, "require_platform_ai", _gate)
    sent = _model(monkeypatch)
    body = {**BODY, "screen": {"route": "/admin/tenants", "title": "Accounts", "realm": "admin"}}

    async with _client() as http:
        events = await _events(
            http, "/v1/admin/copilot/ask", {"Authorization": f"Bearer dev:admin:{admin_id}"}, body
        )
        conversation = await http.get(
            "/v1/admin/copilot/conversation",
            headers={"Authorization": f"Bearer dev:admin:{admin_id}"},
        )

    assert [name for name, _ in events][-1] == "done", events
    assert sent and NUMBER in _text_of(sent[0])
    assert conversation.json()["consent"]["status"] == "not_required"


# --- the standby never receives it ------------------------------------------------------


async def test_the_standby_leg_is_sent_masked_text(monkeypatch: pytest.MonkeyPatch) -> None:
    """Its terms permit training on inputs (SECURITY-COMPLIANCE §4): consent covers the
    models that answer Pip, not this one."""
    settings = get_settings()
    monkeypatch.setattr(settings, "sarvam_api_key", "k", raising=False)
    sent: list[Any] = []

    async def _complete(leg: chat.ChatLeg, messages: Any, **kwargs: Any) -> chat.ChatOutcome:
        sent.append(list(messages))
        return chat.ChatOutcome(content="ok", tool_calls=(), finish_reason="stop", usage=None)

    monkeypatch.setattr(chat, "complete", _complete)
    payload = CopilotAskIn.model_validate(
        {**BODY, "history": [{"role": "user", "content": f"earlier: {NUMBER}"}]}
    )
    capability = AssistCapability(available=True, provider=SARVAM_PROVIDER)
    events = [event async for event in service._answer_via_sarvam(payload, capability)]

    assert events and sent
    assert NUMBER not in _text_of(sent[0])
    assert "[phone ••59]" in _text_of(sent[0])


# --- a background task waits for the owner too -------------------------------------------


async def test_a_background_task_is_refused_on_an_account_pip_is_off_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _slug, token = await _make_tenant()
    user_id = UUID(token.rsplit(":", 1)[1])
    job_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO copilot_jobs (id, tenant_id, user_id, status, goal, screen_route, "
                "created_at, updated_at) VALUES (:i, :t, :u, 'queued', 'tidy the leads', "
                "'/c/x/leads', now(), now())"
            ),
            {"i": job_id, "t": tenant_id, "u": user_id},
        )
    reached: list[Any] = []

    async def _run(*args: Any, **kwargs: Any) -> AsyncIterator[service.CopilotEvent]:
        reached.append(args)
        yield service.CopilotEvent(text="no")

    monkeypatch.setattr(service, "run_copilot", _run)

    outcome = await copilot_jobs.run_copilot_job(
        {}, {"job_id": str(job_id), "tenant_id": str(tenant_id)}
    )

    assert outcome == "copilot_consent_required"
    assert reached == []


# --- turning Pip off (D-839) ---------------------------------------------------------------

WITHDRAW = "/v1/copilot/consent/withdraw"


async def test_the_owner_turns_pip_off_and_every_ask_and_task_is_refused_until_on_again(
    azure_leg: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the owner cannot turn Pip off, a withdrawal leaves Pip answering or a
    queued task running, or turning it on again does not undo it."""
    tenant_id, slug, token = await _make_tenant()
    sent = _model(monkeypatch)
    await turn_pip_on_for_tests(tenant_id)
    async with _client() as http:
        on = (await http.get(CONSENT, headers=_headers(token, slug))).json()
        off = await http.post(WITHDRAW, headers=_headers(token, slug))
        read = (await http.get(CONSENT, headers=_headers(token, slug))).json()
        events = await _events(http, ASK, _headers(token, slug), BODY)
    assert on["can_withdraw"] is True
    assert off.status_code == 201, off.text
    assert off.json()["status"] == "withdrawn" and off.json()["can_accept"] is True
    assert off.json()["withdrawn_at"] is not None and off.json()["can_withdraw"] is False
    assert read["status"] == "withdrawn"
    assert events[0][1]["type"].endswith("/copilot_consent_required")
    assert sent == []

    job_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO copilot_jobs (id, tenant_id, user_id, status, goal, screen_route, "
                "created_at, updated_at) VALUES (:i, :t, :u, 'queued', 'tidy the leads', "
                "'/c/x/leads', now(), now())"
            ),
            {"i": job_id, "t": tenant_id, "u": UUID(token.rsplit(":", 1)[1])},
        )
    outcome = await copilot_jobs.run_copilot_job(
        {}, {"job_id": str(job_id), "tenant_id": str(tenant_id)}
    )
    assert outcome == "copilot_consent_required"

    async with _client() as http:
        again = await http.post(CONSENT, headers=_headers(token, slug))
    assert again.json()["status"] == "accepted"
    async with tenant_session(tenant_id) as session:
        kinds = (
            (
                await session.execute(
                    text("SELECT kind FROM copilot_consents ORDER BY accepted_at, created_at")
                )
            )
            .scalars()
            .all()
        )
    assert kinds == ["accepted", "withdrawn", "accepted"], "append-only: nothing edited"
    async with untenanted_session() as session:
        audited = (
            await session.execute(
                text(
                    "SELECT count(*) FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'copilot.consent_withdrawn'"
                ),
                {"t": str(tenant_id)},
            )
        ).scalar_one()
    assert audited == 1


@pytest.mark.parametrize("change", ["withdrawn", "demoted", "removed"])
async def test_an_answer_under_way_stops_when_what_it_was_admitted_on_changes(
    change: str, azure_leg: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF an answer already running keeps reading the account, sending it to a model and
    acting after the owner turned Pip off, or after the person lost their role."""
    tenant_id, slug, token = await make_tenant_with_pip()
    person = UUID(token.rsplit(":", 1)[1])
    asked = 0

    async def changed() -> None:
        async with tenant_session(tenant_id) as session:
            if change == "withdrawn":
                await consent.withdraw_consent(
                    session, tenant_id=tenant_id, user_id=person, ip=None
                )
            else:
                await session.execute(
                    text(
                        "UPDATE memberships SET role = 'staff' WHERE user_id = :u"
                        if change == "demoted"
                        else "DELETE FROM memberships WHERE user_id = :u"
                    ),
                    {"u": person},
                )

    def _stream(leg: chat.ChatLeg, messages: Any, **kwargs: Any) -> AsyncIterator[chat.StreamEvent]:
        nonlocal asked
        asked += 1

        async def _iterate() -> AsyncIterator[chat.StreamEvent]:
            await changed()
            call = chat.ToolCall(
                id="c1",
                name="agents_find",
                arguments=json.dumps({"action": "agents_list", "args": {}}),
            )
            yield chat.StreamEvent(
                outcome=chat.ChatOutcome(
                    content="",
                    tool_calls=(call,),
                    finish_reason="tool_calls",
                    usage=chat.TokenUsage(prompt_tokens=10, output_tokens=5),
                )
            )

        return _iterate()

    monkeypatch.setattr(chat, "stream", _stream)
    async with _client() as http:
        events = await _events(http, ASK, _headers(token, slug), BODY)
    assert asked == 1, "a second model call was made after the change"
    assert "step" not in [name for name, _ in events], "a tool ran after the change"
    kind, problem = events[-1]
    assert kind == "error"
    expected = "copilot_consent_required" if change == "withdrawn" else "copilot_access_changed"
    assert problem["type"].endswith(f"/{expected}")


async def test_only_the_owner_signed_in_as_themselves_can_turn_pip_off() -> None:
    """FAILS IF: staff, or an operator viewing the account, can switch Pip off for everyone."""
    tenant_id, slug, token = await _make_tenant(role="staff")
    await turn_pip_on_for_tests(tenant_id)
    async with _client() as http:
        seen = (await http.get(CONSENT, headers=_headers(token, slug))).json()
        refused = await http.post(WITHDRAW, headers=_headers(token, slug))
    assert seen["status"] == "accepted" and seen["can_withdraw"] is False
    assert refused.status_code == 403, refused.text

    _admin_id, admin_token = await _make_admin()
    org = await _make_org()
    await turn_pip_on_for_tests(org["id"])
    async with _client() as http:
        grant = await _mint_over_http(http, admin_token, str(org["slug"]))
        viewing = await http.post(
            WITHDRAW, headers=_view_as_headers(admin_token, str(org["slug"]), grant)
        )
    assert viewing.status_code == 403, viewing.text
    async with tenant_session(org["id"]) as session:
        state = await consent.read_consent(session, tenant_id=org["id"])
    assert state.status == "accepted"


async def test_turning_off_a_pip_that_is_not_on_is_refused() -> None:
    _tenant_id, slug, token = await _make_tenant()
    async with _client() as http:
        refused = await http.post(WITHDRAW, headers=_headers(token, slug))
    assert refused.status_code == 409, refused.text
    assert refused.json()["type"].endswith("/copilot_consent_not_on")


@pytest.mark.parametrize(
    ("status", "says", "way"),
    [
        ("terms_due", "accept our terms", "open Agreements"),
        ("withdrawn", "turned Pip off", "turn it on there"),
    ],
)
def test_the_refusal_says_why_and_who_can_unlock_it(
    status: consent.ConsentStatus, says: str, way: str
) -> None:
    problem = consent.consent_required(status)
    assert isinstance(problem, ProblemError)
    assert problem.code == "copilot_consent_required"
    assert "account owner" in (problem.detail or "") and says in (problem.detail or "")
    assert way in (problem.remediation or "") and "ask them to" in (problem.remediation or "")


def test_the_standby_leg_masks_list_form_content_and_drops_parts_it_cannot_read() -> None:
    masked = service.masked_messages(
        [
            {"role": "user", "content": "call 9876543210"},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "and 9876500011"},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
                ],
            },
            {"role": "assistant", "content": None},
        ]
    )
    assert "9876543210" not in masked[0]["content"]
    assert masked[1]["content"] == [{"type": "text", "text": masked[1]["content"][0]["text"]}]
    assert "9876500011" not in masked[1]["content"][0]["text"]
    assert masked[2]["content"] is None
