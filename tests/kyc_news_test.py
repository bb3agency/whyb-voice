"""Who hears what became of a client's business check where its phone number is rented (D-1421):
the client by email, bell and WhatsApp, and our team, with whom to ring, when it was not taken."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.admin.team_news import TEAM_NEWS_JOB
from apps.api.campaigns import new_number_papers, papers_by_itself
from apps.api.campaigns.papers_news import PAPERS_NEWS_JOB, owner_contact
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import call_line_requests, kyc_notices, papers_news, team_news
from apps.workers import new_numbers as jobs
from apps.workers.whatsapp import Destination, SendResult, SendStatus
from sqlalchemy import text
from tests.decision_notices_test import Mailbox
from tests.new_number_test import store as store
from tests.numbers_support import admin_headers, attested_price, client_headers, http
from tests.plivo_chain_test import (
    Phones,
    _application,
    _approve,
    _certificate,
    _client,
    _filed,
    _pay,
    _submit,
    _tell_decision,
)
from tests.plivo_chain_test import _run_owed as _run_filing
from tests.plivo_chain_test import alarms as alarms
from tests.plivo_chain_test import hooks as hooks
from tests.plivo_chain_test import phones as phones

pytestmark = [pytest.mark.rls, pytest.mark.asyncio]

OWNER_MOBILE = "+919000000010"
REASON = "The name on the certificate does not match."


class Told:
    """Every message that left, by who it was for."""

    def __init__(self) -> None:
        self.client, self.team = Mailbox(), Mailbox()
        self.whatsapp: list[tuple[str, str, tuple[str, ...]]] = []


@pytest.fixture
def told(monkeypatch: pytest.MonkeyPatch) -> Told:
    box = Told()
    for module in (jobs, papers_news, kyc_notices):
        monkeypatch.setattr(module, "get_transport", lambda _purpose=None: box.client)
    monkeypatch.setattr(call_line_requests, "get_transport", lambda _purpose=None: box.team)

    async def send(to: Destination, key: str, values: tuple[str, ...]) -> SendResult:
        box.whatsapp.append((to.to_e164, key, values))
        return SendResult(SendStatus.SENT)

    async def owner(_session: Any, _tenant_id: UUID) -> Destination:
        return Destination(to_e164=OWNER_MOBILE, opt_in_at=datetime.now(UTC))

    class Admin:
        whatsapp_to, verified_at = "+919000000099", datetime.now(UTC)

    async def admins(_session: Any) -> list[Admin]:
        return [Admin()]

    monkeypatch.setattr(papers_news, "send_whatsapp", send)
    monkeypatch.setattr(papers_news, "resolve_destination", owner)
    monkeypatch.setattr(team_news, "send_whatsapp", send)
    monkeypatch.setattr(team_news, "everybody", admins)
    return box


async def _run_news(tenant_id: UUID) -> list[str]:
    """Run what was promised to the client and to us."""
    runs: dict[str, Any] = {
        "notify_new_number": jobs.notify_new_number,
        PAPERS_NEWS_JOB: papers_news.tell_of_number_papers,
        TEAM_NEWS_JOB: team_news.tell_our_team,
    }
    async with untenanted_session() as session:
        owed = (
            await session.execute(
                text(
                    "UPDATE outbox_messages SET status = 'published', published_at = now() "
                    "WHERE job = ANY(:jobs) AND status = 'pending' "
                    "AND payload->>'tenant_id' = :t "
                    "AND COALESCE(payload->>'kind', 'papers_trouble') = 'papers_trouble' "
                    "RETURNING id, job, payload"
                ),
                {"jobs": list(runs), "t": str(tenant_id)},
            )
        ).all()
    return [
        f"{row.job}={await runs[row.job]({}, dict(row.payload))}"
        for row in sorted(owed, key=lambda row: row.id)
    ]


async def _operator() -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, email, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', :e, now(), now())"
            ),
            {"id": uuid.uuid4(), "e": f"ops-{uuid.uuid4().hex[:8]}@example.com"},
        )


async def _with_plivo(store: dict[str, bytes]) -> UUID:
    """Paid, verified, filed, and its owner has a name and a phone number."""
    await _operator()
    tenant_id = await _client()
    await _filed(tenant_id, store)
    await _run_filing(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE users SET name = 'Lakshmi Rao', phone = :p WHERE id = "
                "(SELECT user_id FROM memberships WHERE tenant_id = :t AND role = 'owner' LIMIT 1)"
            ),
            {"p": f"+9190{uuid.uuid4().int % 10**8:08d}", "t": tenant_id},
        )
    return tenant_id


async def _bells(tenant_id: UUID) -> list[str]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT title FROM notification_deliveries "
                "WHERE kind = 'numbers' ORDER BY created_at"
            )
        )
    return [str(r[0]) for r in rows.all()]


async def test_an_approved_client_hears_it_even_where_we_get_the_number_for_it(
    phones: Phones,
    store: dict[str, bytes],
    hooks: httpx.AsyncClient,
    told: Told,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "number_resale_authorization", None)
    tenant_id = await _with_plivo(store)
    phones.decide("accepted")
    await _tell_decision(hooks, phones, tenant_id)
    assert await _run_news(tenant_id) == [f"{PAPERS_NEWS_JOB}=sent"]
    assert told.client.sent[-1]["subject"] == "Your business is approved"
    assert "We are getting it for you" in told.client.sent[-1]["body"]
    assert await _bells(tenant_id) == ["Your business is approved"]
    ((to, key, values),) = told.whatsapp
    assert (to, key) == (OWNER_MOBILE, "documents_result")
    assert values[1:] == (
        "Your phone number",
        "Accepted",
        "Nothing now. We are getting your number",
    )
    assert told.team.sent == [], "good news needs nobody of ours"

    headers = await client_headers(tenant_id)
    async with http() as web:
        status = (await web.get("/v1/numbers/own/status", headers=headers)).json()
    assert (status["available"], status["kyc_status"]) == (False, "verified")
    assert status["business_status"] == "accepted"

    # The same answer read again is no news.
    await new_number_papers.check_papers(tenant_id, account="plivo")
    assert await _run_news(tenant_id) == []


async def test_an_approved_client_that_buys_its_own_number_is_told_once_with_that_step(
    phones: Phones, store: dict[str, bytes], hooks: httpx.AsyncClient, told: Told
) -> None:
    await attested_price()
    tenant_id = await _with_plivo(store)
    phones.decide("accepted")
    await _tell_decision(hooks, phones, tenant_id)
    assert await _run_news(tenant_id) == ["notify_new_number=sent"]
    assert told.client.sent[-1]["subject"] == "Your business is approved"
    assert [(key, *values[2:]) for _, key, values in told.whatsapp] == [
        ("documents_result", "Accepted", "Choose your number")
    ]


async def test_a_client_turned_down_is_told_what_to_send_and_we_are_told_whom_to_ring(
    phones: Phones,
    store: dict[str, bytes],
    hooks: httpx.AsyncClient,
    told: Told,
    alarms: list[str],
) -> None:
    tenant_id = await _with_plivo(store)
    phones.decide("rejected", reason=REASON)
    await _tell_decision(hooks, phones, tenant_id)
    assert sorted(await _run_news(tenant_id)) == [
        "notify_new_number=sent",
        f"{TEAM_NEWS_JOB}=sent",
    ]
    mail = told.client.sent[-1]
    assert len({m["body"] for m in told.client.sent}) == 1, "one message, to each of its people"
    assert mail["subject"] == "Your phone number is not approved yet"
    assert "Certificate of Incorporation or Udyam certificate" in mail["body"]
    ours = told.team.sent[-1]
    assert "KYC turned down" in ours["subject"]
    for said in (REASON, "Lakshmi Rao", "+91 90", "We asked the client for a fresh certificate."):
        assert said in ours["body"], said
    by_key = {key: values for _, key, values in told.whatsapp}
    assert set(by_key) == {"documents_result", "client_kyc_failed"}
    assert by_key["documents_result"][2] == "Not accepted"
    assert by_key["client_kyc_failed"][1:4] == (
        "Turned down by Plivo",
        REASON,
        "Lakshmi Rao",
    )
    for client_text in (
        mail["body"],
        " ".join(by_key["documents_result"]),
        *await _bells(tenant_id),
    ):
        assert "Plivo" not in client_text and REASON not in client_text, "D-679"

    # Corrected and refused again: the application and its attempt are the same, the news is not.
    await _certificate(tenant_id, store, slot="business_second")
    async with tenant_session(tenant_id) as session:
        await papers_by_itself.owe_papers(session, tenant_id=tenant_id)
    assert await _run_filing(tenant_id) == ["send_number_papers=send"]
    phones.decide("rejected", reason="Still not the same name.")
    await _tell_decision(hooks, phones, tenant_id)
    assert sorted(await _run_news(tenant_id)) == [
        "notify_new_number=sent",
        f"{TEAM_NEWS_JOB}=sent",
    ]
    assert "Still not the same name." in told.team.sent[-1]["body"]


async def test_a_hold_is_told_to_both_and_reads_as_a_hold(
    phones: Phones,
    store: dict[str, bytes],
    hooks: httpx.AsyncClient,
    told: Told,
    alarms: list[str],
) -> None:
    await attested_price()
    tenant_id = await _with_plivo(store)
    phones.decide("suspended", reason="Complaints")
    await _tell_decision(hooks, phones, tenant_id)
    assert sorted(await _run_news(tenant_id)) == [
        f"{PAPERS_NEWS_JOB}=sent",
        f"{TEAM_NEWS_JOB}=sent",
    ]
    assert told.client.sent[-1]["subject"] == "Your phone number approval is on hold"
    assert "We told the client" in told.team.sent[-1]["body"]
    async with http() as web:
        status = (
            await web.get("/v1/numbers/own/status", headers=await client_headers(tenant_id))
        ).json()
    assert status["business_status"] == "on_hold"


async def test_papers_that_could_not_be_sent_are_ours_to_put_right(
    phones: Phones, store: dict[str, bytes], told: Told, alarms: list[str]
) -> None:
    phones.also_wants = [
        {"document_type_id": str(uuid.uuid4()), "name": "Director Photo", "proof_required": True}
    ]
    tenant_id = await _with_plivo(store)
    assert await _run_news(tenant_id) == [f"{TEAM_NEWS_JOB}=sent"]
    assert "could not be sent" in told.team.sent[-1]["subject"]
    assert "has not been told" in told.team.sent[-1]["body"]
    assert told.client.sent == []


async def test_an_answer_that_changed_before_it_was_told_is_not_told(
    phones: Phones,
    store: dict[str, bytes],
    hooks: httpx.AsyncClient,
    told: Told,
    alarms: list[str],
) -> None:
    tenant_id = await _with_plivo(store)
    phones.decide("suspended", reason="Complaints")
    await _tell_decision(hooks, phones, tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE number_applications SET status = 'accepted'"))
    assert sorted(await _run_news(tenant_id)) == [
        f"{PAPERS_NEWS_JOB}=superseded",
        f"{TEAM_NEWS_JOB}=superseded",
    ]
    assert told.client.sent == told.team.sent == []


async def test_a_verified_client_with_no_certificate_is_asked_for_one_once(
    phones: Phones, store: dict[str, bytes], told: Told
) -> None:
    """Verified through DigiLocker alone: nothing could be filed, and nobody said so."""
    tenant_id = await _client()
    await _pay(tenant_id)
    await _submit(tenant_id, store)
    await _approve(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("DELETE FROM kyc_documents"))
    await client_headers(tenant_id)
    assert "send_number_papers=no_certificate" in await _run_filing(tenant_id)
    assert await _run_news(tenant_id) == ["notify_new_number=sent"] or told.client.sent
    assert told.client.sent[-1]["subject"] == "One more paper for your phone number"
    async with tenant_session(tenant_id) as session:
        assert not await papers_by_itself.owe_missed_papers(session, tenant_id=tenant_id)
        verdict = await papers_by_itself.read_verdict(session, tenant_id=tenant_id)
    assert verdict == "certificate_asked_for"
    assert phones.filed == []


async def test_our_own_review_goes_by_whatsapp_too(
    phones: Phones, store: dict[str, bytes], told: Told
) -> None:
    tenant_id = await _client()
    await _submit(tenant_id, store)
    await client_headers(tenant_id)
    await _approve(tenant_id)
    payload = {"tenant_id": str(tenant_id), "decision": "approve"}
    assert await kyc_notices.notify_kyc_decision({}, payload) == "sent"
    ((_, key, values),) = told.whatsapp
    assert (key, values[1:]) == (
        "documents_result",
        ("Your account", "Accepted", "Get your phone number"),
    )


async def test_the_operators_page_says_whom_to_ring(
    phones: Phones, store: dict[str, bytes], told: Told
) -> None:
    tenant_id = await _with_plivo(store)
    async with http() as web:
        detail = await web.get(f"/v1/admin/new-numbers/{tenant_id}", headers=await admin_headers())
    async with tenant_session(tenant_id) as session:
        owner = await owner_contact(session, tenant_id=tenant_id)
    assert owner is not None
    assert detail.json()["contact"] == {
        "name": "Lakshmi Rao",
        "phone": owner.phone,
        "email": owner.email,
    }
    assert (await _application(tenant_id)).status == "submitted"
