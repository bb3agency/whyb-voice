"""The nightly base backup is read back, and says when the database itself is damaged.

`wal-g` is a stand-in that answers as the real 3.0.9 did on a throwaway PostgreSQL 16 cluster on
27 Dec 2026: a damaged page is a WARNING under exit 0, a copy that was cut short is listed and
verified like a good one, and one lost WAL segment keeps `wal-verify` at FAILURE until the oldest
backup before it is gone.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

from tests.backup_health_steady_state_test import _alarms, _health, _psql
from tests.backup_heartbeat_test import DEAD_DSN, DEAD_REDIS, REPO_ROOT, SYSTEMCTL_ARMED, _stub
from tests.platform_support import requires_posix_shell

BASEBACKUP = REPO_ROOT / "scripts" / "backup" / "basebackup.sh"
NEWEST = "base_000000010000000000000009"
BACKUPS = [
    {"backup_name": "base_000000010000000000000003", "time": "2026-12-25T21:00:00Z"},
    {
        "backup_name": NEWEST,
        "time": "2026-12-26T21:00:00Z",
        "wal_file_name": "000000010000000000000009",
        "uncompressed_size": 4096,
    },
]
DAMAGED = (
    "WARNING: 2026/12/27 00:28:06.803185 Corruption found in "
    "/var/lib/postgresql/16/main/base/16386/24576/[3], expected bb53, found 237e"
)
GOOD_FETCH = 'mkdir -p "$2/global" && echo control > "$2/global/pg_control"'


def _night(
    tmp_path: Path, *, push_says: str = "", fetch: str = GOOD_FETCH, wal: str = 'echo wal > "$3"'
) -> tuple[int, str, list[str]]:
    """One run of `basebackup.sh`. Returns its status, its words and what it asked of wal-g."""
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    asked = tmp_path / "asked"
    _stub(
        bin_dir,
        "wal-g",
        f"""#!/bin/sh
echo "$*" >> {asked}
case "$1" in
  backup-push)  echo "{push_says}" >&2 ;;
  delete)       ;;
  backup-list)  echo '{json.dumps(BACKUPS)}' ;;
  wal-fetch)    set -- "$1" "$2" "$3"; {wal} ;;
  backup-fetch) {fetch} ;;
  wal-verify)   echo '{{"integrity":{{"status":"OK"}},"timeline":{{"status":"OK"}}}}' ;;
