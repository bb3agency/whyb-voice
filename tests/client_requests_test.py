"""Every "Ask us" is a request an operator answers (D-1225, founder 26 Dec 2026).

One open request per client, kind and subject however often it is tapped; only an owner may ask;
operators are told through the outbox; a yes opens the thing or makes the change in the same
transaction; a no carries its reason to the client's bell; and no client sees another's.
"""

from __future__ import annotations

import asyncio
import re
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from apps.api.admin.members_routes import remove_member_confirmation
from apps.api.billing.wallet_routes import router as wallet_router
from apps.api.core.console_links import admin_client_requests_link
from apps.api.core.errors import install_error_handlers
from apps.api.core.rbac import assert_policy_registry_complete
from apps.api.crm import service as crm
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.notifications import service as bell
from apps.api.tenancy import client_request_routes, client_requests, closure
from apps.api.tenancy.client_request_kinds import KINDS
from apps.api.tenancy.client_request_routes import answer_confirmation, router
from apps.workers import call_line_requests as mailer
from apps.workers import client_requests as worker
from apps.workers.settings import WorkerSettings
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.call_handling_test import _operator, _tenant
from tests.call_line_requests_test import _admin_with_email, _Mailbox
from tests.member_invitations_test import _redeem, mailed_invitation_token
from whyb_shared.extraction import ExtractionField

pytestmark = [pytest.mark.rls]

ASK = "/v1/client-requests"
QUEUE = "/v1/admin/client-requests"


def _client() -> AsyncClient:
    application = FastAPI()
    install_error_handlers(application)
    application.include_router(router)
    application.include_router(wallet_router)
    assert_policy_registry_complete(application)
    return AsyncClient(transport=ASGITransport(app=application), base_url="http://api")


def _answer(tenant_id: uuid.UUID, request_id: str, answer: str) -> str:
    return f"/v1/admin/organizations/{tenant_id}/client-requests/{request_id}/{answer}"


async def _notices(tenant_id: uuid.UUID) -> list[dict[str, str]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :tid"
            ),
            {"job": client_requests.OPERATOR_NOTICE_JOB, "tid": str(tenant_id)},
        )
        return [dict(r[0]) for r in rows.all()]


async def _approved(tenant_id: uuid.UUID, owner: dict[str, str], body: dict[str, str]) -> None:
    operator = await _operator()
    async with _client() as client:
        asked = await client.post(ASK, headers=owner, json=body)
        assert asked.status_code == 201, asked.text
        rid = asked.json()["id"]
        yes = await client.post(
            _answer(tenant_id, rid, "approve"),
            headers={**operator, "X-Confirm-Action": answer_confirmation(uuid.UUID(rid))},
            json={},
        )
    assert yes.status_code == 200, yes.text


async def _audited(tenant_id: uuid.UUID, action: str, object_id: str) -> list[str]:
    """Who the trail of the thing that changed names, beside the request's own."""
    async with tenant_session(tenant_id) as session:
        found = await session.execute(
            text("SELECT actor_type FROM audit_log WHERE action = :action AND object_id = :oid"),
            {"action": action, "oid": object_id},
        )
        return list(found.scalars())


async def _bell(tenant_id: uuid.UUID) -> bell.NotificationOut:
    async with tenant_session(tenant_id) as session:
        feed = await bell.feed(session, tenant_id=tenant_id, user_id=None, limit=30)
    return next(n for n in feed.items if n.source == "client_request")


async def test_a_second_tap_answers_the_open_request_and_tells_nobody_twice() -> None:
    tenant_id, _agent, owner = await _tenant()
    body = {"kind": "phone_number", "note": " Guntur "}
    async with _client() as client:
        first = await client.post(ASK, headers=owner, json=body)
        again = await client.post(ASK, headers=owner, json={**body, "note": "Vijayawada"})
        other = await client.post(
            ASK, headers=owner, json={"kind": "connect_service", "subject": "hubspot"}
        )
        mine = await client.get(ASK, headers=owner)
    assert (first.status_code, again.status_code, other.status_code) == (201, 200, 201), first.text
    assert again.json()["id"] == first.json()["id"]
    assert {r["kind"] for r in mine.json()["requests"]} == {"phone_number", "connect_service"}
    assert len(await _notices(tenant_id)) == 2
    async with tenant_session(tenant_id) as session:
        note = (
            await session.execute(
                text("SELECT note FROM client_requests WHERE kind = 'phone_number'")
            )
        ).scalar_one()
    assert note == "Guntur"


