"""What nginx hands the web app, and whom it counts a request as.

The web app serves pages. It takes no body, opens no WebSocket and has no Server Action, so the
three hosts in front of it pass on a GET or a HEAD and nothing else.
"""

from __future__ import annotations

import ipaddress
import re
import shutil
import subprocess
from pathlib import Path

import pytest
from apps.api.core.ratelimit import address_bucket
from tests.edge_route_policy_test import _strip_comments, block_for
from tests.nginx_hooks_vhost_test import _block_for

ROOT = Path(__file__).resolve().parents[1]
INFRA = ROOT / "infra" / "nginx"
SITE = _strip_comments((INFRA / "whyb.conf.template").read_text(encoding="utf-8"))
ZONES = _strip_comments((INFRA / "rate-zones.conf.template").read_text(encoding="utf-8"))
DEPLOY = (ROOT / "scripts" / "vps-deploy.sh").read_text(encoding="utf-8")
WEB = ROOT / "apps" / "web" / "src"

WEB_HOSTS = ("${ROOT_DOMAIN}", "app.", "admin.")


def _map(text: str, name: str) -> dict[str, str]:
    block = re.search(rf"map \S+ \${name} \{{(.*?)\n\}}", text, re.S)
    assert block is not None, f"no map for ${name}"
    return {
        key.strip('"'): value.strip('"')
        for key, value in re.findall(r"^\s*(\S+)\s+(\S+);", block.group(1), re.M)
    }


@pytest.mark.parametrize("host", WEB_HOSTS)
def test_a_web_host_passes_on_reads_and_nothing_else(host: str) -> None:
    block = _strip_comments(_block_for(host))
    assert "if ($whyb_web_does = refuse) { return 405; }" in block
    # Our own name and not the visitor's word: the block answers for its `server_name` alone.
    assert "if ($whyb_web_does = reopen) { return 303 https://$host$request_uri; }" in block
    assert "client_max_body_size 1k;" in block
    assert "$http_upgrade" not in block


def test_a_form_sent_before_its_page_has_loaded_opens_the_page_again() -> None:
    assert _map(SITE, "whyb_web_does") == {
        "default": "refuse",
        "GET": "read",
        "HEAD": "read",
        "POST": "reopen",
    }


def test_no_route_of_the_web_app_needs_more_than_a_read() -> None:
    for route in (WEB / "app").rglob("route.ts*"):
        said = route.read_text(encoding="utf-8")
        assert not re.search(
            r"export (?:async )?(?:function|const) (?:POST|PUT|PATCH|DELETE)\b", said
        )
    actions = [
        str(path)
        for path in WEB.rglob("*.ts*")
        if re.search(r"""^\s*['"]use server['"]""", path.read_text(encoding="utf-8"), re.M)
    ]
    assert actions == [], "nginx answers a Server Action itself; its host has to pass on a POST"


@pytest.mark.parametrize("host", WEB_HOSTS)
def test_the_page_for_a_wrong_address_is_counted_like_any_page(host: str) -> None:
    block = _strip_comments(_block_for(host))
    found = re.search(r"location = /_whyb_not_found \{(.*?)\}", block, re.S)
    assert found is not None
    assert "limit_req zone=browser_by_net burst=120 nodelay;" in found.group(1)


def test_the_redirect_from_http_logs_no_secret_either() -> None:
    plain = _strip_comments(_block_for("app.", listening_on_443=False))
    assert "access_log /var/log/nginx/access.log whyb_redacted;" in plain


def test_the_other_hosts_still_take_what_they_are_sent() -> None:
    for host in ("api.", "hooks."):
        assert "$whyb_web_does" not in _block_for(host)
    assert block_for("api").max_body == "2m"


# --- whom a request is counted as ------------------------------------------------------------


def _caller(address: str) -> str:
    """The key nginx makes of an address, which it writes in its short form."""
    said = str(ipaddress.ip_address(address))
    for key, value in _map(ZONES, "whyb_caller").items():
        if key.startswith("~"):
            found = re.search(key[1:].replace("(?<", "(?P<"), said)
            if found:
                return re.sub(r"\$(\w+)", lambda m, f=found: f[m.group(1)], value)
    return said


def test_every_zone_counts_the_caller() -> None:
    keys = re.findall(r"limit_req_zone (\S+) zone=", ZONES)
    assert len(keys) >= 7
    assert set(keys) == {"$whyb_caller"}


#: What the end of a zone's name says it counts by. Another key is another ending here, never
#: another key beside an old one: the running nginx would refuse the reload and say so nowhere.
_COUNTS_BY = {"$whyb_caller": "_by_net"}


