"""The call mistakes the healer could not settle, one row per decision (D-1224).

Two healer items end with a person: a mistake whose repairs are all spent
(`call_mistake_reaching`, one per mistake), and one that only a script's opening causes, which no
repair may change (`call_mistake_fix`, one per agent and mistake). The admin console's bell and the
operators' email read the same rows, off the open items alone, so the bell costs no reading of
calls and the two never disagree.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents import mistake_board, mistake_fixes
from apps.api.agents.call_mistakes import LESSONS

#: - `decide`: a rule is proposed on Call mistakes, to accept or dismiss.
#: - `script`: the opening causes it; the healer page names the script to change.
WaitingKind = Literal["decide", "script"]

#: More than a person would read in a bell; the pages hold the rest.
WAITING_READ: Final = 50


@dataclass(frozen=True, slots=True)
class Waiting:
    incident_id: UUID
    kind: str
    label: str
    where: WaitingKind
    since: datetime
    #: The client of a `script` one; a `decide` one is about the mistake wherever it shows.
    client_name: str | None
    #: Operators were told by email.
    told: bool


async def read_waiting(session: AsyncSession) -> list[Waiting]:
    """Oldest first. Called on a session no tenant's policy narrows."""
    rows = await session.execute(
        text(
            "SELECT i.id, i.playbook, i.dedupe_key, i.opened_at, o.name, EXISTS ("
            "SELECT 1 FROM heal_actions h WHERE h.incident_id = i.id AND h.step = 'notify' "
            "AND h.outcome = 'ok') FROM heal_incidents i "
            "LEFT JOIN organizations o ON o.id = i.tenant_id "
            "WHERE i.resolved_at IS NULL AND i.state = 'escalated' "
            "AND i.playbook IN (:item, :script) ORDER BY i.opened_at, i.id LIMIT :n"
        ),
        {
            "item": mistake_board.ITEM_PLAYBOOK,
            "script": mistake_fixes.PLAYBOOK,
            "n": WAITING_READ,
        },
    )
    found: list[Waiting] = []
    for incident_id, playbook, key, opened_at, client, told in rows:
        # Both keys end in the kind (`incidents.dedupe_key`).
        kind = str(key).rsplit(":", 1)[-1]
        if kind not in LESSONS:
            continue
        found.append(
            Waiting(
                incident_id=incident_id,
                kind=kind,
                label=LESSONS[kind].label,
                where="decide" if playbook == mistake_board.ITEM_PLAYBOOK else "script",
                since=opened_at,
                client_name=client,
                told=bool(told),
            )
        )
    return found


__all__ = ["Waiting", "WaitingKind", "read_waiting"]