async def test_two_taps_at_the_same_instant_open_one_request() -> None:
    tenant_id, _agent, owner = await _tenant()
    user_id = uuid.UUID(owner["Authorization"].rsplit(":", 1)[1])

    async def tap() -> tuple[uuid.UUID, bool]:
        async with tenant_session(tenant_id) as session:
            found, created = await client_requests.ask(
                session,
                tenant_id=tenant_id,
                user_id=user_id,
                kind="older_credit_history",
                subject="",
                note=None,
            )
        return found.id, created

    results = await asyncio.gather(tap(), tap())
    assert results[0][0] == results[1][0]
    assert sorted(created for _id, created in results) == [False, True]


async def test_only_an_owner_asks_and_only_for_what_exists() -> None:
    _t, _agent, staff = await _tenant(role="staff")
    _t2, _agent2, owner = await _tenant()
    async with _client() as client:
        refused = await client.post(ASK, headers=staff, json={"kind": "bigger_downloads"})
        read = await client.get(ASK, headers=staff)
        unknown = await client.post(ASK, headers=owner, json={"kind": "a_pony"})
        nobodys = await client.post(
            ASK, headers=owner, json={"kind": "full_numbers", "subject": str(uuid.uuid4())}
        )
        blank = await client.post(ASK, headers=owner, json={"kind": "phone_number", "note": "  "})
    assert refused.status_code == 403, refused.text
    assert read.json() == {"requests": []}
    assert unknown.status_code == 422
    assert nobodys.json()["type"].endswith("/client_request_subject")
    assert blank.json()["type"].endswith("/client_request_note_missing")


async def test_one_clients_requests_are_invisible_to_another() -> None:
    a, _agent_a, owner_a = await _tenant()
    b, _agent_b, owner_b = await _tenant()
    operator = await _operator()
    async with _client() as client:
        asked = (await client.post(ASK, headers=owner_a, json={"kind": "bigger_downloads"})).json()
        seen_by_b = await client.get(ASK, headers=owner_b)
        wrong_door = await client.post(
            _answer(b, asked["id"], "approve"), headers=operator, json={}
        )
    assert seen_by_b.json() == {"requests": []}
    assert wrong_door.json()["type"].endswith("/client_request_not_open")
    count = text("SELECT count(*) FROM client_requests")
    async with tenant_session(b) as session:
        assert (await session.execute(count)).scalar() == 0
        # The operators' scan, run from B's own session, widens nothing and puts B's scope back.
        seen = (await session.execute(text("SELECT id FROM open_client_request_scan()"))).all()
        after = (await session.execute(text("SELECT current_setting('app.tenant_id')"))).scalar()
    assert seen == [] and after == str(b)
    async with untenanted_session() as session:
        assert (await session.execute(count)).scalar() == 0, "no tenant GUC, no rows"
    async with tenant_session(a) as session:
        assert (await session.execute(count)).scalar() == 1


async def test_the_operators_list_names_the_client_the_thing_and_the_next_step(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()

    def _no_session(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("the operators' list opened a tenant session")

    async with _client() as client:
        await client.post(ASK, headers=owner, json={"kind": "phone_number", "note": "Guntur"})
        await client.post(ASK, headers=owner, json={"kind": "older_credit_history"})
        monkeypatch.setattr(client_request_routes, "tenant_session", _no_session)
        listed = await client.get(QUEUE, headers=operator)
        monkeypatch.undo()
        staff_like = await client.get(QUEUE, headers=owner)
    assert listed.status_code == 200, listed.text
    assert staff_like.status_code in (401, 403)
    mine = {r["kind"]: r for r in listed.json() if r["tenant_id"] == str(tenant_id)}
    number, older = mine["phone_number"], mine["older_credit_history"]
    assert number["note"] == "Guntur" and number["asked_by"].endswith("@example.com")
    assert number["how"] == "work"
    assert number["admin_href"] == f"/admin/tenants/{tenant_id}/numbers"
    assert older["how"] == "opens" and older["admin_href"] is None
    assert older["title"] == KINDS["older_credit_history"].title


async def test_a_closed_accounts_request_waits_off_the_list_until_it_is_opened_again() -> None:
    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()

    async def listed(client: AsyncClient) -> bool:
        rows = (await client.get(QUEUE, headers=operator)).json()
        return str(tenant_id) in {row["tenant_id"] for row in rows}

    async with _client() as client:
        await client.post(ASK, headers=owner, json={"kind": "older_credit_history"})
        assert await listed(client)
        async with tenant_session(tenant_id) as session:
            await closure.close_account(session, tenant_id=tenant_id, reason="left", closed_by=None)
        assert not await listed(client)
        async with tenant_session(tenant_id) as session:
            await closure.restore_account(session, tenant_id=tenant_id)
        assert await listed(client)


async def _entries(tenant_id: uuid.UUID, count: int) -> None:
    start = datetime.now(UTC) - timedelta(days=count)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, balance_after, "
                "occurred_at) SELECT gen_random_uuid(), :tid, 1, 'adjustment', "
                "'seed:' || n || ':' || :tid, n, CAST(:start AS timestamptz) "
                "+ make_interval(days => n) FROM generate_series(1, :n) n"
            ),
            {"tid": tenant_id, "start": start, "n": count},
        )


