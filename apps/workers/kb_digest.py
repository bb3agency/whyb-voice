"""Write what a client's sources say, in short (D-1349, `apps/api/kb/digest`).

One job for the client: every live file, page and site whose digest was not written from the words
it holds now. The words are redacted before a model sees them (D-127 G-1) and fenced as data, a long
source is read in parts and merged by code (a model asked for many facts across a long text at once
finds fewer: aistudio.google.com/docs/long-context, read 30 Dec 2026), and every point must rest on
a passage of the source, checked by code (`sourced_in`). A point that does not is sent back once,
named, and then dropped.

Paid from the client's monthly AI allowance (founder, 30 Dec 2026). With none left the row says so
and the full text stands alone; nothing on a call waits for a digest.
"""

from __future__ import annotations

import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, replace
from functools import partial
from typing import Any, Final
from uuid import UUID

from sqlalchemy import TextClause, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.assist_leg import account_assist_leg
from apps.api.agents.draft_checks import clip_words
from apps.api.billing.ai_quota import new_assist_ref, read_ai_quota
from apps.api.billing.models import ASSIST_FEATURE_KNOWLEDGE_DIGEST
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.crm import assist as crm_assist
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.kb.digest import (
    ABOUT_CHARS,
    DIGEST_JOB,
    OWED_SITES_SQL,
    OWED_SQL,
    POINT_CHARS,
    POINTS_MAX,
    TOPICS,
    WRITTEN_FOR,
    Digest,
    Point,
    queue_digests,
    store_digest,
)
from apps.api.kb.models import DIGEST_FAILED, DIGEST_NO_ALLOWANCE, DIGEST_WRITING
from apps.api.tenancy.members import account_is_open
from apps.workers.campaign_script_ask import sourced_in
from apps.workers.first_run import cleaned_documents, fenced_documents
from apps.workers.fleet_walk import WalkCursor, rotating_page
from apps.workers.redaction import MASK
from apps.workers.script_assist import JsonAnswer, UnusableAnswerError, ask_json

log = get_logger(__name__)

#: The sources one job writes; the rest follow in the job it queues after itself.
SOURCES_AT_ONCE: Final = 8
#: The characters of one source read in one request, and how many requests one source may take.
#: Past both, what is left out is the end of a very long document.
PART_CHARS: Final = 40_000
PARTS_MAX: Final = 4
ASK_TIMEOUT_S: Final = 40.0
ASK_MAX_TOKENS: Final = 2_600

INSTRUCTION: Final = (
    "You are given one source a business added to what its phone agents know: a file, a web page "
    "or the pages of its website. Say what it says, in short, for the owner to check at a glance "
    "and for the agents' training. Use only the source, never your own knowledge. "
    "about: what it is and what it is about, one or two plain sentences. "
    "written_for: callers, when customers or the public may read it (a price list, a menu, a "
    "website); investors, when it asks for funding or shows returns, forecasts or profit; staff, "
    "when it tells the business's own people how to work; unclear otherwise. "
    "private: true when the source calls itself confidential or internal, or holds figures a "
    "business does not tell its customers, such as profit, salaries or funding. "
    f"points: at most {POINTS_MAX} facts, most useful to a caller first, each one short plain "
    "sentence that stands alone and names what it is about, with quote: the words of the source it "
    "rests on, copied character for character, from one place. Keep every figure, name, unit and "
    "condition exactly as the source has it; a price says what it is the price of. From a source "
    "written for investors or staff, take only what a customer may be told, never its funding, "
    "profit, forecast or market size. Leave out menus, headings, slogans, page numbers and "
    "references. "
    "Never two points that say the same. topic: "
    + "; ".join(f"{key}: {meaning}" for key, meaning in TOPICS.items())
    + ". Write in plain English whatever language the source is in, keeping names as they are. "
    "No markdown, no emoji."
)
FORMAT: Final[dict[str, object]] = {
    "type": "json_schema",
    "json_schema": {
        "name": "knowledge_digest",
        "strict": True,
        "schema": {
            "type": "object",
            "properties": {
                "about": {"type": "string"},
                "written_for": {"type": "string", "enum": list(WRITTEN_FOR)},
                "private": {"type": "boolean"},
                "points": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "quote": {"type": "string"},
                            "topic": {"type": "string", "enum": list(TOPICS)},
                            "text": {"type": "string"},
                        },
                        "required": ["quote", "topic", "text"],
                        "additionalProperties": False,
                    },
                },
            },
            "required": ["about", "written_for", "private", "points"],
            "additionalProperties": False,
        },
    },
}

