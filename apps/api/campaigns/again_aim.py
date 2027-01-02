"""The one aim suggested for calling a group of a campaign's people again, and how the agent would
open with a few of them (D-1413). The interested and the undecided each have their own.

Made from this campaign's own calls by `workers/again_aim`, kept on the campaign
(`campaigns.again_aim`, by group) and made again only once the calls it was made from have
changed: what it was made from is kept with it as a digest. It is a suggestion in a box the owner
edits, so without one (Pip off for the account, no allowance, a refusal) the box is simply empty.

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
AimedGroup = Literal["interested", "undecided"]


@dataclass(frozen=True, slots=True)
class Example:
    person: Person
    opens: str


@dataclass(frozen=True, slots=True)
class Aim:
    state: State
    aim: str | None = None
    examples: list[Example] = field(default_factory=list)


async def made_from(session: AsyncSession, campaign: Campaign, group: AimedGroup) -> str | None:
    """A digest of what a suggestion would be made from; None while nobody is in the group."""
    row = (
        await session.execute(
            text(
                f"{PEOPLE_SQL} SELECT count(*), md5(string_agg(p.call_id::text || ':' || "
                "COALESCE(p.reason, ''), ',' ORDER BY p.id)) FROM people p "
                "WHERE p.grp = :group AND NOT p.unclear AND NOT p.done"
            ),
            {**campaign.params, "group": group},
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


async def _saved(
    session: AsyncSession, campaign_id: UUID, group: AimedGroup, *, held: bool = False
) -> dict[str, Any]:
    raw = await session.scalar(
        text(
            "SELECT again_aim FROM campaigns WHERE id = :cid"
            + (" FOR NO KEY UPDATE" if held else "")
        ),
        {"cid": campaign_id},
    )
    kept = raw.get(group) if isinstance(raw, dict) else None
    return kept if isinstance(kept, dict) else {}


async def save(
    session: AsyncSession, campaign_id: UUID, group: AimedGroup, made: dict[str, Any]
) -> None:
    await session.execute(
        text(
            "UPDATE campaigns SET again_aim = COALESCE(again_aim, '{}'::jsonb) "
            "|| CAST(:made AS jsonb) WHERE id = :cid"
        ),
        {"cid": campaign_id, "made": json.dumps({group: made}, ensure_ascii=False)},
    )


async def not_made(session: AsyncSession, campaign_id: UUID, group: AimedGroup) -> None:
    """A run that made nothing: what was suggested before stays, and it may be asked for again."""
    saved = await _saved(session, campaign_id, group, held=True)
    if saved:
        await save(session, campaign_id, group, {**saved, "state": "none", "of": None})


def _just_asked(saved: dict[str, Any], now: datetime) -> bool:
    try:
        return now - datetime.fromisoformat(str(saved.get("asked_at"))) < STALE_AFTER
    except ValueError:
        return False


def _being_made(saved: dict[str, Any], now: datetime) -> bool:
    return saved.get("state") == "making" and _just_asked(saved, now)


async def read(session: AsyncSession, campaign: Campaign, group: AimedGroup) -> Aim:
    """What is suggested now. An example whose person is gone, was moved on or is not to be called
    any more is left out."""
    saved = await _saved(session, campaign.id, group)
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
            if contact_id in people and _still_one(people[contact_id], group)
        ],
    )


def _still_one(person: Person, group: AimedGroup) -> bool:
    return person.group == group and person.to_call and bool(person.said)


async def ask(
    session: AsyncSession, *, tenant_id: UUID, campaign: Campaign, group: AimedGroup
) -> Aim:
    """What is suggested, and a new one being made when the calls changed since. Asked when the
    owner opens the panel, never by a page that only shows figures."""
    saved = await _saved(session, campaign.id, group, held=True)
    now = datetime.now(UTC)
    made_of = await made_from(session, campaign, group)
    stands = saved.get("state") == "ready" and saved.get("of") == made_of
    # One that failed is asked for again too, but not at every opening of the panel.
    tried = saved.get("state") != "ready" and _just_asked(saved, now)
    if made_of is not None and not stands and not tried:
        await save(
            session,
            campaign.id,
            group,
            {**saved, "state": "making", "of": made_of, "asked_at": now.isoformat()},
        )
        await enqueue_outbox(
            session,
            job=JOB,
            payload={
                "tenant_id": str(tenant_id),
                "campaign_id": str(campaign.id),
                "group": group,
                "of": made_of,
            },
        )
    return await read(session, campaign, group)


__all__ = [
    "JOB",
    "Aim",
    "AimedGroup",
    "Example",
    "State",
    "ask",
    "made_from",
    "not_made",
    "read",
    "save",
]
