"""What a file, a page or a website says, in short (D-1349, docs/KNOWLEDGE-READING.md §2).

A 12-slide report read as 26 raw pieces and a web page as 13, menus and all (founder, 30 Dec
2026): true, and nothing a person could check at a glance. So each source gets a digest: one or
two sentences on what it is, whom it was written for, and the points a caller may be told.

The full text is still what calls search. A summary in its place would lose the exact price: adding
context to pieces of the original beat searching summaries (anthropic.com/engineering/
contextual-retrieval, read 30 Dec 2026). The digest is what people read, and what the company
training is written from before the words themselves.

A digest is written by `workers/kb_digest` out of the client's own AI allowance. This module holds
its shape, its questions to the owner and its queue.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from typing import Any, Final, Literal, get_args
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.kb.models import DIGEST_READY

DIGEST_JOB: Final = "write_kb_digests"

#: Whom a source was written for. `callers` holds the public too: a price list, a website.
WrittenFor = Literal["callers", "investors", "staff", "unclear"]
WRITTEN_FOR: Final[tuple[WrittenFor, ...]] = get_args(WrittenFor)

#: What a point is about, in the order they are shown, with what the writer is told.
Topic = Literal["offer", "price", "who_for", "place", "hours", "contact", "how", "rules", "other"]
TOPICS: Final[dict[Topic, str]] = {
    "offer": "what is sold or provided",
    "price": "what something costs, with its exact figure",
    "who_for": "who it is for",
    "place": "where it is or which areas it serves",
    "hours": "when it is open or works",
    "contact": "how to reach it",
    "how": "how something works or is booked, bought or delivered",
    "rules": "refunds, guarantees, conditions, documents needed",
    "other": "anything else a caller may usefully be told",
}
POINTS_MAX: Final = 14
POINT_CHARS: Final = 220
ABOUT_CHARS: Final = 320


@dataclass(frozen=True, slots=True)
class Point:
    topic: Topic
    text: str


@dataclass(frozen=True, slots=True)
class Digest:
    about: str
    written_for: WrittenFor
    private: bool
    points: tuple[Point, ...]

    @property
    def ask_first(self) -> bool:
        """Whether the owner is asked before calls go on using it: it calls itself private, or
        was written for people who are not on the phone."""
        return self.private or self.written_for in ("investors", "staff")

    def stored(self) -> dict[str, Any]:
        return {**asdict(self), "points": [asdict(p) for p in self.points]}

    def lines(self) -> list[str]:
        """The digest as a writer reads it."""
        return [self.about, *(p.text for p in self.points)] if self.about else []


def stored_digest(raw: object) -> Digest | None:
    if not isinstance(raw, Mapping) or not raw.get("about"):
        return None
    points = tuple(
        Point(p["topic"], str(p["text"]))
        for p in raw.get("points") or ()
        if isinstance(p, Mapping) and p.get("topic") in TOPICS and p.get("text")
    )
    whom = raw.get("written_for")
    return Digest(
        str(raw["about"]),
        whom if whom in WRITTEN_FOR else "unclear",
        bool(raw.get("private")),
        points,
    )


def shown_digest(raw: object) -> dict[str, Any] | None:
    """A stored digest as a screen is given it, without what we keep for ourselves (`of`)."""
    digest = stored_digest(raw)
    return digest.stored() if digest else None


#: The owner's answer to "Should agents use it on calls?", on `kb_uploads.calls_use`.
CallsUse = Literal["asked", "yes", "no"]

#: Live files and pages whose digest was not written from the words they hold now, and those the
#: month's allowance ran out on, a day later; one that failed is tried again for three days.
_OWED_UPLOADS: Final = """
SELECT u.id, NULL::uuid AS site_id
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE s.is_active AND u.site_id IS NULL AND (
        u.digest_state IS NULL
     OR (u.digest_state = 'ready' AND u.digest->>'of' IS DISTINCT FROM (
            SELECT md5(string_agg(d.content, '' ORDER BY d.idx)) FROM kb_documents d
            WHERE d.source_id = u.source_id))
     OR (u.digest_state IN ('no_allowance', 'failed', 'writing')
         AND u.updated_at < now() - interval '1 day'
         AND (u.digest_state <> 'failed' OR u.created_at > now() - interval '3 days')))
  AND EXISTS (SELECT 1 FROM kb_documents d WHERE d.source_id = u.source_id)
