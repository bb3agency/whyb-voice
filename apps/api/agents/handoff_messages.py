"""Telling a business's own people about a caller who is being put through to them (D-1380)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession


async def tell_ringing(session: AsyncSession, *, attempt_id: UUID) -> None:
    """Their phones are ringing."""


async def tell_taken(session: AsyncSession, *, attempt_id: UUID) -> None:
    """Somebody has the caller."""


async def tell_missed(session: AsyncSession, *, attempt_id: UUID) -> None:
    """Nobody had the caller, or for so short a talk that it may have been a voicemail."""


__all__ = ["tell_missed", "tell_ringing", "tell_taken"]
