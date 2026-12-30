"""Read a client's website: find its pages, read the ones that matter, keep what each says
(D-1348, docs/KNOWLEDGE-READING.md section 1).

`web_site` chooses and compares, `web_page` reads one page's words, and every request goes through
`kb_ingest.open_page`, which vets the address of each page and of each redirect. This module is the
order between them.

A page is kept as an ordinary link (`uploads.create_link` with `site_id`), with the words read here,
so nothing asks the client's server for it twice. The pages go live together
(`kb.service.publish_sources`), so the agents are brought up to a site once and not once a page; if
that publish fails, each page is left `received` and approved, which `sweep_kb_uploads` publishes.

HOW LONG. A job reads for `ROUND_S` and then adds what it has, well inside `WORKER_JOB_TIMEOUT_S`.
Pages chosen and not reached are read by a further job (`left` in its payload), `ROUNDS_MAX` jobs at
most. A site is asked for one page a second, two at a time.

A site that refuses us (robots.txt, a 403, a bot check) is told to its owner and never worked
around. Ids, counts and codes only are logged (hard rule 6).
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import page_words

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.kb import service as kb_service
from apps.api.kb.digest import queue_digests
from apps.api.kb.models import SITE_FAILED, SITE_READING, SITE_READY, UPLOAD_PROCESSED
from apps.api.kb.uploads import create_link, remove_uploads
from apps.api.reliability.service import enqueue_outbox
from apps.workers.kb_ingest import (
    LINK_FETCH_DEADLINE_S,
    LINK_READER_NAME,
    MAX_LINK_BYTES,
    Answer,
    open_page,
    page_digest,
    same_page_share,
)
from apps.workers.kb_read import FEW_WORDS_DETAIL, keep_words, opens_a_file
from apps.workers.web_page import Page, read_page
from apps.workers.web_site import (
    KEEP_OUT,
    KeptElsewhere,
    Plan,
    Robots,
    Site,
    absolute,
    address_key,
    blocks_of_its_own,
    front_page_of,
    kind_of,
    loose_key,
    names_of,
    on_most_pages,
    read_robots,
    read_sitemap,
    said_alike,
    site_of,
    tidy,
)

log = get_logger(__name__)

#: `kb.sites.READ_KB_SITE_JOB`, spelled in this file for `scripts/check_job_wiring.py`.
JOB_NAME: Final = "read_kb_site"

#: Requests at once to one site, and the time between the starts of two.
AT_ONCE: Final = 2
BETWEEN_STARTS_S: float = 1.0
#: The most one job takes from one site.
SITE_BYTES: Final = 25 * 1024 * 1024
#: The seconds one job reads for. Adding fifty pages and publishing them comes after, and all of it
#: has to be over by `WORKER_JOB_TIMEOUT_S` (300).
ROUND_S: Final = 180.0
#: The jobs one reading may take, the first included.
ROUNDS_MAX: Final = 3
SITEMAPS: Final = 10
#: The addresses taken from one sitemap: a shop's names a hundred thousand.
SITEMAP_ADDRESSES: Final = 5_000
#: Links are followed this far from the front page.
DEPTH: Final = 2
#: The different links looked at of one page, half from its start and half from its end, where the
#: menu and the footer are. A list of a hundred thousand would be minutes of work a page.
LINKS_A_PAGE: Final = 2_000
#: A page with fewer words of its own than this says nothing ("Page 2").
LEAST_WORDS: Final = 5
#: Pages in a row a site may refuse before it is left alone.
REFUSALS_MAX: Final = 3
#: From this share of its words, `About-Us.html` is `aboutus.html` again.
_SAME_PAGE_SHARE: Final = 0.7
#: A page that only asks whether we are a person is short.
_CHECK_WORDS: Final = 80

#: The wait for a reading that is on, before a page given meanwhile is asked for, and how often:
#: longer than `ROUNDS_MAX` jobs may take.
THEN_WAIT_S: Final = 60.0
THEN_MOST: Final = 30

#: Read through the module so a test can move time instead of waiting for it.
_clock = time.monotonic

_INSTEAD: Final = "Paste the details your agents need, or upload a file."
NOT_OPENED: Final = (
    "We could not open this website. Check that the address opens in a browser, then read it again."
)
KEEPS_OUT: Final = (
    f"This website asks programs not to read it (in its robots.txt), so we did not. {_INSTEAD}"
)
REFUSED: Final = f"This website does not let programs read it, so we could not. {_INSTEAD}"
SCRIPTED: Final = (
    "This website writes its words with a script when a person opens it, so we found almost "
    f"nothing to read. {_INSTEAD}"
)
NO_WORDS: Final = f"There are no words we could read on this website. {_INSTEAD}"
BROKE_OFF: Final = "We could not finish reading this website. Read it again in a few minutes."
STILL_USED: Final = "Agents still use the pages read before."
STOPPED_PART_WAY: Final = (
    "This website is slow or large, so we stopped part way. Read more pages for the rest."
)
FILES_TOO: Final = (
    "It also links to files, such as PDFs, which we do not open. Upload the ones your agents "
    "should know."
)

#: Settle a site whose reading broke off: with pages from before, or without any.
_SETTLE_SQL: Final = """
UPDATE kb_sites k
   SET state = CASE WHEN EXISTS (SELECT 1 FROM kb_uploads u WHERE u.site_id = k.id)
                    THEN 'ready' ELSE 'failed' END,
       detail = CAST(:detail AS text)
             || CASE WHEN EXISTS (SELECT 1 FROM kb_uploads u WHERE u.site_id = k.id)
                     THEN ' ' || CAST(:still AS text) ELSE '' END,
       updated_at = now()
 WHERE k.state = 'reading'
