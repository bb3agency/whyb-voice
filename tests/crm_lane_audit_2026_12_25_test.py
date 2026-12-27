"""People, their history and their files, 25 Dec 2026."""

from __future__ import annotations

import logging
import uuid
from typing import Any

import httpx
import pytest
from apps.api.actions import credentials as creds
from apps.api.actions import execution, oauth
from apps.api.actions import routes as action_routes
from apps.api.actions import whatsapp as wa
from apps.api.actions.execution import CallFacts
from apps.api.actions.service import LoadedTool
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.crm import find, notes, swipe
from apps.api.crm import routes as crm_routes
from apps.api.crm import service as crm
from apps.api.db.session import tenant_session
from apps.api.whatsapp import history, templates
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.lead_assignment_test import _client, _headers, _the_lead

pytestmark = [pytest.mark.rls]


@pytest.mark.parametrize(
    ("payload", "title", "detail"),
    [
        (
            {
                "kind": "call_deferred",
                "rule": "calling_hours",
                "callback_at": "2026-12-26T03:30:00+00:00",
            },
            "Call booked for later",
            "26 Dec 2026, 09:00 am IST",
        ),
        ({"kind": "call_deferred", "rule": "follow_up_turn"}, "Call waiting", "their turn"),
        ({"kind": "held", "rule": "held_for_release"}, "Waiting for you", "Release it"),
        ({"kind": "call_unconfirmed", "code": "x"}, "Call not confirmed", "did not say"),
    ],
)
def test_the_history_says_what_became_of_a_new_leads_first_call(
    payload: dict[str, object], title: str, detail: str
) -> None:
    said = crm._project_event("note", payload, {})
    assert said[0] == title
    assert said[1] is not None and detail in said[1]


def test_a_list_of_answers_is_written_in_a_file_as_the_screen_shows_it() -> None:
    assert crm._csv_value(["2 BHK", "3 BHK"]) == "2 BHK, 3 BHK"
    assert crm._csv_value(["=1+1", "x"]) == "\t=1+1, x"


async def test_a_number_typed_in_telugu_digits_is_found() -> None:
    tenant_id, _, _ = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    async with tenant_session(tenant_id) as session:
        phone = (
            await session.execute(
                text("SELECT phone_e164 FROM leads WHERE id = :i"), {"i": lead_id}
            )
        ).scalar_one()
        typed = str(phone)[-10:].translate({ord(str(d)): chr(0x0C66 + d) for d in range(10)})
        found = await find.find_people(session, typed, limit=5)
    assert [p.lead_id for p in found] == [lead_id]


def test_a_refusal_does_not_keep_the_requests_that_met_it() -> None:
    """One exception raised for everybody keeps the frames, and so the search text and the
    session, of every request that was ever refused with it."""
    kept: list[int] = []
    for _ in range(3):
        with pytest.raises(ProblemError) as refused:
            crm_routes._refuse_search_in_query("98765")
        frames, at = 0, refused.value.__traceback__
        while at is not None:
            frames, at = frames + 1, at.tb_next
        kept.append(frames)
    assert kept[0] == kept[1] == kept[2]
    assert not [name for name, value in vars(notes).items() if isinstance(value, ProblemError)]


async def test_the_audit_of_a_searched_bulk_change_says_it_was_searched(
    caplog: pytest.LogCaptureFixture,
) -> None:
    tenant_id, slug, token = await _make_tenant()
    await _the_lead(tenant_id)
    with caplog.at_level(logging.INFO, logger="apps.api.compliance.audit"):
        async with _client() as http:
            answer = await http.post(
                "/v1/leads/bulk",
                headers=_headers(slug, token),
                json={"scope": "filter", "action": "status", "status": "won", "search": "a"},
            )
    assert answer.status_code == 200, answer.text
    entry = next(r for r in caplog.records if r.getMessage() == "audit")
    assert entry.__dict__["searched"] is True


async def test_a_person_erased_since_the_call_is_not_offered_a_call_back() -> None:
    tenant_id, _, _ = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    async with tenant_session(tenant_id) as session:
        call_id = (
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, lead_id, engine_call_id, "
                    "direction, status, from_e164, to_e164, created_at, updated_at) "
                    "SELECT gen_random_uuid(), tenant_id, agent_id, id, 'crm25-' || id, "
                    "'inbound', 'no_answer', phone_e164, '+918047000000', now(), now() "
                    "FROM leads WHERE id = :l RETURNING id"
                ),
                {"l": lead_id},
            )
        ).scalar_one()
        await session.execute(
            text("UPDATE leads SET deleted_at = now(), phone_e164 = 'erased-x' WHERE id = :l"),
            {"l": lead_id},
        )
        with pytest.raises(ProblemError) as refused:
            await crm.plan_callback(session, call_id)
    assert refused.value.code == "callback_no_lead"


def test_a_test_delivery_carries_only_outcomes_a_real_one_can() -> None:
    from apps.api.crm.outcomes import OUTCOME_TAGS
    from apps.api.integrations import events, service

    for event in service.EVENT_TYPES:
        outcome = events.sample_data(event).get("outcome")
        assert outcome is None or outcome in OUTCOME_TAGS, event


# --- connected accounts and messages -----------------------------------------------------


