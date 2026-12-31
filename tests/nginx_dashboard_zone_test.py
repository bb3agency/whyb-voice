"""The dashboards' edge zones are never tighter than the app's own limits.

The app answers an over-limit request with problem+json, CORS headers and Retry-After, so the
page can say what happened and wait. nginx's own 429 carries no CORS header, so the browser
reports it as a network error and the page says no reply arrived. When the edge was the
tighter limit (`client_api` 120r/m, burst 30), one hard refresh of the client dashboard
crossed it, the retries kept it crossed, and the whole page failed to load.
"""

from __future__ import annotations

from apps.api.core.ratelimit import PROFILES
from tests.edge_route_policy_test import Location, block_for
from tests.nginx_worker_zone_test import _zone_rates_per_minute

#: Requests one dashboard load may fire at once, with each read's two retries, before the
#: app's own limiter should be the one to refuse.
DASHBOARD_LOAD = 100

#: Reads the heaviest client page sends when it is opened (a campaign's, counted in a browser on
#: 26 Dec 2026), and how many of those one person may open in a minute: a few campaigns opened
#: in new tabs, each looked at and reloaded.
HEAVIEST_CLIENT_PAGE = 48
PAGES_A_MINUTE = 12
#: A shop's team on the dashboard at once, behind one address (D-1247). Each opens a page every
#: ten seconds (29 reads, the mean of eleven pages) and leaves one open while a campaign rings
#: people (226 reads a minute for Performance, the busiest), counted in a browser on 27 Dec 2026.
TEAM = 5
TEAM_READS_A_MINUTE = TEAM * (6 * 29 + 226)
MARGIN = 1.25
#: The same for the operator console: one client's own page, on 27 Dec 2026.
HEAVIEST_OPERATOR_PAGE = 29


def _api_location(modifier: str, path: str) -> Location:
    found = [
        loc for loc in block_for("api").locations if loc.modifier == modifier and loc.path == path
    ]
    assert len(found) == 1, f"the api vhost has no `location {modifier} {path}`"
    return found[0]


def test_the_client_edge_is_looser_than_the_app() -> None:
    location = _api_location("", "/")
    assert location.limit_zone == "client_api_by_net"
    assert _zone_rates_per_minute()["client_api_by_net"] > PROFILES["client_api"].per_client
    # Several tabs opened in one breath, each with its retries.
    assert location.limit_burst >= 2 * DASHBOARD_LOAD


def test_opening_pages_one_after_another_is_not_too_many_requests() -> None:
    """At 240 a minute the fifth campaign opened in a minute was refused whole."""
    client = PROFILES["client_api"]
    assert client.per_client >= HEAVIEST_CLIENT_PAGE * PAGES_A_MINUTE
    # At 300 the eleventh client an operator opened in a minute was.
    assert PROFILES["admin_api"].per_client >= HEAVIEST_OPERATOR_PAGE * PAGES_A_MINUTE


def test_a_team_of_five_on_a_busy_day_is_not_too_many_requests() -> None:
    client = PROFILES["client_api"]
    assert client.per_tenant is not None
    assert client.per_tenant >= TEAM_READS_A_MINUTE * MARGIN
    # One runaway tab meets its person's ceiling long before it uses up the team's.
    assert client.per_client * 4 <= client.per_tenant
    # nginx counts the address, which the whole team shares.
    assert _zone_rates_per_minute()["client_api_by_net"] > client.per_tenant


def test_the_admin_edge_is_looser_than_the_app() -> None:
    location = _api_location("^~", "/v1/admin/")
    assert location.limit_zone == "admin_api_by_net"
    assert _zone_rates_per_minute()["admin_api_by_net"] > PROFILES["admin_api"].per_client
    assert location.limit_burst >= 2 * DASHBOARD_LOAD
