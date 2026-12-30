"""Urgent callers (D-1380): who may have them put through, and what counts as urgent."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.settings import get_settings


def urgent_open_to(tenant_id: UUID) -> bool:
    """The console gate, `Settings.urgent_hand_over_for`."""
    allowed = {part.strip() for part in (get_settings().urgent_hand_over_for or "").split(",")}
    return "all" in allowed or str(tenant_id) in allowed


def help_number_of(stored: str | None) -> str:
    return stored or get_settings().emergency_number


async def queue_judgement(session: AsyncSession, *, tenant_id: UUID, agent_id: UUID) -> None:
    """Ask the AI to write what is urgent for this business."""
    del session, tenant_id, agent_id


__all__ = ["help_number_of", "queue_judgement", "urgent_open_to"]
