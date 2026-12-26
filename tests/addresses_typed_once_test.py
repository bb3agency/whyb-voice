"""A vendor's address, a vendor's API version, a model's name and our own domain are each
typed in one place and read from there.

A second copy goes on naming the old one the day the first moves, and nothing says so: a key
is tested against an address no call uses, a link opens a page that is gone. So this reads
every string of the server (comments and docstrings aside) and holds each host to the files
below. A new file here needs a reason beside it, or the constant that already exists.
"""

from __future__ import annotations

import ast
import re
from functools import cache
from pathlib import Path

import pytest
from apps.api.actions.whatsapp import META_GRAPH_VERSION
from apps.api.authn import google as google_sign_in
from apps.api.core.console_links import CONSOLE_BASE, DOMAIN
from apps.api.engine import koyal_voices, mayna_recordings
from apps.api.engine.carriers import PlivoCarrier
from apps.api.integrations.egress_guard import VENDOR_KEEPALIVE_S
from apps.api.ops.config_catalog import CONTROL_HINTS
from whyb_shared import mayna_hearing
from whyb_shared.config import setting_default

REPO = Path(__file__).resolve().parents[1]
ROOTS = ("apps/api", "apps/workers", "apps/voice-runtime", "packages/shared/src")

ACTIONS = "apps/api/actions/"
#: How long an idle connection to each vendor is kept: keyed by host, so it names them all.
KEEPALIVE = "apps/api/integrations/egress_guard.py"
#: Which hosts a call's actions are warmed up for. The two WhatsApp partners and Google's
#: calendar and sheets have no constant of the bare host to read.
READY = f"{ACTIONS}ready.py"

#: Each host and every file that may type it.
HOSTS: dict[str, frozenset[str]] = {
    # `ops` may not import the Bolna adapter (hard rule 2), so its key check types the host.
    "api.bolna.ai": frozenset({"apps/api/engine/bolna.py", "apps/api/ops/secret_probes.py"}),
    "api.cartesia.ai": frozenset({"apps/api/engine/cartesia_voices.py"}),
    # The three below are held equal by `test_plivo_s_one_address`.
    "api.plivo.com": frozenset(
        {
            "apps/api/engine/carriers.py",
            "apps/api/engine/koyal_voices.py",
            "apps/api/engine/mayna_recordings.py",
            "packages/shared/src/whyb_shared/mayna_hearing.py",
        }
    ),
    # The console's example of the regional address a carrier streams to is one whole address.
    "api.pipecat.daily.co": frozenset(
        {
            "apps/api/engine/loop_wake.py",
            "apps/api/engine/pipecat_cloud.py",
            "apps/api/ops/config_catalog.py",
        }
    ),
    "api.razorpay.com": frozenset({"apps/api/billing/payments.py", KEEPALIVE}),
    "api.resend.com": frozenset({"apps/api/core/transport.py"}),
    # Each worker's address is one whole literal: a host it reads could be re-pointed, and the
    # transcript goes there (`workers/extraction.SARVAM_CHAT_URL`).
    "api.sarvam.ai": frozenset(
        {
            "apps/api/engine/sarvam_voices.py",
            "apps/workers/extraction.py",
            "apps/workers/speech_to_text.py",
        }
    ),
    "api.search.brave.com": frozenset({"apps/api/public_lookup/brave.py"}),
    "graph.facebook.com": frozenset({f"{ACTIONS}whatsapp.py", KEEPALIVE}),
    # Sign-in and a client's calendar are two grants with two modules; held equal below.
    "oauth2.googleapis.com": frozenset(
        {f"{ACTIONS}oauth.py", "apps/api/authn/google.py", KEEPALIVE}
    ),
    "sheets.googleapis.com": frozenset({"apps/workers/google_sheets.py", READY, KEEPALIVE}),
    "backend.aisensy.com": frozenset({f"{ACTIONS}whatsapp.py", READY, KEEPALIVE}),
    "api.interakt.ai": frozenset({f"{ACTIONS}whatsapp.py", READY, KEEPALIVE}),
    # Shared code may not import the api's constant; held equal below. The password rule refuses
    # our own names as passwords.
    DOMAIN: frozenset(
        {
            "apps/api/core/console_links.py",
            "apps/api/authn/policy.py",
            "packages/shared/src/whyb_shared/config.py",
        }
    ),
}

