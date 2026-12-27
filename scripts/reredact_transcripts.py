"""Hide, in transcripts already stored, the numbers today's redaction sees and theirs did not.

Run inside the workers container after a release that widens `apps/workers/redaction.py`:

    python -m scripts.reredact_transcripts            # read only: counts the lines
    python -m scripts.reredact_transcripts --apply    # rewrites their shown text

`transcript_turns.text_redacted` is written once, when a call is filed, and is what every
screen and API answer shows. A number read aloud in Telugu or Hindi letters was not seen as
one, so those lines still show it. Only `text_redacted` and the English beside it
(`text_en`) are rewritten; the raw line is left as it is, behind its own access check. A line
retention or an erasure has already emptied is skipped. Safe to run again: a line already as
today's redaction writes it is not touched.

Tenants are walked through `engine_agent_routes` (`pipeline.callable_tenants`), each in its
own session (hard rule 1). Prints counts only (hard rule 6).
"""

from __future__ import annotations

import argparse
import asyncio
from collections.abc import Sequence
from itertools import groupby
from typing import Any, Final
from uuid import UUID

from apps.api.db.session import tenant_session
from apps.workers.pipeline import callable_tenants
from apps.workers.redaction import redact_turns
from apps.workers.retention import REDACTED_MARK
from sqlalchemy import Row, text
from sqlalchemy.ext.asyncio import AsyncSession

#: Calls read and rewritten in one transaction. Whole calls: a number given over two turns is a
#: number in neither, and reading them apart would show again what the call's filing hid.
BATCH: Final = 50

_CALLS_SQL: Final = (
    "SELECT id FROM calls WHERE tenant_id = :tid AND id > :after ORDER BY id LIMIT :batch"
)
_LINES_SQL: Final = (
    "SELECT call_id, id, speaker, text, text_redacted, text_en FROM transcript_turns "
    "WHERE tenant_id = :tid AND call_id = ANY(:calls) AND text <> :mark ORDER BY call_id, idx"
)
#: The text read is in the predicate, so a line refiled or erased meanwhile is left alone.
_WRITE_SQL: Final = (
    "UPDATE transcript_turns SET text_redacted = :shown, text_en = :english, updated_at = now() "
    "WHERE id = :id AND tenant_id = :tid AND text = :was"
)


async def reredact_tenant(tenant_id: UUID, *, apply: bool) -> int:
    """How many of this tenant's lines today's redaction writes differently."""
    after, changed = UUID(int=0), 0
    while True:
        async with tenant_session(tenant_id) as session:
            calls = (
                await session.scalars(
                    text(_CALLS_SQL), {"tid": tenant_id, "after": after, "batch": BATCH}
                )
            ).all()
            rows = (
                await session.execute(
                    text(_LINES_SQL),
                    {"tid": tenant_id, "calls": list(calls), "mark": REDACTED_MARK},
                )
            ).all()
            for _call, lines in groupby(rows, key=lambda row: row[0]):
                changed += await _reredact_call(session, tenant_id, list(lines), apply=apply)
        if len(calls) < BATCH:
            return changed
        after = UUID(str(calls[-1]))


async def _reredact_call(
    session: AsyncSession, tenant_id: UUID, lines: Sequence[Row[Any]], *, apply: bool
) -> int:
    shown = redact_turns([(line[2], line[3]) for line in lines])
    # A missing English line keeps its place, so the turns on either side stay neighbours.
    english = redact_turns([(line[2], line[5] or "") for line in lines])
    changed = 0
    for line, new_shown, new_english in zip(lines, shown, english, strict=True):
        _call, turn_id, _speaker, said, old_shown, old_english = line
        to = (new_shown.text, new_english.text if old_english else old_english)
        if to == (old_shown, old_english):
            continue
        changed += 1
        if apply:
            await session.execute(
                text(_WRITE_SQL),
                {"shown": to[0], "english": to[1], "id": turn_id, "tid": tenant_id, "was": said},
            )
    return changed


async def run(*, apply: bool, only_tenant: UUID | None) -> int:
    total = 0
    for tenant_id in [only_tenant] if only_tenant else await callable_tenants():
        lines = await reredact_tenant(tenant_id, apply=apply)
        total += lines
        if lines:
            print(f"  tenant {tenant_id}: {lines} line(s)")
    print(f"lines {'rewritten' if apply else 'to rewrite'}: {total}")
    if total and not apply:
        print("READ ONLY. Re-run with --apply to rewrite them.")
    return total


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tenant", type=UUID, default=None, help="only this tenant's calls")
    parser.add_argument("--apply", action="store_true", help="rewrite the lines")
    return parser


if __name__ == "__main__":
    args = build_parser().parse_args()
    asyncio.run(run(apply=args.apply, only_tenant=args.tenant))
