"""Commands an operator pastes during an incident are ones that can work.

FAILS IF a document gives a command whose tool would refuse it, or do something else than the text
says: wal-g with no settings, a Compose `run` or `up` with no image tag, a flag Compose does not
have, or a system unit started as `postgres`.
"""

from __future__ import annotations

import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
DOCS = sorted([*(ROOT / "runbooks").glob("*.md"), ROOT / "docs" / "DEPLOYMENT.md"])


def _commands(path: Path) -> list[str]:
    """Each line of a fenced block, with the lines a backslash joins to it, and each inline span
    that begins as a command does."""
    text = re.sub(r"\\\n>?\s*", " ", path.read_text(encoding="utf-8"))
    fenced = re.findall(r"^[ >]*```\w*\n(.*?)^[ >]*```", text, re.M | re.S)
    lines = [line.strip(" >") for block in fenced for line in block.splitlines()]
    inline = re.findall(r"`((?:sudo|docker|cd|systemctl) [^`]+)`", text)
    return [c for c in [*lines, *inline] if c and not c.startswith("#")]


def _all(pattern: str) -> list[str]:
    return [
        f"{path.name}: {command}"
        for path in DOCS
        for command in _commands(path)
        if re.search(pattern, command)
    ]


def test_wal_g_is_always_told_where_its_settings_are() -> None:
    """Nothing exports them for a person: without them it finds no storage (wal-g docs/README.md,
    "Configuration")."""
    used = _all(r"^sudo -u postgres .*\bwal-g\b.* (backup|wal)-")
    assert len(used) >= 4
    bare = [c for c in used if "--config " not in c and "WALG_CONFIG_PATH=" not in c]
    assert bare == []


def test_compose_run_and_up_name_the_image_a_deploy_built() -> None:
    """`compose.prod.yml` falls back to `whyb/app:local`, which no deploy makes: `run` would build
    for minutes and `up` would recreate production from it."""
    made = _all(r"compose\.prod\.yml.* (run|up) ")
    assert made
    assert [c for c in made if "WHYB_IMAGE_TAG=" not in c] == []


def test_compose_run_has_no_flag_to_stop_a_build() -> None:
    """Only `up` and `create` do (docs.docker.com/reference/cli/docker/compose/run)."""
    assert _all(r"docker compose.* run .*--no-build") == []


@pytest.mark.parametrize("verb", ["start", "stop", "restart", "enable"])
def test_a_system_unit_is_started_as_root(verb: str) -> None:
    assert _all(rf"sudo -u \w+ systemctl {verb}\b") == []


def test_the_rollback_by_hand_brings_what_every_component_needs() -> None:
    """`--all` plans nginx, which refuses without these, so the rollback would stop at once."""
    by_hand = [c for c in _all(r"vps-deploy\.sh --checkout .*--all") if "deploy-failed" in c]
    assert by_hand
    for name in ("ROOT_DOMAIN", "TLS_LIVE_DIR", "ORIGIN_CERT_PATH", "ORIGIN_KEY_PATH"):
        assert all(f"{name}=" in c for c in by_hand), name


def test_what_needs_the_database_owners_login_runs_in_the_service_that_has_it() -> None:
    """The migrations, the deploy's checks of the environment and the first administrator."""
    script = (ROOT / "scripts" / "vps-deploy.sh").read_text(encoding="utf-8")
    script = re.sub(r"\\\n\s*", " ", re.sub(r"^\s*#.*\n", "", script, flags=re.M))
    owner = r"alembic|scripts\.(bootstrap_admin|check_deploy_env|deploy_revision_check|seed)\b"
    used = [
        *(line for line in script.splitlines() if re.search(r"compose\b.* run ", line)),
        *(c for c in _all(r"docker compose.* (run|exec) ") if re.search(owner, c)),
    ]
    assert len(used) >= 9
    assert [c for c in used if not re.search(r" migrate\b( |\)|$)", c)] == []
