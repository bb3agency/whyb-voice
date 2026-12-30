"""A reopened account calls and messages nobody until its owner says go, whichever of our own
jobs had paused its campaigns, and answers its callers at once."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import scheduling
from apps.api.campaigns import service as campaigns
from apps.api.campaigns.controls import resume_campaigns_after_credit
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.healer.protection import restore_agent
from apps.api.tenancy.reopened import REASON
from sqlalchemy import text
from tests.account_ending_walk_2026_12_25_test import (
    Mailbox,
    _close,
    _read_mail,
    _reopen,
    _run,
    mailbox,
)
from tests.campaign_dispatch_audit_test import (
    _calls_placed,
    _daytime,
    _launched,
    _roomy_platform_pool,
    _tick_one_campaign,
)
from tests.conftest import create_campaign_as_recorded
from tests.follow_ups_support import publish
from tests.members_test import _colleague
from tests.tenant_closure_test import _admin, _audit_actions, _client

__all__ = ["_daytime", "_roomy_platform_pool", "mailbox"]
pytestmark = [pytest.mark.rls]


async def _owner(tenant_id: UUID) -> dict[str, str]:
    _user, token = await _colleague(tenant_id, role="owner")
    async with tenant_session(tenant_id) as session:
        slug = (await session.execute(text("SELECT slug FROM organizations"))).scalar_one()
    return {"Authorization": f"Bearer {token}", "X-Org-Slug": str(slug)}


async def _campaign_state(tenant_id: UUID, campaign_id: UUID) -> tuple[Any, ...]:
    rows = await _run(
        tenant_id,
        "SELECT status, auto_pause_reason, paused_by_maintenance_id, paused_by_heal_id "
        "FROM campaigns WHERE id = :c",
        c=campaign_id,
    )
    return tuple(rows.one())


async def _another_campaign(tenant_id: UUID, agent_id: UUID, name: str) -> UUID:
    async with tenant_session(tenant_id) as session:
        return await create_campaign_as_recorded(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            name=name,
            classification="service",
            number_id=None,
            dlt_template_id=None,
            concurrency=1,
            consent_source="existing_customer",
            consent_collected_at=datetime.now(UTC) - timedelta(days=7),
        )


async def test_a_running_campaign_waits_for_its_owner_after_the_account_reopens(
    mailbox: Mailbox,
) -> None:
    token = await _admin()
    tenant_id, _agent, campaign_id, _number, _template = await _launched(phones=("9876600071",))
    owner = await _owner(tenant_id)
    await _close(token, tenant_id)
    await _reopen(token, tenant_id)

    assert await _campaign_state(tenant_id, campaign_id) == ("paused", REASON, None, None)
    await _tick_one_campaign(tenant_id, campaign_id)
    assert await _calls_placed(tenant_id) == 0

    async with _client() as http:
        shown = (await http.get(f"/v1/campaigns/{campaign_id}", headers=owner)).json()
        assert shown["pause_reason"] == REASON
        for _press in range(2):
            pressed = await http.post(f"/v1/campaigns/{campaign_id}/resume", headers=owner)
            assert pressed.status_code == 204, pressed.text
        shown = (await http.get(f"/v1/campaigns/{campaign_id}", headers=owner)).json()
    assert (shown["status"], shown["pause_reason"]) == ("running", None)
    await _tick_one_campaign(tenant_id, campaign_id)
    assert await _calls_placed(tenant_id) == 1

    [again, *_] = [m for m in await _read_mail(tenant_id, mailbox) if "open again" in m["subject"]]
    assert "One campaign is paused" in again["body"] and "Campaigns page" in again["body"]
    assert (await _audit_actions(tenant_id)).count("campaign.paused") == 1

    # A second press of Reopen on an open account pauses nothing again.
    await _reopen(token, tenant_id)
    assert (await _campaign_state(tenant_id, campaign_id))[0] == "running"


async def test_none_of_our_own_jobs_start_a_reopened_accounts_campaigns() -> None:
    token = await _admin()
    tenant_id, agent_id, broke, _number, _template = await _launched(phones=("9876600072",))
    during_work = await _another_campaign(tenant_id, agent_id, "Paused for planned work")
    healed = await _another_campaign(tenant_id, agent_id, "Paused by the healer")
    complaints = await _another_campaign(tenant_id, agent_id, "Too many opt-outs")
    by_hand = await _another_campaign(tenant_id, agent_id, "Paused by its owner")
    window, incident = uuid.uuid4(), uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO platform_maintenance_windows (id, reason, starts_at, ends_at) "
                "VALUES (:id, 'Planned work', now(), now() + interval '1 hour')"
            ),
            {"id": window},
        )
        await session.execute(
            text(
                "INSERT INTO heal_incidents (id, dedupe_key, playbook, trigger_code, scope, "
                "tenant_id, agent_id) VALUES (:i, :k, 'agent_line', 'agent_line_broken', "
                "'agent', :t, :a)"
            ),
            {"i": incident, "k": f"quiet:{incident}", "t": tenant_id, "a": agent_id},
        )
    for campaign_id, marks in (
        (broke, "auto_pause_reason = 'out_of_credit'"),
        (during_work, f"paused_by_maintenance_id = '{window}'"),
        (healed, f"paused_by_heal_id = '{incident}'"),
        (complaints, "auto_pause_reason = 'complaint_spike'"),
        (by_hand, "auto_pause_reason = NULL"),
    ):
        await _run(
            tenant_id,
            f"UPDATE campaigns SET status = 'paused', {marks} WHERE id = :c",
            c=campaign_id,
        )

    await _close(token, tenant_id)
    await _reopen(token, tenant_id)

    async with tenant_session(tenant_id) as session:
        assert await resume_campaigns_after_credit(session, tenant_id=tenant_id) == []
        assert await campaigns.resume_campaigns_after_maintenance(session, window_id=window) == []
        lifted = await restore_agent(
            session, tenant_id=tenant_id, incident_id=incident, agent_id=agent_id
        )
        assert lifted.campaigns_resumed == 0
    for campaign_id in (broke, during_work, healed):
        assert await _campaign_state(tenant_id, campaign_id) == ("paused", REASON, None, None)
    # These two keep their own reason: only a person can resume either.
    assert (await _campaign_state(tenant_id, complaints))[:2] == ("paused", "complaint_spike")
    assert (await _campaign_state(tenant_id, by_hand))[:2] == ("paused", None)
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM platform_maintenance_windows WHERE id = :id"), {"id": window}
        )


async def test_a_planned_start_does_not_fire_after_the_account_reopens(mailbox: Mailbox) -> None:
    token = await _admin()
    tenant_id, agent_id, _launched_one, _number, _template = await _launched(phones=("9876600073",))
    await _owner(tenant_id)
    planned = await _another_campaign(tenant_id, agent_id, "Diwali")
    async with tenant_session(tenant_id) as session:
        await scheduling.schedule_campaign(
            session,
            tenant_id=tenant_id,
            campaign_id=planned,
            start_at=datetime.now(UTC) + timedelta(days=2),
        )
    await _close(token, tenant_id)
    await _reopen(token, tenant_id)
    row = await _run(tenant_id, "SELECT status, schedule FROM campaigns WHERE id = :c", c=planned)
    assert tuple(row.one()) == ("draft", None)
    [again, *_] = [m for m in await _read_mail(tenant_id, mailbox) if "open again" in m["subject"]]
    assert "One campaign was set to start on a day" in again["body"]


async def test_a_live_follow_up_waits_for_its_owner_and_says_why() -> None:
    token = await _admin()
    tenant_id, _agent, _campaign, _number, _template = await _launched(phones=("9876600074",))
    owner = await _owner(tenant_id)
    follow_up_id = await publish(tenant_id, steps=[{"id": "s1", "kind": "end", "goal": False}])
    await _close(token, tenant_id)
    await _reopen(token, tenant_id)
    path = f"/v1/follow-ups/{follow_up_id}"
    async with _client() as http:
        shown = (await http.get(path, headers=owner)).json()
        assert (shown["status"], shown["pause_reason"]) == ("paused", REASON)
        listed = (await http.get("/v1/follow-ups", headers=owner)).json()["items"]
        assert [one["pause_reason"] for one in listed if one["id"] == str(follow_up_id)] == [REASON]

        shown = (await http.post(f"{path}/resume", headers=owner)).json()
        assert (shown["status"], shown["pause_reason"]) == ("live", None)
        # A pause its owner makes afterwards is theirs, not the reopening's.
        shown = (await http.post(f"{path}/pause", headers=owner)).json()
        assert (shown["status"], shown["pause_reason"]) == ("paused", None)