SHARED = "packages/shared/src/whyb_shared/"
#: Every file that may type a model's name: the catalogues, the settings' defaults, the price
#: cards keyed by model, and the lists of what a screen or a database column accepts.
MODEL_FILES = frozenset(
    {
        f"{SHARED}config.py",
        f"{SHARED}engine.py",
        f"{SHARED}model_lifecycle.py",
        "apps/api/agents/models.py",
        "apps/api/agents/voices.py",
        "apps/api/billing/own_stack_costs.py",
        "apps/api/billing/rates.py",
        "apps/api/engine/bolna.py",
        "apps/api/engine/fake.py",
        "apps/api/engine/own_stack.py",
        "apps/api/ops/config_catalog.py",
    }
)
_MODEL = re.compile(
    r"^(?:gemini-\d[\d.]*-[a-z]|gpt-\d|sarvam-\d|saaras:v|saarika:v|bulbul:v|sonic-\d)[\w.-]*$"
)


@cache
def _strings() -> tuple[tuple[str, str], ...]:
    found: list[tuple[str, str]] = []
    for root in ROOTS:
        for path in sorted((REPO / root).rglob("*.py")):
            rel = path.relative_to(REPO).as_posix()
            if rel.endswith("_test.py") or "/tests/" in rel or "__pycache__" in rel:
                continue
            tree = ast.parse(path.read_text(encoding="utf-8"))
            prose = {
                id(node.value)
                for node in ast.walk(tree)
                if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)
            }
            found.extend(
                (rel, node.value)
                for node in ast.walk(tree)
                if isinstance(node, ast.Constant)
                and isinstance(node.value, str)
                and id(node) not in prose
            )
    return tuple(found)


def _files_naming(host: str) -> set[str]:
    whole = re.compile(rf"(?<![\w-]){re.escape(host)}(?![\w-])", re.IGNORECASE)
    return {rel for rel, value in _strings() if whole.search(value)}


@pytest.mark.parametrize("host", sorted(HOSTS))
def test_a_host_is_typed_only_where_it_is_kept(host: str) -> None:
    named = _files_naming(host)
    assert named - HOSTS[host] == set(), f"{host} is typed again: read the constant instead"
    assert HOSTS[host] - named == set(), f"{host} has left a file on the list: take it off"


def test_a_model_is_named_only_in_a_catalogue_or_a_setting() -> None:
    named = {rel for rel, value in _strings() if _MODEL.match(value)}
    assert named - MODEL_FILES == set(), "read the model from its setting or its catalogue"
    assert MODEL_FILES - named == set(), "take a file that names no model off the list"


def test_plivo_s_one_address() -> None:
    assert koyal_voices.BASE_URL == mayna_recordings.BASE_URL == PlivoCarrier._BASE
    assert mayna_hearing.STREAM_URL.startswith(
        koyal_voices.BASE_URL.replace("https://", "wss://") + "/"
    )


def test_google_s_addresses_agree() -> None:
    from apps.api.actions import oauth

    assert google_sign_in.GOOGLE_TOKEN_URL == oauth.GOOGLE_TOKEN_URL
    assert google_sign_in.GOOGLE_AUTH_URL == oauth.GOOGLE_AUTH_URL


def test_the_kept_open_hosts_are_ones_we_call() -> None:
    elsewhere = " ".join(value for rel, value in _strings() if rel != KEEPALIVE)
    assert [host for host in VENDOR_KEEPALIVE_S if host not in elsewhere] == []


def test_our_mailbox_is_on_our_domain() -> None:
    for field in ("notifications_from", "notifications_reply_to"):
        assert setting_default(field) == f"support@{DOMAIN}"


def test_whatsapp_buttons_open_our_console() -> None:
    """Meta keeps each template's button address as we submitted it, so the file states it."""
    path = REPO / "apps/api/notifications/owner_whatsapp_templates.json"
    addresses = set(re.findall(r'"url": "([^"]+)"', path.read_text(encoding="utf-8")))
    assert addresses == {CONSOLE_BASE}


def test_whatsapp_s_api_version_is_one_figure() -> None:
    """Our own alerts and a client's WhatsApp ask Meta for one version, and the console's
    example is that one."""
    assert setting_default("whatsapp_cloud_graph_version") == META_GRAPH_VERSION
    assert CONTROL_HINTS["whatsapp_cloud_graph_version"].placeholder == META_GRAPH_VERSION