"""
SETTLE_SITE_SQL: Final = f"{_SETTLE_SQL} AND k.id = :id"
#: Every site of one account left `reading` by a job that died (`interrupted_work`). One whose
#: message has not run yet is the outbox's still, as an upload's is (`kb_read`).
SETTLE_STALE_SITES_SQL: Final = f"""{_SETTLE_SQL}
   AND k.updated_at < :cutoff
   AND NOT EXISTS (
       SELECT 1 FROM outbox_messages m
        WHERE m.job = '{JOB_NAME}' AND m.consumed_at IS NULL
          AND m.status IN ('pending', 'published')
          AND m.payload ->> 'site_id' = k.id::text
   )
"""
SETTLE_WORDS: Final = {"detail": BROKE_OFF, "still": STILL_USED}


class SiteNotReadError(Exception):
    """Nothing of the site could be read. `detail` is its owner's sentence."""

    def __init__(self, detail: str) -> None:
        self.detail = detail
        super().__init__("site_not_read")


@dataclass(slots=True)
class _Visit:
    """The requests of one job to one site, bounded together."""

    until: float
    bytes_left: int = SITE_BYTES
    refused_in_a_row: int = 0
    _places: asyncio.Semaphore = field(default_factory=lambda: asyncio.Semaphore(AT_ONCE))
    _turn: asyncio.Lock = field(default_factory=asyncio.Lock)
    _next: float = 0.0

    def refused(self) -> bool:
        return self.refused_in_a_row >= REFUSALS_MAX

    def over(self) -> bool:
        return _clock() >= self.until or self.bytes_left <= 0 or self.refused()

    async def open(
        self,
        url: str,
        *,
        may_follow: Callable[[str], bool] | None = None,
        accept: str = "text/html,application/xhtml+xml",
    ) -> Answer | None:
        """What `url` answers; None when this job may ask no more."""
        async with self._places:
            async with self._turn:
                if (wait := self._next - _clock()) > 0:
                    await asyncio.sleep(wait)
                self._next = _clock() + BETWEEN_STARTS_S
            if self.over():
                return None
            most = min(MAX_LINK_BYTES, self.bytes_left)
            self.bytes_left -= most
            answer = await open_page(
                url,
                may_follow=may_follow,
                most_bytes=most,
                accept=accept,
                within_s=min(LINK_FETCH_DEADLINE_S, self.until - _clock()),
            )
            self.bytes_left += most - len(answer.body or b"")
        if answer.status == 429:
            # "Too many requests": the whole site is asked no more, not this page alone.
            self.refused_in_a_row = REFUSALS_MAX
        return answer


@dataclass(frozen=True, slots=True)
class _Held:
    """A page of the client's, before this reading."""

    upload_id: UUID
    url: str
    of_site: bool
    digest: str | None


@dataclass(frozen=True, slots=True)
class _Found:
    """A page read now."""

    url: str
    page: Page
    digest: str
    held: _Held | None = None


@dataclass(slots=True)
class _Reading:
    """What one job learned of a site."""

    site: Site
    home_url: str
    pages: list[_Found] = field(default_factory=list)
    gone: list[UUID] = field(default_factory=list)
    changed: list[UUID] = field(default_factory=list)
    refused: int = 0
    scripted: int = 0
    #: Worth reading and not answered now: a fault of theirs, or our time.
    unanswered: int = 0
    documents: int = 0
    #: Worth reading and not opened.
    left: list[str] = field(default_factory=list)
    out_of_time: bool = False


