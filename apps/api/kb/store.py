"""Everything a client gave us to know, as ONE store Pip and the reader can find, open and
search (D-893 L8).

What it is made of is not new: facts and pinned facts (`kb_facts`), typed notes
(`kb_sources` kind `text`), files, photos and links (`kb_uploads`, with the words read into
`kb_documents`), whole websites (`kb_sites`, whose pages are links) and the business profile
(`organizations.intake`). This module reads them
through their own owners' readers where one exists (`teach.facts`, `kb.uploads`,
`tenancy.business_profile`) and gives each a readable reference — `file:<id>`, `note:<id>`,
`fact:<id>` — so a model can name one item without holding a list of ids.

`agents_use` is the honest half: whether this item's words reach the agents today. A PDF does
once its words were read, a link once the platform read the page (D-868); anything waiting
for review, still being read or refused does not. A source its owner keeps off calls
(`kb/digest.use_on_calls`) is approved and not live: it is its own state, `kept_off_calls`,
never "removed" or "not used yet".

Reads only, except `rename_source`, which the page's Rename and Pip's `knowledge_rename` both
call. Every query runs in the caller's tenant session (RLS is the tenancy control).
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.owner_text import counted
from apps.api.core.settings import get_settings
from apps.api.kb import uploads
from apps.api.kb.digest import Digest, stored_digest
from apps.api.kb.models import (
    READ_COPY_KINDS,
    READ_FAILED,
    READ_READING,
    SITE_FAILED,
    SITE_READING,
    stands_for_the_name,
)
from apps.api.kb.service import (
    publish_source,
    reject_invisible_characters,
    upload_reaches_agents,
    withdraw_source,
)
from apps.api.retrieval.query_terms import content as content_words
from apps.api.retrieval.query_terms import expanded, words
from apps.api.teach import facts as fact_store
from apps.api.teach.facts import FACTS_SOURCE_NAME

ItemKind = Literal["pinned_fact", "fact", "note", "file", "photo", "link", "site", "profile"]
ItemState = Literal[
    "in_use", "not_used_yet", "being_read", "getting_ready", "in_review", "needs_attention",
    "kept_off_calls", "removed",
]  # fmt: skip

ITEM_KINDS: Final[tuple[str, ...]] = (
    "pinned_fact", "fact", "note", "file", "photo", "link", "site", "profile",
)  # fmt: skip
#: A filter beside the states: what waits for its owner to say whether calls may use it. It is
#: not a state, because such an item is in use until they answer.
ASKED: Final = "asked"
#: What a find can filter on. "removed" (a note that can be put back) is listed but
#: not offered as a filter: this vocabulary is spelled out in `knowledge_sources`' schema,
#: which every Pip request pays for, and a removed note is found by its name.
ITEM_STATES: Final[tuple[str, ...]] = (
    "in_use", "not_used_yet", "being_read", "getting_ready", "in_review", "needs_attention",
    "kept_off_calls", ASKED,
)  # fmt: skip

#: Items one find returns at most; the store itself is bounded by its sources' ceilings
#: (300 facts, 200 notes, `MAX_UPLOADS_PAGE` uploads).
MAX_FIND: Final = 25
#: Chunks shown per reading page of a document with no page numbers (a link, a note).
CHUNKS_PER_PART: Final = 4
#: A website's pages listed per reading page.
SITE_PAGES_PER_PART: Final = 25
#: Profile lines per reading page.
PROFILE_LINES_PER_PART: Final = 40
#: Hits one search returns at most.
MAX_HITS: Final = 8

_UPLOAD_KINDS_SHOWN: Final[dict[str, ItemKind]] = {"url": "link", "image": "photo"}
_STUCK: Final = ("conversion_unavailable", "conversion_failed", "error")
_REF = re.compile(r"^(pinned_fact|fact|note|file|photo|link|site|profile)(?::([0-9a-fA-F-]{36}))?$")


@dataclass(frozen=True, slots=True)
class StoreItem:
    ref: str
    kind: ItemKind
    name: str
    state: ItemState
    agents_use: bool
    changed_at: datetime | None
    #: A short fact about the item a person would want: "12 pages", a reading's problem.
    note: str | None = None
    #: Its owner is asked whether calls may use it, and has not answered.
    asked: bool = False
    #: The website this page belongs to. The website stands for it in a list; the page itself
    #: is found by its name.
    site_id: UUID | None = None


@dataclass(frozen=True, slots=True)
class ItemText:
    ref: str
    kind: ItemKind
    name: str
    state: ItemState
    agents_use: bool
    #: Where it came from: the file's name, the page's address, or "typed".
    origin: str
    version: int | None
    #: 1-based reading page and how many there are.
    page: int
    pages: int
    #: The page's sections, each `(label, text)`: "Page 7", "Part 2", or "".
    sections: list[tuple[str, str]]
    note: str | None = None
    #: What a file, photo, link or website says in short, once written, and how writing it went.
    digest: Digest | None = None
    digest_state: str | None = None
    #: The owner's answer to "Should agents use it on calls?": `asked`, `yes` or `no`.
    calls_use: str | None = None
    #: How many pages a website holds; None for anything else.
    site_pages: int | None = None


@dataclass(frozen=True, slots=True)
class StoreHit:
    ref: str | None
    kind: ItemKind
    name: str
    agents_use: bool
    text: str
    #: Its owner keeps it off calls.
    kept_off: bool = False


@dataclass(frozen=True, slots=True)
class SitePage:
    """One page of a website: an ordinary link with `site_id`."""

    upload_id: UUID
    name: str
    url: str
    state: ItemState
    calls_use: str | None
    is_live: bool
    review_state: str


def item_ref(kind: ItemKind, item_id: UUID | None = None) -> str:
    return kind if item_id is None else f"{kind}:{item_id}"


def is_ref(value: str) -> bool:
    """Is this an item reference (`file:<uuid>`, `profile`) rather than words to look for?"""
    return _REF.match(value.strip()) is not None


def parse_ref(ref: str) -> tuple[ItemKind, UUID | None]:
    """`file:<uuid>` → `("file", UUID)`. A malformed reference is a 404, the answer an id
    nobody minted gets everywhere else."""
    match = _REF.match(ref.strip())
    if match is None or (match.group(1) != "profile" and match.group(2) is None):
        raise ProblemError.not_found("Knowledge item")
    kind: ItemKind = match.group(1)  # type: ignore[assignment]
    return kind, UUID(match.group(2)) if match.group(2) else None


def upload_kind(source_kind: str) -> ItemKind:
    return _UPLOAD_KINDS_SHOWN.get(source_kind, "file")


def kept_off_calls(*, calls_use: object, is_live: object, review_state: object) -> bool:
    """Did its owner take this approved source off calls? Not live like a replaced version or one
    on its way to the agents, and neither of those."""
    return calls_use == "no" and not is_live and review_state == "approved"


def _upload_state(row: dict[str, object], *, reaches: bool) -> ItemState:
    if kept_off_calls(
        calls_use=row.get("calls_use"), is_live=row["is_live"], review_state=row["review_state"]
    ):
        return "kept_off_calls"
    if row["ingest_status"] in _STUCK or row["review_state"] == "rejected":
        return "needs_attention"
    if row.get("read_state") == READ_READING:
        return "being_read"
    if row["is_live"]:
        return "in_use" if reaches else "not_used_yet"
    if row["review_state"] == "pending_approval":
        return "in_review"
    return "getting_ready"


def _upload_note(row: dict[str, object]) -> str | None:
    """What Pip says about an item's state: its pages, and why it is not in use when it is
    not — the reason we could not read it, or the reason its agents could not (a page the
    platform refused, D-868), in the words the client's page shows."""
    parts: list[str] = []
    if row["ingest_status"] in _STUCK and row.get("ingest_detail"):
        parts.append(f"not added: {row['ingest_detail']}")
    if row.get("page_count"):
        parts.append(f"{row['page_count']} pages")
    if row.get("read_state") == READ_FAILED:
        parts.append(f"could not be read: {row.get('read_detail') or 'no words found'}")
    elif row.get("read_detail"):
        parts.append(str(row["read_detail"]))
    return "; ".join(parts) or None