_REFUSED_SAID: Final = 8


def _figures(words: str) -> set[str]:
    return set(re.findall(r"\d+", words))


def digest_from(raw: Mapping[str, Any], source: str, *, last: bool) -> Digest | None:
    """The answer with only the points the source holds: each quote a passage of it, and every
    figure said standing in that quote, so a true passage never backs a changed price. Points that
    fail are sent back once (`last` false)."""
    about = clip_words(raw.get("about"), ABOUT_CHARS) if isinstance(raw.get("about"), str) else ""
    points: list[Point] = []
    wrong: list[str] = []
    for row in raw.get("points") or ():
        if not isinstance(row, Mapping) or len(points) >= POINTS_MAX:
            continue
        said, quote, topic = (str(row.get(k) or "").strip() for k in ("text", "quote", "topic"))
        said = clip_words(said, POINT_CHARS)
        if not said or topic not in TOPICS or MASK in said or "[phone " in said:
            continue
        if not sourced_in(quote, source):
            wrong.append(f'the quote for "{said}" is not in the source: copy its real words')
        elif not _figures(said) <= _figures(quote):
            wrong.append(f'"{said}" has a figure its quote does not: quote the words that hold it')
        elif all(said.casefold() != p.text.casefold() for p in points):
            points.append(Point(topic, said))
    if wrong and not last:
        raise UnusableAnswerError("; ".join(wrong[:_REFUSED_SAID]))
    if not about:
        return None
    whom = raw.get("written_for")
    return Digest(
        about, whom if whom in WRITTEN_FOR else "unclear", bool(raw.get("private")), tuple(points)
    )


def merged(parts: Sequence[Digest]) -> Digest:
    """A long source's parts as one: private when any part is, and each part's points in turn, so
    the end of a document is not crowded out by its beginning."""
    first = parts[0]
    points: list[Point] = []
    for at in range(max(len(p.points) for p in parts)):
        for part in parts:
            if at < len(part.points) and part.points[at] not in points:
                points.append(part.points[at])
    order = list(TOPICS)
    kept = sorted(points[:POINTS_MAX], key=lambda p: order.index(p.topic))
    whom = next((p.written_for for p in parts if p.written_for in ("investors", "staff")), None)
    return Digest(
        first.about, whom or first.written_for, any(p.private for p in parts), tuple(kept)
    )


def in_parts(words: str) -> list[str]:
    """`words` in pieces of about `PART_CHARS`, each ending with a paragraph."""
    out: list[str] = []
    held = ""
    for block in words.split("\n\n"):
        if held and len(held) + len(block) > PART_CHARS:
            out.append(held)
            held = ""
        held = f"{held}\n\n{block}" if held else block[:PART_CHARS]
    return [*out, held][:PARTS_MAX] if held else out[:PARTS_MAX]


@dataclass(frozen=True, slots=True)
class _Source:
    upload_id: UUID | None
    site_id: UUID | None
    name: str
    words: str
    #: A web page added by itself.
    public: bool
    #: md5 of the words as stored, as `digest.OWED_SQL` computes it.
    of: str


_UPLOAD_SQL: Final = text(
    "SELECT s.name, u.source_kind = 'url' AS public, "
    "string_agg(d.content, E'\\n\\n' ORDER BY d.idx) AS words, "
    "md5(string_agg(d.content, '' ORDER BY d.idx)) AS of "
    "FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id "
    "JOIN kb_documents d ON d.source_id = s.id WHERE u.id = :id AND s.is_active "
    "GROUP BY s.name, u.source_kind"
)
_SITE_SQL: Final = text(
    "SELECT k.host AS name, true AS public, "
    "string_agg(d.content, E'\\n\\n' ORDER BY u.id, d.idx) AS words, "
    "md5(string_agg(d.content, '' ORDER BY u.id, d.idx)) AS of FROM kb_sites k "
    "JOIN kb_uploads u ON u.site_id = k.id JOIN kb_sources s ON s.id = u.source_id "
    "JOIN kb_documents d ON d.source_id = s.id WHERE k.id = :id AND s.is_active GROUP BY k.host"
)


