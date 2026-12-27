"""The language an account's own screens are in: nobody's until the flag is on for the account,
then the owner's choice, with the notes on calls going along (D-1221)."""

from __future__ import annotations

import uuid

import pytest
from apps.api.crm import note_language
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.flags.service import set_flag
from sqlalchemy import text
from tests.lead_dial_routes_test import _client, _dialable_tenant, _staff_of

pytestmark = [pytest.mark.rls]

PATH = "/v1/organization/app-language"


async def _open_for(tenant_id: uuid.UUID) -> None:
    admin_id = uuid7()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:i, 'Ops', 'operator', now(), now())"
            ),
            {"i": admin_id},
        )
    async with tenant_session(tenant_id) as session:
        await set_flag(
            session,
            tenant_id=tenant_id,
            flag="app_in_telugu",
            enabled=True,
            reason="Reading the Telugu screens before anybody else does",
            set_by_admin_id=admin_id,
        )


async def _notes(tenant_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        return await note_language.read_language(session, tenant_id)


async def test_an_account_has_no_choice_and_reads_english_while_the_flag_is_off() -> None:
    tenant_id, _agent, _slug, headers = await _dialable_tenant()
    async with _client() as client:
        me = await client.get("/v1/me", headers=headers)
        assert me.json()["organization"]["app_language"] is None
        refused = await client.put(PATH, headers=headers, json={"language": "te-IN"})
        assert refused.status_code == 422
        assert refused.json()["type"].endswith("/app_language_not_offered")

        # A choice kept from a time the flag was on shows nothing once it is off.
        async with tenant_session(tenant_id) as session:
            await session.execute(text("UPDATE organizations SET app_language = 'te-IN'"))
        me = await client.get("/v1/me", headers=headers)
        assert me.json()["organization"]["app_language"] is None


async def test_the_owner_chooses_and_the_notes_go_along() -> None:
    tenant_id, _agent, slug, headers = await _dialable_tenant()
    await _open_for(tenant_id)
    async with _client() as client:
        me = await client.get("/v1/me", headers=headers)
        assert me.json()["organization"]["app_language"] == "en-IN", "nobody gets Telugu unasked"

        staff = await _staff_of(tenant_id, slug)
        assert (
            await client.put(PATH, headers=staff, json={"language": "te-IN"})
        ).status_code == 403
        assert (
            await client.put(PATH, headers=headers, json={"language": "hi-IN"})
        ).status_code == 422, "only a language our screens are written in"

        for _ in range(2):
            chosen = await client.put(PATH, headers=headers, json={"language": "te-IN"})
            assert chosen.status_code == 200, chosen.text
            assert chosen.json() == {"language": "te-IN"}
        for who in (headers, staff):
            me = await client.get("/v1/me", headers=who)
            assert me.json()["organization"]["app_language"] == "te-IN"
        assert await _notes(tenant_id) == "te-IN"

        await client.put(PATH, headers=headers, json={"language": "en-IN"})
        assert await _notes(tenant_id) == "en-IN"
    async with untenanted_session() as session:
        audited = await session.scalar(
            text(
                "SELECT count(*) FROM audit_log WHERE action = 'organization.app_language_set' "
                "AND object_id = :o"
            ),
            {"o": str(tenant_id)},
        )
    assert audited == 2, "a second press of the same choice is not a change"


async def test_notes_the_owner_put_in_a_third_language_stay_there() -> None:
    tenant_id, _agent, _slug, headers = await _dialable_tenant()
    await _open_for(tenant_id)
    async with tenant_session(tenant_id) as session:
        await note_language.write_language(session, tenant_id, language="hi-IN")
    async with _client() as client:
        await client.put(PATH, headers=headers, json={"language": "te-IN"})
    assert await _notes(tenant_id) == "hi-IN"


async def test_one_accounts_choice_is_not_another_accounts() -> None:
    mine, _agent, _slug, headers = await _dialable_tenant()
    theirs, _agent2, _slug2, their_headers = await _dialable_tenant()
    await _open_for(mine)
    await _open_for(theirs)
    async with _client() as client:
        await client.put(PATH, headers=headers, json={"language": "te-IN"})
        me = await client.get("/v1/me", headers=their_headers)
    assert me.json()["organization"]["app_language"] == "en-IN"
