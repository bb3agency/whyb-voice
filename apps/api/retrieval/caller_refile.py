"""File a caller's rows under the platform key now in force (after a `PLATFORM_KEK` rotation).

`caller_chunks.subject_ref` and `caller_memories.subject_ref` are MACs of the caller's number
under a key derived from `PLATFORM_KEK` (`compliance/caller_ref`). A MAC cannot be re-wrapped like
a sealed value: it is made again from the number, which the row's lead or call still holds. Until
that is done an erasure finds the row by number only while the outgoing key stays in
`PLATFORM_KEK_RETIRED`, so the console's key panel counts these rows with the sealed ones and its
re-lock moves both (`ops/secret_service`).

A row whose lead and call hold no number any more stays as it is and stays counted, until its
retention clock empties it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.caller_ref import ActiveCallerRef, CallerRefError, caller_refs
from apps.api.core.envelope import KekRing
from apps.api.db.result import rowcount_of
from apps.api.retrieval.models import SUBJECT_LEAD

#: One transaction's work. A new `subject_ref` re-enters every index on the row, the vector one
#: included, so a batch is kept short enough not to hold a client's rows for long.
REFILE_BATCH: Final = 500

#: Rows an erasure by number would miss without the outgoing key, for one tenant.
PENDING_SQL: Final = (
    "SELECT (SELECT count(*) FROM caller_chunks WHERE tenant_id = :tid AND scrubbed_at IS NULL "
    "AND subject_ref_kek_id <> :active) + (SELECT count(*) FROM caller_memories "
    "WHERE tenant_id = :tid AND scrubbed_at IS NULL AND subject_ref_kek_id <> :active)"
)

#: Each row with the numbers its lead and its call hold, the person's own first: the lead's, then
#: the other party's on the call (`call_chunks._CALLER_NUMBER`), then either end.
_NUMBERS: Final = (
    "ARRAY_REMOVE(ARRAY[{lead}CASE WHEN c.direction = 'inbound' THEN c.from_e164 "
    "ELSE c.to_e164 END, c.from_e164, c.to_e164], NULL)"
)
_STORES: Final[tuple[tuple[str, str], ...]] = (
    (
        f"SELECT r.id, r.subject_ref, {_NUMBERS.format(lead='l.phone_e164, ')} "
        "FROM caller_chunks r LEFT JOIN calls c ON c.id = r.call_id "
        f"LEFT JOIN leads l ON r.subject_kind = '{SUBJECT_LEAD}' AND l.id = r.subject_id "
        "WHERE r.tenant_id = :tid AND r.scrubbed_at IS NULL AND r.subject_ref_kek_id <> :active "
        "AND r.id > :after ORDER BY r.id LIMIT :batch",
        "UPDATE caller_chunks SET subject_ref = :ref, subject_ref_kek_id = :kek "
        "WHERE id = :id AND subject_ref = :old AND scrubbed_at IS NULL",
    ),
    (
        f"SELECT r.id, r.subject_ref, {_NUMBERS.format(lead='')} "
        "FROM caller_memories r LEFT JOIN calls c ON c.id = r.source_call_id "
        "WHERE r.tenant_id = :tid AND r.scrubbed_at IS NULL AND r.subject_ref_kek_id <> :active "
        "AND r.id > :after ORDER BY r.id LIMIT :batch",
        "UPDATE caller_memories SET subject_ref = :ref, subject_ref_kek_id = :kek "
        "WHERE id = :id AND subject_ref = :old AND scrubbed_at IS NULL",
    ),
)
_FIRST: Final = UUID(int=0)


@dataclass(frozen=True, slots=True)
class RefilePlace:
    """Where the next batch goes on: which store, and after which row."""

    store: int = 0
    after: UUID = _FIRST


def _filed_under(
    tenant_id: UUID, held: str, numbers: Sequence[str], ring: KekRing
) -> ActiveCallerRef | None:
    """The ref the row belongs under now: the number it was filed under, where that is still one
    of `numbers`, else the first of them. The second is a lead whose number was corrected since."""
    first: str | None = None
    for number in numbers:
        try:
            refs = caller_refs(tenant_id, number, ring=ring)
        except CallerRefError:
            continue
        if held in refs:
            return ActiveCallerRef(ref=refs[0], kek_id=ring.active.kek_id)
        first = first or refs[0]
    return None if first is None else ActiveCallerRef(ref=first, kek_id=ring.active.kek_id)


async def refile_batch(
    session: AsyncSession, *, tenant_id: UUID, ring: KekRing, place: RefilePlace
) -> tuple[int, RefilePlace | None]:
    """Move one batch; how many moved, and where to go on, or None when nothing is left."""
    read, write = _STORES[place.store]
    rows = (
        await session.execute(
            text(read),
            {
                "tid": tenant_id,
                "active": ring.active.kek_id,
                "after": place.after,
                "batch": REFILE_BATCH,
            },
        )
    ).all()
    moved = 0
    for row_id, held, numbers in rows:
        ref = _filed_under(tenant_id, str(held), numbers, ring)
        if ref is None:
            continue
        moved += rowcount_of(
            await session.execute(
                text(write), {"ref": ref.ref, "kek": ref.kek_id, "id": row_id, "old": held}
            )
        )
    if len(rows) == REFILE_BATCH:
        return moved, RefilePlace(place.store, UUID(str(rows[-1][0])))
    if place.store + 1 < len(_STORES):
        return moved, RefilePlace(place.store + 1)
    return moved, None


__all__ = ["PENDING_SQL", "REFILE_BATCH", "RefilePlace", "refile_batch"]
