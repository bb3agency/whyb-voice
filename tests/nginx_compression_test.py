"""The web's pages are pressed once, by nginx, and the api's answers not at all.

Next presses in the small pieces it writes, which made the home page 55 kB on the wire where 38 do
(27 Dec 2026). That only holds while nginx asks for plain answers AND presses them itself: one
without the other sends the pages of 100 to 290 kB as they are.
"""

from __future__ import annotations

import re
from pathlib import Path

NGINX = Path(__file__).resolve().parents[1] / "infra" / "nginx"
SITE = (NGINX / "whyb.conf.template").read_text(encoding="utf-8")
SERVERS = re.split(r"(?m)^(?=server \{)", SITE)[1:]


def test_every_vhost_that_serves_the_web_presses_it_and_no_other_does() -> None:
    web = [s for s in SERVERS if "proxy_pass http://whyb_web" in s]
    assert len(web) == 3, "the public site and the two consoles"
    for server in SERVERS:
        assert ("snippets/whyb-gzip.conf;" in server) is (server in web), server[:200]


def test_the_servers_behind_are_asked_for_plain_answers() -> None:
    proxy = (NGINX / "snippets/whyb-proxy.conf").read_text(encoding="utf-8")
    assert re.search(r'^proxy_set_header Accept-Encoding "";$', proxy, re.M)
    pressing = (NGINX / "snippets/whyb-gzip.conf").read_text(encoding="utf-8")
    assert re.search(r"^gzip on;$", pressing, re.M)
    # Cloudflare's requests carry `Via`, for which nginx presses nothing by default.
    assert re.search(r"^gzip_proxied any;$", pressing, re.M)
    assert "text/event-stream" not in pressing, "a live stream must not wait for a full buffer"
