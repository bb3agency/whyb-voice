"""The agents Mayna cannot hear, for the operator who switches it on (D-1173). It hears fewer
languages than Sarvam and at most four on one call, so these stay with Sarvam."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from whyb_shared.languages import LANGUAGES

from apps.api.db.holding import clients_holding
from apps.api.db.session import admin_session, enter_tenant, untenanted_session
from apps.api.engine.mayna_calls import can_hear

#: The most agents the card lists; the count says how many there are.
AGENTS_LISTED: Final = 50
_AGENTS_SQL: Final = (
    "SELECT id, name, language_primary, coalesce(languages_extra, '{}') FROM agents "
    "WHERE status = 'live' AND deleted_at IS NULL ORDER BY name"
)


@dataclass(frozen=True, slots=True)
class AgentSarvamHears:
    tenant_id: UUID
    tenant_name: str
    agent_id: UUID
    agent_name: str
    languages: tuple[str, ...]


async def agents_sarvam_hears() -> list[AgentSarvamHears]:
    """Every live agent Mayna cannot hear. The walk RLS requires, directory then tenant; on demand
    and never on a call."""
    async with admin_session() as directory:
        tenants = (
            await directory.execute(
                text("SELECT id, name FROM organizations WHERE deleted_at IS NULL ORDER BY name")
            )
        ).all()
        # An agent has at most as many languages as Mayna takes, so only one it does not hear at
        # all can keep an agent from it.
        heard = [row.bcp47 for row in LANGUAGES.values() if can_hear([row.bcp47])]
        holding = await clients_holding(directory, "live_languages_beyond", heard)
    found: list[AgentSarvamHears] = []
    async with untenanted_session() as scoped:
        for tenant_id, tenant_name in tenants:
            if tenant_id not in holding:
                continue
            await enter_tenant(scoped, tenant_id)
            rows = (await scoped.execute(text(_AGENTS_SQL))).all()
            found.extend(
                AgentSarvamHears(tenant_id, str(tenant_name), agent_id, str(name), spoken)
                for agent_id, name, spoken in (
                    (row[0], row[1], (str(row[2]), *map(str, row[3]))) for row in rows
                )
                if not can_hear(spoken)
            )
    return found


__all__ = ["AGENTS_LISTED", "AgentSarvamHears", "agents_sarvam_hears"]
