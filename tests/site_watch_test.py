"""A part of our own site that is away is told, and its return too (`workers/site_watch.py`)."""

from __future__ import annotations

from collections.abc import Iterator

import httpx
import pytest
from apps.api.core.settings import get_settings
from apps.workers import site_watch

DASHBOARD = site_watch.PARTS["dashboard"]


class Site:
    """Every part answers 200 but those in `away`."""

    def __init__(self) -> None:
        self.away: dict[str, int | Exception] = {}
        self.clock = 1000.0

    def __call__(self, request: httpx.Request) -> httpx.Response:
        found = self.away.get(str(request.url), 200)
        if isinstance(found, Exception):
            raise found
        return httpx.Response(found)


@pytest.fixture
def site(monkeypatch: pytest.MonkeyPatch) -> Iterator[Site]:
    site = Site()
    real = httpx.AsyncClient
    monkeypatch.setattr(
        site_watch.httpx,
        "AsyncClient",
        lambda **kw: real(**kw, transport=httpx.MockTransport(site)),
    )
    monkeypatch.setattr(site_watch.time, "monotonic", lambda: site.clock)
    monkeypatch.setattr(get_settings(), "app_env", "prod")
    monkeypatch.setattr(site_watch, "_away_since", {})
    monkeypatch.setattr(site_watch, "_told", {})
    yield site


@pytest.fixture
def told(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    said: list[str] = []
    monkeypatch.setattr(
        site_watch, "alert", lambda stage, code, *, detail, episode: said.append(detail)
    )
    monkeypatch.setattr(
        site_watch, "resolve_alert", lambda stage, code, *, episode: said.append(f"over {episode}")
    )
    return said


@pytest.mark.parametrize("wrong", [502, 522, httpx.ConnectTimeout("no answer")])
async def test_a_part_that_stays_away_is_told_and_so_is_its_return(
    site: Site, told: list[str], wrong: int | Exception
) -> None:
    assert await site_watch.watch_site({}) == "ok"
    told.clear()  # The first good look closes what the process before this one may have raised.

    site.away[DASHBOARD] = wrong
    for _ in range(2):
        assert await site_watch.watch_site({}) == "away: dashboard"
        site.clock += 120
    assert told == [], "a release swaps a part in less time than this"
    await site_watch.watch_site({})
    assert len(told) == 1 and told[0].startswith("dashboard: no page of the site opens")

    site.away.clear()
    assert await site_watch.watch_site({}) == "ok"
    assert await site_watch.watch_site({}) == "ok"
    assert told[1:] == ["over dashboard"]


@pytest.mark.parametrize(
    ("inside", "says"),
    [
        (307, "the web process answered (status 307)"),
        (502, "the web process was away (status 502)"),
        (httpx.ReadTimeout("silent"), "the web process said nothing"),
        (403, "would not say whether the web process answers (403)"),
        (httpx.ConnectError("refused"), "could not be asked for it (ConnectError)"),
    ],
)
async def test_the_alarm_says_whether_the_web_process_itself_answers(
    site: Site, told: list[str], inside: int | Exception, says: str
) -> None:
    site.away = {DASHBOARD: 522, site_watch._INSIDE: inside}
    for _ in range(3):
        await site_watch.watch_site({})
        site.clock += 120
    [said] = [line for line in told if line.startswith("dashboard")]
    assert says in said
    assert ("look at Cloudflare" in said) is (inside == 307)


async def test_a_page_that_asks_for_a_person_is_an_answer(site: Site, told: list[str]) -> None:
    site.away[DASHBOARD] = 403
    assert await site_watch.watch_site({}) == "ok"


async def test_only_production_is_asked(site: Site, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "app_env", "local")
    site.away[DASHBOARD] = AssertionError("asked")
    assert await site_watch.watch_site({}) == "not_production"
