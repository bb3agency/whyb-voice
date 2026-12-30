"""The earlier versions of one thing a client's agents know, and going back to one (FLOWS §7).

An operator's: the client changes the item itself, and asks us when what it said before should
be said again. Nothing here edits a version; going back makes an archived row live
(`service.publish_source`) and archives the one it replaces, so the way forward again is the
same list.

ONLY WHAT CAN REALLY BE PUT BACK IS LISTED: a version that was approved and has been live, that
still holds its words, of an item that is live now. The taught facts (`teach/facts`) are left
out although every fact makes a version of their source: that source is compiled from the
facts themselves, so an old one would leave the agents without facts the client's list still
shows.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.kb.service import lock_tenant_knowledge, publish_source
from apps.api.teach.facts import FACTS_SOURCE_NAME

#: The most versions one read answers with. An item changed more often than this says that
#: the list was cut.
MAX_VERSIONS: Final = 50

#: A version of the live item `s` that can be put back in its place.
_CAN_BE_PUT_BACK: Final = (
    "o.tenant_id = s.tenant_id AND o.name = s.name AND o.id <> s.id "
    "AND o.status = 'archived' AND o.approved_at IS NOT NULL AND o.published_at IS NOT NULL "
    "AND EXISTS (SELECT 1 FROM kb_documents d WHERE d.source_id = o.id)"
)

#: Who made a version: somebody at the client, somebody here, or our own second reading of a
#: page or file they had added, which records nobody.
MadeBy = Literal["client", "operator", "read_again"]


@dataclass(frozen=True, slots=True)
class Version:
    source_id: UUID
    version: int
    #: When it last went live.
    live_from: datetime
    made_by: MadeBy
    #: Their name, or their address; None when nobody is recorded or they are gone.
    person: str | None
    chunks: int


@dataclass(frozen=True, slots=True)
class Versions:
    versions: list[Version]
    #: There are more than `MAX_VERSIONS`; the oldest are not in `versions`.
    cut: bool


async def list_versions(session: AsyncSession, *, source_id: UUID) -> Versions:
    """The versions one live item can go back to, newest first. RLS scopes the item, so another
    client's is not found."""
    item = (
        await session.execute(
            text("SELECT is_active, name FROM kb_sources WHERE id = :sid"), {"sid": source_id}
        )
    ).first()
    if item is None:
        raise ProblemError.not_found("Knowledge source")
    if not item[0] or item[1] == FACTS_SOURCE_NAME:
        return Versions(versions=[], cut=False)
    rows = (
        await session.execute(
            text(
                "SELECT o.id, o.version, o.published_at, o.kind, o.submitted_by, "
                "COALESCE(u.name, u.email), a.id IS NOT NULL, a.name, "
                "(SELECT count(*) FROM kb_documents d WHERE d.source_id = o.id) "
                "FROM kb_sources s JOIN kb_sources o ON "
                f"{_CAN_BE_PUT_BACK} "
                "LEFT JOIN users u ON u.id = o.submitted_by "
                "LEFT JOIN admin_users a ON a.id = o.submitted_by "
                "WHERE s.id = :sid ORDER BY o.version DESC LIMIT :limit"
            ),
            {"sid": source_id, "limit": MAX_VERSIONS + 1},
        )
    ).all()
    return Versions(
        versions=[
            Version(
                source_id=UUID(str(row[0])),
                version=int(row[1]),
                live_from=row[2],
                made_by=_made_by(kind=str(row[3]), submitted_by=row[4], operator=bool(row[6])),
                person=row[5] or row[7],
                chunks=int(row[8]),
            )
            for row in rows[:MAX_VERSIONS]
        ],
        cut=len(rows) > MAX_VERSIONS,
    )


def _made_by(*, kind: str, submitted_by: object, operator: bool) -> MadeBy:
    if submitted_by is None:
        return "operator" if kind == "text" else "read_again"
    return "operator" if operator else "client"


async def earlier_counts(session: AsyncSession, source_ids: list[UUID]) -> dict[UUID, int]:
    """How many versions each of these live items can go back to; an item with none is absent."""
    if not source_ids:
        return {}
    rows = await session.execute(
        text(
            "SELECT s.id, count(*) FROM kb_sources s JOIN kb_sources o ON "
            f"{_CAN_BE_PUT_BACK} "
            "WHERE s.id = ANY(:ids) AND s.is_active AND s.name <> :facts GROUP BY s.id"
        ),
        {"ids": source_ids, "facts": FACTS_SOURCE_NAME},
    )
    return {UUID(str(row[0])): int(row[1]) for row in rows}


async def put_back(session: AsyncSession, *, tenant_id: UUID, source_id: UUID) -> int:
    """Make this version the one the agents answer from. Returns its number.

    Refused for the taught facts, for an item the client removed and for one they keep off
    calls (`digest.use_on_calls`): going back is about what an item says, never about whether the
    client has it or lets calls use it. Judged under the knowledge lock
    `publish_source` takes again, so a removal cannot land in between.
    """
    await lock_tenant_knowledge(session, tenant_id=tenant_id)
    row = (
        await session.execute(
            text(
                "SELECT s.name, s.status, EXISTS (SELECT 1 FROM kb_sources live "
                "WHERE live.tenant_id = s.tenant_id AND live.name = s.name AND live.is_active), "
                "EXISTS (SELECT 1 FROM kb_sources k JOIN kb_uploads u ON u.source_id = k.id "
                "WHERE k.tenant_id = s.tenant_id AND k.name = s.name AND NOT k.is_active "
                "AND k.status = 'approved' AND u.calls_use = 'no') "
                "FROM kb_sources s WHERE s.id = :sid"
            ),
            {"sid": source_id},
        )
    ).first()
    if row is not None and row[0] == FACTS_SOURCE_NAME:
        raise ProblemError.business_rule(
            "kb_facts_not_put_back",
            "These are the facts the client taught, kept one by one. An old list would leave "
            "out facts their page still shows.",
            remediation="Change the facts themselves on the client's Knowledge page.",
        )
    if row is not None and not row[2] and row[3]:
        raise ProblemError.business_rule(
            "kb_kept_off_calls",
            "The client keeps this off calls, and that is their choice.",
            remediation="They can use it on calls again on their Knowledge page.",
        )
    if row is not None and row[1] == "archived" and not row[2]:
        raise ProblemError.business_rule(
            "kb_item_removed",
            "The client removed this, so no version of it can be put back from here.",
            remediation="It is put back, or added again, on the client's Knowledge page.",
        )
    return await publish_source(session, tenant_id=tenant_id, source_id=source_id)


__all__ = [
    "MAX_VERSIONS",
    "MadeBy",
    "Version",
    "Versions",
    "earlier_counts",
    "list_versions",
    "put_back",
]
