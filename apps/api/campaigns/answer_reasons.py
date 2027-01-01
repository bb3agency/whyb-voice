"""Why a campaign's people answered as they did, in that campaign's own words (D-1413).

No reason is written in code: a campaign starts with none, and each call's reading either picks one
its earlier calls gave or names a new one (`whyb_shared.call_answer`). The list is kept on the
campaign rather than in a table of its own, as `campaigns.business_outcomes` is: it is read whole
every time and is at most `MAX_A_GROUP` a group. An item is `{group, key, label, aliases}`. Two
names found to mean the same thing are one item, the other's key among its aliases, so a call
stored under either is counted under the one.
"""

from __future__ import annotations

import json
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_answer import REASONED_GROUPS, AnswerGroup

#: Few enough that an owner reads them as chips and the reading can hold every one in mind.
MAX_A_GROUP: Final = 12


@dataclass(frozen=True, slots=True)
class Reason:
    group: AnswerGroup
    key: str
    label: str
    aliases: tuple[str, ...] = ()

    @property
    def keys(self) -> tuple[str, ...]:
        return (self.key, *self.aliases)


def parsed(raw: object) -> list[Reason]:
    """A stored `campaigns.answer_reasons`; an item that does not read as one is left out."""
    found: list[Reason] = []
    for item in raw if isinstance(raw, list) else []:
        group = next((g for g in REASONED_GROUPS if g == _get(item, "group")), None)
        key, label = _get(item, "key"), _get(item, "label")
        if group is None or not isinstance(key, str) or not isinstance(label, str):
            continue
        also = _get(item, "aliases")
        aliases = tuple(str(a) for a in also) if isinstance(also, list) else ()
        found.append(Reason(group, key, label, aliases))
    return found


def _get(item: object, name: str) -> Any:
    return item.get(name) if isinstance(item, dict) else None


def offered(reasons: Iterable[Reason]) -> dict[AnswerGroup, dict[str, str]]:
    """The reasons the next reading is offered, by group."""
    out: dict[AnswerGroup, dict[str, str]] = {}
    for reason in reasons:
        out.setdefault(reason.group, {})[reason.key] = reason.label
    return out


async def read(session: AsyncSession, campaign_id: UUID) -> list[Reason]:
    return parsed(
        await session.scalar(
            text("SELECT answer_reasons FROM campaigns WHERE id = :cid"), {"cid": campaign_id}
        )
    )


#: One statement, so two calls naming the same reason at once leave one: the second waits for the
#: row and then finds the key there. `updated_at` stays, because a finished campaign's is the
#: instant it finished (`notifications/campaign_finished.queue`).
_ADD_SQL: Final = text(
    "UPDATE campaigns SET answer_reasons = COALESCE(answer_reasons, '[]'::jsonb) "
    "  || CAST(:item AS jsonb) WHERE id = :cid "
    "AND (SELECT count(*) FROM jsonb_array_elements(COALESCE(answer_reasons, '[]'::jsonb)) r "
    "     WHERE r ->> 'group' = :group) < :most "
    "AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(answer_reasons, '[]'::jsonb)) r "
    "     WHERE r ->> 'group' = :group AND (r ->> 'key' = :key "
    "       OR COALESCE(r -> 'aliases', '[]'::jsonb) @> to_jsonb(CAST(:key AS text))))"
)


async def file_under(
    session: AsyncSession, *, campaign_id: UUID, group: AnswerGroup, key: str, label: str
) -> str | None:
    """The key a call is filed under for a reason named `label`: the item that already has it, the
    new one it becomes, or None when the group's list is full."""
    item = [{"group": group, "key": key, "label": label, "aliases": []}]
    await session.execute(
        _ADD_SQL,
        {
            "cid": campaign_id,
            "item": json.dumps(item),
            "group": group,
            "key": key,
            "most": MAX_A_GROUP,
        },
    )
    held = (r for r in await read(session, campaign_id) if r.group == group and key in r.keys)
    found = next(held, None)
    return found.key if found is not None else None


def joined(reasons: Iterable[Reason], same: Mapping[str, str]) -> list[Reason] | None:
    """The list with each reason of `same` (key to the key that says it too) put under the other;
    None when nothing was joined. Only within one group, and never in a circle."""
    held = {reason.key: reason for reason in reasons}
    order, changed = list(held), False
    for key, into in same.items():
        gone, stays = held.get(key), held.get(into)
        if gone is None or stays is None or gone is stays or gone.group != stays.group:
            continue
        held[into] = Reason(stays.group, stays.key, stays.label, (*stays.aliases, *gone.keys))
        del held[key]
        changed = True
    return [held[key] for key in order if key in held] if changed else None


async def join(session: AsyncSession, campaign_id: UUID, same: Mapping[str, str]) -> bool:
    """Put reasons that say the same under one. The row is held, so a reason a call names
    meanwhile is not lost with the list this replaces."""
    raw = await session.scalar(
        text("SELECT answer_reasons FROM campaigns WHERE id = :cid FOR NO KEY UPDATE"),
        {"cid": campaign_id},
    )
    kept = joined(parsed(raw), same)
    if kept is None:
        return False
    items = [
        {"group": r.group, "key": r.key, "label": r.label, "aliases": list(r.aliases)} for r in kept
    ]
    await session.execute(
        text("UPDATE campaigns SET answer_reasons = CAST(:items AS jsonb) WHERE id = :cid"),
        {"cid": campaign_id, "items": json.dumps(items)},
    )
    return True


__all__ = ["MAX_A_GROUP", "Reason", "file_under", "join", "joined", "offered", "parsed", "read"]