"""
#: The same of a website, whose pages share one digest.
OWED_SITES_SQL: Final = """
SELECT NULL::uuid AS id, k.id AS site_id FROM kb_sites k
WHERE k.state = 'ready' AND (
        k.digest_state IS NULL
     OR (k.digest_state = 'ready' AND k.digest->>'of' IS DISTINCT FROM (
            SELECT md5(string_agg(d.content, '' ORDER BY u.id, d.idx)) FROM kb_documents d
            JOIN kb_uploads u ON u.source_id = d.source_id JOIN kb_sources s ON s.id = u.source_id
            WHERE u.site_id = k.id AND s.is_active))
     OR (k.digest_state IN ('no_allowance', 'failed', 'writing')
         AND k.updated_at < now() - interval '1 day'
         AND (k.digest_state <> 'failed' OR k.created_at > now() - interval '3 days')))
  AND EXISTS (SELECT 1 FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
              WHERE u.site_id = k.id AND s.is_active)
"""
OWED_SQL: Final = f"{_OWED_UPLOADS} UNION ALL {OWED_SITES_SQL} LIMIT :n"

#: Changes this close together are one writing.
_TOGETHER_S: Final = 20
#: A change is told of before its transaction commits: what the later job waits past the window.
_COMMITTED_BY_S: Final = 10


async def queue_digests(session: AsyncSession, *, tenant_id: UUID) -> None:
    """Have what this client's sources say written again where it is owed, in the caller's
    transaction. The first change of a burst is written at once; that job may have looked before
    the next ones were there, so they have one more, after the burst."""
    from apps.api.reliability.service import enqueue_outbox_once

    window = int(datetime.now(UTC).timestamp()) // _TOGETHER_S
    key = f"kb-digests:{tenant_id}:{window}"
    payload = {"tenant_id": str(tenant_id)}
    if await enqueue_outbox_once(session, job=DIGEST_JOB, payload=payload, dedupe_key=key) is None:
        after = (window + 1) * _TOGETHER_S + _COMMITTED_BY_S
        await enqueue_outbox_once(
            session,
            job=DIGEST_JOB,
            payload={**payload, "not_before": after},
            dedupe_key=f"{key}:after",
        )


@dataclass(frozen=True, slots=True)
class Said:
    """What a writer is given of one source: its digest, and whether its own words too."""

    digest: Digest
    words_too: bool


async def digests_of(session: AsyncSession, source_ids: list[UUID]) -> dict[UUID, Said]:
    """The digest of each of these sources that has one; a site's page answers with the site's. The
    words of one written for investors or staff are given only once its owner said calls may use
    them."""
    if not source_ids:
        return {}
    rows = await session.execute(
        text(
            "SELECT u.source_id, u.calls_use, coalesce(k.digest, u.digest) AS digest "
            "FROM kb_uploads u "
            "LEFT JOIN kb_sites k ON k.id = u.site_id WHERE u.source_id = ANY(CAST(:ids AS uuid[]))"
        ),
        {"ids": [str(i) for i in source_ids]},
    )
    found: dict[UUID, Said] = {}
    for row in rows:
        digest = stored_digest(row.digest)
        if digest is not None:
            words_too = not digest.ask_first or row.calls_use == "yes"
            found[UUID(str(row.source_id))] = Said(digest, words_too)
    return found


#: The uploads the owner's answer is about: every version, not replaced yet, of each item one of
#: `:ids` is a version of. Held first and in one order, then the knowledge lock, as a removal does.
_ANSWERED_SQL: Final = """
SELECT u.id, u.source_id, s.name, s.version,
       u.calls_use = 'no' AND s.approved_at IS NOT NULL AND (
           u.ingest_status = 'processed'
           OR EXISTS (SELECT 1 FROM kb_documents d WHERE d.source_id = s.id)) AS can_go_back
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE s.tenant_id = :tid AND s.status NOT IN ('archived', 'rejected')
  AND s.name IN (SELECT n.name FROM kb_uploads w JOIN kb_sources n ON n.id = w.source_id
                 WHERE w.id = ANY(:ids))
