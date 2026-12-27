"""What the tests of the shared lines have in common: a pool of only the clients under test."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.engine import line_pool
from apps.workers import campaign_dispatch
from sqlalchemy.ext.asyncio import AsyncSession


def only_these_clients(
    monkeypatch: pytest.MonkeyPatch, clients: dict[uuid.UUID, int], *, ref: str = "fakeagent_on"
) -> None:
    """The scan as the database answers it, for `clients` alone: the suite's database holds other
    tests' running campaigns, which would be dealt lines too. Each is given as many calls out going
    on, on top of its own rows, as its number says. The tick visits no other client either: one the
    sharing leaves out is taken for an account that can place nothing, and a call-back another
    test left due was dialled on the line under test."""
    real = line_pool._scan

    async def scan(session: AsyncSession, only: uuid.UUID | None) -> list[tuple[uuid.UUID, Any]]:
        found = []
        for tenant_id, facts in await real(session, only):
            if tenant_id not in clients:
                continue
            if clients[tenant_id]:
                busy = clients[tenant_id]
                facts["lines"].append(
                    {"ref": ref, "in": False, "on_loop": True, "legs": busy, "calls": busy}
                )
            found.append((tenant_id, facts))
        return found

    monkeypatch.setattr(line_pool, "_scan", scan)
    everybody = campaign_dispatch._tenants_with_work

    async def ours() -> list[campaign_dispatch.TenantWork]:
        return [work for work in await everybody() if work.tenant_id in clients]

    monkeypatch.setattr(campaign_dispatch, "_tenants_with_work", ours)
