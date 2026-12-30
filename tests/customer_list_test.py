"""Customers a business already has, brought in by a file (D-1306)."""

from __future__ import annotations

from typing import Any

import pytest
from apps.api.compliance.deletion import request_erasure
from apps.api.crm import customer_list
from apps.api.crm.caller_lookup import caller_variables
from apps.api.crm.lead_definition import BECAME_LEADS_SQL
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers.retention import execute_deletion_request
from sqlalchemy import text
from tests.authz_audit_test import _make_member
from tests.lead_dial_routes_test import _client, _dialable_tenant
from tests.outbound_consent_policy_test import _fresh_phone

pytestmark = [pytest.mark.rls]

PATH = "/v1/leads/customer-list"


async def _bring(headers: dict[str, str], *people: tuple[str, str | None]) -> Any:
    async with _client() as client:
        return await client.post(
            PATH,
            headers=headers,
            json={"customers": [{"phone": phone, "name": name} for phone, name in people]},
        )


async def test_the_agent_knows_a_regular_by_name_and_no_count_of_leads_moves(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent, _slug, headers = await _dialable_tenant()
    ravi, walk_in, gone, held = (_fresh_phone() for _ in range(4))
    async with _client() as client:
        for phone, name in ((walk_in, None), (held, "Sita"), (gone, "Old")):
            made = await client.post(
                "/v1/leads", headers=headers, json={"phone": phone, "name": name}
            )
            assert made.status_code == 200, made.text
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE leads SET deleted_at = now(), name = NULL WHERE phone_e164 = :p"),
            {"p": gone},
        )

    async def told(*_args: object, **_kwargs: object) -> int:
        raise AssertionError("their CRM, where the file most often came from, is told nothing")

    monkeypatch.setattr("apps.api.integrations.service.enqueue_events", told)
    answer = await _bring(
        headers,
        (ravi[3:], "Ravi  Kumar"),
        (ravi, None),
        (walk_in, "Lakshmi"),
        (held, "Someone else"),
        (gone, "Old"),
        ("not a number", "Nobody"),
    )
    assert answer.status_code == 200, answer.text
    assert answer.json() == {"added": 1, "named": 1, "already": 2, "deleted": 1, "unreadable": 1}
    async with tenant_session(tenant_id) as session:
        rows = {
            row[0]: tuple(row[1:])
            for row in await session.execute(
                text("SELECT phone_e164, name, source, status, deleted_at IS NOT NULL FROM leads")
            )
        }
        assert rows[ravi] == ("Ravi Kumar", "customer_list", "contacted", False)
        assert rows[walk_in][:2] == ("Lakshmi", "manual")
        assert rows[held][:2] == ("Sita", "manual")
        assert rows[gone][0] is None and rows[gone][3] is True
        assert await session.scalar(text(f"SELECT count(*) FROM {BECAME_LEADS_SQL} AS bl")) == 0
        known = await caller_variables(session, agent_id=agent, phone_e164=ravi, recall=False)
    assert known["name"] == "Ravi Kumar" and known["first_name"] == "Ravi"
    # The same file again changes nothing.
    again = await _bring(headers, (ravi, "Ravi Kumar"), (walk_in, "Lakshmi"))
    assert again.json() == {"added": 0, "named": 0, "already": 2, "deleted": 0, "unreadable": 0}