#: The uploads that belong to a website or whose owner was asked about calls.
_CALLS_USE_SQL = (
    "SELECT id, site_id, calls_use FROM kb_uploads "
    "WHERE site_id IS NOT NULL OR calls_use IS NOT NULL"
)


async def _uploads(session: AsyncSession) -> list[StoreItem]:
    items: list[StoreItem] = []
    more = {r.id: r for r in await session.execute(text(_CALLS_USE_SQL))}
    for found in await uploads.list_uploads(session):
        if found["review_state"] == "archived":
            continue
        its = more.get(found["id"])
        row = {**found, "calls_use": its.calls_use if its else None}
        reaches = upload_reaches_agents(
            source_kind=str(row["source_kind"]), read_state=row.get("read_state")
        )
        state = _upload_state(row, reaches=reaches)
        kind = upload_kind(str(row["source_kind"]))
        items.append(
            StoreItem(
                ref=item_ref(kind, row["id"]),
                kind=kind,
                name=str(row["name"]),
                state=state,
                agents_use=state == "in_use",
                changed_at=row["updated_at"],
                note=_upload_note(row),
                asked=row["calls_use"] == ASKED,
                site_id=its.site_id if its else None,
            )
        )
    return items


_KEPT_OFF_SQL = (
    "SELECT u.id, coalesce(k.host, s.name) AS name FROM kb_uploads u "
    "JOIN kb_sources s ON s.id = u.source_id LEFT JOIN kb_sites k ON k.id = u.site_id "
    "WHERE u.calls_use = 'no' AND s.status = 'approved' AND NOT s.is_active "
    "ORDER BY u.updated_at DESC, u.id"
)


async def kept_off_uploads(session: AsyncSession) -> dict[UUID, str]:
    """Every upload its owner keeps off calls (`kept_off_calls`, as a query), with its name; a
    website's page has the website's."""
    return {r.id: str(r.name) for r in await session.execute(text(_KEPT_OFF_SQL))}


# --- whole websites (D-1348) ----------------------------------------------------------

_SITE_PAGES_SQL = """
SELECT u.id, u.site_id, s.name, u.source_url, u.source_kind, u.calls_use, u.ingest_status,
       u.read_state, s.is_active AS is_live, s.status AS review_state
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE u.site_id IS NOT NULL AND s.status <> 'archived'
  AND (CAST(:only AS uuid) IS NULL OR u.site_id = :only)
ORDER BY u.created_at, u.id
"""


