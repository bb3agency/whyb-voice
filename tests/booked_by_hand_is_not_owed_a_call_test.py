"""A booking the business puts down itself asks nothing more of it.

A booking moves its person to the business's goal stage (`appointments/service._move_lead`), and
that stage is what Needs attention, the reminders, the phone alerts and Pip read as "reached a goal,
now follow up". A clinic adding its day's list was told to ring every patient on it back.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from apps.api.appointments import service
from apps.api.copilot.notes import Thresholds, detect_hot_leads
from apps.api.crm.attention import hot_leads
from apps.api.db.session import tenant_session
from apps.api.notifications import sources
from apps.api.tenancy.caller_words import CallerWords
from apps.workers.push_alerts import candidates
from sqlalchemy import text
from tests.appointments_support import RAVI, clinic, soon

pytestmark = [pytest.mark.rls]


async def _asked_of_the_owner(tenant_id: UUID) -> list[str]:
    since = datetime.now(UTC) - timedelta(days=1)
    limits = Thresholds.from_settings()
    later = datetime.now(UTC) + timedelta(hours=limits.hot_lead_hours)
    async with tenant_session(tenant_id) as session:
        # As two hours later, when a reminder to ring them would come.
        await session.execute(
            text("UPDATE leads SET status_set_at = status_set_at - interval '2 hours'")
        )
        await session.execute(
            text("UPDATE appointments SET updated_at = updated_at - interval '2 hours'")
        )
        queue = await hot_leads(session)
        return [
            *(item.title for item in queue.items),
            *(item.title for item in await sources.reminders(session, words=CallerWords())),
            *(
                i.title
                for i in await candidates(session, since=since, now=later)
                if i.kind == "lead_hot"
            ),
            *(d.kind for d in await detect_hot_leads(session, now=later, thresholds=limits)),
        ]


async def _book(tenant_id: UUID, source: service.Source) -> None:
    at = soon()
    async with tenant_session(tenant_id) as session:
        await service.create(
            session,
            service.New(
                name="Ravi",
                phone_e164=RAVI,
                starts_at=at,
                ends_at=at + timedelta(minutes=30),
                source=source,
            ),
            tenant_id=tenant_id,
            by=service.Actor("agent" if source == "call" else "person"),
        )


@pytest.mark.parametrize("source", ["typed", "list", "calendar"])
async def test_somebody_the_business_booked_is_nobody_to_ring_back(source: service.Source) -> None:
    tenant_id, _agent, _ = await clinic()
    await _book(tenant_id, source)
    assert await _asked_of_the_owner(tenant_id) == []


async def test_somebody_who_booked_on_a_call_is_still_news() -> None:
    tenant_id, _agent, _ = await clinic()
    await _book(tenant_id, "call")
    assert len(await _asked_of_the_owner(tenant_id)) == 4
