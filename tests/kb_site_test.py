"""A client's website read as knowledge, through the real path (D-1348): the route's own functions,
the job, and a site that answers from memory. Nothing here opens a socket."""

from __future__ import annotations

import asyncio
import threading
import uuid
from collections.abc import Callable, Iterator
from typing import Any

import httpx
import pytest
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.inbound import lines
from apps.api.kb import service as kb_service
from apps.api.kb import sites, uploads
from apps.workers import interrupted_work, kb_ingest, kb_read, kb_site
from sqlalchemy import text
from tests.kb_read_copy_test import _slug
from tests.kb_staff_curation_test import _client, _h, _member
from tests.kb_workflow_test import _tenant_with_published_agent
from tests.two_at_once import held_until_it_waits

pytestmark = pytest.mark.rls

HOST = "https://clinic.example"
MENU = (
    '<nav><a href="/">Home</a><a href="/about-us">About</a><a href="/fees">Fees</a>'
    '<a href="/contact">Contact</a><a href="/login">Login</a></nav>'
)
OFFER = (
    '<div class="strip"><p>Free check-up for every child under twelve until the end of May</p>'
    "</div>"
)
FOOTER = (
    "<footer><p>4 Lake Road, Warangal 506001</p><p>Phone 98480 00000</p>"
    "<p>Copyright Example Clinic</p></footer>"
)


def _html(title: str, body: str) -> str:
    return (
        f"<html><head><title>{title} | Example Clinic</title></head><body>{MENU}{OFFER}"
        f"<main><h1>{title}</h1>{body}</main>{FOOTER}</body></html>"
    )


#: A small site with no sitemap and no robots.txt.
CLINIC: dict[str, Any] = {
    "/": _html("Welcome", '<p>We look after teeth and gums.</p><a href="/team.html">Team</a>'),
    "/about-us": _html("About us", "<p>Two dentists, open since the year 2004.</p>"),
    "/fees": _html("Fees", "<p>A visit costs 300 rupees and a filling costs 900 rupees.</p>"),
    "/contact": _html("Contact", "<p>Come by the lake, opposite the library.</p>"),
    "/team.html": _html("Team", '<p>Our nurse speaks Telugu and Hindi.</p><a href="/map">Map</a>'),
    "/map": _html("Map", '<p>The bus stops at the gate.</p><a href="/too-far">More</a>'),
    "/too-far": _html("Too far", "<p>Three links from the front page.</p>"),
    "/login": _html("Login", "<p>Patients sign in here to see their papers.</p>"),
}


class Web:
    """The internet as these tests have it: `pages` by address, a path standing for `HOST`'s."""

    def __init__(self) -> None:
        self.pages: dict[str, Any] = {}
        self.asked: list[str] = []
        self.agents: set[str] = set()
        self.before: Callable[[str], None] | None = None

    def site(self, pages: dict[str, Any]) -> None:
        self.pages |= {(p if "://" in p else HOST + p): answer for p, answer in pages.items()}

    async def answer(self, request: httpx.Request) -> httpx.Response:
        url = str(request.url)
        self.asked.append(url)
        self.agents.add(request.headers["user-agent"])
        found = self.pages.get(url)
        if found is None:
            return httpx.Response(404, text="Not found")
        if isinstance(found, httpx.Response):
            return httpx.Response(found.status_code, headers=found.headers, content=found.content)
        kind = "text/plain" if url.endswith(".txt") else "text/html; charset=utf-8"
        kind = "application/xml" if url.endswith(".xml") else kind
        return httpx.Response(200, headers={"content-type": kind}, content=str(found).encode())

    def paths(self) -> list[str]:
        return [url.removeprefix(HOST) for url in self.asked]


@pytest.fixture
def web(monkeypatch: pytest.MonkeyPatch) -> Iterator[Web]:
    internet = Web()
    monkeypatch.setattr(
        kb_ingest,
        "link_http_client",
        lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(internet.answer), follow_redirects=False
        ),
    )
    monkeypatch.setattr(kb_site, "BETWEEN_STARTS_S", 0.0)
    yield internet


async def _tenant() -> uuid.UUID:
    tenant_id, _agent = await _tenant_with_published_agent()
    return uuid.UUID(str(tenant_id))


async def _add(tenant_id: uuid.UUID, url: str = HOST, *, auto: bool = True) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return await sites.add_site(
            session, tenant_id=tenant_id, url=url, submitted_by=None, auto_approve=auto
        )


async def _job(tenant_id: uuid.UUID, site_id: object, **more: Any) -> str:
    return await kb_site.read_kb_site(
        {}, {"tenant_id": str(tenant_id), "site_id": str(site_id), **more}
    )


async def _site(tenant_id: uuid.UUID, site_id: Any) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return await sites.get_site(session, site_id)


async def _read(tenant_id: uuid.UUID, url: str = HOST, *, auto: bool = True) -> dict[str, Any]:
    site = await _add(tenant_id, url, auto=auto)
    await _job(tenant_id, site["id"])
    return await _site(tenant_id, site["id"])


async def _again(tenant_id: uuid.UUID, site_id: Any, *, more: bool = False) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        await sites.read_site(session, tenant_id=tenant_id, site_id=site_id, more=more)
    await _job(tenant_id, site_id)
    return await _site(tenant_id, site_id)


