"""A client's websites (D-1348, docs/KNOWLEDGE-READING.md section 1): the rows, and what the screen
and Pip are told of them. The reading is `workers/kb_site`; each page it keeps is an ordinary link
(`kb/uploads.py`) with `site_id` set, so a page is approved, published and removed as any link is.

THE SSRF GATE RUNS HERE AND AGAIN AT EVERY FETCH, for `uploads.create_link`'s reason.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.integrations.egress_guard import EgressRefusedError, assert_public_http_url
from apps.api.kb.digest import shown_digest
from apps.api.kb.models import SITE_READING
from apps.api.kb.uploads import remove_uploads
from apps.api.reliability.service import enqueue_outbox

log = get_logger(__name__)

READ_KB_SITE_JOB: Final = "read_kb_site"

#: The websites one account may hold. A business has one or two; each is up to
#: `site_pages_most` pages on the one list and read again every week.
MAX_SITES: Final = 10
#: The pages of one site a screen is given; `site_pages_most` can never be set past it.
MAX_SITE_PAGES: Final = 200

_SITES_SQL: Final = """
SELECT id, home_url, host, state, detail, pages_found, digest, digest_state, read_at, created_at
FROM kb_sites
"""

#: One row for each page. A page that changed has its next version beside the one in use until that
#: is published, so the one in use answers for both, else the newest.
_PAGES_SQL: Final = f"""
SELECT * FROM (
  SELECT DISTINCT ON (u.site_id, s.name)
         u.site_id, u.id AS upload_id, u.source_id, s.name, u.source_url AS url, u.read_state,
         u.digest_state, u.created_at
  FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
  WHERE u.site_id = ANY(:sites) AND s.status <> 'archived'
  ORDER BY u.site_id, s.name, s.is_active DESC, s.version DESC
) page
ORDER BY site_id, created_at, upload_id
LIMIT {MAX_SITES * MAX_SITE_PAGES}
"""


async def _out(session: AsyncSession, rows: list[Any]) -> list[dict[str, Any]]:
    pages: dict[UUID, list[dict[str, Any]]] = defaultdict(list)
    for page in await session.execute(text(_PAGES_SQL), {"sites": [row.id for row in rows]}):
        shown = pages[page.site_id]
        shown.append(
            {
                "upload_id": page.upload_id,
                "source_id": page.source_id,
                "name": page.name,
                "url": page.url,
                "read_state": page.read_state,
                "digest_state": page.digest_state,
            }
        )
    most = get_settings().site_pages_most
    out = []
    for row in rows:
        held = pages[row.id]
        found = max(int(row.pages_found), len(held))
        out.append(
            {
                "id": row.id,
                "home_url": row.home_url,
                "host": row.host,
                "state": row.state,
                "detail": row.detail,
                "pages_read": len(held),
                "pages_found": found,
                "can_read_more": len(held) < min(found, most),
                "pages": held,
                "digest": shown_digest(row.digest),
                "digest_state": row.digest_state,
                "read_at": row.read_at,
                "created_at": row.created_at,
            }
        )
    return out


async def list_sites(session: AsyncSession) -> list[dict[str, Any]]:
    """Every website of this client, newest first, each with its pages. RLS does the scoping."""
    rows = (
        await session.execute(
            text(f"{_SITES_SQL} ORDER BY created_at DESC, id LIMIT :most"), {"most": MAX_SITES}
        )
    ).all()
    return await _out(session, list(rows))


async def get_site(session: AsyncSession, site_id: UUID) -> dict[str, Any]:
    """One website, or 404: absent and invisible are one answer."""
    row = (await session.execute(text(f"{_SITES_SQL} WHERE id = :id"), {"id": site_id})).first()
    if row is None:
        raise ProblemError.not_found("Website")
    return (await _out(session, [row]))[0]


def _with_scheme(url: str) -> str:
    """An owner writes `example.in`; the reading tries `http://` where `https://` does not open."""
    url = url.strip()
    return url if "://" in url else f"https://{url}"


async def add_site(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    url: str,
    submitted_by: UUID | None,
    auto_approve: bool,
) -> dict[str, Any]:
    """Keep a website and have it read. A host already held is read again instead: one site is one
    row however its address is typed."""
    # Deferred: the reader of pages is heavy, and this module is on the API's request path.
    from apps.workers.web_site import site_of, tidy

    url = tidy(_with_scheme(url))
    site = site_of(url)
    try:
        if site is None:
            raise ValueError
        await assert_public_http_url(url, field="url")
    except (EgressRefusedError, ValueError) as refused:
        raise ProblemError(
            kind="validation",
            code="kb_site_refused",
            title="We cannot read that address",
            detail="That web address does not lead to a public website we are willing to read.",
            remediation="Check the address and paste the one your customers open.",
            status=422,
        ) from refused

    # One at a time for the account: both the count and the host are read and then written.
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"kb:sites:{tenant_id}"},
    )
    held = (await session.execute(text("SELECT id, host FROM kb_sites"))).all()
    for row in held:
        if row.host == site.key:
            await _wanted_after_all(session, site_id=row.id, url=url)
            return await read_site(
                session,
                tenant_id=tenant_id,
                site_id=row.id,
                more=False,
                submitted_by=submitted_by,
                auto_approve=auto_approve,
                page=url,
            )
    if len(held) >= MAX_SITES:
        raise ProblemError.business_rule(
            "kb_sites_full",
            f"Each account can add {MAX_SITES} websites.",
            remediation="Remove one your agents no longer need, then add this one.",
        )
    settings = get_settings()
    site_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO kb_sites (id, tenant_id, home_url, host, state, pages_wanted, "
            "auto_approve, created_by) VALUES (:id, :tid, :url, :host, :state, :wanted, :auto, :by)"
        ),
        {
            "id": site_id,
            "tid": tenant_id,
            "url": url[:2048],
            "host": site.key[:512],
            "state": SITE_READING,
            "wanted": min(settings.site_pages_first, settings.site_pages_most),
            "auto": auto_approve,
            "by": submitted_by,
        },
    )
    await _queue(session, tenant_id=tenant_id, site_id=site_id)
    log.info("kb_site_added", extra={"site_id": str(site_id)})
    return await get_site(session, site_id)


async def _wanted_after_all(session: AsyncSession, *, site_id: UUID, url: str) -> None:
    """The page at `url`, if its owner had removed it: they have given its address again."""
    from apps.workers.web_site import address_key

    left_out = await session.scalar(
        text("SELECT left_out FROM kb_sites WHERE id = :id FOR UPDATE"), {"id": site_id}
    )
    kept = [removed for removed in left_out or () if address_key(removed) != address_key(url)]
    if len(kept) != len(left_out or ()):
        await session.execute(
            text("UPDATE kb_sites SET left_out = :kept WHERE id = :id"),
            {"kept": kept, "id": site_id},
        )


async def read_site(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    site_id: UUID,
    more: bool,
    submitted_by: UUID | None = None,
    auto_approve: bool | None = None,
    page: str | None = None,
) -> dict[str, Any]:
    """Read a website again: its new pages are added and those that are gone removed. `more`: up to
    `site_pages_first` further pages, never past `site_pages_most`. `page`: an address of it given
    with this, which is read whatever leads to it.

    `auto_approve` is whether THIS reader's pages go live unreviewed (`goes_live_without_review`),
    with `submitted_by`: an operator who reads a client's site again adds pages for review, not in
    the owner's name. Left out, the site's own answer stands.

    A site being read queues nothing: a second job would open the same pages beside the first. But
    a `page` given meanwhile is asked for once that reading is over (`kb_site`, `then`), or its
    address would be lost without a word. One whose job died is settled by
    `workers/interrupted_work`, after which this works again."""
    settings = get_settings()
    marked = (
        await session.execute(
            text(
                "UPDATE kb_sites SET state = 'reading', detail = NULL, updated_at = now(), "
                "pages_wanted = CASE WHEN CAST(:more AS boolean) "
                "THEN LEAST(pages_wanted + :step, :most) ELSE LEAST(pages_wanted, :most) END, "
                "auto_approve = COALESCE(CAST(:auto AS boolean), auto_approve), "
                "created_by = CASE WHEN CAST(:auto AS boolean) IS NULL THEN created_by "
                "ELSE CAST(:by AS uuid) END "
                "WHERE id = :id AND state <> 'reading' RETURNING id"
            ),
            {
                "id": site_id,
                "more": more,
                "step": settings.site_pages_first,
                "most": settings.site_pages_most,
                "auto": auto_approve,
                "by": submitted_by,
            },
        )
    ).first()
    if marked is not None:
        await _queue(session, tenant_id=tenant_id, site_id=site_id, page=page)
    site = await get_site(session, site_id)
    if marked is None and page is not None and _asks_for_more(page, str(site["home_url"])):
        given = {"then": page, "auto": auto_approve, "by": str(submitted_by or "") or None}
        await _queue(session, tenant_id=tenant_id, site_id=site_id, **given)
    return site


def _asks_for_more(page: str, home_url: str) -> bool:
    """Whether `page` is more than the address the reading that is on began from."""
    from apps.workers.web_site import address_key, front_page_of

    return address_key(page) not in (address_key(home_url), address_key(front_page_of(home_url)))


async def _queue(session: AsyncSession, *, tenant_id: UUID, site_id: UUID, **asked: Any) -> None:
    given = {key: value for key, value in asked.items() if value is not None}
    await enqueue_outbox(
        session,
        job=READ_KB_SITE_JOB,
        payload={"tenant_id": str(tenant_id), "site_id": str(site_id), **given},
    )


async def remove_site(session: AsyncSession, *, tenant_id: UUID, site_id: UUID) -> int:
    """Delete a website and every page under it, a page the client had linked by itself before
    included: the screen shows it as the site's. How many pages went.

    The pages first: `site_id` is ON DELETE SET NULL, so a row deleted before them would leave
    them live as loose links. Under the site's row lock, which a reading takes before it adds a
    page (`workers/kb_site`), so none is added behind this. NO KEY for that lock's reason; a changed
    page filed meanwhile is found on the next look below."""
    found = await session.execute(
        text("SELECT id FROM kb_sites WHERE id = :id FOR NO KEY UPDATE"), {"id": site_id}
    )
    if found.first() is None:
        raise ProblemError.not_found("Website")
    pages = len((await get_site(session, site_id))["pages"])
    # Until none is left: removing a page takes its older versions, and a version that has no
    # current one beside it is only found on the next look.
    while (
        ids := (
            await session.execute(
                text(
                    "SELECT u.id FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id "
                    "WHERE u.site_id = :id ORDER BY s.status = 'archived', u.id LIMIT :n"
                ),
                {"id": site_id, "n": MAX_SITE_PAGES},
            )
        )
        .scalars()
        .all()
    ):
        await remove_uploads(
            session, tenant_id=tenant_id, upload_ids=[UUID(str(found_id)) for found_id in ids]
        )
    await session.execute(text("DELETE FROM kb_sites WHERE id = :id"), {"id": site_id})
    log.info("kb_site_removed", extra={"site_id": str(site_id), "pages": pages})
    return pages


__all__ = [
    "MAX_SITES",
    "MAX_SITE_PAGES",
    "READ_KB_SITE_JOB",
    "add_site",
    "get_site",
    "list_sites",
    "read_site",
    "remove_site",
]