async def pages_by_site(
    session: AsyncSession, *, only: UUID | None = None
) -> dict[UUID, list[SitePage]]:
    """The pages held of each website, as first read; `only` narrows to one website."""
    found: dict[UUID, list[SitePage]] = {}
    for r in await session.execute(text(_SITE_PAGES_SQL), {"only": only}):
        reaches = upload_reaches_agents(source_kind=str(r.source_kind), read_state=r.read_state)
        found.setdefault(r.site_id, []).append(
            SitePage(
                upload_id=r.id,
                name=str(r.name),
                url=str(r.source_url or ""),
                state=_upload_state(dict(r._mapping), reaches=reaches),
                calls_use=r.calls_use,
                is_live=bool(r.is_live),
                review_state=str(r.review_state),
            )
        )
    return found


def _site_state(state: str, pages: list[SitePage]) -> ItemState:
    """One state for the whole website. Being read and failing are said before its pages' own
    states, which stand while it is read again."""
    held = {page.state for page in pages}
    if "kept_off_calls" in held and not any(page.is_live for page in pages):
        return "kept_off_calls"
    if state == SITE_READING:
        return "being_read"
    if state == SITE_FAILED:
        return "needs_attention"
    order: tuple[ItemState, ...] = ("in_use", "in_review", "being_read", "getting_ready")
    return next((one for one in order if one in held), "needs_attention")


def _site_calls_use(digest: Digest | None, pages: list[SitePage]) -> str | None:
    """The owner's answer for a website, from its pages': unanswered or kept off for any page is
    what is left to say yes to. With no answer at all, the website's own digest says whether to
    ask: its pages have none."""
    said = {page.calls_use for page in pages}
    answer = next((one for one in (ASKED, "no", "yes") if one in said), None)
    if answer is None and pages and digest is not None and digest.ask_first:
        return ASKED
    return answer


def _site_note(site: dict[str, Any], held: int) -> str:
    parts = [counted(held, "page")]
    if site["state"] == SITE_FAILED:
        parts.append(f"could not be read: {site['detail'] or 'no words found'}")
    elif site["detail"]:
        parts.append(str(site["detail"]))
    if site["can_read_more"]:
        parts.append("more pages can be read")
    return "; ".join(parts)


async def _sites(session: AsyncSession) -> list[StoreItem]:
    # Most accounts gave no website, and the reader loads every page and what it says.
    if (await session.execute(text("SELECT 1 FROM kb_sites LIMIT 1"))).first() is None:
        return []
    from apps.api.kb import sites

    pages = await pages_by_site(session)
    items: list[StoreItem] = []
    for site in await sites.list_sites(session):
        site_id = UUID(str(site["id"]))
        held = pages.get(site_id, [])
        items.append(
            StoreItem(
                ref=item_ref("site", site_id),
                kind="site",
                name=str(site["host"]),
                state=_site_state(str(site["state"]), held),
                agents_use=any(page.state == "in_use" for page in held),
                changed_at=site["read_at"] or site["created_at"],
                note=_site_note(site, len(held)),
                asked=_site_calls_use(stored_digest(site["digest"]), held) == ASKED,
            )
        )
    return items


async def held_site(session: AsyncSession, host: str) -> StoreItem | None:
    """The website already held at this host. One site is held once, however it is typed."""
    bare = host.casefold().removeprefix("www.")
    return next((item for item in await _sites(session) if item.name == bare), None)


