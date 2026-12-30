"""Urgent callers (D-1380): who may use them, and what the agent is told."""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import UrgentCalls

from apps.api.core.settings import get_settings, tenant_id_list

EVERYBODY: Final = "all"


def urgent_open_to(tenant_id: UUID) -> bool:
    """May this business's agents put urgent callers through? The console's gate."""
    named = (get_settings().urgent_hand_over_for or "").strip()
    if named.casefold() == EVERYBODY:
        return True
    return tenant_id in tenant_id_list(named, unreadable="urgent_hand_over_tenant_unparseable")


def help_number_of(stored: str | None) -> str:
    """The number a caller in danger is told first."""
    return (stored or "").strip() or get_settings().emergency_number


def signs_of(stored: object) -> tuple[str, ...]:
    if not isinstance(stored, list):
        return ()
    said = (sign.get("text") for sign in stored if isinstance(sign, dict))
    return tuple(one for one in said if isinstance(one, str) and one.strip())


async def urgent_config(
    session: AsyncSession, agent_id: UUID, tenant_id: UUID
) -> UrgentCalls | None:
    """None when off, not open to this business, or nobody takes urgent calls."""
    if not urgent_open_to(tenant_id):
        return None
    row = (
        await session.execute(
            text(
                "SELECT a.urgent_signs, a.urgent_help_number FROM agents a WHERE a.id = :aid "
                "AND a.urgent_enabled AND EXISTS (SELECT 1 FROM agent_handoff_members m "
                "WHERE m.agent_id = a.id AND m.active AND m.takes_urgent)"
            ),
            {"aid": agent_id},
        )
    ).first()
    return (
        None
        if row is None
        else UrgentCalls(signs=signs_of(row[0]), help_number=help_number_of(row[1]))
    )


__all__ = ["help_number_of", "signs_of", "urgent_config", "urgent_open_to"]