# --- opening ------------------------------------------------------------------------------


def _is_refusal(answer: Answer) -> bool:
    return answer.bot_check or answer.status in (401, 403, 429)


def _asks_for_a_person(page: Page) -> bool:
    words = f"{page.title} {page.text}"
    return len(words.split()) < _CHECK_WORDS and bool(
        page_words.phrases("bot_check").search(page_words.spoken(words))
    )


def _is_not_found(page: Page) -> bool:
    """A page that says it is not there and answers as if it were."""
    named = f"{page.title}\n{page.heading}"
    return bool(page_words.phrases("not_found").search(page_words.spoken(named)))


async def _page_of(answer: Answer) -> Page | None:
    """The page an answer holds; None for a file, a picture or nothing."""
    if answer.body is None or opens_a_file(answer.body):
        return None
    if answer.content_type not in ("", "text/html", "application/xhtml+xml"):
        return None
    # In a thread, since a page of many blocks is slow to read and this is the event loop.
    return await asyncio.to_thread(read_page, answer.body)


async def _robots(visit: _Visit, url: str) -> Robots:
    """The site's robots.txt: 4xx means there are no rules, and a file that cannot be had (5xx, no
    answer) means keep out (RFC 9309 sections 2.3.1.3 and 2.3.1.4)."""
    answer = await visit.open(absolute("/robots.txt", page=url), accept="text/plain,*/*")
    if answer is None or answer.status is None or answer.status >= 500:
        return KEEP_OUT
    if answer.body is None:
        return Robots()
    return read_robots(answer.body.decode("utf-8", "replace"), agent=LINK_READER_NAME)


async def _front_page(visit: _Visit, url: str) -> tuple[Site, Robots, Answer, Page]:
    """The site's front page and its rules, wherever its address leads now. An address with a path
    is tried itself when the host's own front page does not open."""
    detail = NOT_OPENED
    typed = tidy(url)
    front = front_page_of(typed)
    addresses = [front] if address_key(front) == address_key(typed) else [front, typed]
    if front.startswith("https://"):
        # A small business's site is often on `http` alone.
        addresses += [f"http://{a.removeprefix('https://')}" for a in addresses]
    for address in addresses:
        at = address
        # Its host moved (a new domain): the new one's rules before its page.
        for _move in range(3):
            site = site_of(at)
            if site is None or visit.over():
                break
            robots = await _robots(visit, at)
            if not robots.allows(at):
                detail = NOT_OPENED if robots is KEEP_OUT else KEEPS_OUT
                break
            answer = await visit.open(at, may_follow=site.holds)
            if answer is None:
                break
            if answer.elsewhere:
                at = tidy(answer.url)
                continue
            if _is_refusal(answer):
                raise SiteNotReadError(REFUSED)
            page = await _page_of(answer)
            if page is None:
                break
            if _asks_for_a_person(page):
                raise SiteNotReadError(REFUSED)
            return site, robots, answer, page
        if detail == KEEPS_OUT:
            break
    raise SiteNotReadError(detail)


def _is_of_no_pages(url: str) -> bool:
    """A sitemap named for what is never read: its tags, its authors."""
    names = set(page_words.spoken(url.rsplit("/", 1)[-1]).split()) - {"sitemap"}
    return bool(names & page_words.spoken_items("leave_out_steps"))


def _add_all(visit: _Visit, plan: Plan, pages: Sequence[str]) -> None:
    for page in pages:
        if visit.over():
            return
        plan.add(page, depth=1)


def _ours(plan: Plan, maps: Sequence[str], asked: set[str]) -> list[str]:
    """The maps that are this site's own, each once and none that stands in `asked`, where they are
    put: a map may name thousands of others."""
    new = {address_key(url): url for url in maps[:SITEMAP_ADDRESSES] if plan.site.holds(url)}
    found = [url for key, url in new.items() if key not in asked]
    asked |= new.keys()
    return found


async def _sitemap_pages(visit: _Visit, plan: Plan, home: str) -> None:
    known: set[str] = set()
    usual = [absolute(path, page=home) for path in ("/sitemap.xml", "/sitemap_index.xml")]
    waiting = _ours(plan, plan.robots.sitemaps, known) + _ours(plan, usual, known)
    asked = 0
    named = False
    while waiting and asked < SITEMAPS and not visit.over():
        # The map of the pages before the map of the tags.
        waiting.sort(key=_is_of_no_pages)
        url = waiting.pop(0)
        if named and url.endswith("/sitemap_index.xml"):
            continue
        asked += 1
        answer = await visit.open(url, accept="application/xml,text/xml,*/*")
        if answer is None or not answer.body:
            continue
        pages, maps = await asyncio.to_thread(read_sitemap, answer.body, most=SITEMAP_ADDRESSES)
        named = named or bool(pages or maps)
        waiting = [*_ours(plan, maps, known), *waiting]
        await asyncio.to_thread(_add_all, visit, plan, pages)