async def _site_text(session: AsyncSession, site_id: UUID, page: int) -> ItemText:
    """A website opened: what it says in short, and its pages, each with its own reference."""
    from apps.api.kb import sites

    site = await sites.get_site(session, site_id)
    held = (await pages_by_site(session, only=site_id)).get(site_id, [])
    digest = stored_digest(site["digest"])
    parts = max(1, -(-len(held) // SITE_PAGES_PER_PART))
    page = min(max(1, page), parts)
    listed = [
        f"- {one.name} · {one.url} · {one.state.replace('_', ' ')} "
        f"[{item_ref('link', one.upload_id)}]"
        for one in held[(page - 1) * SITE_PAGES_PER_PART : page * SITE_PAGES_PER_PART]
    ]
    return ItemText(
        ref=item_ref("site", site_id),
        kind="site",
        name=str(site["host"]),
        state=_site_state(str(site["state"]), held),
        agents_use=any(one.state == "in_use" for one in held),
        origin=str(site["home_url"]),
        version=None,
        page=page,
        pages=parts,
        sections=[("Its pages", "\n".join(listed))] if listed else [],
        note=_site_note(site, len(held)),
        digest=digest,
        digest_state=site["digest_state"],
        calls_use=_site_calls_use(digest, held),
        site_pages=len(held),
    )


#: The newest version of each typed note, one row per name, most recently changed first. A
#: typed note is a `text` source with no upload behind it; the taught facts' own source is
#: listed fact by fact. A note whose newest version is archived and not live was removed
#: (`remove_note`); it stays listed so it can be put back.
#: `DISTINCT ON` must order by the name first, so the newest-change order and the cap sit
#: outside it: capping inside would keep the first 200 names alphabetically and drop a
#: note changed today whose name sorts late.
_NOTES_SQL = f"""
SELECT * FROM (
  SELECT DISTINCT ON (s.name) s.id, s.name, s.status, s.is_active, s.updated_at, s.version,
         (SELECT count(*) FROM kb_documents d WHERE d.source_id = s.id) AS chunks,
         EXISTS (SELECT 1 FROM kb_sources a WHERE a.tenant_id = s.tenant_id AND a.name = s.name
                 AND a.approved_at IS NOT NULL) AS restorable
  FROM kb_sources s
  WHERE s.kind = 'text' AND s.name <> :facts
    AND NOT EXISTS (SELECT 1 FROM kb_uploads u WHERE u.source_id = s.id)
    AND (CAST(:only AS uuid) IS NULL
         OR s.name = (SELECT n.name FROM kb_sources n WHERE n.id = :only))
  -- An edit archived before anyone approved it (removed while it waited for review) is
  -- dead history: after the note is put back it must not stand for the note over the
  -- version that is live again. It still stands when it is all the note has.
  ORDER BY s.name, {stands_for_the_name("s")}
) newest
-- Removed notes last, or enough of them would push notes in use off the page.
ORDER BY (newest.status = 'archived' AND NOT newest.is_active), newest.updated_at DESC,
         newest.id DESC
LIMIT 200
"""

NoteState = Literal["in_use", "in_review", "needs_attention", "getting_ready", "removed"]


@dataclass(frozen=True, slots=True)
class Note:
    """One typed note as the page lists it: its newest version."""

    id: UUID
    name: str
    state: NoteState
    version: int
    chunks: int
    changed_at: datetime
    #: A removed note with an approved version can be put back (`restore_note`).
    restorable: bool


def _note_state(status: str, is_active: bool) -> NoteState:
    if is_active:
        return "in_use"
    if status == "archived":
        return "removed"
    if status == "rejected":
        return "needs_attention"
    if status == "pending_approval":
        return "in_review"
    return "getting_ready"


async def list_notes(session: AsyncSession, *, only: UUID | None = None) -> list[Note]:
    """Every typed note, newest change first, the removed ones after them; `only` narrows to the
    note any version id belongs to. The taught facts' own source is not a note."""
    rows = (
        await session.execute(text(_NOTES_SQL), {"facts": FACTS_SOURCE_NAME, "only": only})
    ).all()
    notes = [
        Note(
            id=UUID(str(r.id)),
            name=str(r.name),
            state=_note_state(str(r.status), bool(r.is_active)),
            version=int(r.version),
            chunks=int(r.chunks),
            changed_at=r.updated_at,
            restorable=bool(r.restorable),
        )
        for r in rows
    ]
    return notes


async def read_note(session: AsyncSession, source_id: UUID) -> Note:
    found = await list_notes(session, only=source_id)
    if not found:
        raise ProblemError.not_found("Knowledge note")
    return found[0]


async def _notes(session: AsyncSession) -> list[StoreItem]:
    items: list[StoreItem] = []
    for note in await list_notes(session):
        # A removed note is listed, so "put back the note I removed" has a [ref] to name.
        removed = note.state == "removed"
        items.append(
            StoreItem(
                ref=item_ref("note", note.id),
                kind="note",
                name=note.name,
                state=note.state,
                agents_use=note.state == "in_use",
                changed_at=note.changed_at,
                note=None if not removed else _removed_note_words(restorable=note.restorable),
            )
        )
    return items


def _removed_note_words(*, restorable: bool) -> str:
    return "can be put back" if restorable else "cannot be put back; write it again"


def _fact_name(value: str) -> str:
    return value if len(value) <= 80 else f"{value[:77]}…"


async def _facts(session: AsyncSession) -> list[StoreItem]:
    facts_state = await fact_store.facts_state(session)
    items: list[StoreItem] = []
    for fact in await fact_store.list_facts(session):
        if fact.pinned:
            state: ItemState = "in_use"
        else:
            state = {
                "live": "in_use",
                "in_review": "in_review",
                "publishing": "getting_ready",
            }.get(facts_state, "getting_ready")  # type: ignore[assignment]
        kind: ItemKind = "pinned_fact" if fact.pinned else "fact"
        label = f"{fact.question} — {fact.text}" if fact.question else fact.text
        items.append(
            StoreItem(
                ref=item_ref(kind, fact.id),
                kind=kind,
                name=_fact_name(label),
                state=state,
                agents_use=state == "in_use",
                changed_at=fact.created_at,
            )
        )
    return items


async def _profile_lines(session: AsyncSession, tenant_id: UUID) -> list[str]:
    from apps.api.tenancy.business_profile import profile_fact_lines

    return await profile_fact_lines(session, tenant_id=tenant_id)


async def all_items(session: AsyncSession, *, tenant_id: UUID) -> list[StoreItem]:
    """Every item, newest change first."""
    items = [
        *await _facts(session),
        *await _notes(session),
        *await _uploads(session),
        *await _sites(session),
    ]
    if await _profile_lines(session, tenant_id):
        items.append(
            StoreItem(
                ref="profile",
                kind="profile",
                name="Business details",
                state="in_use",
                agents_use=True,
                changed_at=None,
                note="hours, branches, services, staff and answers from setup",
            )
        )
    items.sort(key=lambda i: i.changed_at.timestamp() if i.changed_at else 0.0, reverse=True)
    return items


async def find_items(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    kinds: list[str] | None = None,
    states: list[str] | None = None,
    contains: str | None = None,
    offset: int = 0,
    limit: int = 10,
) -> tuple[list[StoreItem], int]:
    """A page of items matching every filter, and how many match in all. `contains` is
    matched against the item's name (a fact's words are its name); search the words of a
    document with `search_store`. A website stands for its pages unless a name is looked for."""
    needle = (contains or "").strip().casefold()
    found = [
        item
        for item in await all_items(session, tenant_id=tenant_id)
        if (not kinds or item.kind in kinds)
        and (not states or item.state in states or (item.asked and ASKED in states))
        and (needle or item.site_id is None)
        and (not needle or needle in item.name.casefold())
    ]
    start = max(0, offset)
    return found[start : start + max(1, min(limit, MAX_FIND))], len(found)


# --- open one item -------------------------------------------------------------------


_UPLOAD_SQL = """
SELECT u.id, u.source_id, s.name, u.source_kind, u.ingest_status, s.status, s.is_active,
       s.version, u.original_filename, u.source_url, u.read_state, u.read_detail,
       u.page_count, u.updated_at, u.calls_use, u.digest, u.digest_state, u.site_id, k.host
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id LEFT JOIN kb_sites k ON k.id = u.site_id
WHERE u.id = :uid
"""


async def _chunks(session: AsyncSession, source_id: UUID) -> list[tuple[int | None, str]]:
    rows = (
        await session.execute(
            text(
                "SELECT (meta->>'page')::int, content FROM kb_documents "
                "WHERE source_id = :sid ORDER BY idx"
            ),
            {"sid": source_id},
        )
    ).all()
    return [(None if r[0] is None else int(r[0]), str(r[1])) for r in rows]


def _paged(
    chunks: list[tuple[int | None, str]], page: int
) -> tuple[int, int, list[tuple[str, str]]]:
    """Reading pages over a source's chunks: one per PDF page where the chunks carry one,
    else `CHUNKS_PER_PART` chunks a part. Returns (page, pages, sections)."""
    numbered = sorted({p for p, _ in chunks if p is not None})
    if numbered:
        pages = len(numbered)
        page = min(max(1, page), pages)
        wanted = numbered[page - 1]
        body = "\n\n".join(t for p, t in chunks if p == wanted)
        return page, pages, [(f"Page {wanted}", body)]
    pages = max(1, -(-len(chunks) // CHUNKS_PER_PART))
    page = min(max(1, page), pages)
    part = chunks[(page - 1) * CHUNKS_PER_PART : page * CHUNKS_PER_PART]
    label = f"Part {page}" if pages > 1 else ""
    return page, pages, [(label, "\n\n".join(t for _, t in part))] if part else []


async def read_upload_text(session: AsyncSession, upload_id: UUID, *, page: int = 1) -> ItemText:
    """One file, photo or link: the words we hold for it, one reading page at a time."""
    row = (await session.execute(text(_UPLOAD_SQL), {"uid": upload_id})).first()
    if row is None:
        raise ProblemError.not_found("Knowledge upload")
    shaped = {
        "ingest_status": row[4],
        "review_state": row[5],
        "is_live": row[6],
        "read_state": row[10],
        "read_detail": row[11],
        "page_count": row[12],
        "calls_use": row.calls_use,
    }
    reaches = upload_reaches_agents(source_kind=str(row[3]), read_state=row[10])
    state = _upload_state(shaped, reaches=reaches)
    shown_page, pages, sections = _paged(await _chunks(session, UUID(str(row[1]))), page)
    kind = upload_kind(str(row[3]))
    said = [_upload_note(shaped)]
    if row.site_id is not None:
        said.append(f"a page of {row.host} [{item_ref('site', row.site_id)}]")
    return ItemText(
        ref=item_ref(kind, UUID(str(row[0]))),
        kind=kind,
        name=str(row[2]),
        state=state,
        agents_use=state == "in_use",
        origin=str(row[9] if kind == "link" else (row[8] or "file")),
        version=int(row[7]),
        page=shown_page,
        pages=pages,
        sections=sections,
        note="; ".join(filter(None, said)) or None,
        digest=stored_digest(row.digest),
        digest_state=row.digest_state,
        calls_use=row.calls_use,
    )


async def _note_text(session: AsyncSession, source_id: UUID, page: int) -> ItemText:
    row = (
        await session.execute(
            text(
                "SELECT id, name, status, is_active, version FROM kb_sources "
                "WHERE id = :sid AND kind = 'text' "
                "AND NOT EXISTS (SELECT 1 FROM kb_uploads u WHERE u.source_id = kb_sources.id)"
            ),
            {"sid": source_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Knowledge note")
    state: ItemState = _note_state(str(row[2]), bool(row[3]))
    shown_page, pages, sections = _paged(await _chunks(session, source_id), page)
    return ItemText(
        ref=item_ref("note", source_id),
        kind="note",
        name=str(row[1]),
        state=state,
        agents_use=state == "in_use",
        origin="typed",
        version=int(row[4]),
        page=shown_page,
        pages=pages,
        sections=sections,
    )


async def read_item(session: AsyncSession, *, tenant_id: UUID, ref: str, page: int = 1) -> ItemText:
    """Open one item by its reference. A 404 for anything this tenant does not hold."""
    kind, item_id = parse_ref(ref)
    if kind in ("file", "photo", "link"):
        assert item_id is not None
        return await read_upload_text(session, item_id, page=page)
    if kind == "site":
        assert item_id is not None
        return await _site_text(session, item_id, page)
    if kind == "note":
        assert item_id is not None
        return await _note_text(session, item_id, page)
    if kind == "profile":
        lines = await _profile_lines(session, tenant_id)
        if not lines:
            raise ProblemError.not_found("Business details")
        pages = max(1, -(-len(lines) // PROFILE_LINES_PER_PART))
        page = min(max(1, page), pages)
        part = lines[(page - 1) * PROFILE_LINES_PER_PART : page * PROFILE_LINES_PER_PART]
        return ItemText(
            ref="profile",
            kind="profile",
            name="Business details",
            state="in_use",
            agents_use=True,
            origin="setup",
            version=None,
            page=page,
            pages=pages,
            sections=[("", "\n".join(part))],
        )
    assert item_id is not None
    for item in await _facts(session):
        if item.ref == item_ref(kind, item_id):
            body = await _fact_text(session, item_id)
            return ItemText(
                ref=item.ref,
                kind=item.kind,
                name=item.name,
                state=item.state,
                agents_use=item.agents_use,
                origin="typed",
                version=None,
                page=1,
                pages=1,
                sections=[("", body)],
                note=item.note,
            )
    raise ProblemError.not_found("Knowledge item")


async def _fact_text(session: AsyncSession, item_id: UUID) -> str:
    row = (
        await session.execute(
            text("SELECT text, question FROM kb_facts WHERE id = :id AND removed_at IS NULL"),
            {"id": item_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Knowledge item")
    return f"{row[1]}\n{row[0]}" if row[1] else str(row[0])


# --- search inside the stored words ------------------------------------------------


#: Not-yet-live versions (and, when no search store serves this deployment, every current
#: version) matched by Postgres full-text search on the words themselves. A query, not an
#: index: the retrieval projection (`kb_chunks`) holds only what is published, by design.
#: ANY of the question's words matches (`&` turned into `|`) and the rank orders by how many:
#: an owner asks "thali price" of a menu that says "thali costs", and AND would find nothing.
#: The chunk's English gloss is searched with its words, as the published projection's key
#: is (`kb.service._TSV_SQL`), so a romanised question finds a native-script passage here too.
_DOC_TSV = "to_tsvector('english', d.content || ' ' || coalesce(d.gloss, ''))"
#: `qx` widens the question by the English its Indian-language words stand for, ranked after
#: the question's own words, as `retrieval/pgvector._SEARCH_SQL` does.
_TEXT_SEARCH_SQL = f"""
SELECT d.source_id, s.name, d.content, coalesce(ts_rank_cd({_DOC_TSV}, q), 0) AS rank
FROM kb_documents d JOIN kb_sources s ON s.id = d.source_id,
     CAST(NULLIF(replace(CAST(plainto_tsquery('english', :q) AS text), '&', '|'), '')
          AS tsquery) q,
     CAST(NULLIF(replace(CAST(plainto_tsquery('english', :qx) AS text), '&', '|'), '')
          AS tsquery) qx
WHERE s.status NOT IN ('archived', 'rejected') AND s.name <> :facts
  AND (CAST(:all_current AS boolean) OR NOT s.is_active)
  AND {_DOC_TSV} @@ qx
ORDER BY rank DESC, ts_rank_cd({_DOC_TSV}, qx) DESC, d.id
LIMIT :k
"""

_SOURCE_ITEM_SQL = """
SELECT s.id, s.is_active, u.id, u.source_kind, u.read_state, u.calls_use, s.status
FROM kb_sources s LEFT JOIN kb_uploads u ON u.source_id = s.id
WHERE s.id = ANY(:ids)
"""


async def _source_items(
    session: AsyncSession, source_ids: list[UUID]
) -> dict[UUID, tuple[str | None, ItemKind, bool, bool]]:
    """source id → (item ref, kind, agents use it, kept off calls) for the sources a search
    hit."""
    rows = (await session.execute(text(_SOURCE_ITEM_SQL), {"ids": source_ids})).all()
    found: dict[UUID, tuple[str | None, ItemKind, bool, bool]] = {}
    for source_id, is_active, upload_id, source_kind, read_state, calls_use, status in rows:
        if upload_id is None:
            found[UUID(str(source_id))] = (
                item_ref("note", UUID(str(source_id))),
                "note",
                bool(is_active),
                False,
            )
            continue
        kind = upload_kind(str(source_kind))
        reaches = upload_reaches_agents(source_kind=str(source_kind), read_state=read_state)
        found[UUID(str(source_id))] = (
            item_ref(kind, UUID(str(upload_id))),
            kind,
            bool(is_active) and reaches,
            kept_off_calls(calls_use=calls_use, is_live=is_active, review_state=status),
        )
    return found


def _words(value: str) -> set[str]:
    return {w for w in words(value) if len(w) > 2}


async def search_store(
    session: AsyncSession, *, tenant_id: UUID, question: str, limit: int = MAX_HITS
) -> list[StoreHit]:
    """Search the words of everything the client gave us, each hit naming its item and
    whether the agents use it.

    Published documents and notes through the retrieval port at t3 (`retrieval.service.
    look_up`, pgvector over `kb_chunks` — no second index); not-yet-live versions, and
    everything when no search store serves this deployment, by full-text search over
    `kb_documents`; facts and the profile, which are short, by shared words.
    """
    from apps.api.retrieval.service import look_up

    limit = max(1, min(limit, MAX_HITS))
    hits: list[StoreHit] = []
    searched_live = False
    if get_settings().retrieval_provider != "compiled-facts":
        _, result = await look_up(
            session, tenant_id=tenant_id, question=question, k=limit, tier="t3"
        )
        searched_live = result.served_tier == "t3"
        if searched_live:
            ids = [p.provenance.source_id for p in result.passages if p.provenance.source_id]
            items = await _source_items(session, [i for i in ids if i is not None])
            for passage in result.passages:
                sid = passage.provenance.source_id
                absent: tuple[str | None, ItemKind, bool, bool] = (None, "fact", True, False)
                ref, kind, used, kept_off = items.get(sid, absent) if sid else absent
                if passage.provenance.label == FACTS_SOURCE_NAME:
                    ref, kind = None, "fact"
                hits.append(
                    StoreHit(
                        ref=ref,
                        kind=kind,
                        name=passage.provenance.label,
                        agents_use=used,
                        text=passage.text,
                        kept_off=kept_off,
                    )
                )
    rows = (
        await session.execute(
            text(_TEXT_SEARCH_SQL),
            {
                "q": content_words(question),
                "qx": expanded(question),
                "facts": FACTS_SOURCE_NAME,
                "all_current": not searched_live,
                "k": limit,
            },
        )
    ).all()
    items = await _source_items(session, [UUID(str(r[0])) for r in rows])
    for source_id, name, content, _rank in rows:
        ref, kind, used, kept_off = items.get(UUID(str(source_id)), (None, "note", False, False))
        if any(h.ref == ref and h.text == content for h in hits):
            continue
        hits.append(
            StoreHit(
                ref=ref,
                kind=kind,
                name=str(name),
                agents_use=used,
                text=str(content),
                kept_off=kept_off,
            )
        )

    asked = _words(expanded(question))
    if asked:
        for item in await _facts(session):
            item_id = parse_ref(item.ref)[1]
            if item_id is not None and asked & _words(item.name):
                body = await _fact_text(session, item_id)
                hits.append(
                    StoreHit(
                        ref=item.ref,
                        kind=item.kind,
                        name=item.name,
                        agents_use=item.agents_use,
                        text=body,
                    )
                )
        for line in await _profile_lines(session, tenant_id):
            if asked & _words(line):
                hits.append(
                    StoreHit(
                        ref="profile",
                        kind="profile",
                        name="Business details",
                        agents_use=True,
                        text=line,
                    )
                )
    return hits[:limit]


async def undelivered_source_ids(session: AsyncSession) -> set[UUID]:
    """Live sources whose words the agents do not get: a PDF whose reading did not finish,
    or a link the platform refused. `search_knowledge` leaves their passages out of "what
    my agents tell callers"."""
    rows = (
        await session.execute(
            text(
                "SELECT s.id, u.source_kind, u.read_state, u.ingest_status FROM kb_sources s "
                "JOIN kb_uploads u ON u.source_id = s.id "
                "WHERE s.is_active AND u.source_kind = ANY(:kinds)"
            ),
            {"kinds": list(READ_COPY_KINDS)},
        )
    ).all()
    return {
        UUID(str(r[0]))
        for r in rows
        if r[3] == "error" or not upload_reaches_agents(source_kind=str(r[1]), read_state=r[2])
    }


# --- rename --------------------------------------------------------------------------


MAX_NAME_CHARS: Final = 120


async def rename_source(
    session: AsyncSession, *, tenant_id: UUID, source_id: UUID, name: str
) -> tuple[str, str]:
    """Rename a file, photo, link or note: every version of it, so its history stays one
    item. Returns `(old name, new name)`.

    The name is the version sequence's key (`insert_source_version` numbers versions per
    name), so a name another item already uses is refused rather than merging two items'
    histories, and the taught facts' own source keeps its name. It changes a heading, not
    an answer: the agents' copies keep the old title until their next publish.
    """
    cleaned = " ".join(name.split())
    if len(cleaned) < 2 or len(cleaned) > MAX_NAME_CHARS:
        raise ProblemError.business_rule(
            "kb_name_length", f"A name is 2 to {MAX_NAME_CHARS} characters."
        )
    reject_invisible_characters(cleaned, field="name")
    current = (
        await session.execute(
            text("SELECT name FROM kb_sources WHERE id = :sid"), {"sid": source_id}
        )
    ).scalar()
    if current is None:
        raise ProblemError.not_found("Knowledge source")
    old = str(current)
    if old == FACTS_SOURCE_NAME:
        raise ProblemError.business_rule(
            "kb_facts_source_fixed", "Your taught facts keep their own name."
        )
    if cleaned == old:
        return old, old
    # The same lock a new version takes, on both names, so a submission cannot mint a
    # version under either name while the rename moves the history.
    for key in sorted({old, cleaned}):
        await session.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"kb:submit:{tenant_id}:{key}"},
        )
    # The name was read before the locks: a rename that committed while we waited would
    # leave the UPDATE below matching no row and this one reporting a rename it never made.
    still = (
        await session.execute(
            text("SELECT name FROM kb_sources WHERE id = :sid"), {"sid": source_id}
        )
    ).scalar()
    if still != old:
        raise ProblemError.conflict(
            "kb_renamed_meanwhile",
            "This item was renamed by someone else just now.",
            remediation="Reload it and choose the name again.",
        )
    taken = (
        await session.execute(
            text("SELECT 1 FROM kb_sources WHERE tenant_id = :tid AND name = :name LIMIT 1"),
            {"tid": tenant_id, "name": cleaned},
        )
    ).first()
    if taken is not None or cleaned == FACTS_SOURCE_NAME:
        raise ProblemError.conflict(
            "kb_name_taken",
            "Something else in your knowledge already has that name.",
            remediation="Choose a different name.",
        )
    await session.execute(
        text(
            "UPDATE kb_sources SET name = :new, updated_at = now() "
            "WHERE tenant_id = :tid AND name = :old"
        ),
        {"new": cleaned, "old": old, "tid": tenant_id},
    )
    await session.execute(
        text(
            "UPDATE kb_documents SET title = :new WHERE source_id IN "
            "(SELECT id FROM kb_sources WHERE tenant_id = :tid AND name = :new)"
        ),
        {"new": cleaned, "tid": tenant_id},
    )
    return old, cleaned


# --- remove and restore a typed note -------------------------------------------------


async def _note_name(session: AsyncSession, source_id: UUID) -> str:
    name = (
        await session.execute(
            text(
                "SELECT name FROM kb_sources WHERE id = :sid AND kind = 'text' "
                "AND NOT EXISTS (SELECT 1 FROM kb_uploads u WHERE u.source_id = kb_sources.id)"
            ),
            {"sid": source_id},
        )
    ).scalar()
    if name is None:
        raise ProblemError.not_found("Knowledge note")
    if name == FACTS_SOURCE_NAME:
        raise ProblemError.business_rule(
            "kb_facts_source_fixed", "Your taught facts are removed one by one."
        )
    return str(name)


async def remove_note(session: AsyncSession, *, tenant_id: UUID, source_id: UUID) -> int:
    """Take a typed note off every agent and out of the list, KEEPING its versions.

    `withdraw_source` on every version that is not history yet: the live one comes off the
    agents (taken out of search, facts block recompiled), one waiting for review stops
    waiting. Nothing is deleted, so `restore_note` can put the newest approved version
    back; the retention sweep removes archived versions on its own clock. Returns the
    versions archived.
    """
    name = await _note_name(session, source_id)
    versions = (
        await session.execute(
            text(
                "SELECT id FROM kb_sources WHERE tenant_id = :tid AND name = :name "
                "AND status <> 'archived' ORDER BY version"
            ),
            {"tid": tenant_id, "name": name},
        )
    ).scalars()
    archived = 0
    for version_id in list(versions):
        await withdraw_source(session, tenant_id=tenant_id, source_id=UUID(str(version_id)))
        archived += 1
    return archived


async def restore_note(session: AsyncSession, *, tenant_id: UUID, source_id: UUID) -> int:
    """Put a removed note back: publish the approved version last chosen (FLOWS §7's rollback,
    `publish_source` on an archived row). Returns the version made live."""
    name = await _note_name(session, source_id)
    newest = (
        await session.execute(
            text(
                "SELECT id, status FROM kb_sources WHERE tenant_id = :tid AND name = :name "
                "AND approved_at IS NOT NULL "
                # The one last chosen: a new version by its approval, one an operator went
                # back to by the day it went live again.
                "ORDER BY GREATEST(approved_at, published_at) DESC, version DESC LIMIT 1"
            ),
            {"tid": tenant_id, "name": name},
        )
    ).first()
    if newest is None:
        raise ProblemError.business_rule(
            "kb_note_not_restorable",
            "There is no approved version of that note to put back.",
            remediation="Write the note again.",
        )
    return await publish_source(session, tenant_id=tenant_id, source_id=UUID(str(newest[0])))


__all__ = [
    "ASKED",
    "ITEM_KINDS",
    "ITEM_STATES",
    "MAX_FIND",
    "MAX_HITS",
    "ItemKind",
    "ItemState",
    "ItemText",
    "Note",
    "NoteState",
    "SitePage",
    "StoreHit",
    "StoreItem",
    "all_items",
    "find_items",
    "held_site",
    "item_ref",
    "kept_off_calls",
    "kept_off_uploads",
    "list_notes",
    "pages_by_site",
    "parse_ref",
    "read_item",
    "read_note",
    "read_upload_text",
    "remove_note",
    "rename_source",
    "restore_note",
    "search_store",
    "undelivered_source_ids",
    "upload_kind",
    "upload_reaches_agents",
]