async def test_testing_a_connection_keeps_the_token_the_vendor_gave_in_its_place(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        made = await creds.create_credential(
            session, tenant_id=tenant_id, kind="hubspot", label="HubSpot", secret="old-refresh"
        )

    def _answer(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/token"):
            return httpx.Response(200, json={"access_token": "at", "refresh_token": "new-refresh"})
        return httpx.Response(200, json={"results": []})

    monkeypatch.setattr(
        action_routes,
        "egress_client",
        lambda **_: httpx.AsyncClient(transport=httpx.MockTransport(_answer)),
    )
    monkeypatch.setattr(oauth, "require_configured", lambda kind: None)
    owner = Principal(
        realm="client",
        user_id=uuid.uuid4(),
        tenant_id=tenant_id,
        role="owner",
        impersonating=False,
    )
    async with tenant_session(tenant_id) as session:
        out = await action_routes.test_credential(made.id, session, owner)
    assert out.ok
    async with tenant_session(tenant_id) as session:
        held = await creds.resolve_credential(session, tenant_id=tenant_id, credential_id=made.id)
    assert held is not None and held.secret == "new-refresh"


@pytest.mark.parametrize(("recipient", "answered"), [("98765 00011", True), ("9876500022", False)])
async def test_a_callers_yes_is_only_for_the_number_they_are_on(
    monkeypatch: pytest.MonkeyPatch, recipient: str, answered: bool
) -> None:
    asked: list[wa.SpokenConsent | None] = []

    async def _gate(session: Any, *, spoken: wa.SpokenConsent | None = None, **_: Any) -> str:
        asked.append(spoken)
        raise wa.WhatsAppNotOptedInError()

    monkeypatch.setattr(wa, "assert_recipient_may_be_messaged", _gate)
    tool = LoadedTool(
        id=uuid.uuid4(),
        tenant_id=uuid.uuid4(),
        agent_id=uuid.uuid4(),
        kind="whatsapp",
        provider="meta_cloud",
        name="send_details",
        description="Send the details.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=uuid.uuid4(),
        config={"recipient_param": "to", "template": "details", "language": "en"},
        params=[{"name": "to", "source": "ai", "description": "The number to send it to"}],
    )
    result = await execution.execute_action(
        None,  # type: ignore[arg-type]
        tool=tool,
        received={"to": recipient},
        source="in_call",
        audit=False,
        call=CallFacts(call_ref="c", caller_e164="+919876500011", direction="inbound"),
        spoken=wa.SpokenConsent("yes", "yes send it", uuid.uuid4(), "c", tool.id),
    )
    assert result.status == "not_opted_in"
    assert [s is not None for s in asked] == [answered]


async def test_a_number_lists_only_the_messages_it_sent() -> None:
    tenant_id, _, _ = await _make_tenant()
    lead_id = await _the_lead(tenant_id)
    accounts_of: list[uuid.UUID] = []
    async with tenant_session(tenant_id) as session:
        for n in range(2):
            account_id = uuid.uuid4()
            accounts_of.append(account_id)
            await session.execute(
                text(
                    "INSERT INTO whatsapp_accounts (id, tenant_id, waba_id, onboarding, status, "
                    "created_at, updated_at) VALUES (:i, :t, :w, 'new', 'connected', now(), now())"
                ),
                {"i": account_id, "t": tenant_id, "w": str(uuid.uuid4().int)[:15]},
            )
            template_id = await templates.insert_template(
                session,
                tenant_id=tenant_id,
                account_id=account_id,
                name=f"message_{n}",
                language="en",
                category="UTILITY",
                body="Hello from us.",
                variables=[],
                origin="client",
                purpose=None,
            )
            await swipe.record_whatsapp_on_timeline(
                session,
                lead_id=lead_id,
                template=f"message_{n}",
                out=swipe.WhatsAppSendOut(status="sent"),
                actor="system",
                template_id=template_id,
            )
        for n, account_id in enumerate(accounts_of):
            shown = await history.recent(session, account_id=account_id, credential_id=uuid.uuid4())
            assert [m.what for m in shown] == [f"message_{n}"]


async def test_a_message_written_under_a_deleted_ones_name_is_the_owners_own() -> None:
    """A ready-made message is sent by our code with its own list of values, so one the owner
    wrote must not be taken for it."""
    tenant_id, _, _ = await _make_tenant()
    account_id = uuid.uuid4()

    async def write(origin: str, purpose: str | None, session: Any) -> uuid.UUID | None:
        return await templates.insert_template(
            session,
            tenant_id=tenant_id,
            account_id=account_id,
            name="whyb_missed_call",
            language="en",
            category="UTILITY",
            body="Hello from us.",
            variables=[],
            origin=origin,
            purpose=purpose,
        )

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO whatsapp_accounts (id, tenant_id, waba_id, onboarding, status, "
                "created_at, updated_at) VALUES (:i, :t, :w, 'new', 'connected', now(), now())"
            ),
            {"i": account_id, "t": tenant_id, "w": str(uuid.uuid4().int)[:15]},
        )
        first = await write("whyb", "missed_call", session)
        await session.execute(text("UPDATE whatsapp_templates SET status = 'deleted'"))
        assert await write("client", None, session) == first
        row = (await session.execute(text("SELECT origin, purpose FROM whatsapp_templates"))).one()
    assert tuple(row) == ("client", None)
