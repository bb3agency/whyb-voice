"""`scripts/backup/dump-offsite.sh` leaves nothing in its staging folder, however it ends.

The folder is on Postgres's own volume, so a full dump kept by each failed night fills the
disk the database writes to. Run for real in bash, with the outside tools stubbed.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "backup" / "dump-offsite.sh"
BASH = shutil.which("bash")

pytestmark = pytest.mark.skipif(BASH is None, reason="needs bash")

_STUBS = {
    "pg_dump": 'for a in "$@"; do case "$a" in --file=*) echo dump > "${a#--file=}";; esac; done',
    "age": 'while [ $# -gt 0 ]; do [ "$1" = --output ] && echo sealed > "$2"; shift; done',
    "jq": "echo '{}'",
    "psql": "echo 16",
    "logger": ":",
    "rclone": '[ "$1" = "$RCLONE_FAILS" ] && exit 1; [ "$1" = copyto ] && echo sealed > "$3"; :',
}


def _run(tmp_path: Path, *, rclone_fails: str) -> tuple[int, list[str]]:
    assert BASH is not None
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    for name, body in _STUBS.items():
        stub = bin_dir / name
        stub.write_text(f"#!{BASH}\n{body}\n", encoding="utf-8")
        stub.chmod(0o755)
    for name in ("recipients.txt", "rclone.conf"):
        (tmp_path / name).write_text("x", encoding="utf-8")
    staging = tmp_path / "staging"
    done = subprocess.run(
        [BASH, str(SCRIPT)],
        env={
            **os.environ,
            "PATH": f"{bin_dir}:{os.environ['PATH']}",
            "OFFSITE_REMOTE": "remote:bucket",
            "RCLONE_CONFIG": str(tmp_path / "rclone.conf"),
            "AGE_RECIPIENTS": str(tmp_path / "recipients.txt"),
            "STAGING": str(staging),
            "SIZE_STAMP": str(tmp_path / "size"),
            "REDIS_RDB_PATH": str(tmp_path / "absent.rdb"),
            "BACKUP_ALERT_COMMAND": "cat",
            "RCLONE_FAILS": rclone_fails,
        },
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )
    return done.returncode, sorted(path.name for path in staging.iterdir())


@pytest.mark.parametrize("step", ["copy", "copyto"])
def test_a_night_that_fails_after_the_dump_leaves_no_copy_behind(tmp_path: Path, step: str) -> None:
    code, left = _run(tmp_path, rclone_fails=step)
    assert code != 0
    assert left == []


def test_a_good_night_leaves_no_copy_behind(tmp_path: Path) -> None:
    code, left = _run(tmp_path, rclone_fails="none")
    assert (code, left) == (0, [])