ORDER BY u.id FOR UPDATE OF u
"""


async def use_on_calls(
    session: AsyncSession, *, tenant_id: UUID, upload_ids: Sequence[UUID], use: bool
) -> None:
    """The owner's answer, for one file or for all the pages of a website at once. "No" takes it
    off every agent and keeps it on the page; "yes" puts it back, or leaves it where it is: the
    two steps a typed note is taken down and put back by.

    It is about the item, so a new version still on its way to the agents, or waiting for
    approval, is held to it too: the publish asks for it (`publish_unless_superseded`)."""
    from apps.api.kb.service import lock_tenant_knowledge, publish_sources, withdraw_sources

    rows = (
        await session.execute(text(_ANSWERED_SQL), {"tid": tenant_id, "ids": list(upload_ids)})
    ).all()
    if not rows:
        raise ProblemError.not_found("Knowledge upload")
    await session.execute(
        text("UPDATE kb_uploads SET calls_use = :use, updated_at = now() WHERE id = ANY(:ids)"),
        {"ids": [row.id for row in rows], "use": "yes" if use else "no"},
    )
    # What is live is read under the lock a publish takes, or one not committed yet is missed.
    await lock_tenant_knowledge(session, tenant_id=tenant_id)
    live = set(
        (
            await session.execute(
                text("SELECT id FROM kb_sources WHERE id = ANY(:sids) AND is_active"),
                {"sids": [row.source_id for row in rows]},
            )
        ).scalars()
    )
    if not use:
        if live:
            await withdraw_sources(
                session, tenant_id=tenant_id, source_ids=sorted(live, key=str), keep=True
            )
        return
    in_use = {row.name for row in rows if row.source_id in live}
    back: dict[str, UUID] = {}
    for row in sorted(rows, key=lambda r: int(r.version)):
        if row.can_go_back and row.name not in in_use:
            back[str(row.name)] = UUID(str(row.source_id))
    if back:
        await publish_sources(session, tenant_id=tenant_id, source_ids=list(back.values()))


async def store_digest(
    session: AsyncSession, *, upload_id: UUID | None, site_id: UUID | None, digest: Digest, of: str
) -> None:
    """`of`: what of the words it was written from, so an unchanged source is not paid for twice."""
    table, row_id = ("kb_uploads", upload_id) if upload_id else ("kb_sites", site_id)
    await session.execute(
        text(
            f"UPDATE {table} SET digest = CAST(:d AS jsonb), digest_state = :ready, "
            "updated_at = now() WHERE id = :id"
        ),
        {"d": json.dumps({**digest.stored(), "of": of}), "ready": DIGEST_READY, "id": row_id},
    )
    if upload_id is not None and digest.ask_first:
        await session.execute(
            text("UPDATE kb_uploads SET calls_use = 'asked' WHERE id = :id AND calls_use IS NULL"),
            {"id": upload_id},
        )


__all__ = [
    "ABOUT_CHARS",
    "DIGEST_JOB",
    "OWED_SITES_SQL",
    "OWED_SQL",
    "POINTS_MAX",
    "POINT_CHARS",
    "TOPICS",
    "WRITTEN_FOR",
    "CallsUse",
    "Digest",
    "Point",
    "Said",
    "Topic",
    "WrittenFor",
    "digests_of",
    "queue_digests",
    "shown_digest",
    "store_digest",
    "stored_digest",
    "use_on_calls",
]
