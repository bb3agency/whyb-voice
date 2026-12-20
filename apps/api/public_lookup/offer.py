"""Whether an account's agents can look public facts up, and which company answers (D-1164).

A source is ready with its key and its recorded price: hard rule 7 leaves no figure to write for
a lookup at an unknown price. With none ready, or the switch off, no agent holds the tool, so a
call is what it was before this existed.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings, tenant_id_list
from apps.api.public_lookup.brave import BraveSearch
from apps.api.public_lookup.open_meteo import OpenMeteo
from apps.api.public_lookup.sources import WeatherSource, WebSource


def web_source() -> WebSource | None:
    settings = get_settings()
    key = (settings.brave_search_api_key or "").strip()
    return BraveSearch(key) if key and settings.public_lookup_web_inr is not None else None


def weather_source() -> WeatherSource | None:
    settings = get_settings()
    key = (settings.open_meteo_api_key or "").strip()
    priced = settings.public_lookup_weather_inr_per_month is not None
    return OpenMeteo(key) if key and priced else None


def test_accounts() -> frozenset[UUID]:
    return tenant_id_list(
        get_settings().public_lookup_test_tenant_ids,
        unreadable="public_lookup_test_tenant_ids_unparseable",
    )


def offered_to(tenant_id: UUID) -> bool:
    """May this account's agents look public facts up? The agent has a switch of its own besides."""
    if not get_settings().public_lookup_enabled and tenant_id not in test_accounts():
        return False
    return web_source() is not None or weather_source() is not None


def missing(*, everyone: bool) -> list[str]:
    """What an operator still has to do before accounts may be offered it: the named ones, or
    every client."""
    steps: list[str] = []
    if web_source() is None and weather_source() is None:
        steps.append("Save the key and the price of the web search or of the weather.")
    if everyone and not get_settings().public_lookup_disclosed:
        steps.append("Record that clients have been told.")
    return steps


def assert_may_be_offered(stored: Any, *, everyone: bool) -> None:
    if not stored:
        return
    steps = missing(everyone=everyone)
    if steps:
        raise ProblemError.business_rule(
            "public_lookup_not_ready",
            "Lookups on calls cannot be switched on yet.",
            remediation=" ".join(steps),
        )


__all__ = [
    "assert_may_be_offered",
    "missing",
    "offered_to",
    "test_accounts",
    "weather_source",
    "web_source",
]
