"""`scripts/dev_bootstrap.sh` does nothing on a server that runs the application.

It rewrites the port of the machine's PostgreSQL 16 cluster, restarts it and creates a
superuser with a published password. The production server keeps its database in that cluster.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "dev_bootstrap.sh"
BASH = shutil.which("bash")

pytestmark = pytest.mark.skipif(BASH is None, reason="needs bash")


def _run(tmp_path: Path, files: dict[str, str]) -> tuple[subprocess.CompletedProcess[str], str]:
    """Run a copy inside a checkout holding `files`, with every tool it calls recorded only."""
    assert BASH is not None
    copy = tmp_path / "scripts" / SCRIPT.name
    copy.parent.mkdir()
    shutil.copy(SCRIPT, copy)
    for name, body in files.items():
        target = tmp_path / name
        target.parent.mkdir(exist_ok=True)
        target.write_text(body, encoding="utf-8")
    bin_dir, calls = tmp_path / "bin", tmp_path / "calls"
    bin_dir.mkdir()
    calls.touch()
    tools = ("sed", "pg_ctlcluster", "pg_lsclusters", "sudo", "psql", "redis-cli", "uv")
    for tool in tools:
        real = shutil.which("sed") if tool == "sed" else None
        # `sed -i` is the port change itself; the read of `.env` is the guard's own.
        body = f'[ "$1" = -i ] || exec {real} "$@"\n' if real else ""
        (bin_dir / tool).write_text(f'#!{BASH}\n{body}echo "{tool} $*" >> "{calls}"\n')
        (bin_dir / tool).chmod(0o755)
    done = subprocess.run(
        [BASH, str(copy)],
        cwd=tmp_path,
        env={**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}"},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    return done, calls.read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "files",
    [
        {".env": "APP_ENV=prod\n"},
        {".env": "ENGINE=fake\nAPP_ENV='staging'\n"},
        {".env": "APP_ENV=local\n", ".deploy-state/deployed-sha": "0123456789ab\n"},
    ],
)
def test_a_deployed_checkout_is_left_alone(tmp_path: Path, files: dict[str, str]) -> None:
    done, calls = _run(tmp_path, files)
    assert done.returncode == 1
    assert "refusing" in done.stderr
    assert calls == ""


@pytest.mark.parametrize("name", [".env", ".env.example"])
def test_a_development_checkout_is_set_up(tmp_path: Path, name: str) -> None:
    done, calls = _run(tmp_path, {name: "APP_ENV=local\n"})
    assert done.returncode == 0, done.stderr
    assert "sed -i" in calls
    assert "uv run alembic upgrade head" in calls