async def _words(tenant_id: uuid.UUID) -> dict[str, str]:
    """What is stored of each page, by its address on the site."""
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT u.source_url, string_agg(d.content, E'\\n\\n' ORDER BY d.idx) AS words "
                "FROM kb_uploads u JOIN kb_documents d ON d.source_id = u.source_id "
                "JOIN kb_sources s ON s.id = u.source_id "
                "WHERE u.source_kind = 'url' AND s.status <> 'archived' GROUP BY u.id"
            )
        )
        return {str(row.source_url).removeprefix(HOST): str(row.words) for row in rows}


# --- finding and keeping ------------------------------------------------------------------


async def test_a_small_site_with_no_sitemap_is_read_from_its_links(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The front page's links and theirs; signing in and a third link away are not read. What
    every page says is kept once, with the front page, and all of it is live at once, for one
    refresh of the agents."""
    web.site(CLINIC)
    refreshed: list[object] = []
    refresh = kb_service._refresh_agents

    async def counted(session: Any, *, tenant_id: Any) -> int:
        refreshed.append(tenant_id)
        return await refresh(session, tenant_id=tenant_id)

    monkeypatch.setattr(kb_service, "_refresh_agents", counted)
    tenant_id = await _tenant()
    site = await _read(tenant_id, "clinic.example")

    assert (site["state"], site["detail"], site["host"]) == ("ready", None, "clinic.example")
    assert (site["pages_read"], site["pages_found"], site["can_read_more"]) == (6, 6, False)
    assert {(p["name"], p["url"].removeprefix(HOST)) for p in site["pages"]} == {
        ("Welcome", "/"), ("About us", "/about-us"), ("Fees", "/fees"), ("Contact", "/contact"),
        ("Team", "/team.html"), ("Map", "/map"),
    }  # fmt: skip
    assert "/login" not in web.paths() and "/too-far" not in web.paths()
    assert web.agents == {"WhybBot/1.0 (+https://whybvoice.com)"}

    assert refreshed == [tenant_id]

    words = await _words(tenant_id)
    assert words["/"] == (
        "Free check-up for every child under twelve until the end of May\n\nWelcome\n\n"
        "We look after teeth and gums.\n\nTeam\n\n"
        "Contact\nTelephone: 98480 00000\nAddress: 4 Lake Road, Warangal 506001"
    )
    assert words["/fees"] == ("Fees\n\nA visit costs 300 rupees and a filling costs 900 rupees.")
    async with tenant_session(tenant_id) as session:
        rows = [r for r in await uploads.list_uploads(session) if r["site_id"] == site["id"]]
        queued = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = 'ingest_kb_source' "
                "AND payload ->> 'tenant_id' = :t"
            ),
            {"t": str(tenant_id)},
        )
    assert len(rows) == 6 and all(row["is_live"] for row in rows)
    assert {(r["ingest_status"], r["read_state"]) for r in rows} == {("processed", "ready")}
    assert queued == 0, "no page is asked for a second time"


async def test_a_sitemap_index_names_pages_the_front_page_does_not(web: Web) -> None:
    ns = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
    web.site(
        {
            "/": _html("Welcome", "<p>We look after teeth and gums here.</p>").replace(MENU, ""),
            "/robots.txt": f"User-agent: *\nDisallow: /secret\nSitemap: {HOST}/maps.xml",
            "/maps.xml": f"<sitemapindex {ns}><sitemap><loc>{HOST}/pages.xml</loc></sitemap>"
            "<sitemap><loc>https://elsewhere.example/a.xml</loc></sitemap></sitemapindex>",
            "/pages.xml": f"<urlset {ns}>"
            + "".join(
                f"<url><loc>{HOST}{path}</loc></url>"
                for path in ("/implants", "/secret/prices", "/photo.png", "/implants#top")
            )
            + "</urlset>",
            "/implants": _html("Implants", "<p>One implant costs 25,000 rupees.</p>"),
            "/secret/prices": _html("Secret", "<p>Not for programs to read at all.</p>"),
        }
    )
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    assert {p["url"].removeprefix(HOST) for p in site["pages"]} == {"/", "/implants"}
    assert not {"/secret/prices", "/photo.png", "/a.xml"} & set(web.paths())


async def test_a_doctor_list_gives_three_pages_and_the_rest_can_be_read_later(web: Web) -> None:
    doctors = {
        f"/doctors/dr-{n}": _html(f"Dr {n}", f"<p>Doctor {n} sees patients on day {n}.</p>")
        for n in "abcdefghij"
    }
    links = "".join(f'<a href="{path}">Doctor</a>' for path in doctors)
    web.site(CLINIC | doctors | {"/": _html("Welcome", f"<p>We look after teeth.</p>{links}")})
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    of_doctors = [p for p in site["pages"] if "/doctors/" in p["url"]]
    assert len(of_doctors) == 3
    assert not site["can_read_more"]


async def test_the_pages_wanted_first_are_read_and_more_on_asking(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "site_pages_first", 3)
    monkeypatch.setattr(get_settings(), "site_pages_most", 5)
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    assert (site["pages_read"], site["can_read_more"]) == (3, True)
    assert {p["name"] for p in site["pages"]} == {"Welcome", "About us", "Fees"}
    assert site["pages_found"] >= 5

    site = await _again(tenant_id, site["id"], more=True)
    assert (site["pages_read"], site["can_read_more"]) == (5, False)
    words = await _words(tenant_id)
    new = {"/contact", "/team.html", "/map"} & set(words)
    assert len(new) == 2 and not any("Free check-up" in words[path] for path in new)


async def test_first_above_most_is_held_to_most(web: Web, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "site_pages_first", 5)
    monkeypatch.setattr(get_settings(), "site_pages_most", 2)
    web.site(CLINIC)
    assert (await _read(await _tenant()))["pages_read"] == 2


async def test_one_page_at_two_addresses_is_kept_once(web: Web) -> None:
    about = _html("About us", f"<p>{'Two dentists, open since the year 2004. ' * 4}</p>")
    links = "".join(
        f'<a href="{path}">x</a>'
        for path in ("/About-Us.html", "/aboutus.html", "/copy", "/moved", "/home", "/fees?ref=1")
    )
    web.site(
        {
            "/": _html("Welcome", f"<p>We look after teeth and gums.</p>{links}"),
            "/About-Us.html": about,
            "/aboutus.html": about.replace("</main>", "<p>Now also on Sunday.</p></main>"),
            "/copy": about,
            "/moved": httpx.Response(301, headers={"location": "/fees"}),
            "/home": httpx.Response(302, headers={"location": "/"}),
            "/fees": CLINIC["/fees"],
            "/fees?ref=1": CLINIC["/fees"],
        }
    )
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    assert sorted(p["name"] for p in site["pages"]) == ["About us", "Fees", "Welcome"]


async def test_a_page_linked_by_itself_before_is_the_sites_and_not_doubled(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        alone = await uploads.create_link(
            session,
            tenant_id=tenant_id,
            name="Our prices",
            url=f"{HOST}/fees/",
            submitted_by=None,
            auto_approve=True,
        )
    web.site({"/fees/": CLINIC["/fees"]})
    await kb_ingest.ingest_kb_source(
        {}, {"tenant_id": str(tenant_id), "source_id": str(alone["source_id"])}
    )
    site = await _read(tenant_id)
    fees = [p for p in site["pages"] if "fees" in p["url"]]
    assert [(p["name"], p["upload_id"]) for p in fees] == [("Our prices", alone["id"])]
    assert site["pages_read"] == 6


async def test_a_telugu_site_is_ranked_and_named_in_telugu(web: Web) -> None:
    page = "/%E0%B0%A7%E0%B0%B0%E0%B0%B2%E0%B1%81"
    web.site(
        {
            "/": "<title>స్వాగతం</title><p>మేము పళ్ళకు చికిత్స చేస్తాము, ప్రతి రోజు.</p>"
            "<a href='/ధరలు'>ధరలు</a><a href='/x'>లాగిన్</a>",
            page: "<title>ధరలు</title><p>మొదటి సందర్శన ధర మూడు వందల రూపాయలు మాత్రమే.</p>",
        }
    )
    site = await _read(await _tenant())
    assert [p["name"] for p in site["pages"]] == ["స్వాగతం", "ధరలు"]
    assert f"{HOST}/x" not in web.asked


# --- what a site may refuse, and what we refuse -------------------------------------------


async def test_a_site_that_sends_us_to_a_private_address_is_not_followed(web: Web) -> None:
    inward = httpx.Response(302, headers={"location": "http://169.254.169.254/latest/"})
    web.site({"/": inward})
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    assert (site["state"], site["detail"]) == ("failed", kb_site.NOT_OPENED)
    web.site(CLINIC | {"/fees": inward})
    site = await _again(tenant_id, site["id"])
    assert site["pages_read"] == 5
    assert not any("169.254" in url for url in web.asked)


async def test_a_private_address_is_refused_when_it_is_given() -> None:
    tenant_id = await _tenant()
    for url in ("http://10.0.0.4", "169.254.169.254", "ftp://clinic.example", "https://"):
        with pytest.raises(ProblemError) as refused:
            await _add(tenant_id, url)
        assert refused.value.code == "kb_site_refused"


@pytest.mark.parametrize(
    ("pages", "detail"),
    [
        ({"/robots.txt": "User-agent: *\nDisallow: /"}, kb_site.KEEPS_OUT),
        ({"/robots.txt": httpx.Response(503)}, kb_site.NOT_OPENED),
        ({"/": httpx.Response(403)}, kb_site.REFUSED),
        ({"/": httpx.Response(429)}, kb_site.REFUSED),
        ({"/": httpx.Response(503, headers={"cf-mitigated": "challenge"})}, kb_site.REFUSED),
        ({"/": "<title>Just a moment...</title><p>Checking your browser</p>"}, kb_site.REFUSED),
        ({"/": "<div id=root></div><script src=/app.js></script>"}, kb_site.SCRIPTED),
        ({"/": httpx.Response(200, content=b"%PDF-1.7 x")}, kb_site.NOT_OPENED),
        ({"/": httpx.Response(500)}, kb_site.NOT_OPENED),
        ({"/": "<p></p>"}, kb_site.NO_WORDS),
    ],
)
async def test_what_cannot_be_read_is_said_and_never_worked_around(
    web: Web, pages: dict[str, Any], detail: str
) -> None:
    web.site(pages)
    if "/robots.txt" in pages:
        web.site({"/": CLINIC["/"]})
    site = await _read(await _tenant())
    assert (site["state"], site["detail"], site["pages"]) == ("failed", detail, [])


async def test_a_site_that_starts_refusing_is_left_alone(web: Web) -> None:
    web.site(CLINIC | {"/about-us": httpx.Response(429), "/fees": httpx.Response(429)})
    site = await _read(await _tenant())
    assert site["state"] == "ready"
    assert "did not let us read" in site["detail"]
    assert len(web.asked) <= 7, "it was asked on after it said there were too many requests"


async def test_pages_drawn_by_a_script_and_files_are_said(web: Web) -> None:
    pages = CLINIC | {"/fees": "<div id=app></div><script src=/app.js></script>"}
    web.site(pages | {"/": CLINIC["/"].replace("</main>", '<a href="/list.pdf">List</a></main>')})
    site = await _read(await _tenant())
    assert site["pages_read"] == 5
    assert "1 page writes its words with a script" in site["detail"]
    assert kb_site.FILES_TOO in site["detail"]


async def test_a_site_on_http_alone_and_one_that_moved_are_read(web: Web) -> None:
    web.site({f"http://old.example{p}": CLINIC[p] for p in ("/", "/fees")})
    tenant_id = await _tenant()
    site = await _read(tenant_id, "old.example")
    assert (site["home_url"], site["pages_read"]) == ("http://old.example/", 2)

    web.site(CLINIC | {"https://was.example/": httpx.Response(301, headers={"location": HOST})})
    site = await _read(tenant_id, "https://was.example/")
    assert (site["host"], site["pages_read"]) == ("clinic.example", 6)


async def test_the_page_whose_address_was_given_is_read_with_its_site(web: Web) -> None:
    web.site(CLINIC | {"/offers/may": _html("May", "<p>Whitening costs 1,500 rupees in May.</p>")})
    site = await _read(await _tenant(), f"{HOST}/offers/may?utm_source=x")
    assert site["home_url"] == f"{HOST}/"
    assert f"{HOST}/offers/may" in {p["url"] for p in site["pages"]}


# --- bounds -------------------------------------------------------------------------------


async def test_what_one_job_does_not_reach_a_further_one_reads(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _add(tenant_id)
    now = [0.0]
    monkeypatch.setattr(kb_site, "_clock", lambda: now[0])
    seen = web.answer

    async def slow(request: httpx.Request) -> httpx.Response:
        # The front page, its rules and its maps are answered at once; each page takes a minute.
        if str(request.url) in {HOST + p for p in ("/about-us", "/fees", "/contact")}:
            now[0] += 70
        return await seen(request)

    monkeypatch.setattr(web, "answer", slow)
    assert await _job(tenant_id, site["id"]) == "goes_on"
    half = await _site(tenant_id, site["id"])
    assert half["state"] == "reading" and 0 < half["pages_read"] < 6
    async with tenant_session(tenant_id) as session:
        payload = await session.scalar(
            text(
                "SELECT payload FROM outbox_messages WHERE job = 'read_kb_site' "
                "AND payload ->> 'site_id' = :s AND payload ? 'round'"
            ),
            {"s": str(site["id"])},
        )
    assert payload["round"] == 2 and payload["left"]
    asked = len(web.asked)
    assert await kb_site.read_kb_site({}, payload) == "read"
    whole = await _site(tenant_id, site["id"])
    assert (whole["state"], whole["pages_read"]) == (
        "ready",
        half["pages_read"] + len(payload["left"]),
    )
    assert len(web.asked) == asked + 1 + len(payload["left"]), "only the rules and what was left"
    words = await _words(tenant_id)
    assert not any("Free check-up" in said for path, said in words.items() if path != "/")


async def test_the_requests_are_a_second_apart_and_the_bytes_are_bounded(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    waits: list[float] = []

    async def sleep(seconds: float) -> None:
        waits.append(seconds)

    monkeypatch.setattr(kb_site, "BETWEEN_STARTS_S", 1.0)
    monkeypatch.setattr(kb_site.asyncio, "sleep", sleep)
    web.site({"/a": "x" * 700})
    visit = kb_site._Visit(until=kb_site._clock() + 60, bytes_left=1_000)
    assert (await visit.open(f"{HOST}/a")) is not None
    assert visit.bytes_left == 300
    big = await visit.open(f"{HOST}/a")
    assert big is not None and big.body is None, "past what is left of the site's share"
    assert len(waits) == 1 and 0.5 < waits[0] <= 1.0


# --- reading again, removing, breaking off -------------------------------------------------


async def test_reading_again_adds_what_is_new_and_drops_what_is_gone(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    before = {p["url"]: p["upload_id"] for p in site["pages"]}
    web.site(
        {
            "/": CLINIC["/"].replace("</main>", '<a href="/braces">Braces</a></main>'),
            "/braces": _html("Braces", "<p>Braces cost 30,000 rupees in all.</p>"),
            "/contact": httpx.Response(410),
            "/map": httpx.Response(302, headers={"location": "/"}),
            "/team.html": httpx.Response(500),
            "/fees": CLINIC["/fees"].replace("900", "950"),
        }
    )
    site = await _again(tenant_id, site["id"])
    paths = {p["url"].removeprefix(HOST) for p in site["pages"]}
    assert paths == {"/", "/about-us", "/fees", "/team.html", "/braces"}
    assert all(p["upload_id"] == before[p["url"]] for p in site["pages"] if p["url"] in before)
    async with tenant_session(tenant_id) as session:
        due = await session.execute(
            text("SELECT source_url FROM kb_uploads WHERE last_checked_at IS NULL")
        )
        assert set(due.scalars()) == {f"{HOST}/", f"{HOST}/fees"}, "what changed is re-read next"


async def test_a_page_its_owner_removed_does_not_come_back(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    fees = next(p for p in site["pages"] if p["url"] == f"{HOST}/fees")
    async with tenant_session(tenant_id) as session:
        await uploads.remove_upload(session, tenant_id=tenant_id, upload_id=fees["upload_id"])
    site = await _again(tenant_id, site["id"])
    paths = {p["url"].removeprefix(HOST) for p in site["pages"]}
    assert "/fees" not in paths and "/contact" in paths


async def test_a_changed_page_stays_the_sites_and_keeps_only_its_own_words(web: Web) -> None:
    """The link sweep's own re-reading of a page of a site."""
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    fees = next(p for p in site["pages"] if p["name"] == "Fees")

    async def checked() -> bool:
        async with tenant_session(tenant_id) as session:
            digest = await session.scalar(
                text("SELECT content_digest FROM kb_uploads WHERE id = :u"),
                {"u": fees["upload_id"]},
            )
            await session.execute(
                text("UPDATE kb_uploads SET calls_use = 'yes' WHERE id = :u"),
                {"u": fees["upload_id"]},
            )
        return await kb_ingest._recheck_link(
            upload_id=fees["upload_id"],
            tenant_id=tenant_id,
            url=fees["url"],
            known_digest=digest,
            name="Fees",
        )

    assert not await checked()
    again = next(p for p in (await _site(tenant_id, site["id"]))["pages"] if p["name"] == "Fees")
    assert again["read_state"] == "ready", "a page that did not change is not read again"

    web.site({"/fees": CLINIC["/fees"].replace("900", "950")})
    assert await checked()
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT u.source_id, u.site_id, u.calls_use FROM kb_uploads u "
                    "JOIN kb_sources s ON s.id = u.source_id WHERE s.name = 'Fees' "
                    "ORDER BY s.version DESC LIMIT 1"
                )
            )
        ).one()
        await kb_service.approve_source(session, source_id=row.source_id, approved_by=None)
    assert (row.site_id, row.calls_use) == (site["id"], "yes")
    outcome = await kb_ingest.ingest_kb_source(
        {}, {"tenant_id": str(tenant_id), "source_id": str(row.source_id)}
    )
    assert outcome == "published:v2"
    assert (await _words(tenant_id))["/fees"] == (
        "Fees\n\nA visit costs 300 rupees and a filling costs 950 rupees."
    )
    assert (await _site(tenant_id, site["id"]))["pages_read"] == 6


