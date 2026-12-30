"""Our own site, asked every other minute whether it answers.

Every other alarm is raised from inside a part that is up. A web server that did not come back, an
api that dies at its start, nginx or Cloudflare refusing everybody: nobody was told but by a client.
The two processes watch each other (the api says when the workers stop, `reliability/workers_beat`)
and the host watches both when they are gone together (`scripts/backup/backup-health.sh`).

The pages and the api are asked at their public addresses, so the whole way a client comes is in the
answer. voice-runtime's public name serves no health page (`infra/nginx/whyb.conf.template`), so it
is asked inside the server, by its Compose name.

A dashboard found away is asked for once more from inside, of the server's own nginx: the web
process stopped, or it answers and the road to it is closed. They are mended in different places.
"""

from __future__ import annotations

import time
from typing import Any, Final

import httpx

from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.console_links import CONSOLE_BASE, DOMAIN
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings

log = get_logger(__name__)

ALARM: Final = "site_unreachable"
WATCH_MINUTES: Final = set(range(0, 60, 2))
#: Longer than a release takes to swap a part, so three looks in a row must find it away.
AWAY_FOR_S: Final = 230.0
_TIMEOUT: Final = httpx.Timeout(10.0)

#: What is asked, by the name the alarm gives it.
PARTS: Final[dict[str, str]] = {
    "dashboard": f"{CONSOLE_BASE}/",
    "api": f"https://api.{DOMAIN}/healthz/live",
    "calls": "http://voice-runtime:8100/healthz/live",
}
_SAYS: Final[dict[str, str]] = {
    "dashboard": "no page of the site opens for clients",
    "api": "the dashboard opens and can load and save nothing, and our call loop can open no call",
    "calls": "the service that answers the phone company is away, so callers get their backup "
    "phone or a busy line",
}

#: The dashboard, asked of this server's nginx without Cloudflare. A page and not `/`, which nginx
#: answers by itself.
_INSIDE: Final = "https://host.docker.internal/c"
#: nginx's own refusals (`infra/nginx/origin-trust.conf.template`, a client certificate asked for):
#: they say nothing of the web process.
_NOT_ASKED: Final = frozenset({400, 403, 444})

#: When a part was first found away, and whether its alarm may be open, for as long as this process
#: lives. None: not known yet, because the process before this one may have raised it.
_away_since: dict[str, float] = {}
_told: dict[str, bool | None] = {}


async def _answers(client: httpx.AsyncClient, address: str) -> str | None:
    """None when it answers; otherwise what was wrong. Below 500 is an answer: Cloudflare may ask
    a server for a proof it is a person (403), and it says "your server is away" with 520 to 530."""
    try:
        response = await client.get(address)
    except httpx.HTTPError as exc:
        return type(exc).__name__
    return None if response.status_code < 500 else f"status {response.status_code}"


async def _from_inside() -> str:
    """What the web process says when it is asked inside the server. Never raises."""
    host = CONSOLE_BASE.removeprefix("https://")
    try:
        # Unverified: Cloudflare's Origin CA signed the certificate, which no public list knows.
        # The question carries nothing and does not leave the server; only an answer counts.
        async with httpx.AsyncClient(timeout=_TIMEOUT, verify=False) as client:
            response = await client.get(
                _INSIDE, headers={"Host": host}, extensions={"sni_hostname": host}
            )
    except httpx.ReadTimeout:
        return "Asked inside the server, the web process said nothing."
    except httpx.HTTPError as exc:
        return f"nginx on the server could not be asked for it ({type(exc).__name__})."
    status = response.status_code
    if status in _NOT_ASKED:
        return f"nginx on the server would not say whether the web process answers ({status})."
    if status >= 500:
        return (
            f"Asked inside the server at that moment, the web process was away (status {status})."
        )
    return (
        f"Asked inside the server at that moment, the web process answered (status {status}): "
        "look at Cloudflare and the network, not at the web process."
    )


async def watch_site(ctx: dict[str, Any]) -> str:
    del ctx
    if get_settings().app_env != "prod":
        return "not_production"
    away: list[str] = []
    async with httpx.AsyncClient(timeout=_TIMEOUT, follow_redirects=True) as client:
        for part, address in PARTS.items():
            wrong = await _answers(client, address)
            now = time.monotonic()
            if wrong is None:
                _away_since.pop(part, None)
                if _told.get(part) is not False:
                    resolve_alert("WORKER_STALL", ALARM, episode=part)
                _told[part] = False
                continue
            away.append(part)
            since = _away_since.setdefault(part, now)
            inside = await _from_inside() if part == "dashboard" else ""
            log.warning("site_part_away", extra={"part": part, "wrong": wrong, "inside": inside})
            if now - since < AWAY_FOR_S:
                continue
            _told[part] = True
            alert(
                "WORKER_STALL",
                ALARM,
                detail=f"{part}: {_SAYS[part]}. Asked at {address} for "
                f"{(now - since) / 60:.0f} minutes: {wrong}. {inside}".rstrip(),
                episode=part,
            )
    return "away: " + ", ".join(away) if away else "ok"


__all__ = ["ALARM", "AWAY_FOR_S", "PARTS", "WATCH_MINUTES", "watch_site"]
