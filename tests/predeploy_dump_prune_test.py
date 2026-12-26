"""Pre-deploy pg_dumps are pruned to the newest 5 or the last 14 days, and none but the newest
outlives the 35 days clients are told.

Only the names `whyb-predeploy-backup` writes are pruned; a dump made by hand in the same
directory survives every rule.
"""

from __future__ import annotations

import os
import re
import subprocess
import time
from datetime import UTC, datetime
from pathlib import Path

from apps.api.compliance.deletion import BACKUP_WINDOW_DAYS
from tests.platform_support import requires_posix_shell

REPO_ROOT = Path(__file__).resolve().parents[1]
PRUNE = REPO_ROOT / "scripts" / "backup" / "prune-predeploy-dumps.sh"
PREDEPLOY_BACKUP = REPO_ROOT / "infra" / "privileged" / "sbin" / "whyb-predeploy-backup"
DAY = 86400
_OWN_DUMP = re.compile(r"^OWN_DUMP='([^']+)'$", re.MULTILINE)


def _own_name(when: float) -> str:
    """The name `whyb-predeploy-backup` gives a dump taken at `when`."""
    stamp = datetime.fromtimestamp(when, tz=UTC).strftime("%Y%m%dT%H%M%SZ")
    return f"pre-deploy-{stamp}.dump"


def _aged(path: Path, age_days: int) -> Path:
    when = time.time() - age_days * DAY
    path.write_bytes(b"x")
    os.utime(path, (when, when))
    return path


def _dumps(directory: Path, ages_days: list[int]) -> list[Path]:
    # A minute apart as well, so two dumps of the same age never share a name.
    now = time.time()
    return [
        _aged(directory / _own_name(now - age * DAY - i * 60), age)
        for i, age in enumerate(ages_days)
    ]


def _prune(directory: Path, *args: str, **env: str) -> subprocess.CompletedProcess[str]:
    bin_dir = directory.parent / "bin"
    bin_dir.mkdir(exist_ok=True)
    (bin_dir / "logger").write_text("#!/bin/sh\nexit 0\n")
    (bin_dir / "logger").chmod(0o755)
    full_env = {
        **os.environ,
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "PREDEPLOY_DUMP_DIR": str(directory),
        **env,
    }
    return subprocess.run(
        ["bash", str(PRUNE), *args], capture_output=True, text=True, env=full_env, timeout=60
    )


