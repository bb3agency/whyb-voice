"""An operator finds a client by whatever the person who wrote in is known by."""

from __future__ import annotations

import uuid
from uuid import UUID

import pytest
from apps.api.admin import service as admin_service
from apps.api.db.session import admin_session
from tests.conftest import create_org_with_receptionist


@pytest.mark.parametrize("by", ["name", "slug", "email"])
async def test_a_client_is_found_by_name_web_address_or_email(by: str) -> None:
    mark = uuid.uuid4().hex[:10]
    created = await create_org_with_receptionist(
        name=f"Lotus {mark} Sweets",
        slug=f"shop-{mark[::-1]}",
        vertical_template="clinic",
        billing_email=f"Owner.{mark}x@Example.com",
        language="te-IN",
        created_by=None,
    )
    asked = {"name": f"lotus {mark}", "slug": f"shop-{mark[::-1]}", "email": f"owner.{mark}X@"}[by]
    async with admin_session() as session:
        rows = await admin_service.tenant_overview(session, q=asked)
        total = await admin_service.tenant_directory_total(session, q=asked)
    assert [row["id"] for row in rows] == [UUID(str(created["id"]))]
    assert total == 1
