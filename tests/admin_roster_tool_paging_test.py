"""The assistant's client roster pays for the accounts it shows, not for the platform.

`tenant_overview` reads each account it returns as that account. The `platform_tenants`
tool called it unpaged and sliced the answer to the model's `limit` afterwards, so a
question about the top of the list walked every account on the platform (34,470 nested
sessions on the shared database, `docs/evidence/deepdive-dbscale.md` §6).

FAILS IF: the cap stops being passed into `tenant_overview` — the walk reads
every organization in the database, which is at least the three made here.
"""

from __future__ import annotations

import uuid

import pytest
from apps.api.admin import service as admin_service
from apps.api.copilot import service as copilot_service
from apps.api.copilot import tools as copilot_tools
from apps.api.db.session import admin_session
from sqlalchemy.ext.asyncio import AsyncSession


async def test_the_roster_tool_reads_only_the_accounts_it_shows(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for _ in range(3):
        await admin_service.create_organization(
            name="Roster Paging Shop",
            slug=f"rps-{uuid.uuid4().hex[:8]}",
            vertical_template="clinic",
            billing_email=None,
            created_by=None,
        )

    read: list[uuid.UUID] = []
    real_enter_tenant = admin_service.enter_tenant

    async def counting_enter_tenant(session: AsyncSession, tenant_id: uuid.UUID) -> None:
        read.append(tenant_id)
        await real_enter_tenant(session, tenant_id)

    monkeypatch.setattr(admin_service, "enter_tenant", counting_enter_tenant)

    answer = await copilot_tools.run_read_tool(
        "platform_tenants",
        '{"limit": 2}',
        context=copilot_tools.ToolContext(tenant_id=None, role="operator"),
        registry=copilot_service._read_tool_registry("admin"),
    )

    assert len(read) == 2, f"read {len(read)} accounts for a 2-row answer"
    total = await _directory_total()
    assert f"Showing 2 of {total} accounts" in answer


async def _directory_total() -> int:
    async with admin_session() as session:
        return await admin_service.tenant_directory_total(session)
