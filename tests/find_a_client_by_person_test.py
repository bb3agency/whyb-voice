"""The founder finds a client by the phone number or the email address of whoever rang."""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.admin.find_client import accounts_of_person
from apps.api.db.session import tenant_session, untenanted_session
from sqlalchemy import text
from tests.admin_account_management_test import _get, _operator, _tenant

PATH = "/v1/admin/tenants"


def _phone() -> str:
    return f"+919{uuid.uuid4().int % 10**9:09d}"


async def _joins(tenant_id: UUID, *, email: str, phone: str) -> UUID:
    user_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, phone, created_at, updated_at) "
                "VALUES (:id, :e, :p, now(), now())"
            ),
            {"id": user_id, "e": email, "p": phone},
        )
    await _member(tenant_id, user_id)
    return user_id


async def _member(tenant_id: UUID, user_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (:id, :t, :u, 'owner', now(), now())"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "u": user_id},
        )


async def _found(headers: dict[str, str], q: str) -> set[str]:
    from urllib.parse import quote

    page: dict[str, Any] = await _get(f"{PATH}?q={quote(q)}", headers=headers)
    assert page["total"] == len(page["rows"])
    return {row["id"] for row in page["rows"]}


async def test_the_person_leads_to_every_business_of_theirs_and_no_other() -> None:
    mark = uuid.uuid4().hex[:10]
    clinic = await _tenant("Sunrise Clinic", slug=f"fc-a-{mark}")
    shop = await _tenant("Surya Traders", slug=f"fc-b-{mark}")
    other = await _tenant("Somebody Else", slug=f"fc-c-{mark}")
    phone, email = _phone(), f"ramesh.{mark}@example.com"
    ramesh = await _joins(clinic, email=email, phone=phone)
    await _member(shop, ramesh)
    await _joins(other, email=f"lakshmi.{uuid.uuid4().hex}@example.com", phone=_phone())
    _, headers = await _operator()

    both = {str(clinic), str(shop)}
    # As it is read out over the phone, with the country or without, and as it is typed.
    local = phone.removeprefix("+91")
    for said in (email, email.upper(), phone, local, f"{local[:5]} {local[5:]}", f"0{local}"):
        assert await _found(headers, said) == both, said
    # Part of an address finds it, and `_` in one is a letter like any other.
    assert await _found(headers, f"{mark}@example") == both
    assert await _found(headers, f"ramesh_{mark}@example.com") == set()


async def test_the_address_bills_go_to_and_the_number_it_holds_lead_to_the_account() -> None:
    mark = uuid.uuid4().hex[:10]
    tenant_id = await _tenant("Sri Motors", slug=f"fc-d-{mark}")
    number = _phone()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = :e"), {"e": f"accounts@{mark}.example"}
        )
        await session.execute(
            text(
                "INSERT INTO phone_numbers (id, tenant_id, e164, created_at, updated_at) "
                "VALUES (:id, :t, :n, now(), now())"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "n": number},
        )
    _, headers = await _operator()
    assert await _found(headers, f"accounts@{mark}.example") == {str(tenant_id)}
    assert await _found(headers, number) == {str(tenant_id)}


@pytest.mark.parametrize("q", [None, "", "  ", "@", "a@b", "Sunrise", "12345", "%"])
async def test_a_name_is_not_taken_for_a_person(q: str | None) -> None:
    assert await accounts_of_person(q) == []
