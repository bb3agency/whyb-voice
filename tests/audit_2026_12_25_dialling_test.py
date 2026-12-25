"""What the audit of 25 Dec 2026 found in campaigns and the compliance gate."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from apps.api.campaigns import controls, scheduling
from apps.api.campaigns.scheduling import GRACE, DueSchedule, fire_schedule, schedule_campaign
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.campaign_controls_test import _account, _audits, _campaign, _client
from tests.campaign_schedule_test import _ready_campaign, _scheduled_due, _status

pytestmark = [pytest.mark.rls]


async def test_calling_the_unreached_again_leaves_out_who_the_owner_switched_off() -> None:
    account = await _account()
    campaign_id = await _campaign(account, contacts=3, status="cancelled")
    async with tenant_session(account.tenant_id) as session:
        off = (
            await session.execute(
                text(
                    "SELECT id FROM campaign_contacts WHERE campaign_id = :c "
                    "AND phone_e164 = '+919876500001'"
                ),
                {"c": campaign_id},
            )
        ).scalar_one()
        await controls.set_included(
            session, campaign_id=campaign_id, contact_ids=[off], included=False
        )
        copy, added = await controls.duplicate_campaign(
            session,
            tenant_id=account.tenant_id,
            source_id=campaign_id,
            name=None,
            with_unreached=True,
        )
        phones = set(
            (
                await session.execute(
                    text("SELECT phone_e164 FROM campaign_contacts WHERE campaign_id = :c"),
                    {"c": copy},
                )
            ).scalars()
        )
    assert added == 2
    assert phones == {"+919876500000", "+919876500002"}


async def test_giving_up_on_a_late_start_leaves_the_one_the_client_moved_it_to() -> None:
    """The tick read a start a day overdue; the client moved it before the tick gave up on it."""
    tenant_id, _, campaign_id = await _ready_campaign()
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        await schedule_campaign(
            session,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            start_at=now + timedelta(minutes=5),
        )
    read: DueSchedule = await _scheduled_due(tenant_id, campaign_id, now - GRACE)
    moved_to = now + timedelta(days=3)
    async with tenant_session(tenant_id) as session:
        await schedule_campaign(
            session, tenant_id=tenant_id, campaign_id=campaign_id, start_at=moved_to
        )
    async with tenant_session(tenant_id) as session:
        outcome = await fire_schedule(
            session, tenant_id=tenant_id, due=read, now=now + timedelta(minutes=1)
        )
    assert outcome == "raced"
    status, stored = await _status(tenant_id, campaign_id)
    assert (status, stored["start_at"]) == ("scheduled", moved_to.isoformat())
    assert stored["kind"] == scheduling.ONE_TIME


async def test_people_uploaded_to_a_campaign_are_in_the_audit_log() -> None:
    account = await _account()
    campaign_id = await _campaign(account)
    async with _client() as client:
        done = await client.post(
            f"/v1/campaigns/{campaign_id}/contacts",
            headers=account.headers,
            json={"contacts": [{"phone": "9876500000"}]},
        )
    assert done.status_code == 200, done.text
    assert "campaign.contacts_added" in await _audits(account.tenant_id, campaign_id)
