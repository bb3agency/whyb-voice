"""The one aim suggested for calling a campaign's undecided people again, and how the agent would
open with a few of them (D-1413).

Made from this campaign's own calls by `workers/again_aim`, kept on the campaign
(`campaigns.again_aim`) and made again only once the calls it was made from have changed: what it
was made from is kept with it as a digest. It is a suggestion in a box the owner edits, so without
one (Pip off for the account, no allowance, a refusal) the box is simply empty.

The caller's words beside an example are not kept here: they are read from the redacted transcript
each time, so an erasure reaches them where they are. What is kept is our sentence, and it goes
with the person (`workers/retention`).
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns import sorted_people
from apps.api.campaigns.sorted_people import PEOPLE_SQL, Campaign, Person
from apps.api.reliability.service import enqueue_outbox

#: `workers/again_aim.JOB_NAME`.
JOB: Final = "suggest_again_aim"
#: A run is one model request; past this its job is gone and it may be asked for again.
STALE_AFTER: Final = timedelta(minutes=5)

State = Literal["making", "ready", "none"]


@dataclass(frozen=True, slots=True)
class Example:
    person: Person
    opens: str


@dataclass(frozen=True, slots=True)
class Aim:
    state: State
    aim: str | None = None
    examples: list[Example] = field(default_factory=list)


async def made_from(session: AsyncSession, campaign: Campaign) -> str | None:
    """A digest of what a suggestion would be made from; None while nobody is undecided."""
    row = (
        await session.execute(
            text(
                f"{PEOPLE_SQL} SELECT count(*), md5(string_agg(p.call_id::text || ':' || "
                "COALESCE(p.reason, ''), ',' ORDER BY p.id)) FROM people p "
                "WHERE p.grp = 'undecided' AND NOT p.unclear"
            ),
            campaign.params,
        )
    ).one()
    if not row[0]:
        return None
    brief = (
        await session.execute(
            text("SELECT purpose, goal FROM campaigns WHERE id = :cid"), {"cid": campaign.id}
        )
    ).one()
    return sha256(json.dumps([row[1], brief[0], brief[1]]).encode()).hexdigest()[:32]


async def _saved(session: AsyncSession, campaign_id: UUID, *, held: bool = False) -> dict[str, Any]:
    raw = await session.scalar(
        text(
            "SELECT again_aim FROM campaigns WHERE id = :cid"
            + (" FOR NO KEY UPDATE" if held else "")
        ),
        {"cid": campaign_id},
    )
    return raw if isinstance(raw, dict) else {}


async def save(session: AsyncSession, campaign_id: UUID, made: dict[str, Any]) -> None:
    await session.execute(
        text("UPDATE campaigns SET again_aim = CAST(:made AS jsonb) WHERE id = :cid"),
        {"cid": campaign_id, "made": json.dumps(made, ensure_ascii=False)},
    )


def _just_asked(saved: dict[str, Any], now: datetime) -> bool:
    try:
        return now - datetime.fromisoformat(str(saved.get("asked_at"))) < STALE_AFTER
    except ValueError:
        return False


def _being_made(saved: dict[str, Any], now: datetime) -> bool:
    return saved.get("state") == "making" and _just_asked(saved, now)


async def read(session: AsyncSession, campaign: Campaign) -> Aim:
    """What is suggested now. An example whose person is gone, or was moved on, is left out."""
    saved = await _saved(session, campaign.id)
    state: State = "making" if _being_made(saved, datetime.now(UTC)) else "none"
    if not saved.get("aim"):
        return Aim(state)
    kept = {
        UUID(str(e["contact_id"])): str(e["opens"])
        for e in saved.get("examples") or []
        if isinstance(e, dict) and e.get("contact_id") and e.get("opens")
    }
    people = await sorted_people.people_of(session, campaign, list(kept))
    return Aim(
        "making" if state == "making" else "ready",
        str(saved["aim"]),
        [
            Example(people[contact_id], opens)
            for contact_id, opens in kept.items()
            if contact_id in people and people[contact_id].said
        ],
    )


async def ask(session: AsyncSession, *, tenant_id: UUID, campaign: Campaign) -> Aim:
    """What is suggested, and a new one being made when the calls changed since. Asked when the
    owner opens the panel, never by a page that only shows figures."""
    saved = await _saved(session, campaign.id, held=True)
    now = datetime.now(UTC)
    made_of = await made_from(session, campaign)
    stands = saved.get("state") == "ready" and saved.get("of") == made_of
    # One that failed is asked for again too, but not at every opening of the panel.
    tried = saved.get("state") != "ready" and _just_asked(saved, now)
    if made_of is not None and not stands and not tried:
        await save(
            session,
            campaign.id,
            {**saved, "state": "making", "of": made_of, "asked_at": now.isoformat()},
        )
        await enqueue_outbox(
            session,
            job=JOB,
            payload={"tenant_id": str(tenant_id), "campaign_id": str(campaign.id), "of": made_of},
        )
    return await read(session, campaign)


__all__ = ["JOB", "Aim", "Example", "State", "ask", "made_from", "read", "save"]