@requires_posix_shell
def test_old_dumps_beyond_the_newest_five_are_deleted(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    paths = _dumps(folder, [1, 3, 20, 25, 30, 40, 50, 60])
    proc = _prune(folder)
    assert proc.returncode == 0, proc.stderr
    survivors = sorted(p.name for p in folder.iterdir())
    assert survivors == sorted(p.name for p in paths[:5])
    assert "deleted=3" in proc.stdout


@requires_posix_shell
def test_recent_dumps_are_kept_even_beyond_five(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    _dumps(folder, [1, 2, 3, 4, 5, 6, 7, 8])
    proc = _prune(folder)
    assert proc.returncode == 0, proc.stderr
    assert len(list(folder.iterdir())) == 8


@requires_posix_shell
def test_a_quiet_fortnight_never_leaves_fewer_than_five(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    _dumps(folder, [29, 30, 31, 32, 33, 34])
    proc = _prune(folder)
    assert proc.returncode == 0, proc.stderr
    assert len(list(folder.iterdir())) == 5


@requires_posix_shell
def test_only_dump_files_are_touched(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    _dumps(folder, [40, 41, 42, 43, 44, 45, 46])
    keep = folder / "notes.txt"
    keep.write_text("keep me")
    os.utime(keep, (time.time() - 90 * DAY, time.time() - 90 * DAY))
    proc = _prune(folder)
    assert proc.returncode == 0, proc.stderr
    assert keep.exists()


@requires_posix_shell
def test_a_missing_directory_is_nothing_to_do(tmp_path: Path) -> None:
    proc = _prune(tmp_path / "absent")
    assert proc.returncode == 0, proc.stderr


@requires_posix_shell
def test_a_non_numeric_setting_is_refused(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    _dumps(folder, [40, 41, 42, 43, 44, 45, 46])
    proc = _prune(folder, PREDEPLOY_DUMP_KEEP_LAST="five")
    assert proc.returncode == 2
    assert len(list(folder.iterdir())) == 7


@requires_posix_shell
def test_a_leading_zero_is_read_as_decimal_not_octal(tmp_path: Path) -> None:
    # `08` is not octal; read as such, the keep-newest guard errored and was skipped, and
    # every dump past the age cutoff went, the newest included.
    folder = tmp_path / "dumps"
    folder.mkdir()
    _dumps(folder, [20, 21, 22, 23, 24, 25, 26, 27, 28, 29])
    proc = _prune(folder, PREDEPLOY_DUMP_KEEP_LAST="08", PREDEPLOY_DUMP_KEEP_DAYS="09")
    assert proc.returncode == 0, proc.stderr
    assert "value too great" not in proc.stderr
    assert len(list(folder.iterdir())) == 8


@requires_posix_shell
def test_a_hand_made_dump_is_never_pruned(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    own = _dumps(folder, [40, 41, 42, 43, 44, 45, 46])
    hand_made = [
        _aged(folder / "move.dump", 90),
        _aged(folder / "pre-abc1234-2026-09-01-1200.dump", 90),
        _aged(folder / "pre-deploy-before-move.dump", 90),
    ]
    proc = _prune(folder, PREDEPLOY_DUMP_KEEP_LAST="0", PREDEPLOY_DUMP_KEEP_DAYS="0")
    assert proc.returncode == 0, proc.stderr
    assert all(path.exists() for path in hand_made)
    assert [path.exists() for path in own] == [True] + [False] * 6
    assert "deleted=6" in proc.stdout


@requires_posix_shell
def test_no_dump_but_the_newest_outlives_what_clients_are_told(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    paths = _dumps(folder, [BACKUP_WINDOW_DAYS - 1, BACKUP_WINDOW_DAYS + 1, 60])
    assert _prune(folder).returncode == 0
    assert [path.exists() for path in paths] == [True, False, False]


@requires_posix_shell
def test_the_newest_good_dump_is_kept_at_any_age(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    empty, newest, older = _dumps(folder, [80, 90, 100])
    empty.write_bytes(b"")
    os.utime(empty, (time.time() - 80 * DAY, time.time() - 80 * DAY))
    assert _prune(folder).returncode == 0
    assert [path.exists() for path in (empty, newest, older)] == [False, True, False]


def _two_folders(tmp_path: Path) -> tuple[Path, Path, list[Path], list[Path]]:
    folder, old = tmp_path / "whyb", tmp_path / "calevate"
    folder.mkdir()
    old.mkdir()
    return folder, old, _dumps(folder, [1, 2]), _dumps(old, [34, 36, 40])


@requires_posix_shell
def test_the_folder_from_before_the_rename_waits_for_the_setting(tmp_path: Path) -> None:
    folder, old, ours, before = _two_folders(tmp_path)
    proc = _prune(folder)
    assert proc.returncode == 0, proc.stderr
    assert all(path.exists() for path in [*ours, *before])

    proc = _prune(folder, PREDEPLOY_DUMP_OLD_DIR=str(old))
    assert proc.returncode == 0, proc.stderr
    assert all(path.exists() for path in ours)
    # The newest dump of all is in the first folder, so nothing in the old one is kept for it.
    assert [path.exists() for path in before] == [True, False, False]


@requires_posix_shell
def test_a_dry_run_names_what_would_go_and_deletes_nothing(tmp_path: Path) -> None:
    folder, old, ours, before = _two_folders(tmp_path)
    by_hand = _aged(old / "pre-whyb-20261218-0900.dump", 50)
    proc = _prune(folder, "--dry-run", PREDEPLOY_DUMP_OLD_DIR=str(old))
    assert proc.returncode == 0, proc.stderr
    assert all(path.exists() for path in [*ours, *before, by_hand])
    said = proc.stdout.splitlines()
    assert said[:2] == [f"would delete: {path}" for path in before[1:]]
    assert f"not ours to delete, past the limit: {by_hand}" in said
    assert "2 would be deleted" in said[-1]


@requires_posix_shell
def test_an_unknown_option_is_refused(tmp_path: Path) -> None:
    folder = tmp_path / "dumps"
    folder.mkdir()
    (kept, gone) = _dumps(folder, [40, 41])
    assert _prune(folder, "--dryrun").returncode == 2
    assert kept.exists()
    assert gone.exists()


def test_the_limit_is_the_figure_clients_are_told() -> None:
    assert f"PREDEPLOY_DUMP_MAX_DAYS:-{BACKUP_WINDOW_DAYS}}}" in PRUNE.read_text()


def test_both_retention_rules_match_the_same_names() -> None:
    """The root script's own KEEP prune and the nightly prune select by one glob."""
    patterns = [_OWN_DUMP.findall(path.read_text()) for path in (PRUNE, PREDEPLOY_BACKUP)]
    assert patterns[0] == patterns[1]
    assert len(patterns[0]) == 1
    assert "$OWN_DUMP" in PREDEPLOY_BACKUP.read_text().split("mapfile -t old", 1)[1]


def test_the_glob_matches_the_name_the_backup_writes() -> None:
    from fnmatch import fnmatchcase

    (glob,) = _OWN_DUMP.findall(PREDEPLOY_BACKUP.read_text())
    assert 'pre-deploy-$(date -u +%Y%m%dT%H%M%SZ).dump"' in PREDEPLOY_BACKUP.read_text()
    assert fnmatchcase(_own_name(time.time()), glob)
    assert not fnmatchcase(_own_name(time.time()) + ".partial", glob)
    assert not fnmatchcase("move.dump", glob)


@requires_posix_shell
def test_a_dump_that_never_finished_does_not_stay_for_ever(tmp_path: Path) -> None:
    """A host that goes down during the dump leaves `<name>.partial`, which no rule matched."""
    directory = tmp_path / "dumps"
    directory.mkdir()
    [kept] = _dumps(directory, [1])
    dead = _aged(directory / f"{_own_name(time.time() - 3 * DAY)}.partial", 3)
    running = _aged(directory / f"{_own_name(time.time())}.partial", 0)
    by_hand = _aged(directory / "move.dump.partial", 60)
    said = _prune(directory, "--dry-run")
    assert dead.name in said.stdout and running.name not in said.stdout, said.stderr
    assert dead.exists()
    assert _prune(directory).returncode == 0
    assert not dead.exists()
    assert kept.exists() and running.exists() and by_hand.exists()