async def test_removing_a_site_takes_every_page_and_leaves_none_loose(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    async with tenant_session(tenant_id) as session:
        assert await sites.remove_site(session, tenant_id=tenant_id, site_id=site["id"]) == 6
    async with tenant_session(tenant_id) as session:
        assert await uploads.list_uploads(session) == []
        assert await sites.list_sites(session) == []
        with pytest.raises(ProblemError) as absent:
            await sites.remove_site(session, tenant_id=tenant_id, site_id=site["id"])
    assert absent.value.status == 404
    assert await _job(tenant_id, site["id"]) == "gone"


async def test_a_page_is_not_added_to_a_site_removed_meanwhile(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _add(tenant_id)
    async with tenant_session(tenant_id) as session:
        row = (await session.execute(text(kb_site._SITE_SQL), {"id": site["id"]})).one()
        await sites.remove_site(session, tenant_id=tenant_id, site_id=site["id"])
    found = kb_site._Found(f"{HOST}/fees", kb_site.read_page(CLINIC["/fees"].encode()), "d")
    with pytest.raises(kb_site._SiteGoneError):
        await kb_site._add(tenant_id, site["id"], found, found.page, "Fees", row)
    assert await _words(tenant_id) == {}


async def test_an_operators_site_waits_for_review(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id, auto=False)
    async with tenant_session(tenant_id) as session:
        rows = await uploads.list_uploads(session)
    assert site["pages_read"] == 6
    assert {(row["review_state"], row["is_live"]) for row in rows} == {("pending_approval", False)}


async def test_the_same_host_is_one_site_and_an_account_holds_ten(web: Web) -> None:
    tenant_id = await _tenant()
    first = await _add(tenant_id, "http://www.clinic.example/fees")
    assert (await _add(tenant_id, "clinic.example"))["id"] == first["id"]
    for n in range(sites.MAX_SITES - 1):
        await _add(tenant_id, f"https://site{n}.example")
    with pytest.raises(ProblemError) as full:
        await _add(tenant_id, "https://another.example")
    assert full.value.code == "kb_sites_full"
    async with tenant_session(tenant_id) as session:
        queued = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = 'read_kb_site' "
                "AND payload ->> 'site_id' = :s"
            ),
            {"s": str(first["id"])},
        )
    assert queued == 1, "a site being read is not read twice at once"


