"""Before a connected account goes, its owner is told everything that stops with it, and when it is
connected again what stopped comes back: the team's WhatsApp alerts and the Follow-ups that send
from it, which belong to no agent's actions."""

from __future__ import annotations

import json
import uuid
from uuid import UUID

import pytest
from apps.api.actions import credentials, setups
from apps.api.actions.service import agents_using_credential, reconnect_lost
from apps.api.copilot.actions import ToolActor
from apps.api.copilot.coverage_actions import CONNECTION_DISCONNECT
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.team_alerts import service as team
from sqlalchemy import text
from tests.caller_message_support import connect_whatsapp
from tests.caller_message_support import wire as wire
from tests.lead_columns_test import Tenant, _tenant
from tests.team_alerts_test import _in_call_on

pytestmark = [pytest.mark.rls]


async def _team_number(t: Tenant, credential_id: UUID, template: str) -> None:
    async with tenant_session(t.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO team_alert_contacts (id, tenant_id, channel, address, verified_at, "
                "whatsapp_credential_id, whatsapp_template, whatsapp_language, whatsapp_values) "
                "VALUES (:i, :t, 'whatsapp', :n, now(), :c, :m, 'en', "
                'CAST(\'["name", "phone", "why"]\' AS jsonb))'
            ),
            {
                "i": uuid7(),
                "t": t.tenant_id,
                "n": f"+9198{uuid.uuid4().int % 10**8:08d}",
                "c": credential_id,
                "m": template,
            },
        )


async def _follow_up_sending(t: Tenant, template_id: UUID) -> None:
    follow_up, version = uuid7(), uuid7()
    steps = [{"id": "s1", "kind": "whatsapp", "template_id": str(template_id)}]
    async with tenant_session(t.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO follow_ups (id, tenant_id, name, trigger) "
                "VALUES (:f, :t, 'Send the menu', '{\"kind\": \"manual\"}'::jsonb)"
            ),
            {"f": follow_up, "t": t.tenant_id},
        )
        await session.execute(
            text(
                "INSERT INTO follow_up_versions (id, tenant_id, follow_up_id, number, steps, "
                "trigger, settings) VALUES (:v, :t, :f, 1, CAST(:s AS jsonb), "
                "'{\"kind\": \"manual\"}'::jsonb, '{}'::jsonb)"
            ),
            {"v": version, "t": t.tenant_id, "f": follow_up, "s": json.dumps(steps)},
        )
        await session.execute(
            text("UPDATE follow_ups SET status = 'live', live_version_id = :v WHERE id = :f"),
            {"v": version, "f": follow_up},
        )


async def test_what_stops_with_a_whatsapp_account_is_said_and_comes_back_with_it() -> None:
    t = await _tenant()
    account_id = await connect_whatsapp(t.tenant_id)
    async with tenant_session(t.tenant_id) as session:
        credential_id, template_id, template = (
            await session.execute(
                text(
                    "SELECT a.credential_id, t.id, t.name FROM whatsapp_accounts a "
                    "JOIN whatsapp_templates t ON t.account_id = a.id WHERE t.language = 'en' "
                    "AND a.id = :a ORDER BY t.name LIMIT 1"
                ),
                {"a": account_id},
            )
        ).one()
    await _team_number(t, credential_id, str(template))
    await _follow_up_sending(t, template_id)
    await _in_call_on(t)

    asked = {"connection_id": str(credential_id)}
    actor = ToolActor(
        tenant_id=t.tenant_id, user_id=uuid.uuid4(), role="owner", impersonating=False
    )
    async with tenant_session(t.tenant_id) as session:
        [usage] = await setups.credential_usage(session)
        assert (usage.team_numbers, usage.follow_ups, usage.agents) == (1, 1, ())
        said = (await CONNECTION_DISCONNECT.plan(session, actor, asked)).summary
        assert "Your team's alerts about calls stop on 1 WhatsApp number." in said
        assert "1 Follow-up can no longer send WhatsApp messages." in said
        # The agent that offers to tell the team is brought in line when the account goes.
        assert await agents_using_credential(session, credential_id=credential_id) == [t.agent_id]
        assert await credentials.delete_credential(session, credential_id=credential_id)
        assert not await team.in_call_live(session, t.agent_id)

    async with tenant_session(t.tenant_id) as session:
        again = await credentials.create_credential(
            session, tenant_id=t.tenant_id, kind="meta_cloud", label="WhatsApp", secret="EAA-2"
        )
        await session.execute(
            text("UPDATE whatsapp_accounts SET credential_id = :c WHERE id = :a"),
            {"c": again.id, "a": account_id},
        )
        back = await reconnect_lost(session, kind="meta_cloud", credential_id=again.id)
        assert t.agent_id in back.agent_ids
        assert await team.in_call_live(session, t.agent_id)


async def test_another_whatsapp_account_does_not_take_up_the_teams_alerts() -> None:
    t = await _tenant()
    account_id = await connect_whatsapp(t.tenant_id)
    async with tenant_session(t.tenant_id) as session:
        credential_id = (
            await session.execute(
                text("SELECT credential_id FROM whatsapp_accounts WHERE id = :a"),
                {"a": account_id},
            )
        ).scalar_one()
    await _team_number(t, credential_id, "a_message_of_the_old_account")
    async with tenant_session(t.tenant_id) as session:
        await credentials.delete_credential(session, credential_id=credential_id)
        other = await credentials.create_credential(
            session, tenant_id=t.tenant_id, kind="meta_cloud", label="Other", secret="EAA-3"
        )
        await session.execute(
            text("UPDATE whatsapp_accounts SET credential_id = :c WHERE id = :a"),
            {"c": other.id, "a": account_id},
        )
        await reconnect_lost(session, kind="meta_cloud", credential_id=other.id)
        assert await team.live_contacts(session) == []