async def test_a_yes_opens_every_older_credit_entry_a_page_at_a_time() -> None:
    tenant_id, _agent, owner = await _tenant()
    await _entries(tenant_id, 7)
    path = "/v1/billing/wallet/ledger?limit=3"
    async with _client() as client:
        first = (await client.get(path, headers=owner)).json()
        shut = await client.get(f"{path}&before={first['entries'][-1]['id']}", headers=owner)
    assert (len(first["entries"]), first["has_older"], first["older_open"]) == (3, True, False)
    assert shut.json()["type"].endswith("/older_credit_history_closed")

    await _approved(tenant_id, owner, {"kind": "older_credit_history"})

    seen: list[str] = []
    async with _client() as client:
        page = (await client.get(path, headers=owner)).json()
        assert page["older_open"] is True
        while True:
            seen += [e["balance_after_inr"] for e in page["entries"]]
            if not page["has_older"]:
                break
            last = page["entries"][-1]["id"]
            page = (await client.get(f"{path}&before={last}", headers=owner)).json()
        asked_again = await client.post(ASK, headers=owner, json={"kind": "older_credit_history"})
        mine = await client.get(ASK, headers=owner)
    assert [float(v) for v in seen] == [7, 6, 5, 4, 3, 2, 1], "each entry once, newest first"
    assert asked_again.status_code == 409
    [request] = mine.json()["requests"]
    assert request["status"] == "done"
    notice = await _bell(tenant_id)
    assert notice.title == "Your older credit history is open." and notice.tone == "success"
    assert notice.href == "/billing?tab=transactions"


async def test_a_yes_allows_bigger_files(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _agent, owner = await _tenant()
    async with tenant_session(tenant_id) as session:
        assert await crm.export_row_limit(session) == crm.MAX_EXPORT_ROWS
    await _approved(tenant_id, owner, {"kind": "bigger_downloads"})
    async with tenant_session(tenant_id) as session:
        assert await crm.export_row_limit(session) == crm.MAX_EXPORT_ROWS_OPENED
    assert crm.MAX_EXPORT_ROWS_OPENED > crm.MAX_EXPORT_ROWS


async def _endpoint(tenant_id: uuid.UUID, *, active: bool = True) -> str:
    endpoint_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO outbound_webhooks (id, tenant_id, url, events, kind, active, "
                "secret_ref, created_at, updated_at) VALUES (:id, :tid, "
                "'https://crm.example.com/hook/very-secret-part', ARRAY['lead.created'], "
                "'webhook', :active, 'ref', now(), now())"
            ),
            {"id": endpoint_id, "tid": tenant_id, "active": active},
        )
    return str(endpoint_id)


async def _sends_full_numbers(tenant_id: uuid.UUID, endpoint_id: str) -> bool:
    async with tenant_session(tenant_id) as session:
        value = (
            await session.execute(
                text("SELECT mapping->>'include_raw_phone' FROM outbound_webhooks WHERE id = :id"),
                {"id": endpoint_id},
            )
        ).scalar()
    return value == "true"


