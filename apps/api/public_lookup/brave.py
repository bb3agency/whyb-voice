"""Web passages from Brave Search's LLM Context (`WebSource`).

api-dashboard.search.brave.com/documentation/services/llm-context, read 20 Dec 2026: one request
is one search, at $5 for 1,000. Its terms (1 Sep 2026, 3(b)) bar keeping what it returns, so
nothing here or above caches it, logs it or writes it down.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any, Final

from apps.api.billing.plans import IST
from apps.api.public_lookup.http import ask
from apps.api.public_lookup.sources import Extract

BRAVE_URL: Final = "https://api.search.brave.com"
_PATH: Final = "/res/v1/llm/context"
#: The smallest budgets it takes, because the caller waits while the model reads the answer.
_TOKENS: Final = 1024
_PAGES: Final = 4
_QUESTION_MAX: Final = 600


def _dated(source: Any) -> date | None:
    """`age` holds the page's date four ways, the second as YYYY-MM-DD, or is empty."""
    age = source.get("age") if isinstance(source, dict) else None
    if not isinstance(age, list) or len(age) < 2:
        return None
    try:
        return date.fromisoformat(str(age[1]))
    except ValueError:
        return None


def _site(source: Any) -> str:
    """A name that can be said and is no address: `goodreturns` of `www.goodreturns.in`."""
    host = str(source.get("hostname") or "") if isinstance(source, dict) else ""
    parts = [part for part in host.split(".") if part and part != "www"]
    return max(parts, key=len) if parts else ""


class BraveSearch:
    def __init__(self, key: str, *, base_url: str = BRAVE_URL) -> None:
        self._key = key
        self._base_url = base_url

    async def search(self, question: str, *, newest_days: int | None) -> list[Extract]:
        body: dict[str, Any] = {
            "q": question[:_QUESTION_MAX],
            "country": "IN",
            "search_lang": "en",
            "safesearch": "strict",
            "maximum_number_of_tokens": _TOKENS,
            "maximum_number_of_urls": _PAGES,
            "context_threshold_mode": "strict",
            # A caller's words must not turn into `site:` and the like.
            "operators": False,
        }
        if newest_days is not None:
            today = datetime.now(UTC).astimezone(IST).date()
            body["freshness"] = f"{today - timedelta(days=newest_days)}to{today}"
        answer = await ask(
            self._base_url,
            _PATH,
            body=body,
            headers={"X-Subscription-Token": self._key, "Accept": "application/json"},
        )
        grounding, sources = answer.get("grounding"), answer.get("sources")
        pages = grounding.get("generic") if isinstance(grounding, dict) else None
        sources = sources if isinstance(sources, dict) else {}
        found: list[Extract] = []
        for page in pages if isinstance(pages, list) else []:
            if not isinstance(page, dict):
                continue
            about = sources.get(str(page.get("url")))
            pieces = page.get("snippets")
            words = " ".join(str(p) for p in pieces) if isinstance(pieces, list) else ""
            if words.strip():
                title = str(page.get("title") or "")
                found.append(
                    Extract(site=_site(about), text=f"{title}. {words}", dated=_dated(about))
                )
        return found


__all__ = ["BRAVE_URL", "BraveSearch"]