async def test_a_file_is_the_owners_and_an_account_holds_so_many(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent, slug, headers = await _dialable_tenant()
    _user, token = await _make_member(tenant_id, "staff")
    staff = {"Authorization": f"Bearer {token}", "X-Whyb-Org": slug}
    assert (await _bring(staff, (_fresh_phone(), "A"))).status_code == 403
    monkeypatch.setattr(customer_list, "MAX_CUSTOMERS", 2)
    assert (await _bring(headers, (_fresh_phone(), "A"))).status_code == 200
    full = await _bring(headers, (_fresh_phone(), "B"), (_fresh_phone(), "C"))
    assert full.status_code == 422
    assert str(full.json()["type"]).endswith("/customer_list_full")
    nobody = await _bring(headers, ("12", None))
    assert nobody.json() == {"added": 0, "named": 0, "already": 0, "deleted": 0, "unreadable": 1}


async def test_a_person_erased_at_their_request_is_not_brought_back_by_an_old_file() -> None:
    tenant_id, _agent, _slug, headers = await _dialable_tenant()
    erased, asked, came_back, other = (_fresh_phone() for _ in range(4))
    await _bring(headers, (erased, "Asha"), (asked, "Mohan"), (came_back, "Leela"))
    for phone in (erased, came_back):
        async with tenant_session(tenant_id) as session:
            record = await request_erasure(session, tenant_id=tenant_id, phone_e164=phone)
        await execute_deletion_request(
            {}, {"tenant_id": str(tenant_id), "request_id": str(record.id)}
        )
    async with tenant_session(tenant_id) as session:
        await request_erasure(session, tenant_id=tenant_id, phone_e164=asked)
    async with _client() as client:
        added = await client.post("/v1/leads", headers=headers, json={"phone": came_back})
        assert added.status_code == 200, added.text
    answer = await _bring(
        headers, (erased, "Asha"), (erased, "Asha"), (came_back, "Leela"), (other, "Farah")
    )
    assert answer.json() == {
        "added": 1,
        "named": 1,
        "already": 0,
        "deleted": 2,
        "unreadable": 0,
    }
    async with tenant_session(tenant_id) as session:
        held = set(
            await session.scalars(text("SELECT phone_e164 FROM leads WHERE deleted_at IS NULL"))
        )
    assert held == {asked, came_back, other}


async def test_the_same_file_again_fits_a_full_account_and_people_are_counted_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent, _slug, headers = await _dialable_tenant()
    first, second = _fresh_phone(), _fresh_phone()
    monkeypatch.setattr(customer_list, "MAX_CUSTOMERS", 2)
    assert (await _bring(headers, (first, None), (second, "B"))).status_code == 200
    async with tenant_session(tenant_id) as session:
        other_agent = uuid7()
        await session.execute(
            text(
                "INSERT INTO agents SELECT (jsonb_populate_record(a, "
                "jsonb_build_object('id', CAST(:new AS text), 'name', 'Second'))).* "
                "FROM agents a WHERE a.id = :old"
            ),
            {"new": str(other_agent), "old": agent},
        )
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status, data, "
                "created_at, updated_at) VALUES (:id, :tid, :aid, :phone, 'inbound_call', 'new', "
                "'{}'::jsonb, now(), now())"
            ),
            {"id": uuid7(), "tid": tenant_id, "aid": other_agent, "phone": first},
        )
    again = await _bring(headers, (first, "Asha"), (second, "B"))
    assert again.status_code == 200, again.text
    assert again.json() == {"added": 0, "named": 1, "already": 1, "deleted": 0, "unreadable": 0}


async def test_somebody_erased_while_the_file_is_read_is_left_out_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Their request was filed and carried out after the file was compared with what is on file."""
    tenant_id, _agent, _slug, _headers = await _dialable_tenant()
    asked, other = _fresh_phone(), _fresh_phone()
    real = customer_list.lead_agent

    async def _erased_meanwhile(session: Any) -> Any:
        async with tenant_session(tenant_id) as theirs:
            record = await request_erasure(theirs, tenant_id=tenant_id, phone_e164=asked)
        await execute_deletion_request(
            {"job_try": 1}, {"tenant_id": str(tenant_id), "request_id": str(record.id)}
        )
        return await real(session)

    monkeypatch.setattr(customer_list, "lead_agent", _erased_meanwhile)
    async with tenant_session(tenant_id) as session:
        out = await customer_list.add_customers(
            session,
            tenant_id=tenant_id,
            customers=[customer_list.CustomerIn(phone=p, name="Sita") for p in (asked, other)],
        )
    assert (out.added, out.deleted) == (1, 1)
    async with tenant_session(tenant_id) as session:
        kept = set(await session.scalars(text("SELECT phone_e164 FROM leads")))
    assert asked not in kept and other in kept