async def test_a_yes_sends_full_numbers_to_that_destination_only() -> None:
    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()
    wanted, other = await _endpoint(tenant_id), await _endpoint(tenant_id)
    async with _client() as client:
        asked = (
            await client.post(ASK, headers=owner, json={"kind": "full_numbers", "subject": wanted})
        ).json()
        listed = (await client.get(QUEUE, headers=operator)).json()
        # It lifts a guard over callers' numbers, so the operator confirms it.
        unconfirmed = await client.post(
            _answer(tenant_id, asked["id"], "approve"), headers=operator, json={}
        )
        assert not await _sends_full_numbers(tenant_id, wanted)
        yes = await client.post(
            _answer(tenant_id, asked["id"], "approve"),
            headers={**operator, "X-Confirm-Action": answer_confirmation(uuid.UUID(asked["id"]))},
            json={},
        )
    row = next(r for r in listed if r["id"] == asked["id"])
    assert row["subject"] == "crm.example.com", "never the address's secret part"
    assert unconfirmed.status_code in (403, 409, 428), unconfirmed.text
    assert yes.status_code == 200, yes.text
    assert await _sends_full_numbers(tenant_id, wanted)
    assert not await _sends_full_numbers(tenant_id, other)
    assert await _audited(tenant_id, "integration_endpoint.updated", wanted) == ["admin"]


async def test_a_change_that_cannot_be_made_leaves_the_request_waiting() -> None:
    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()
    endpoint = await _endpoint(tenant_id)
    async with _client() as client:
        asked = (
            await client.post(
                ASK, headers=owner, json={"kind": "full_numbers", "subject": endpoint}
            )
        ).json()
        async with tenant_session(tenant_id) as session:
            await session.execute(text("UPDATE outbound_webhooks SET active = false"))
        gone = await client.post(
            _answer(tenant_id, asked["id"], "approve"),
            headers={**operator, "X-Confirm-Action": answer_confirmation(uuid.UUID(asked["id"]))},
            json={},
        )
        mine = await client.get(ASK, headers=owner)
    assert gone.json()["type"].endswith("/client_request_target_gone")
    assert mine.json()["requests"][0]["status"] == "open"


async def test_a_finance_check_needs_what_was_checked_and_keeps_it_from_the_client() -> None:
    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE organizations SET calls_from_1600_only = true, "
                "calls_from_1600_reason = 'looks like a lender', "
                "calls_from_1600_set_at = now() WHERE id = :tid"
            ),
            {"tid": tenant_id},
        )
    async with _client() as client:
        asked = (
            await client.post(ASK, headers=owner, json={"kind": "not_finance", "note": "Pawnshop"})
        ).json()
        path = _answer(tenant_id, asked["id"], "approve")
        confirmed = {**operator, "X-Confirm-Action": answer_confirmation(uuid.UUID(asked["id"]))}
        silent = await client.post(path, headers=confirmed, json={})
        yes = await client.post(path, headers=confirmed, json={"answer": "No RBI registration"})
        mine = await client.get(ASK, headers=owner)
    assert silent.json()["type"].endswith("/client_request_answer")
    assert yes.status_code == 200, yes.text
    assert mine.json()["requests"][0]["answer"] is None
    assert (await _bell(tenant_id)).detail is None
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT calls_from_1600_only, calls_from_1600_reason FROM organizations "
                    "WHERE id = :tid"
                ),
                {"tid": tenant_id},
            )
        ).one()
    assert tuple(row) == (False, "No RBI registration")
    assert await _audited(tenant_id, "organization.regulated_caller_set", str(tenant_id)) == [
        "admin"
    ]