async def test_a_reading_that_breaks_off_is_said_and_can_be_done_again(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _add(tenant_id)

    async def broken(*_: Any, **__: Any) -> None:
        raise RuntimeError

    with monkeypatch.context() as patch:
        patch.setattr(kb_site, "_look", broken)
        assert await _job(tenant_id, site["id"]) == "failed"
    failed = await _site(tenant_id, site["id"])
    assert (failed["state"], failed["detail"]) == ("failed", kb_site.BROKE_OFF)
    assert (await _again(tenant_id, site["id"]))["state"] == "ready"


async def test_a_site_whose_worker_was_killed_does_not_stay_being_read(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _add(tenant_id)

    async def only_this(_now: Any) -> list[uuid.UUID]:
        return [tenant_id]

    monkeypatch.setattr(interrupted_work, "tenants_with_recent_work", only_this)

    async def after(statement: str) -> str:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE kb_sites SET updated_at = now() - interval '1 hour' WHERE id = :s"),
                {"s": site["id"]},
            )
            if statement:
                await session.execute(text(statement), {"s": str(site["id"])})
        await interrupted_work.end_interrupted_work({})
        return str((await _site(tenant_id, site["id"]))["state"])

    assert await after("") == "reading", "its job has not run yet, so it is not lost"
    assert (
        await after(
            "UPDATE outbox_messages SET status = 'published', consumed_at = now() "
            "WHERE job = 'read_kb_site' AND payload ->> 'site_id' = :s"
        )
        == "failed"
    )


async def test_a_neighbours_site_is_not_there(web: Web) -> None:
    web.site(CLINIC)
    mine, theirs = await _tenant(), await _tenant()
    site = await _read(mine)
    async with tenant_session(theirs) as session:
        assert await sites.list_sites(session) == []
        assert await session.scalar(text("SELECT count(*) FROM kb_sites")) == 0
        for act in (
            sites.get_site(session, site["id"]),
            sites.read_site(session, tenant_id=theirs, site_id=site["id"], more=True),
            sites.remove_site(session, tenant_id=theirs, site_id=site["id"]),
        ):
            with pytest.raises(ProblemError) as absent:
                await act
            assert absent.value.status == 404
    assert (await _site(mine, site["id"]))["pages_read"] == 6


async def test_a_link_alone_that_a_script_draws_tells_its_owner_what_to_do(web: Web) -> None:
    web.site({"/fees": "<div id=app>Loading</div><script src=/app.js></script>"})
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        made = await uploads.create_link(
            session,
            tenant_id=tenant_id,
            name="Fees",
            url=f"{HOST}/fees",
            submitted_by=None,
            auto_approve=True,
        )
        source_id = uuid.UUID(str(made["source_id"]))
        outcome = await kb_read.read_saved_copy(session, tenant_id=tenant_id, source_id=source_id)
        row = await uploads.get_upload(session, made["id"])
    assert (outcome, row["read_detail"]) == ("failed", kb_read.SCRIPT_PAGE_DETAIL)


async def test_the_routes_answer_as_agreed_and_each_write_is_audited(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    slug = await _slug(tenant_id)
    user, owner = await _member(tenant_id, "owner")
    _staff, staff = await _member(tenant_id, "staff")
    async with _client() as http:
        for method, path in (("POST", ""), ("POST", f"/{uuid.uuid4()}/read")):
            refused = await http.request(
                method, f"/v1/kb/sites{path}", json={"url": HOST}, headers=_h(staff, slug)
            )
            assert refused.status_code == 403
        added = await http.post("/v1/kb/sites", json={"url": HOST}, headers=_h(owner, slug))
        assert added.status_code == 201
        site = added.json()
        assert (site["state"], site["pages"], site["digest_state"]) == ("reading", [], None)
        await _job(tenant_id, site["id"])
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE kb_sites SET digest = CAST(:d AS jsonb), digest_state = 'ready'"),
                {
                    "d": '{"about": "A dental clinic.", "written_for": "callers", "private": false,'
                    ' "points": [{"topic": "price", "text": "A visit costs 300 rupees."}],'
                    ' "of": "x"}'
                },
            )
        listed = (await http.get("/v1/kb/sites", headers=_h(staff, slug))).json()
        assert [(s["id"], s["state"], s["pages_read"]) for s in listed] == [
            (site["id"], "ready", 6)
        ]
        assert listed[0]["digest"] == {
            "about": "A dental clinic.",
            "written_for": "callers",
            "private": False,
            "points": [{"topic": "price", "text": "A visit costs 300 rupees."}],
        }
        files = (await http.get("/v1/kb/uploads", headers=_h(owner, slug))).json()
        assert {row["site_id"] for row in files} == {site["id"]}
        again = await http.post(
            f"/v1/kb/sites/{site['id']}/read", json={"more": True}, headers=_h(owner, slug)
        )
        assert (again.status_code, again.json()["state"]) == (200, "reading")
        page = f"/v1/kb/uploads/{files[0]['id']}/use-on-calls"
        refused = await http.put(page, json={"use": False}, headers=_h(staff, slug))
        assert refused.status_code == 403
        for use, live in ((False, False), (True, True)):
            answered = await http.put(page, json={"use": use}, headers=_h(owner, slug))
            assert answered.status_code == 200, answered.text
            told = answered.json()
            assert (told["calls_use"], told["is_live"]) == ("yes" if use else "no", live)
            assert told["review_state"] == "approved"
            sources = (await http.get("/v1/kb/sources", headers=_h(owner, slug))).json()
            kept = [s["name"] for s in sources if s["kept_off_calls"]]
            assert kept == ([] if use else [files[0]["name"]])
        first_run = (await http.get("/v1/first-run", headers=_h(owner, slug))).json()
        assert [s["host"] for s in first_run["websites"]] == [site["host"]]
        gone = await http.delete(f"/v1/kb/sites/{site['id']}", headers=_h(owner, slug))
        assert (gone.status_code, gone.content) == (204, b"")
        assert (await http.get("/v1/kb/uploads", headers=_h(owner, slug))).json() == []
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT action, actor_id, object_id FROM audit_log "
                "WHERE tenant_id = :t AND action LIKE 'kb.site%' ORDER BY at, id"
            ),
            {"t": tenant_id},
        )
        assert [(r.action, str(r.actor_id), str(r.object_id)) for r in rows] == [
            (action, str(user), site["id"])
            for action in ("kb.site_added", "kb.site_read", "kb.site_removed")
        ]