def test_a_zone_that_counts_by_something_else_has_another_name() -> None:
    zones = re.findall(r"^limit_req_zone (\S+) zone=(\w+):", ZONES, re.M)
    assert len(zones) >= 7
    for key, name in zones:
        assert name.endswith(_COUNTS_BY[key]), f"{name} counts by {key}"


@pytest.mark.parametrize(
    "network", ["2001:db8:1:2", "2001:db8:1:0", "2001:db8:0:7", "2001:db8:0:0", "0:0:0:1"]
)
def test_one_ipv6_network_is_one_caller(network: str) -> None:
    """By more than one way of writing it at the most: nginx shortens the longest run of zeros."""
    ends = ["a:b:c:d", "a:b:c:1", "1:2:3:4", "ffff:1:0:9", "1:0:0:9"]
    keys = {_caller(f"{network}:{end}") for end in ends}
    assert len({address_bucket(f"{network}:{end}") for end in ends}) == 1
    assert len(keys) <= 2 and all(keys)


def test_two_networks_and_two_ipv4_addresses_are_two_callers() -> None:
    assert _caller("2001:db8:1:2:a:b:c:d") != _caller("2001:db8:1:3:a:b:c:d")
    assert _caller("198.51.100.7") != _caller("198.51.100.8")
    # `limit_req` does not count an empty key.
    assert _caller("::1")


# --- nginx's own fixes ------------------------------------------------------------------------


@pytest.mark.skipif(shutil.which("bash") is None, reason="needs bash")
@pytest.mark.parametrize(
    ("running", "told"),
    [
        ("1.30.4", True),
        ("1.30.9", False),
        ("1.30.10", False),
        ("1.31.10", True),
        ("1.31.11", False),
        ("1.32.0", False),
        ("1.29.7", True),
    ],
)
def test_a_deploy_says_when_nginx_is_behind_on_its_fixes(running: str, told: bool) -> None:
    function = re.search(r"^warn_of_unpatched_nginx\(\) \{.*?^\}", DEPLOY, re.M | re.S)
    floors = re.findall(r"^NGINX_PATCHED_\w+=\S+", DEPLOY, re.M)
    assert function is not None and len(floors) == 2
    script = "\n".join(
        [
            "set -euo pipefail",
            *floors,
            'warn() { echo "$*"; }',
            function.group(0),
            f"warn_of_unpatched_nginx {running}",
        ]
    )
    done = subprocess.run(
        ["bash", "-c", script.replace("\r", "")], capture_output=True, text=True, check=True
    )
    assert bool(done.stdout) is told, done.stdout


# --- what the running nginx says it runs ------------------------------------------------------


@pytest.mark.skipif(shutil.which("bash") is None, reason="needs bash")
@pytest.mark.parametrize(
    ("answers", "told"),
    [("new", False), ("old", True), ("", True)],
    ids=["took it", "refused the reload", "does not answer"],
)
def test_a_deploy_says_when_the_running_nginx_did_not_take_its_files(
    answers: str, told: bool
) -> None:
    """`nginx -t` and the reload both succeed on a configuration the running nginx refuses. It is a
    warning and never a stop: the deploy goes on."""
    function = re.search(r"^check_nginx_runs\(\) \{.*?^\}", DEPLOY, re.M | re.S)
    assert function is not None
    script = "\n".join(
        [
            "set -euo pipefail",
            "NGINX_CONFIG_ID=new",
            'log() { echo "log $*"; }',
            'warn() { echo "warn $*"; }',
            "sleep() { :; }",
            f'curl() {{ [[ -n "{answers}" ]] && echo "{answers}"; }}',
            function.group(0),
            "check_nginx_runs",
            "echo went on",
        ]
    )
    done = subprocess.run(
        ["bash", "-c", script.replace("\r", "")], capture_output=True, text=True, check=True
    )
    assert done.stdout.endswith("went on\n")
    assert ("warn NGINX STILL RUNS ITS OLD" in done.stdout) is told, done.stdout


def test_the_deploy_asks_after_every_install_and_only_this_machine_is_answered() -> None:
    install = DEPLOY[DEPLOY.index("install_nginx() {") : DEPLOY.index("check_nginx_runs() {")]
    assert re.search(r'sudo -n "\$NGINX_APPLY"\n\s*check_nginx_runs\n', install)
    assert re.search(r"local subst='[^']*\$\{NGINX_CONFIG_ID\}", DEPLOY)
    default = (INFRA / "000-default.conf.template").read_text(encoding="utf-8")
    found = re.search(r"location = /_whyb_config \{(.*?)\n    \}", default, re.S)
    assert found is not None
    refused, said = found.group(1).split("return 200", 1)
    assert 'if ($remote_addr !~ "^(127\\.0\\.0\\.1|::1)$") { return 444; }' in refused
    assert "${NGINX_CONFIG_ID}" in said