async def test_an_only_owners_address_is_changed_by_inviting_the_new_one() -> None:
    """The whole road `change_email` sends an operator down (its `then`), for the account that
    can least afford a slip: one owner, and nobody else to let them back in."""
    from apps.api.main import app

    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()
    old = uuid.UUID(owner["Authorization"].rsplit(":", 1)[1])
    new = f"new-{uuid.uuid4().hex}@example.com"
    team = f"/v1/admin/tenants/{tenant_id}"
    remove = {**operator, "X-Confirm-Action": remove_member_confirmation(tenant_id, old)}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as client:
        asked = (
            await client.post(ASK, headers=owner, json={"kind": "change_email", "note": new})
        ).json()
        row = next(
            r for r in (await client.get(QUEUE, headers=operator)).json() if r["id"] == asked["id"]
        )
        assert row["admin_href"] == f"/admin/tenants/{tenant_id}/members"
        invited = await client.post(
            f"{team}/invitations",
            headers={**operator, "X-Confirm-Action": f"invite_member:{tenant_id}"},
            json={"email": new, "role": "owner"},
        )
        assert invited.status_code == 201, invited.text
        # Out of order, the only sign-in the account has would be gone.
        early = await client.delete(f"{team}/members/{old}", headers=remove)
        assert early.json()["type"].endswith("/last_owner_protected")
        token = await mailed_invitation_token(new)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as invitee:
        accepted = await _redeem(invitee, token)
        assert accepted.status_code == 200, accepted.text
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as client:
        gone = await client.delete(f"{team}/members/{old}", headers=remove)
        assert gone.status_code == 200, gone.text
        roster = (await client.get(f"{team}/members", headers=operator)).json()
        assert [(m["email"], m["role"]) for m in roster] == [(new, "owner")]
        assert (await client.get(ASK, headers=owner)).status_code in (401, 403)
        done = await client.post(
            _answer(tenant_id, asked["id"], "approve"), headers=operator, json={}
        )
        assert done.status_code == 200, done.text
    assert (await _bell(tenant_id)).title == KINDS["change_email"].done


async def test_a_yes_sends_to_a_blocked_address_of_the_accounts_own() -> None:
    tenant_id, _agent, owner = await _tenant()
    address = f"owner-{uuid.uuid4().hex[:8]}@example.com"
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO email_suppressions (id, address, state, blocked_at, last_event, "
                "last_event_at, created_at, updated_at) VALUES (gen_random_uuid(), :a, "
                "'complaint', now(), 'email.complained', now(), now(), now())"
            ),
            {"a": address},
        )
    async with _client() as client:
        strangers = await client.post(
            ASK, headers=owner, json={"kind": "email_block", "subject": address}
        )
    assert strangers.json()["type"].endswith("/client_request_subject")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = :a WHERE id = :tid"),
            {"a": address, "tid": tenant_id},
        )
    await _approved(tenant_id, owner, {"kind": "email_block", "subject": address})
    async with untenanted_session() as session:
        state = (
            await session.execute(
                text("SELECT state FROM email_suppressions WHERE address = :a"), {"a": address}
            )
        ).scalar_one()
    assert state == "cleared"


async def test_a_no_carries_its_reason_and_holds_the_next_ask_for_a_day() -> None:
    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()
    body = {"kind": "model_tier", "subject": "pro"}
    async with _client() as client:
        asked = (await client.post(ASK, headers=owner, json=body)).json()
        path = _answer(tenant_id, asked["id"], "decline")
        blank = await client.post(path, headers=operator, json={"reason": "  "})
        no = await client.post(path, headers=operator, json={"reason": "Not before January."})
        twice = await client.post(path, headers=operator, json={"reason": "again"})
        again = await client.post(ASK, headers=owner, json=body)
        another = await client.post(
            ASK, headers=owner, json={"kind": "model_tier", "subject": "plus"}
        )
        mine = await client.get(ASK, headers=owner)
    assert blank.json()["type"].endswith("/client_request_answer")
    assert no.json()["status"] == "declined"
    assert twice.json()["type"].endswith("/client_request_not_open")
    assert again.json()["type"].endswith("/client_request_too_soon")
    assert "Reload" not in again.json()["remediation"], "a reload changes nothing for a day"
    assert another.status_code == 201, "only the same thing waits a day"
    declined = next(r for r in mine.json()["requests"] if r["subject"] == "pro")
    assert declined["answer"] == "Not before January."
    notice = await _bell(tenant_id)
    assert notice.detail == "Not before January." and notice.tone == "warning"
    async with tenant_session(tenant_id) as session:
        audit = (
            await session.execute(
                text("SELECT action FROM audit_log WHERE object_id = :rid ORDER BY created_at"),
                {"rid": asked["id"]},
            )
        ).scalars()
        assert list(audit) == ["client_request.opened", "client_request.declined"]