esac
""",
    )
    _stub(bin_dir, "psql", _psql())
    _stub(bin_dir, "systemctl", SYSTEMCTL_ARMED)
    _stub(bin_dir, "record-alert", "#!/bin/sh\ncat > /dev/null\n")
    (tmp_path / "main").mkdir()
    (tmp_path / "walg.json").write_text("{}")
    env = dict(os.environ) | {
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "PGDATA": str(tmp_path / "main"),
        "WALG_CONFIG_PATH": str(tmp_path / "walg.json"),
        "PREDEPLOY_DUMP_DIR": str(tmp_path / "none"),
        "READBACK_DIR": str(tmp_path / "readback"),
        "READBACK_MIN_FREE_KB": "0",
        "HEALTH_STATE_DIR": str(tmp_path),
        "BACKUP_ALERT_COMMAND": str(bin_dir / "record-alert"),
        "MAX_BASEBACKUP_AGE_S": "9999999999",
        "MAX_DISK_USED_PCT": "101",
        "DATABASE_URL": DEAD_DSN,
        "REDIS_URL": DEAD_REDIS,
        "APP_ENV": "local",
    }
    env.pop("BACKUP_HEARTBEAT_URL", None)
    ran = subprocess.run(
        [str(BASEBACKUP)], capture_output=True, text=True, env=env, cwd=REPO_ROOT, timeout=120
    )
    return ran.returncode, ran.stderr, asked.read_text().splitlines()


@requires_posix_shell
def test_a_good_night_fetches_the_new_backup_and_leaves_no_copy_behind(tmp_path: Path) -> None:
    code, said, asked = _night(tmp_path)
    assert (code, _alarms(said)) == (0, set()), said
    copy = tmp_path / "readback"
    assert f"wal-fetch 000000010000000000000009 {copy}/wal" in asked
    assert f"backup-fetch {copy}/base {NEWEST}" in asked
    assert not copy.exists()


@requires_posix_shell
def test_a_backup_that_cannot_be_read_back_is_an_alarm(tmp_path: Path) -> None:
    code, said, _ = _night(tmp_path, fetch='mkdir -p "$2"; exit 1')
    assert code != 0
    assert "backup_unreadable" in _alarms(said), said
    assert not (tmp_path / "readback").exists()


@requires_posix_shell
def test_a_backup_whose_log_cannot_be_read_back_is_an_alarm(tmp_path: Path) -> None:
    code, said, _ = _night(tmp_path, wal=': > "$3"')
    assert code != 0
    assert "backup_unreadable" in _alarms(said), said


@requires_posix_shell
def test_damaged_pages_are_an_alarm_though_the_push_succeeds(tmp_path: Path) -> None:
    code, said, _ = _night(tmp_path, push_says=DAMAGED)
    assert _alarms(said) == {"backup_page_damage"}, said
    assert code == 0


def _walg_with_a_gap(*, from_newest: str) -> str:
    whole = json.dumps({"integrity": {"status": "FAILURE"}, "timeline": {"status": "OK"}})
    newest = json.dumps({"integrity": {"status": from_newest}, "timeline": {"status": "OK"}})
    listing = json.dumps([{**b, "time": "2099-01-01T00:00:00Z"} for b in reversed(BACKUPS)])
    return f"""#!/bin/sh
case "$*" in
  *--backup-name*) echo '{newest}' ;;
  wal-verify*)     echo '{whole}' ;;
  backup-list*)    echo '{listing}' ;;
esac
"""


@requires_posix_shell
def test_a_gap_a_newer_backup_has_passed_does_not_hold_the_check_red(tmp_path: Path) -> None:
    code, said = _health(tmp_path, walg=_walg_with_a_gap(from_newest="OK"))
    assert _alarms(said) == {"wal_chain_old_gap"}, said
    assert code == 0


@requires_posix_shell
def test_a_gap_after_the_newest_backup_is_still_the_page(tmp_path: Path) -> None:
    code, said = _health(tmp_path, walg=_walg_with_a_gap(from_newest="FAILURE"))
    assert "wal_chain_broken" in _alarms(said), said
    assert code == 1


@requires_posix_shell
def test_the_databases_disk_is_watched_every_quarter_of_an_hour(tmp_path: Path) -> None:
    psql = _psql().replace(
        'case "$*" in', f'case "$*" in\n  *data_directory*) echo "{tmp_path}" ;;'
    )
    code, said = _health(tmp_path, psql=psql, MAX_DISK_USED_PCT="0")
    assert "disk_nearly_full" in _alarms(said), said
    assert code == 1
    code, said = _health(tmp_path, psql=psql, MAX_DISK_USED_PCT="101")
    assert (code, _alarms(said)) == (0, set()), said


@requires_posix_shell
def test_an_application_that_is_gone_is_told_from_outside_it(tmp_path: Path) -> None:
    """Its own processes watch each other; with all of them gone the backups were healthy, the
    outside watcher was told so, and nobody heard."""
    deployed = tmp_path / "deployed-sha"
    gone = {"APP_URL": "http://127.0.0.1:1/healthz/live", "APP_TRIES": "2", "APP_RETRY_S": "0"}
    code, said = _health(tmp_path, APP_RECORD=str(deployed), **gone)
    assert (code, _alarms(said)) == (0, set()), "no release was ever deployed here"
    deployed.write_text("abc")
    code, said = _health(tmp_path, APP_RECORD=str(deployed), **gone)
    assert (code, _alarms(said)) == (1, {"application_down"}), said
