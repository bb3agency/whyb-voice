"""The owner of an account with "save our number" on is told when it stops, or that Meta charges
them for it now (D-1159): one item in Needs attention and the bell, for that account alone."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.actions import credentials
from apps.api.crm.attention import attention_queue
from apps.api.db.session import tenant_session
from apps.api.main import app
from apps.api.notifications import service as bell
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp import save_number_notice
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.caller_message_support import connect_whatsapp, switch

pytestmark = pytest.mark.rls
KINDS = ("save_number_stopped", "save_number_charged")
READ = "/v1/whatsapp/caller-messages/save_number/charge-read"


async def _account(*, on: bool = True, before: bool = True) -> tuple[UUID, str, str]:
    """`before`: the switch was on when the message moved to the client's own WhatsApp."""
    tenant, slug, token = await _make_tenant()
    tenant_id = UUID(str(tenant))
    await switch(tenant_id, "save_number", on=on)
    if on and before:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE organizations SET save_number_moved_at = now() - interval '1 hour'")
            )
    return tenant_id, slug, token


async def _shown(tenant_id: UUID) -> list[dict[str, Any]]:
    async with tenant_session(tenant_id) as session:
        queue = await attention_queue(session)
        feed = await bell.feed(session, tenant_id=tenant_id, user_id=None, limit=50)
    items = [i for i in queue["items"] if i["kind"] in KINDS]
    on_bell = [(i.kind, i.title) for i in feed.items if i.kind in KINDS]
    assert on_bell == [(i["kind"], i["title"]) for i in items], "the bell says the same"
    assert sum(queue["counts"].get(kind, 0) for kind in KINDS) == len(items)
    return items


async def _pasted_key(tenant_id: UUID, kind: str) -> UUID:
    async with tenant_session(tenant_id) as session:
        key = await credentials.create_credential(
            session, tenant_id=tenant_id, kind=kind, label=kind, secret="k-123456", non_secret=None
        )
    return UUID(str(key.id))


async def test_on_with_no_whatsapp_says_it_is_not_going_out() -> None:
    tenant_id, _, _ = await _account()
    (item,) = await _shown(tenant_id)
    assert item["kind"] == "save_number_stopped"
    assert item["title"] == "“Save our number” is not going out"
    assert item["detail"].endswith("Connect your WhatsApp to send it again.")
    assert item["href"] == "/integrations#whatsapp"


async def test_a_key_at_another_company_without_the_message_says_where_to_add_it() -> None:
    tenant_id, _, _ = await _account()
    await _pasted_key(tenant_id, "aisensy")
    (item,) = await _shown(tenant_id)
    assert (item["kind"], item["rule"]) == ("save_number_stopped", "provider_setup")
    assert item["href"] == "/integrations#caller-messages"


async def test_on_before_and_connected_says_who_pays_until_the_owner_has_read_it() -> None:
    tenant_id, slug, token = await _account()
    await connect_whatsapp(tenant_id)
    (item,) = await _shown(tenant_id)
    assert item["kind"] == "save_number_charged"
    assert item["title"] == "Meta charges you for “Save our number”"
    assert item["href"] == "/integrations#caller-messages"
    headers = {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
        for _press in range(2):
            assert (await http.post(READ, headers=headers)).status_code == 204
    assert await _shown(tenant_id) == []
    async with tenant_session(tenant_id) as session:
        assert await cm.read_switch(session, "save_number"), "reading it changes no switch"
        # Gone for good, but a message that stops is still said.
        await session.execute(
            text("UPDATE whatsapp_accounts SET status = 'disconnected', disconnected_at = now()")
        )
        await session.execute(text("DELETE FROM integration_credentials"))
    (item,) = await _shown(tenant_id)
    assert item["kind"] == "save_number_stopped"


async def test_switched_on_after_the_move_is_told_nothing_it_did_not_see() -> None:
    tenant_id, _, _ = await _account(before=False)
    await connect_whatsapp(tenant_id)
    assert await _shown(tenant_id) == []


async def test_using_the_switch_settles_it() -> None:
    tenant_id, _, _ = await _account()
    await connect_whatsapp(tenant_id)
    async with tenant_session(tenant_id) as session:
        await cm.write_switch(session, "save_number", tenant_id=tenant_id, enabled=False)
        await cm.write_switch(session, "save_number", tenant_id=tenant_id, enabled=True)
    assert await _shown(tenant_id) == []


@pytest.mark.parametrize("connected", [False, True])
async def test_the_switch_off_shows_nothing(connected: bool) -> None:
    tenant_id, _, _ = await _account(on=False)
    if connected:
        await connect_whatsapp(tenant_id)
    assert await _shown(tenant_id) == []


async def test_one_account_never_sees_or_settles_anothers() -> None:
    told, _, _ = await _account()
    await connect_whatsapp(told)
    stopped, _, _ = await _account()
    off, _, _ = await _account(on=False)
    assert [i["kind"] for i in await _shown(told)] == ["save_number_charged"]
    assert [i["kind"] for i in await _shown(stopped)] == ["save_number_stopped"]
    assert await _shown(off) == []
    async with tenant_session(off) as session:
        assert await save_number_notice.settle(session) is False
    async with tenant_session(stopped) as session:
        assert await save_number_notice.settle(session) is True
    assert [i["kind"] for i in await _shown(told)] == ["save_number_charged"]


async def test_the_bell_counts_it_from_when_it_became_so() -> None:
    tenant_id, _, _ = await _account()
    async with tenant_session(tenant_id) as session:
        notice = await save_number_notice.read(session)
        assert notice is not None
        assert timedelta(minutes=50) < datetime.now(UTC) - notice.since < timedelta(minutes=70)
    await connect_whatsapp(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE whatsapp_accounts SET connected_at = now()"))
        notice = await save_number_notice.read(session)
    assert notice is not None and notice.state == "charged"
    assert datetime.now(UTC) - notice.since < timedelta(minutes=5), "from when it was connected"
