"""GitHub Actions hardening that a diff to a workflow can quietly undo.

* Every third-party action is pinned to a full commit SHA (OpenSSF Scorecard
  "Pinned-Dependencies"): a tag can be moved under us, a SHA cannot.
* Every `actions/checkout` sets `persist-credentials: false`, so the job token is not left
  in `.git/config` for dependency install scripts and the test suite to read (Scorecard
  "Token-Permissions", zizmor "artipacked").
* A job split over machines covers the whole of its suite: parts 1 to N, each named as one of N.
* The Python advisory gate audits the hash-pinned lockfile export. The earlier
  `pip-audit --local` under `uv run --with` audited only pip-audit's own environment and
  passed a lockfile carrying a published Pillow advisory.
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml

REPO_ROOT = Path(__file__).resolve().parents[1]
WORKFLOWS = sorted((REPO_ROOT / ".github" / "workflows").glob("*.yml"))


def _steps(path: Path) -> list[dict[str, Any]]:
    document = yaml.safe_load(path.read_text(encoding="utf-8"))
    return [step for job in document["jobs"].values() for step in job.get("steps", [])]


def _all_steps() -> list[tuple[str, dict[str, Any]]]:
    return [(path.name, step) for path in WORKFLOWS for step in _steps(path)]


def test_the_workflows_are_found() -> None:
    assert {"ci.yml", "deploy.yml"} <= {path.name for path in WORKFLOWS}


@pytest.mark.parametrize(
    ("workflow", "step"),
    [(name, step) for name, step in _all_steps() if "uses" in step],
    ids=lambda value: value if isinstance(value, str) else str(value.get("uses")),
)
def test_every_action_is_pinned_to_a_commit_sha(workflow: str, step: dict[str, Any]) -> None:
    uses = str(step["uses"])
    if uses.startswith(("./", "docker://")):
        return
    _, _, ref = uses.partition("@")
    assert len(ref) == 40 and all(c in "0123456789abcdef" for c in ref), (workflow, uses)


def test_every_checkout_drops_the_persisted_token() -> None:
    checkouts = [
        (name, step)
        for name, step in _all_steps()
        if str(step.get("uses", "")).startswith("actions/checkout@")
    ]
    assert checkouts
    for name, step in checkouts:
        assert (step.get("with") or {}).get("persist-credentials") is False, name


def test_python_audit_reads_the_hashed_lockfile_export() -> None:
    commands = [
        str(step.get("run", ""))
        for _, step in _all_steps()
        if "pip-audit" in str(step.get("run", ""))
    ]
    assert len(commands) == 1
    command = commands[0]
    assert "uv export --frozen" in command
    assert "--require-hashes" in command
    assert "-r " in command
    assert "pip-audit==" in command


def test_every_python_lockfile_is_audited() -> None:
    """A project with a lock of its own is not in the root's export."""
    [command] = [
        str(step.get("run", ""))
        for _, step in _all_steps()
        if "pip-audit" in str(step.get("run", ""))
    ]
    listed = subprocess.run(
        ["git", "ls-files", "uv.lock", "**/uv.lock"],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()
    assert "uv.lock" in listed
    own = [Path(lock).parent.as_posix() for lock in listed if lock != "uv.lock"]
    assert own, "no project has a lock of its own any more: this test can go"
    for project in own:
        assert f"--project {project} " in command, project


@pytest.mark.parametrize("job", ["suite", "web-tests"])
def test_a_suite_split_over_machines_leaves_no_part_out(job: str) -> None:
    """The backend's checker would refuse a missing part; nothing would notice one of the web's."""
    ci = next(path for path in WORKFLOWS if path.name == "ci.yml")
    split = yaml.safe_load(ci.read_text(encoding="utf-8"))["jobs"][job]
    parts = split["strategy"]["matrix"]["part"]
    assert parts == list(range(1, len(parts) + 1))
    assert split["strategy"]["fail-fast"] is False
    [tests] = [step for step in split["steps"] if step.get("name") == "Tests"]
    assert tests["env"]["PART"] == f"${{{{ matrix.part }}}}/{len(parts)}"
    assert '"$PART"' in tests["run"] and "if" not in tests


def test_the_advisory_the_audit_passes_over_is_about_code_nothing_here_calls() -> None:
    audit = next(str(s["run"]) for _, s in _all_steps() if "pip-audit==" in str(s.get("run")))
    assert audit.count("--ignore-vuln") == 1 and "--ignore-vuln CVE-2026-137940" in audit
    calls = [
        str(path.relative_to(REPO_ROOT))
        for root in ("apps", "packages", "scripts")
        for path in (REPO_ROOT / root).rglob("*.py")
        if "node_modules" not in path.parts and "ImageMath" in path.read_text(encoding="utf-8")
    ]
    assert calls == []