async def _claim(tenant_id: UUID) -> tuple[list[_Source], bool]:
    """The sources owed one, marked as being written, and whether more wait. One job at a time
    chooses: two would each find the same source owed, and the client pay for it twice."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"kb:digests:{tenant_id}"},
        )
        owed = (await session.execute(text(OWED_SQL), {"n": SOURCES_AT_ONCE + 1})).all()
        found: list[_Source] = []
        for upload_id, site_id in owed[:SOURCES_AT_ONCE]:
            row = await _as_it_stands(session, upload_id, site_id)
            if row is not None and row.words:
                found.append(
                    _Source(
                        upload_id, site_id, str(row.name), str(row.words), bool(row.public), row.of
                    )
                )
        for source in found:
            await _mark(session, source, DIGEST_WRITING)
    return found, len(owed) > SOURCES_AT_ONCE


async def _as_it_stands(session: AsyncSession, upload_id: UUID | None, site_id: UUID | None) -> Any:
    statement = _UPLOAD_SQL if upload_id else _SITE_SQL
    return (await session.execute(statement, {"id": upload_id or site_id})).first()


async def _mark(session: Any, source: _Source, state: str) -> None:
    table = "kb_uploads" if source.upload_id else "kb_sites"
    await session.execute(
        text(f"UPDATE {table} SET digest_state = :state, updated_at = now() WHERE id = :id"),
        {"state": state, "id": source.upload_id or source.site_id},
    )


async def _write_one(tenant_id: UUID, source: _Source) -> str:
    async with tenant_session(tenant_id) as session:
        quota = await read_ai_quota(session, tenant_id=tenant_id)
        leg = await account_assist_leg(session)
        if quota.at_ceiling or quota.platform_paused:
            await _mark(session, source, DIGEST_NO_ALLOWANCE)
            return DIGEST_NO_ALLOWANCE
    # Redacted whole and then cut: a cut through a phone number leaves digits nothing recognises.
    cleaned = cleaned_documents([(source.name, source.words)], budget=PART_CHARS * PARTS_MAX)
    found: list[Digest] = []
    spent: list[JsonAnswer[Any]] = []
    refused: ProblemError | None = None
    for name, words in cleaned:
        for part in in_parts(words):
            try:
                answer: JsonAnswer[Digest] = await ask_json(
                    fenced_documents([(name, part)]),
                    INSTRUCTION,
                    parse=partial(digest_from, source=part, last=False),
                    salvage=partial(digest_from, source=part, last=True),
                    azure_format=FORMAT,
                    tenant_leg=leg,
                    max_tokens=ASK_MAX_TOKENS,
                    timeout_s=ASK_TIMEOUT_S,
                    task="knowledge_digest",
                )
            except ProblemError as failure:
                refused = failure
                break
            spent.append(answer)
            found.append(answer.value)
    async with tenant_session(tenant_id) as session:
        for answer in spent:
            await crm_assist.meter_earlier(
                session,
                tenant_id=tenant_id,
                earlier=answer.earlier,
                feature=ASSIST_FEATURE_KNOWLEDGE_DIGEST,
            )
            await crm_assist.meter_assist(
                session,
                tenant_id=tenant_id,
                ref=new_assist_ref(),
                result=answer,
                model=answer.model,
                feature=ASSIST_FEATURE_KNOWLEDGE_DIGEST,
            )
        if refused is not None:
            await crm_assist.meter_refusal(
                session,
                tenant_id=tenant_id,
                refusal=refused,
                feature=ASSIST_FEATURE_KNOWLEDGE_DIGEST,
            )
        if not found:
            await _mark(session, source, DIGEST_FAILED)
            return DIGEST_FAILED
        await store_digest(
            session,
            upload_id=source.upload_id,
            site_id=source.site_id,
            # A website is there for anybody to read, whoever its pages speak to.
            digest=replace(merged(found), written_for="callers", private=False)
            if source.site_id or source.public
            else merged(found),
            of=source.of,
        )
        now = await _as_it_stands(session, source.upload_id, source.site_id)
        if now is not None and now.of != source.of:
            # Changed while it was being written, when a job sent for the change found nothing owed.
            await queue_digests(session, tenant_id=tenant_id)
    return "ready"


async def write_kb_digests(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    del ctx
    if (wait := float(payload.get("not_before") or 0) - time.time()) > 0:
        # The changes of a burst after its first (`digest.queue_digests`).
        await enqueue(
            "write_kb_digests",
            payload,
            job_id=job_id_for(
                "write_kb_digests", str(payload["tenant_id"]), str(payload["not_before"])
            ),
            _defer_by=wait,
        )
        return "waits"
    from apps.api.agents.company_training import schedule_write
    from apps.api.first_run.later_knowledge import rewrite_first_work

    tenant_id = UUID(str(payload["tenant_id"]))
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            # Its content waits out the grace period and is sent nowhere (`copilot/consent`).
            return "account_closed"
    sources, more = await _claim(tenant_id)
    outcomes = [await _write_one(tenant_id, source) for source in sources]
    if "ready" in outcomes or more:
        async with tenant_session(tenant_id) as session:
            if "ready" in outcomes:
                # The first run before the training, as its own saves take the two: an owner adds a
                # file and presses Continue while it is being summed up.
                await rewrite_first_work(session, tenant_id=tenant_id)
                # The training is written from digests before words, so it is owed one now.
                await schedule_write(session, tenant_id, reason="knowledge_changed")
            if more:
                await queue_digests(session, tenant_id=tenant_id)
    log.info("kb_digests_written", extra={"tenant_id": str(tenant_id), "sources": len(outcomes)})
    return ", ".join(outcomes) or "nothing_owed"


#: The minute past the hour the catch-up looks.
SWEEP_MINUTE: Final = 24
#: The clients one look asks about, of each kind; the next look goes on from the last of them.
CLIENTS_A_LOOK: Final = 50
#: Clients with an upload whose digest no change of knowledge will ask for: a month's allowance ran
#: out on it, its writing was cut off or failed, or its job was lost. A file from before D-1349 is
#: not among them: its client asked for nothing, and is not charged for it until their knowledge
#: next changes.
_LEFT_SQL: Final = text(
    "SELECT DISTINCT tenant_id FROM kb_uploads WHERE "
    "(CAST(:after AS uuid) IS NULL OR tenant_id > CAST(:after AS uuid)) AND ("
    "(digest_state IN ('no_allowance', 'writing') AND updated_at < now() - interval '1 day') "
    "OR (digest_state = 'failed' AND updated_at < now() - interval '1 day' "
    "AND created_at > now() - interval '3 days') "
    "OR (digest_state IS NULL AND site_id IS NULL AND created_at > now() - interval '3 days' "
    "AND updated_at < now() - interval '1 hour')) ORDER BY tenant_id LIMIT :n"
)
#: Clients with a website. Whether its digest is owed only the client's own session can say.
_WITH_A_SITE_SQL: Final = text(
    "SELECT DISTINCT tenant_id FROM kb_uploads WHERE site_id IS NOT NULL "
    "AND (CAST(:after AS uuid) IS NULL OR tenant_id > CAST(:after AS uuid)) "
    "ORDER BY tenant_id LIMIT :n"
)


async def _look(walk: str, statement: TextClause) -> list[UUID]:
    async def fetch(after: str | None, limit: int) -> list[UUID]:
        async with untenanted_session() as session:
            rows = await session.execute(statement, {"after": after, "n": limit})
            return [UUID(str(row)) for row in rows.scalars()]

    return await rotating_page(walk, fetch, limit=CLIENTS_A_LOOK)


async def sweep_kb_digests(ctx: dict[str, Any]) -> str:
    """Queue the digests left behind: of uploads (`_LEFT_SQL`), and of websites."""
    del ctx
    queued = 0
    for walk, statement, of_sites in (
        ("kb_digests_left", _LEFT_SQL, False),
        ("kb_digests_sites", _WITH_A_SITE_SQL, True),
    ):
        for tenant_id in await _look(walk, statement):
            async with tenant_session(tenant_id) as session:
                if await account_is_open(session, tenant_id) and (
                    not of_sites
                    or (await session.execute(text(OWED_SITES_SQL))).first() is not None
                ):
                    await queue_digests(session, tenant_id=tenant_id)
                    queued += 1
            await WalkCursor(walk).reached(tenant_id)
    return f"queued={queued}"


#: The outbox name, `digest.DIGEST_JOB` on the enqueue side.
JOB_NAME: Final = DIGEST_JOB

__all__ = [
    "INSTRUCTION",
    "JOB_NAME",
    "SWEEP_MINUTE",
    "digest_from",
    "in_parts",
    "merged",
    "sweep_kb_digests",
    "write_kb_digests",
]
