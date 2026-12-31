"""The agents that keep an account's bookings, held in step with what they may do and ask."""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.appointments import messages
from apps.api.appointments import settings as own
from apps.api.ingest.service import PUBLISHED_AGENT
from apps.api.reliability.engine_actions import sync_client_actions_now


async def agents_follow(session: AsyncSession) -> None:
    """The agents hold `answer_booking` only while the account keeps bookings here, and ask about
    WhatsApp only while one can go."""
    rows = await session.execute(
        text(f"SELECT id FROM agents WHERE {PUBLISHED_AGENT} ORDER BY id LIMIT 100")
    )
    for agent_id in rows.scalars().all():
        await sync_client_actions_now(session, agent_id=UUID(str(agent_id)))


@asynccontextmanager
async def asking_follows(session: AsyncSession, *, tenant_id: UUID) -> AsyncIterator[None]:
    """Around a change of what Meta lets this account send."""
    resolved = await own.resolve(session, tenant_id=tenant_id)
    before = await messages.uses_whatsapp(session, resolved)
    yield
    if await messages.uses_whatsapp(session, resolved) != before:
        await agents_follow(session)


__all__ = ["agents_follow", "asking_follows"]