# --- reading ------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class _Target:
    url: str
    depth: int
    held: _Held | None = None


class _Reader:
    """Opens the pages of one site and settles what each turned out to be."""

    def __init__(self, visit: _Visit, plan: Plan, reading: _Reading, *, wanted: int) -> None:
        self.visit = visit
        self.plan = plan
        self.reading = reading
        self.wanted = wanted
        self.known: list[_Target] = []
        #: The pages the owner took away.
        self.left_out: set[str] = set()
        self._keys: set[str] = set()

    def new_pages(self) -> int:
        return sum(found.held is None for found in self.reading.pages)

    def _next(self, running: int) -> _Target | None:
        if self.known:
            return self.known.pop(0)
        if self.new_pages() + running >= self.wanted:
            return None
        best = self.plan.pick()
        return _Target(best.url, best.depth) if best else None

    async def run(self) -> None:
        running: dict[asyncio.Task[tuple[Answer | None, Page | None]], _Target] = {}
        try:
            while True:
                while len(running) < AT_ONCE and not self.visit.over():
                    new = sum(target.held is None for target in running.values())
                    if (target := self._next(new)) is None:
                        break
                    running[asyncio.create_task(self._open(target))] = target
                if not running:
                    return
                done, _ = await asyncio.wait(running, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    await self.settle(running.pop(task), *task.result())
        finally:
            for task in running:
                task.cancel()

    async def _open(self, target: _Target) -> tuple[Answer | None, Page | None]:
        answer = await self.visit.open(target.url, may_follow=self._may_follow)
        return answer, await _page_of(answer) if answer is not None else None

    def _may_follow(self, url: str) -> bool:
        return self.plan.site.holds(url) and self.plan.robots.allows(url)

    def _leads_nowhere(self, key: str, url: str) -> bool:
        """Whether an address that sent us on led to a page that would not have been opened by its
        own: one the owner took away, or a sign-in."""
        return key in self.left_out or kind_of(url) is None

    async def settle(self, target: _Target, answer: Answer | None, page: Page | None) -> None:
        reading, held = self.reading, target.held
        if answer is None:
            if held is None:
                reading.left.append(target.url)
            return
        if _is_refusal(answer) or (page is not None and _asks_for_a_person(page)):
            self.visit.refused_in_a_row += 1
            reading.refused += held is None
            return
        if not self.visit.refused():
            # Told to stop, we stop: a page asked for before that may still answer.
            self.visit.refused_in_a_row = 0
        key = address_key(answer.url)
        if held is None and key != address_key(target.url) and self._leads_nowhere(key, answer.url):
            return
        moved_to_front = key == address_key(reading.home_url) != address_key(target.url)
        if answer.status in (404, 410) or (page is not None and _is_not_found(page)):
            if held is not None:
                reading.gone.append(held.upload_id)
            return
        if held is not None and moved_to_front:
            # Where a site sends the addresses it no longer has.
            reading.gone.append(held.upload_id)
            return
        if page is None or answer.body is None:
            if held is None and (answer.status is None or answer.status >= 500):
                reading.unanswered += 1
            return
        if target.depth < DEPTH:
            # In a thread, since a page of many links is slow to go through and this is the loop.
            await asyncio.to_thread(self.follow, answer.url, page, depth=target.depth + 1)
        self.plan.knows(answer.url)
        if key in self._keys and held is None:
            return
        self._keys.add(key)
        found = _Found(tidy(answer.url), replace(page, links=()), page_digest(answer.body), held)
        if held is not None:
            if held.digest is not None and held.digest != found.digest:
                reading.changed.append(held.upload_id)
            reading.pages.append(found)
        elif page.nothing_but_script:
            reading.scripted += 1
        elif not self._twice(found):
            reading.pages.append(found)

    def follow(self, url: str, page: Page, *, depth: int) -> None:
        links = list(dict.fromkeys(page.links))
        if len(links) > LINKS_A_PAGE:
            links = links[: LINKS_A_PAGE // 2] + links[-LINKS_A_PAGE // 2 :]
        for link in links:
            if self.visit.over():
                return
            self.plan.add(absolute(link.href, page=url, base=page.base), link.words, depth=depth)

    def _twice(self, new: _Found) -> bool:
        """A page the site has at another address too."""
        says = address_key(absolute(new.page.canonical, page=new.url)) if new.page.canonical else ""
        words = said_alike(new.page.text)
        for found in self.reading.pages:
            if said_alike(found.page.text) == words:
                return True
            one = loose_key(found.url) == loose_key(new.url) or says == address_key(found.url)
            if one and same_page_share(found.page.text, new.page.text) >= _SAME_PAGE_SHARE:
                return True
        return False


async def _look(
    url: str,
    *,
    held: list[_Held],
    wanted: int,
    rank_first: str | None,
    left_out: Sequence[str] = (),
) -> _Reading:
    """The first job of a reading: the front page, what it leads to, and the pages held before.
    `wanted`: how many pages of the site the client may hold after it. `left_out`: pages its
    owner removed, never offered again."""
    visit = _Visit(until=_clock() + ROUND_S)
    site, robots, answer, page = await _front_page(visit, url)
    home = tidy(answer.url)
    plan = Plan(site, robots)
    plan.knows(home)
    for removed in left_out:
        plan.knows(removed)
    reading = _Reading(site, home)
    of_site = [page for page in held if page.of_site]
    reader = _Reader(visit, plan, reading, wanted=0)
    reader.left_out = {address_key(removed) for removed in left_out}
    by_key = {address_key(h.url): h for h in held if site.holds(h.url)}
    front_held = by_key.get(address_key(home))
    await reader.settle(_Target(home, 0, front_held), answer, page)
    if reading.scripted and not of_site and not page.links:
        raise SiteNotReadError(SCRIPTED)
    for known in of_site:
        if address_key(known.url) != address_key(home):
            plan.knows(known.url)
            if robots.allows(known.url):
                reader.known.append(_Target(known.url, 1, known))
    if rank_first is not None and address_key(rank_first) not in (
        address_key(home),
        *by_key,
    ):
        # The page whose address the owner gave is one they want.
        plan.knows(rank_first)
        if robots.allows(rank_first):
            reader.known.append(_Target(rank_first, 1))
        else:
            reading.refused += 1
    await _sitemap_pages(visit, plan, home)
    # A page linked by itself before counts as a new one: it is chosen as one, and `_add` takes
    # over the row it has.
    reader.wanted = max(0, wanted - len(of_site))
    await reader.run()
    reading.documents = len(plan.documents)
    waiting = plan.left()
    if visit.over():
        room = reader.wanted - reader.new_pages() - len(reading.left)
        while room > 0 and (best := plan.pick()) is not None:
            reading.left.append(best.url)
            room -= 1
        reading.out_of_time = waiting > 0
        reading.unanswered += plan.left()
    else:
        reading.unanswered += waiting
    if visit.refused():
        # It stopped answering us, so there is nothing to come back for.
        reading.refused += len(reading.left)
        reading.left = []
        reading.out_of_time = False
    if not reading.pages and not of_site:
        if reading.refused:
            raise SiteNotReadError(REFUSED)
        raise SiteNotReadError(SCRIPTED if reading.scripted else NO_WORDS)
    return reading


async def _go_on(url: str, payload: dict[str, Any]) -> _Reading:
    """A further job: the pages the one before it chose and did not reach."""
    left = [str(page) for page in payload.get("left") or ()]
    visit = _Visit(until=_clock() + ROUND_S)
    site = site_of(url)
    if site is None:
        raise SiteNotReadError(NOT_OPENED)
    plan = Plan(site, await _robots(visit, url))
    # What the job before found out is still the owner's to know.
    reading = _Reading(site, url)
    for name in _CARRIED:
        setattr(reading, name, int(payload.get(name) or 0))
    reader = _Reader(visit, plan, reading, wanted=0)
    reader.known = [_Target(page, DEPTH) for page in left if plan.robots.allows(page)]
    await reader.run()
    reading.left += [target.url for target in reader.known]
    reading.out_of_time = bool(reading.left)
    return reading


#: The counts of `_Reading` a further job goes on from.
_CARRIED: Final = ("refused", "scripted", "documents")


# --- keeping ------------------------------------------------------------------------------

_SITE_SQL: Final = """
SELECT home_url, state, pages_wanted, auto_approve, created_by, left_out FROM kb_sites
WHERE id = :id
"""
#: Every page the client has linked, the version in use of each.
_LINKS_SQL: Final = """
SELECT DISTINCT ON (s.name) u.id, u.source_url, u.site_id, u.content_digest
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE u.source_kind = 'url' AND u.source_url IS NOT NULL AND s.status <> 'archived'
ORDER BY s.name, s.is_active DESC, s.version DESC
"""
_STORED_WORDS_SQL: Final = """
SELECT string_agg(d.content, E'\\n\\n' ORDER BY d.idx) FROM kb_documents d
JOIN kb_uploads u ON u.source_id = d.source_id JOIN kb_sources s ON s.id = u.source_id
WHERE u.site_id = :id AND s.status <> 'archived' GROUP BY s.id
"""


#: Whether the owner keeps the website off calls: every page of it that was approved. A page found
#: now is held to that answer, for nobody was asked about it by itself.
_KEPT_OFF_SQL: Final = """
SELECT COALESCE(bool_and(u.calls_use IS NOT DISTINCT FROM 'no'), false)
FROM kb_uploads u JOIN kb_sources s ON s.id = u.source_id
WHERE u.site_id = :site AND u.id <> :new AND s.status = 'approved'
"""


async def _links(session: AsyncSession, site_id: UUID) -> list[_Held]:
    rows = await session.execute(text(_LINKS_SQL))
    return [
        _Held(UUID(str(row.id)), str(row.source_url), row.site_id == site_id, row.content_digest)
        for row in rows
    ]


async def _site_stands(session: AsyncSession, site_id: UUID) -> bool:
    """Whether the site is still there and being read, held to the commit: removing it waits for
    this page and then takes it too. NO KEY, so that a changed page of it can be filed meanwhile
    (`kb_ingest._recheck_link`): that holds a page this goes on to, and names the site."""
    found = await session.execute(
        text("SELECT 1 FROM kb_sites WHERE id = :id AND state = 'reading' FOR NO KEY UPDATE"),
        {"id": site_id},
    )
    return found.first() is not None


async def _stored(tenant_id: UUID, site_id: UUID) -> list[str]:
    async with tenant_session(tenant_id) as session:
        found = await session.execute(text(_STORED_WORDS_SQL), {"id": site_id})
        return [str(words) for words in found.scalars()]


def _own_words(reading: _Reading, stored: list[str]) -> list[tuple[_Found, Page]]:
    """The new pages with the words that are theirs. What the site says on most pages stays with
    the first that has it: a page kept before, else the front page, which was read first.
    `stored`: the words of the pages an earlier job of this reading kept, which this one has not
    opened and so cannot count."""
    repeated = on_most_pages([found.page.blocks for found in reading.pages])
    placed = {
        said_alike(block)
        for found in reading.pages
        if found.held is not None and found.held.of_site
        for block in found.page.blocks
    }
    kept_before = KeptElsewhere.among((), stored)
    own: list[tuple[_Found, Page]] = []
    for found in reading.pages:
        if found.held is not None and found.held.of_site:
            continue
        blocks = blocks_of_its_own(
            found.page.blocks,
            lambda block: (block in repeated and block in placed) or kept_before(block),
        )
        placed.update(said_alike(block) for block in found.page.blocks)
        if sum(len(block.split()) for block in blocks) >= LEAST_WORDS:
            own.append((found, replace(found.page, blocks=tuple(blocks))))
    return own


async def _add(
    tenant_id: UUID, site_id: UUID, found: _Found, page: Page, name: str, row: Any
) -> UUID | None:
    """Keep one page. Its source when it is new and may go live now, else None."""
    async with tenant_session(tenant_id) as session:
        if not await _site_stands(session, site_id):
            raise _SiteGoneError
        key = address_key(found.url)
        for link in await _links(session, site_id):
            if address_key(link.url) == key:
                # Linked by itself before, or added by a run of this job that was cut off.
                await session.execute(
                    text(
                        "UPDATE kb_uploads SET site_id = :site, updated_at = now() WHERE id = :id"
                    ),
                    {"site": site_id, "id": link.upload_id},
                )
                return None
        made: dict[str, Any] | None = None
        for title in (name or None, None):
            try:
                made = await create_link(
                    session,
                    tenant_id=tenant_id,
                    name=None,
                    url=found.url,
                    submitted_by=row.created_by,
                    auto_approve=bool(row.auto_approve),
                    site_id=site_id,
                    title=title,
                )
                break
            except ProblemError as refused:
                # A title may be one letter, or a name we keep for ourselves; its address is not.
                log.info("kb_site_page_not_named", extra={"code": refused.code})
        if made is None:
            return None
        source_id, upload_id = UUID(str(made["source_id"])), UUID(str(made["id"]))
        stored = await keep_words(
            session,
            tenant_id=tenant_id,
            upload_id=upload_id,
            source_id=source_id,
            sections=[(None, page.text)],
            detail=FEW_WORDS_DETAIL if page.drawn_by_script else None,
        )
        if not stored:
            await remove_uploads(session, tenant_id=tenant_id, upload_ids=[upload_id])
            return None
        await session.execute(
            text(
                "UPDATE kb_uploads SET content_digest = :digest, last_checked_at = now() "
                "WHERE id = :id"
            ),
            {"digest": found.digest, "id": upload_id},
        )
        if await session.scalar(text(_KEPT_OFF_SQL), {"site": site_id, "new": upload_id}):
            await session.execute(
                text(
                    "UPDATE kb_uploads SET calls_use = 'no', ingest_status = :done WHERE id = :id"
                ),
                {"done": UPLOAD_PROCESSED, "id": upload_id},
            )
            return None
        return source_id if row.auto_approve else None


class _SiteGoneError(Exception):
    """The site was removed while it was read."""


async def _still_to_go_live(
    session: AsyncSession, reading: _Reading, live: list[UUID]
) -> list[UUID]:
    """Those of `live` that are still there and that their owner did not keep off calls while the
    rest were added. Every page this ends with is held here, in one order and before the knowledge
    lock, as a removal and an answer about calls hold it."""
    rows = await session.execute(
        text(
            "SELECT source_id, calls_use FROM kb_uploads "
            "WHERE source_id = ANY(:live) OR id = ANY(:pages) ORDER BY id FOR UPDATE"
        ),
        {"live": live, "pages": [*reading.gone, *reading.changed]},
    )
    ready = {UUID(str(row.source_id)) for row in rows if row.calls_use != "no"}
    return [source_id for source_id in live if source_id in ready]


async def _finish(
    tenant_id: UUID, site_id: UUID, reading: _Reading, live: list[UUID], *, round_no: int
) -> str:
    """Put the pages on the agents together, drop those that are gone and say how it went."""
    goes_on = bool(reading.left) and round_no < ROUNDS_MAX
    async with tenant_session(tenant_id) as session:
        if not await _site_stands(session, site_id):
            return "gone"
        live = await _still_to_go_live(session, reading, live)
        if reading.gone:
            await remove_uploads(session, tenant_id=tenant_id, upload_ids=reading.gone)
        if live:
            await kb_service.publish_sources(session, tenant_id=tenant_id, source_ids=live)
            await session.execute(
                text(
                    "UPDATE kb_uploads SET ingest_status = :done, updated_at = now() "
                    "WHERE source_id = ANY(:ids)"
                ),
                {"done": UPLOAD_PROCESSED, "ids": live},
            )
        if reading.changed:
            # The link sweep reads each again and files its new version; it takes these first.
            await session.execute(
                text("UPDATE kb_uploads SET last_checked_at = NULL WHERE id = ANY(:ids)"),
                {"ids": reading.changed},
            )
        kept = sum(link.of_site for link in await _links(session, site_id))
        taken = await session.scalar(
            text("SELECT host FROM kb_sites WHERE host = :host AND id <> :id"),
            {"host": reading.site.key, "id": site_id},
        )
        await session.execute(
            text(
                "UPDATE kb_sites SET state = :state, detail = :detail, pages_found = "
                "CASE WHEN CAST(:first AS boolean) THEN :found ELSE GREATEST(pages_found, :found) "
                "END, "
                "home_url = :home, host = COALESCE(CAST(:host AS text), host), "
                "read_at = now(), updated_at = now() WHERE id = :id"
            ),
            {
                "id": site_id,
                "state": SITE_READING if goes_on else SITE_READY if kept else SITE_FAILED,
                "detail": None if goes_on else _said(reading, kept),
                "first": round_no == 1,
                "found": kept + len(reading.left) + reading.unanswered,
                "home": reading.home_url[:2048],
                # A site that moved to a host the client gave as well keeps the name it had.
                "host": None if taken else reading.site.key[:512],
            },
        )
        if goes_on:
            await enqueue_outbox(
                session,
                job=JOB_NAME,
                payload={
                    "tenant_id": str(tenant_id),
                    "site_id": str(site_id),
                    "round": round_no + 1,
                    "left": reading.left,
                    **{key: getattr(reading, key) for key in _CARRIED},
                },
            )
        else:
            await queue_digests(session, tenant_id=tenant_id)
    return "goes_on" if goes_on else "read"


def _said(reading: _Reading, kept: int) -> str | None:
    """What the owner should know of a reading that kept something."""
    if not kept:
        return SCRIPTED if reading.scripted else REFUSED if reading.refused else NO_WORDS
    said = []
    if reading.left or reading.out_of_time:
        said.append(STOPPED_PART_WAY)
    if (n := reading.refused) > 0:
        said.append(f"It did not let us read {n} {'page' if n == 1 else 'pages'}.")
    if (n := reading.scripted) > 0:
        pages = "1 page writes its" if n == 1 else f"{n} pages write their"
        said.append(f"{pages} words with a script, so we could not read them. Paste what they say.")
    if reading.documents:
        said.append(FILES_TOO)
    return " ".join(said) or None


async def read_kb_site(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Read one website (`kb.sites.add_site`, `read_site`), or go on with one. Not retried: its
    owner's "Read again" is the retry, and the row says so."""
    del ctx
    tenant_id = UUID(str(payload["tenant_id"]))
    site_id = UUID(str(payload["site_id"]))
    if payload.get("then"):
        return await _ask_then(tenant_id, site_id, payload)
    try:
        return await _read_site(tenant_id, site_id, payload)
    except _SiteGoneError:
        return "gone"
    except SiteNotReadError as failure:
        detail, outcome = failure.detail, "not_read"
    except Exception:
        log.exception("kb_site_failed", extra={"site_id": str(site_id)})
        detail, outcome = BROKE_OFF, "failed"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(SETTLE_SITE_SQL), {"id": site_id, "detail": detail, "still": STILL_USED}
        )
    return outcome


async def _ask_then(tenant_id: UUID, site_id: UUID, payload: dict[str, Any]) -> str:
    """Ask for the page given while its site was being read, once that reading is over."""
    from apps.api.kb.sites import read_site

    async with tenant_session(tenant_id) as session:
        state = await session.scalar(
            text("SELECT state FROM kb_sites WHERE id = :id"), {"id": site_id}
        )
        if state is None:
            return "gone"
        if state != SITE_READING:
            wanted = address_key(str(payload["then"]))
            held = await _links(session, site_id)
            if any(link.of_site and address_key(link.url) == wanted for link in held):
                return "held"
            await read_site(
                session,
                tenant_id=tenant_id,
                site_id=site_id,
                more=False,
                submitted_by=UUID(payload["by"]) if payload.get("by") else None,
                auto_approve=payload.get("auto"),
                page=str(payload["then"]),
            )
            return "asked"
    waited = int(payload.get("waited") or 0)
    if waited >= THEN_MOST:
        log.warning("kb_site_page_not_asked_for", extra={"site_id": str(site_id)})
        return "not_asked"
    await enqueue(
        "read_kb_site",
        {**payload, "waited": waited + 1},
        job_id=job_id_for(JOB_NAME, "then", str(site_id), str(uuid7())),
        _defer_by=THEN_WAIT_S,
    )
    return "waits"


async def _read_site(tenant_id: UUID, site_id: UUID, payload: dict[str, Any]) -> str:
    round_no = int(payload.get("round") or 1)
    async with tenant_session(tenant_id) as session:
        row = (await session.execute(text(_SITE_SQL), {"id": site_id})).first()
        if row is None:
            return "gone"
        if row.state != SITE_READING:
            return "already_read"
        held = await _links(session, site_id)
    home = str(row.home_url)
    if round_no > 1:
        reading = await _go_on(home, payload)
    else:
        front = front_page_of(home)
        # The page whose address was given, now or when the site was first added.
        given = str(payload.get("page") or home)
        reading = await _look(
            home,
            held=held,
            wanted=min(int(row.pages_wanted), get_settings().site_pages_most),
            rank_first=None if address_key(front) == address_key(given) else given,
            left_out=list(row.left_out),
        )
    own = await asyncio.to_thread(
        _own_words, reading, await _stored(tenant_id, site_id) if round_no > 1 else []
    )
    # Named among all the pages read, which is what shows the part of a title that is the site's.
    names = dict(
        zip(
            (found.url for found in reading.pages),
            names_of([(found.page.title, found.page.heading) for found in reading.pages]),
            strict=True,
        )
    )
    live: list[UUID] = []
    for found, page in own:
        added = await _add(tenant_id, site_id, found, page, names[found.url], row)
        live += [added] if added is not None else []
    outcome = await _finish(tenant_id, site_id, reading, live, round_no=round_no)
    log.info(
        "kb_site_read",
        extra={
            "site_id": str(site_id),
            "round": round_no,
            "pages": len(own),
            "gone": len(reading.gone),
            "refused": reading.refused,
            "outcome": outcome,
        },
    )
    return outcome


__all__ = [
    "JOB_NAME",
    "SETTLE_STALE_SITES_SQL",
    "SETTLE_WORDS",
    "SiteNotReadError",
    "read_kb_site",
]
