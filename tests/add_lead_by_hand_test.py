"""A person added to the leads by hand: saved once, called by nobody, heard by the client's CRM."""

from __future__ import annotations

import uuid

import pytest
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.lead_assignment_test import _client, _headers

pytestmark = [pytest.mark.rls]


async def _add(slug: str, token: str, **body: str) -> tuple[int, dict]:
    async with _client() as http:
        answer = await http.post("/v1/leads", headers=_headers(slug, token), json=body)
    return answer.status_code, answer.json()


async def test_a_walk_in_is_saved_once_and_nobody_is_called() -> None:
    tenant_id, slug, token = await _make_tenant()
    ten = f"98{uuid.uuid4().int % 100000000:08d}"
    async with tenant_session(tenant_id) as session:
        calls = await session.scalar(text("SELECT count(*) FROM calls"))

    status, made = await _add(slug, token, phone=f"{ten[:5]} {ten[5:]}")
    assert (status, made["added"]) == (200, True), made
    # The same person again, spelled another way, now with a name.
    status, again = await _add(slug, token, phone=f"+91{ten}", name="  Ravi   Kumar ")
    assert (status, again) == (200, {"lead_id": made["lead_id"], "added": False})
    # A name already there is not written over.
    await _add(slug, token, phone=ten, name="Somebody Else")

    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT id, name, source, status, call_count FROM leads WHERE phone_e164 = :p"
                ),
                {"p": f"+91{ten}"},
            )
        ).all()
        assert [tuple(r) for r in rows] == [
            (uuid.UUID(made["lead_id"]), "Ravi Kumar", "manual", "new", 0)
        ]
        assert await session.scalar(text("SELECT count(*) FROM calls")) == calls
        assert await session.scalar(text("SELECT count(*) FROM scheduled_callbacks")) == 0
        filed = await session.scalar(
            text("SELECT count(*) FROM audit_log WHERE action = 'lead.added' AND object_id = :l"),
            {"l": made["lead_id"]},
        )
        assert filed == 1


async def test_a_number_that_is_none_is_refused_at_its_box() -> None:
    _tenant_id, slug, token = await _make_tenant()
    status, body = await _add(slug, token, phone="12345")
    assert status == 422
    assert body["fields"][0]["field"] == "phone"


async def test_the_same_number_at_another_business_is_another_person() -> None:
    _one, slug, token = await _make_tenant()
    _two, other_slug, other_token = await _make_tenant()
    ten = f"98{uuid.uuid4().int % 100000000:08d}"
    first = await _add(slug, token, phone=ten)
    second = await _add(other_slug, other_token, phone=ten)
    assert second[1]["added"] is True
    assert first[1]["lead_id"] != second[1]["lead_id"]
