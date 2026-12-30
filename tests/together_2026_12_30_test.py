"""Two things at the same moment, each a database session of its own, held at the point that
matters."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable, Callable

import pytest
from apps.api.admin.closure_routes import close_account_confirmation
from apps.api.compliance import audit
from apps.api.db.session import tenant_session
from apps.api.tenancy import app_language
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.tenant_closure_test import _admin, _client, _close, _tenant
from tests.two_at_once import held_until_it_waits


async def _closes(tenant_id: uuid.UUID, token: str) -> None:
    answer = await _close(token, tenant_id, confirm=close_account_confirmation(tenant_id))
    assert answer.status_code == 200, answer.text


async def _suspends(tenant_id: uuid.UUID, token: str) -> None:
    async with _client() as http:
        answer = await http.post(
            f"/v1/admin/tenants/{tenant_id}/status",
            json={"status": "suspended", "reason": "Asked by the owner"},
            headers={"Authorization": f"Bearer {token}"},
        )
    assert answer.status_code == 200, answer.text


async def _changes_language(tenant_id: uuid.UUID, _token: str) -> None:
    async with tenant_session(tenant_id) as session:
        await app_language.write_language(session, tenant_id, language="te-IN")
        await audit.write_audit(
            session, action="organization.app_language", actor_type="system", tenant_id=tenant_id
        )


@pytest.mark.parametrize("change", [_closes, _suspends, _changes_language])
async def test_an_account_changes_while_something_of_it_is_being_recorded(
    change: Callable[[uuid.UUID, str], Awaitable[None]], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the change holds the account's row against the record, and waits for the record's
    turn: one of the two is thrown away."""
    tenant_id, token = await _tenant(), await _admin()
    async with _client() as http:  # The app's first request takes longest, and nothing waits here.
        await http.get("/healthz")
    head, holder = audit._current_head, asyncio.current_task()
    waiting: list[asyncio.Task[None]] = []

    async def held(session: AsyncSession) -> str:
        if asyncio.current_task() is holder:

            async def second() -> None:
                await change(tenant_id, token)

            waiting.append(await held_until_it_waits(session, second))
            assert not waiting[0].done(), "it never waited for the record"
        return await head(session)

    async def offered(*_: object, **__: object) -> bool:
        return True

    monkeypatch.setattr(app_language, "flag_enabled", offered)
    monkeypatch.setattr(audit, "_current_head", held)
    async with tenant_session(tenant_id) as session:
        await audit.write_audit(
            session, action="call.transcript_read", actor_type="system", tenant_id=tenant_id
        )
    await waiting[0]
    async with tenant_session(tenant_id) as session:
        kept = await session.scalars(text("SELECT action FROM audit_log ORDER BY at"))
        assert "call.transcript_read" in kept.all()