async def test_one_client_cannot_fill_the_list(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(client_requests, "MAX_OPEN", 1)
    _t, _agent, owner = await _tenant()
    async with _client() as client:
        await client.post(ASK, headers=owner, json={"kind": "bigger_downloads"})
        full = await client.post(ASK, headers=owner, json={"kind": "all_lead_filters"})
    assert full.json()["type"].endswith("/client_request_too_many")
    assert full.json()["remediation"] == "Ask again once we have answered some."


async def test_every_operator_is_emailed_once_and_never_about_an_answered_one(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mailbox = _Mailbox()
    monkeypatch.setattr(mailer, "get_transport", lambda _purpose=None: mailbox)
    ops = await _admin_with_email("operator")
    tenant_id, _agent, owner = await _tenant()
    async with _client() as client:
        asked = (
            await client.post(ASK, headers=owner, json={"kind": "phone_number", "note": "Guntur"})
        ).json()
    [payload] = await _notices(tenant_id)
    assert await worker.notify_client_request({}, payload) == "sent"
    mail = next(m for m in mailbox.sent if m["to"] == ops)
    assert "A phone number" in mail["subject"]
    assert "Guntur" in mail["body"] and admin_client_requests_link() in mail["body"]
    async with tenant_session(tenant_id) as session:
        await client_requests.decline(
            session,
            tenant_id=tenant_id,
            request_id=uuid.UUID(asked["id"]),
            admin_id=None,
            reason="No",
        )
    assert await worker.notify_client_request({}, payload) == "answered"
    assert (
        await worker.notify_client_request({}, {**payload, "tenant_id": str(uuid.uuid4())})
        == "no_account"
    )
    names = {getattr(f, "name", getattr(f, "__name__", "")) for f in WorkerSettings.functions}
    assert worker.JOB_NAME in names


async def test_a_kind_this_version_no_longer_offers_can_only_be_declined() -> None:
    tenant_id, _agent, owner = await _tenant()
    operator = await _operator()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO client_requests (id, tenant_id, kind, created_at, updated_at) "
                "VALUES (:id, :tid, 'retired_kind', now(), now())"
            ),
            {"id": (rid := uuid.uuid4()), "tid": tenant_id},
        )
    async with _client() as client:
        listed = (await client.get(QUEUE, headers=operator)).json()
        mine = await client.get(ASK, headers=owner)
        yes = await client.post(_answer(tenant_id, str(rid), "approve"), headers=operator, json={})
        no = await client.post(
            _answer(tenant_id, str(rid), "decline"), headers=operator, json={"reason": "Gone"}
        )
    assert next(r for r in listed if r["id"] == str(rid))["title"] == "retired_kind"
    assert mine.json() == {"requests": []}
    assert yes.json()["type"].endswith("/client_request_kind_gone")
    assert no.status_code == 200
    async with tenant_session(tenant_id) as session:
        feed = await bell.feed(session, tenant_id=tenant_id, user_id=None, limit=30)
    assert all(n.source != "client_request" for n in feed.items)


@pytest.mark.parametrize("key", sorted(KINDS))
def test_the_console_offers_a_second_ask_only_where_it_can_be_answered(key: str) -> None:
    """A yes to an `opens` kind is for good, and asking again is refused; `once` in the console's
    words is what takes the button away."""
    source = Path("apps/web/src/lib/api/clientRequests.ts").read_text()
    words = re.search(rf"^  {key}: \{{(.*?)^  \}},", source, re.S | re.M)
    assert words is not None
    assert ("once: true" in words[1]) == (KINDS[key].how == "opens")  # type: ignore[index]


@pytest.mark.parametrize("key", list(KINDS))
def test_every_kind_says_what_a_yes_does(key: str) -> None:
    kind = next(spec for name, spec in KINDS.items() if name == key)
    assert (kind.apply is not None) == (kind.how == "applies")
    assert kind.client_path.startswith("/")
    assert kind.then.endswith(".") and kind.done.endswith(".") and kind.declined.endswith(".")
    if kind.guarded or kind.answer_required:
        assert kind.how == "applies"


async def test_a_yes_shows_every_lead_filter(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _agent, owner = await _tenant()
    monkeypatch.setattr(crm, "MAX_FACET_FIELDS", 1)
    fields = [
        ExtractionField(key=f"pick_{n}", label=f"Pick {n}", type="enum", enum_values=["a", "b"])
        for n in range(3)
    ]
    async with tenant_session(tenant_id) as session:
        before = await crm.lead_facets(session, fields=fields)
    assert (len(before.facets), before.omitted_field_count) == (1, 2)
    await _approved(tenant_id, owner, {"kind": "all_lead_filters"})
    async with tenant_session(tenant_id) as session:
        after = await crm.lead_facets(session, fields=fields)
    assert (len(after.facets), after.omitted_field_count) == (3, 0)
