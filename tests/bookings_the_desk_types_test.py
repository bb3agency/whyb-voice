"""People the business puts on its own Appointments page are its diary, not its leads (D-1370)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from apps.api.appointments import service
from apps.api.campaigns.results import follow_up_leads
from apps.api.crm.lead_definition import BECAME_LEADS_SQL, FIRST_GOAL_SQL, GOAL_BAND
from apps.api.db.session import tenant_session
from apps.api.notifications.daily_summary import build_summary
from apps.workers.pipeline import _advance_lead_status
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.appointments_support import RAVI, book, clinic, soon
from whyb_shared.calling_window import IST, ist_wall_clock

PERSON = service.Actor("person")


async def _call(session: AsyncSession, tenant_id: UUID, agent_id: UUID) -> UUID:
    call_id = uuid4()
    await session.execute(
        text(
            "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
            "from_e164, to_e164, started_at, created_at, updated_at) VALUES (:id, :t, :a, :e, "
            "'inbound', 'completed', :p, '+918000000001', now(), now(), now())"
        ),
        {"id": call_id, "t": tenant_id, "a": agent_id, "e": str(call_id), "p": RAVI},
    )
    return call_id


async def _counted(session: AsyncSession) -> tuple[int, int, bool]:
    """How many are interested, how many reached the goal, and whether anybody ever did."""
    row = (
        await session.execute(
            text(
                "SELECT count(*), count(*) FILTER (WHERE bl.reached_goal) "
                f"FROM {BECAME_LEADS_SQL} AS bl"
            )
        )
    ).one()
    first = await session.scalar(text(FIRST_GOAL_SQL), {"goal": list(GOAL_BAND)})
    return int(row[0]), int(row[1]), first is not None


@pytest.mark.parametrize("source", ["typed", "list", "calendar"])
async def test_somebody_the_desk_books_is_not_counted_as_interested(
    source: service.Source, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the desk's day of patients reads "5 interested, goal reached"."""
    tenant_id, _, _ = await clinic()
    async with tenant_session(tenant_id) as session:
        row, _ = await service.create(
            session,
            service.New(
                name="Ravi",
                phone_e164=RAVI,
                starts_at=soon(),
                ends_at=soon() + timedelta(minutes=30),
                source=source,
            ),
            tenant_id=tenant_id,
            by=service.CALENDAR if source == "calendar" else PERSON,
        )
    async with tenant_session(tenant_id) as session:
        assert await _counted(session) == (0, 0, False)
        # Their page still says that they are booked.
        assert await session.scalar(text("SELECT status FROM leads")) == "hot"
        # Coming is this business's aim, and they came: still the desk's own doing.
        await session.execute(
            text(
                "UPDATE organizations SET suggested_words = coalesce(suggested_words, '{}') "
                "|| '{\"arrived_is_won\": true}'"
            )
        )
        await service.mark_arrived(
            session,
            await service.get(session, row.id, lock=True),
            arrived=True,
            tenant_id=tenant_id,
            by=PERSON,
        )
    async with tenant_session(tenant_id) as session:
        assert await _counted(session) == (0, 0, False)
        today = ist_wall_clock(datetime.now(UTC)).date()
        summary = await build_summary(session, tenant_id=tenant_id, day=today)
    assert (summary.leads, summary.hot_leads) == (0, 0)


async def test_somebody_a_call_won_over_stays_counted_and_the_desk_adds_no_goal() -> None:
    """Interested on a call, then booked by the desk: one interested person, whose goal no call
    reached; and nobody is sent to follow them up."""
    tenant_id, agent_id, _ = await clinic()
    async with tenant_session(tenant_id) as session:
        call_id = await _call(session, tenant_id, agent_id)
        lead_id = await _lead(session, tenant_id, agent_id)
        assert await _advance_lead_status(session, lead_id, "interested", call_id=call_id)
    await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        assert await _counted(session) == (1, 0, False)


async def test_a_regular_who_books_by_phone_counts_from_that_call() -> None:
    """FAILS IF: everybody the desk ever typed is lost to the agent's figures for good."""
    tenant_id, agent_id, _ = await clinic()
    await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        call_id = await _call(session, tenant_id, agent_id)
        for _ in range(2):
            await service.create(
                session,
                service.New(
                    name="Ravi",
                    phone_e164=RAVI,
                    starts_at=soon(9),
                    ends_at=soon(9) + timedelta(minutes=30),
                    source="call",
                    agent_id=agent_id,
                    source_call_id=call_id,
                ),
                tenant_id=tenant_id,
                by=service.Actor("agent", call_id=call_id),
            )
            lead_id = await session.scalar(text("SELECT id FROM leads"))
            await _advance_lead_status(session, UUID(str(lead_id)), "hot", call_id=call_id)
    async with tenant_session(tenant_id) as session:
        assert await _counted(session) == (1, 1, True)
        moves = await session.execute(
            text("SELECT payload->>'call_id' FROM lead_events WHERE type = 'status_change'")
        )
    assert sorted(map(str, moves.scalars())) == sorted(["None", str(call_id)])


async def test_a_campaign_does_not_send_anybody_after_people_the_desk_has_booked() -> None:
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        campaign_id = uuid4()
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, status, classification, "
                "created_at, updated_at) VALUES (:id, :t, :a, 'Check-up', 'running', "
                "'service', now(), now())"
            ),
            {"id": campaign_id, "t": tenant_id, "a": agent_id},
        )
        call_id = await _call(session, tenant_id, agent_id)
        await session.execute(
            text("UPDATE calls SET campaign_id = :c, lead_id = :l WHERE id = :id"),
            {"c": campaign_id, "l": row.lead_id, "id": call_id},
        )
        assert await follow_up_leads(session, campaign_id=campaign_id) == []
        assert row.lead_id is not None
        await _advance_lead_status(session, row.lead_id, "hot", call_id=call_id)
        (waiting,) = await follow_up_leads(session, campaign_id=campaign_id)
    assert waiting["id"] == row.lead_id


async def _lead(session: AsyncSession, tenant_id: UUID, agent_id: UUID) -> UUID:
    lead_id = uuid4()
    await session.execute(
        text(
            "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, status, "
            "status_set_by, source, created_at, updated_at) VALUES (:id, :t, :a, :p, 'Ravi', "
            "'new', 'system', 'inbound_call', now(), now())"
        ),
        {"id": lead_id, "t": tenant_id, "a": agent_id, "p": RAVI},
    )
    return lead_id