async def test_a_page_of_endless_links_costs_a_bounded_look(web: Web) -> None:
    """The menu and the footer of such a page are still followed."""
    endless = "".join(f'<a href="/shop/item{n}z">w</a>' for n in range(30_000))
    web.site(CLINIC | {"/": CLINIC["/"].replace("</main>", f"{endless}</main>")})
    web.site({"/": web.pages[f"{HOST}/"].replace("</footer>", '<a href="/map">Map</a></footer>')})
    looked: list[str] = []
    add = kb_site.Plan.add

    def counted(plan: kb_site.Plan, url: str, words: str = "", *, depth: int) -> None:
        looked.append(url)
        add(plan, url, words, depth=depth)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(kb_site.Plan, "add", counted)
        site = await _read(await _tenant())
    assert {"/fees", "/contact", "/map"} <= {p["url"].removeprefix(HOST) for p in site["pages"]}
    assert len(looked) < 3 * kb_site.LINKS_A_PAGE


async def test_a_site_that_names_endless_sitemaps_is_read_without_them(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    ns = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"'
    many = "".join(f"\nSitemap: https://else{n}.example/a.xml" for n in range(20_000))
    maps = "".join(f"<sitemap><loc>{HOST}/m.xml?utm_id={n}</loc></sitemap>" for n in range(9_000))
    index = f"<sitemapindex {ns}>{maps}</sitemapindex>"
    web.site(CLINIC | {"/robots.txt": f"User-agent: *{many}", "/sitemap.xml": index})
    sorts: list[str] = []
    named = kb_site._is_of_no_pages

    def counted(url: str) -> bool:
        sorts.append(url)
        return named(url)

    monkeypatch.setattr(kb_site, "_is_of_no_pages", counted)
    site = await _read(await _tenant())
    assert (site["state"], site["pages_read"]) == ("ready", 6)
    assert len([url for url in web.asked if ".xml" in url]) <= kb_site.SITEMAPS
    assert f"{HOST}/sitemap.xml" in web.asked and len(sorts) < 100


async def test_a_site_that_asked_us_to_stop_is_asked_no_more_whatever_was_on_its_way(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Two pages are asked for at once: one is refused, and then the other answers."""
    web.site(CLINIC | {"/about-us": httpx.Response(429)})
    both, refused = asyncio.Event(), asyncio.Event()
    answer = web.answer

    async def in_that_order(request: httpx.Request) -> httpx.Response:
        found = await answer(request)
        if found.status_code == 429:
            await both.wait()
            refused.set()
        elif request.url.path in CLINIC.keys() - {"/"}:
            both.set()
            await refused.wait()
            await asyncio.sleep(0.05)
        return found

    monkeypatch.setattr(web, "answer", in_that_order)
    site = await _read(await _tenant())
    assert len(web.paths()[web.paths().index("/about-us") + 1 :]) == 1
    assert "did not let us read" in site["detail"]


async def test_the_address_given_is_held_to_the_sites_own_rules(web: Web) -> None:
    web.site(
        CLINIC
        | {
            "/robots.txt": "User-agent: *\nDisallow: /offers",
            "/offers/may": _html("May", "<p>Whitening costs 1,500 rupees in May.</p>"),
        }
    )
    site = await _read(await _tenant(), f"{HOST}/offers/may")
    assert "/offers/may" not in web.paths()
    assert (site["state"], site["detail"]) == ("ready", "It did not let us read 1 page.")


async def test_a_page_given_of_a_site_already_held_is_read_with_it(web: Web) -> None:
    """Even one that its owner removed before: they have asked for it now."""
    web.site(CLINIC | {"/offers/may": _html("May", "<p>Whitening costs 1,500 rupees in May.</p>")})
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    for _time in range(2):
        await _add(tenant_id, f"{HOST}/offers/may")
        async with tenant_session(tenant_id) as session:
            payload = await session.scalar(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = 'read_kb_site' "
                    "AND payload ->> 'tenant_id' = :t ORDER BY id DESC LIMIT 1"
                ),
                {"t": str(tenant_id)},
            )
        assert await kb_site.read_kb_site({}, payload) == "read"
        site = await _site(tenant_id, site["id"])
        may = [p for p in site["pages"] if p["url"] == f"{HOST}/offers/may"]
        assert len(may) == 1
        async with tenant_session(tenant_id) as session:
            await uploads.remove_upload(session, tenant_id=tenant_id, upload_id=may[0]["upload_id"])


async def test_a_page_given_while_its_site_is_being_read_is_read_after_it(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    web.site(CLINIC | {"/offers/may": _html("May", "<p>Whitening costs 1,500 rupees in May.</p>")})
    later: list[dict[str, Any]] = []

    async def enqueue(_job: str, payload: dict[str, Any], **_when: Any) -> str:
        later.append(payload)
        return "id"

    monkeypatch.setattr(kb_site, "enqueue", enqueue)
    tenant_id = await _tenant()
    site = await _add(tenant_id)
    # The home address again asks for nothing the reading does not do; this page does.
    await _add(tenant_id, HOST)
    await _add(tenant_id, f"{HOST}/offers/may")
    async with tenant_session(tenant_id) as session:
        waiting = (
            await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = 'read_kb_site' "
                    "AND payload ->> 'tenant_id' = :t AND payload ->> 'then' IS NOT NULL"
                ),
                {"t": str(tenant_id)},
            )
        ).scalars()
        (payload,) = waiting.all()
    assert (
        await kb_site.read_kb_site({}, payload) == "waits" and later[0]["then"] == payload["then"]
    )

    assert await _job(tenant_id, site["id"]) == "read"
    assert await kb_site.read_kb_site({}, later[0]) == "asked"
    assert await _job(tenant_id, site["id"], page=f"{HOST}/offers/may") == "read"
    held = [p["url"] for p in (await _site(tenant_id, site["id"]))["pages"]]
    assert held.count(f"{HOST}/offers/may") == 1
    assert await kb_site.read_kb_site({}, later[0]) == "held"


async def test_work_that_picked_a_website_is_written_from_the_pages_found_later_too(
    web: Web,
) -> None:
    web.site(CLINIC)
    tenant_id, agent_id = map(uuid.UUID, map(str, await _tenant_with_published_agent()))
    site = await _read(tenant_id)
    first = [page["source_id"] for page in site["pages"]]
    async with tenant_session(tenant_id) as session:
        line_id = await lines.create_line(
            session, tenant_id=tenant_id, agent_id=agent_id, main_task="Answer.", created_by=None
        )
        await lines.set_sources(
            session, tenant_id=tenant_id, line_id=line_id, kb_source_ids=first, created_by=None
        )
    web.site(
        {
            "/": CLINIC["/"].replace("</main>", '<a href="/braces">Braces</a></main>'),
            "/braces": _html("Braces", "<p>Braces cost 30,000 rupees in all.</p>"),
        }
    )
    now = await _again(tenant_id, site["id"])
    assert len(now["pages"]) > len(first)
    async with tenant_session(tenant_id) as session:
        picked = (await lines.read_line(session, line_id)).sources
    assert set(picked) == {page["source_id"] for page in now["pages"]}


async def test_a_page_that_leads_to_one_left_out_is_left_out_too(web: Web) -> None:
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    fees = next(p for p in site["pages"] if p["url"] == f"{HOST}/fees")
    async with tenant_session(tenant_id) as session:
        await uploads.remove_upload(session, tenant_id=tenant_id, upload_id=fees["upload_id"])
    more = '<a href="/our-prices">Prices</a><a href="/portal">Your papers</a></main>'
    web.site(
        {
            "/": CLINIC["/"].replace("</main>", more),
            "/our-prices": httpx.Response(301, headers={"location": "/fees"}),
            "/portal": httpx.Response(302, headers={"location": "/login"}),
        }
    )
    site = await _again(tenant_id, site["id"])
    paths = {p["url"].removeprefix(HOST) for p in site["pages"]}
    assert "/contact" in paths and not {"/fees", "/login"} & paths


async def test_a_page_is_compared_with_its_site_off_the_event_loop(
    web: Web, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A page of many parts takes minutes to compare, and every other job waits for the loop."""
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    fees = next(p for p in site["pages"] if p["name"] == "Fees")
    compared = kb_read.blocks_of_its_own
    on: list[bool] = []

    def noted(*args: Any) -> list[str]:
        on.append(threading.current_thread() is threading.main_thread())
        return compared(*args)

    monkeypatch.setattr(kb_read, "blocks_of_its_own", noted)
    async with tenant_session(tenant_id) as session:
        outcome = await kb_read.read_saved_copy(
            session, tenant_id=tenant_id, source_id=fees["source_id"], force=True
        )
    assert (outcome, on) == ("read", [False])


@pytest.mark.parametrize("change", ["read again", "removed"])
async def test_a_changed_page_is_filed_while_its_site_is_read_or_removed(
    web: Web, monkeypatch: pytest.MonkeyPatch, change: str
) -> None:
    """FAILS IF: the site is held against a page that names it, and waits for the page being
    checked: the owner reads "We could not finish reading this website", or Remove is refused."""
    web.site(CLINIC)
    tenant_id = await _tenant()
    site = await _read(tenant_id)
    fees = next(p for p in site["pages"] if p["name"] == "Fees")
    web.site({"/fees": CLINIC["/fees"].replace("900", "950")})
    if change == "read again":
        async with tenant_session(tenant_id) as session:
            await sites.read_site(session, tenant_id=tenant_id, site_id=site["id"], more=False)

    async def meanwhile() -> object:
        if change == "read again":
            return await _job(tenant_id, site["id"])
        async with tenant_session(tenant_id) as session:
            return await sites.remove_site(session, tenant_id=tenant_id, site_id=site["id"])

    file_it, other = kb_service.insert_source_version, list[asyncio.Task[object]]()

    async def filed(session: Any, **kwargs: Any) -> Any:
        if not other:
            other.append(await held_until_it_waits(session, meanwhile))
        return await file_it(session, **kwargs)

    monkeypatch.setattr(kb_service, "insert_source_version", filed)
    assert await kb_ingest._recheck_link(
        upload_id=fees["upload_id"],
        tenant_id=tenant_id,
        url=fees["url"],
        known_digest="as it was",
        name="Fees",
    )
    done = await other[0]
    async with tenant_session(tenant_id) as session:
        left = await session.scalar(text("SELECT count(*) FROM kb_uploads"))
    if change == "read again":
        assert done == "read" and (await _site(tenant_id, site["id"]))["state"] == "ready"
    else:
        assert left == 0, "the page filed meanwhile went too"
