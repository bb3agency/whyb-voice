"""What a write that waited for somebody else's does with the row it then gets.

In READ COMMITTED a statement that waits for a row reads that row again afterwards and nothing
else: a condition asked in a subselect, or of another table, keeps the answer from before.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.campaigns import controls
from apps.api.campaigns import service as campaigns
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.forwarding import service as forwarding
from apps.api.kb import service as kb_service
from apps.workers.retention import sweep_tenant
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.forwarding_fixtures import add_line, give_whyb_number, make_client, owner
from tests.kb_publish_atomicity_test import (
    _live_versions,
    _publish,
    _submit_and_approve,
    _tenant_with_published_agent,
)
from tests.owner_alert_erasure_test import _lead_and_call, _phone, _tenant
from tests.two_at_once import beside

LONG_AGO = datetime.now(UTC) - timedelta(days=1500)


async def _do(tenant_id: uuid.UUID, sql: str, **params: Any) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(text(sql), params)


async def test_a_person_who_rings_during_the_nightly_clean_up_keeps_their_lead() -> None:
    tenant_id, agent_id = await _tenant()
    phone = _phone()
    lead_id, _call = await _lead_and_call(tenant_id, agent_id, phone)
    quiet_id, _call = await _lead_and_call(tenant_id, agent_id, _phone())
    await _do(tenant_id, "UPDATE leads SET updated_at = :at", at=LONG_AGO)

    async def rings_again(session: AsyncSession) -> None:
        await session.execute(
            text("UPDATE leads SET status = 'interested', updated_at = now() WHERE id = :l"),
            {"l": lead_id},
        )

    await beside(tenant_id, rings_again, lambda: sweep_tenant(tenant_id))

    async with tenant_session(tenant_id) as session:
        rows = {
            row.id: row
            for row in await session.execute(
                text("SELECT id, phone_e164, name, deleted_at FROM leads")
            )
        }
    assert (rows[lead_id].phone_e164, rows[lead_id].deleted_at) == (phone, None)
    assert rows[lead_id].name is not None
    assert rows[quiet_id].name is None and rows[quiet_id].deleted_at is not None


async def test_knowledge_put_back_during_the_nightly_clean_up_stays() -> None:
    tenant_id, agent_id = await _tenant_with_published_agent()
    first = await _submit_and_approve(tenant_id, agent_id, "Fees", "A consultation costs 500.")
    await _publish(tenant_id, first)
    second = await _submit_and_approve(tenant_id, agent_id, "Fees", "A consultation costs 900.")
    await _publish(tenant_id, second)
    await _do(
        tenant_id, "UPDATE kb_sources SET updated_at = :at WHERE id = :s", at=LONG_AGO, s=first
    )

    async def put_back(session: AsyncSession) -> None:
        await kb_service.publish_source(session, tenant_id=tenant_id, source_id=first)

    await beside(tenant_id, put_back, lambda: sweep_tenant(tenant_id))

    assert await _live_versions(tenant_id, agent_id, "Fees") == [1]


async def test_a_line_whose_test_is_just_starting_is_not_deleted() -> None:
    tenant_id, agent_id, _slug = await make_client()
    await give_whyb_number(tenant_id, agent_id)
    line = await add_line(tenant_id)

    async def test_starts(session: AsyncSession) -> None:
        await session.execute(
            text(
                "INSERT INTO forwarding_tests (id, tenant_id, line_id, status) "
                "VALUES (:i, :t, :l, 'placing')"
            ),
            {"i": uuid7(), "t": tenant_id, "l": line.id},
        )
        await session.execute(
            text("UPDATE forwarded_lines SET status = 'testing' WHERE id = :l"), {"l": line.id}
        )

    async def delete() -> None:
        async with tenant_session(tenant_id) as session:
            await forwarding.delete_line(
                session, principal=owner(tenant_id), tenant_id=tenant_id, line_id=line.id
            )

    with pytest.raises(ProblemError) as refused:
        await beside(tenant_id, test_starts, delete)
    assert refused.value.code == "forwarding_test_running"
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM forwarding_tests")) == 1


async def test_a_draft_checked_against_the_national_list_meanwhile_says_to_archive_it() -> None:
    tenant_id, agent_id = await _tenant()
    campaign_id = uuid7()
    await _do(
        tenant_id,
        "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status) "
        "VALUES (:c, :t, :a, 'Draft', 'promotional', 'draft')",
        c=campaign_id,
        t=tenant_id,
        a=agent_id,
    )

    async def is_checked(session: AsyncSession) -> None:
        await session.execute(
            text(
                "INSERT INTO preference_scrub_runs (id, tenant_id, campaign_id, provider, "
                "scrub_ref, scrubbed_at, expires_at, submitted_count, suppressed_count, "
                "recorded_at, created_at) VALUES (:i, :t, :c, 'tsp', :ref, now(), "
                "now() + interval '1 day', 1, 0, now(), now())"
            ),
            {"i": uuid7(), "t": tenant_id, "c": campaign_id, "ref": uuid.uuid4().hex},
        )

    async def delete() -> None:
        async with tenant_session(tenant_id) as session:
            await controls.delete_draft(session, campaign_id=campaign_id)

    with pytest.raises(ProblemError) as refused:
        await beside(tenant_id, is_checked, delete)
    assert refused.value.code == "campaign_has_history"


async def test_two_new_campaigns_on_one_agent_do_not_stop_each_other() -> None:
    """A new campaign's row holds its agent's (its foreign key does), and then marks the agent for
    Pip's next reading. Two at once, each holding it and each asking for it alone, waited for each
    other, and Postgres ended one: its owner read "busy, try again"."""
    tenant_id, agent_id = await _tenant()

    async def create(session: AsyncSession) -> uuid.UUID:
        return await campaigns.create_campaign(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            name="Diwali offer",
            classification="service",
            number_id=None,
            dlt_template_id=None,
            concurrency=1,
        )

    async def its_row_is_written(session: AsyncSession) -> None:
        await session.execute(
            text("SELECT 1 FROM agents WHERE id = :a FOR KEY SHARE"), {"a": agent_id}
        )

    async def another() -> uuid.UUID:
        async with tenant_session(tenant_id) as session:
            return await create(session)

    assert await beside(tenant_id, its_row_is_written, another, then=create)

    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM campaigns")) == 2
