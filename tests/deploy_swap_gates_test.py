"""Behaviour of five `scripts/vps-deploy.sh` functions, executed in bash with stubs.

The other deploy guards read the script as text; these run the real function bodies,
lifted out of the script, against a stubbed `docker`/`compose`/`git`. What each pins:

1. A service with no HTTP health endpoint (workers) is watched after its swap. A worker
   that dies on import used to pass: `wait_healthy` returned 0 for anything without a URL,
   and `restart: unless-stopped` kept the container restarting behind a green deploy.
2. `deployed-sha` only advances when every component that changed since it is running
   HEAD. A named-component deploy used to advance it anyway, so the next `--changed` run
   diffed from a commit whose api change had never shipped and reported nothing to do.
3. A non-revision line from `alembic current` is refused. The revision checker answers
   "absent" for any unresolvable string, and "absent" skips migrations.
4. The web build runs at the lowest CPU and I/O priority with a V8 heap ceiling, so it
   cannot starve the live api on a one-vCPU host.
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest
from tests.voice_runtime_import_surface_test import ALLOWED_APPS_MODULES

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "vps-deploy.sh"
BASH = shutil.which("bash")

pytestmark = pytest.mark.skipif(BASH is None, reason="needs bash")


def _functions(*names: str) -> str:
    source = SCRIPT.read_text(encoding="utf-8")
    bodies = []
    for name in names:
        match = re.search(rf"^{re.escape(name)}\(\) \{{", source, re.M)
        assert match, f"{name}() is gone from vps-deploy.sh"
        end = source.index("\n}\n", match.start())
        bodies.append(source[match.start() : end + 3])
    return "\n".join(bodies)


_PRELUDE = r"""
set -Eeuo pipefail
readonly ALL_COMPONENTS=(api voice-runtime workers workers-bulk voice-worker web nginx)
COMPOSE_PROJECT=whyb
COMPOSE_FILE=compose.prod.yml
ROOT=/nonexistent
HEALTH_ATTEMPTS=1
HEALTH_INTERVAL_S=0
SETTLE_S=0
log()  { printf '%s\n' "$*"; }
warn() { printf '[warn] %s\n' "$*" >&2; }
die()  { printf '[abort] %s\n' "$*" >&2; exit 1; }
step() { log "$1"; }
sleep() { :; }
voice_only() { false; }
# Replaced in place unless a test says otherwise; `deploy_no_gap_test` has the other way.
can_run_beside() { return 1; }
stop_web_beside() { :; }
"""


def _run(body: str) -> subprocess.CompletedProcess[str]:
    assert BASH is not None
    return subprocess.run(
        [BASH, "-s"], input=_PRELUDE + body, capture_output=True, text=True, timeout=60
    )


_HEALTH = _functions("health_url", "answers", "wait_healthy", "wait_settled")


@pytest.mark.parametrize("state", ["restarting 1", "running 3", "exited 0"])
def test_a_worker_that_is_not_staying_up_fails_its_swap(state: str) -> None:
    result = _run(
        _HEALTH
        + f"""
compose() {{ [[ "$1" == ps ]] && echo 0123456789abcdef; }}
docker() {{ echo '{state}'; }}
wait_healthy workers
echo PASSED
"""
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "PASSED" not in result.stdout
    assert "not staying up" in result.stderr


def test_a_worker_with_no_container_fails_its_swap() -> None:
    result = _run(
        _HEALTH
        + """
compose() { :; }
docker() { echo 'running 0'; }
wait_healthy workers
echo PASSED
"""
    )
    assert result.returncode == 1
    assert "no container" in result.stderr


def test_a_worker_that_stays_up_passes_its_swap() -> None:
    result = _run(
        _HEALTH
        + """
compose() { [[ "$1" == ps ]] && echo 0123456789abcdef; }
docker() { echo 'running 0'; }
wait_healthy workers
echo PASSED
"""
    )
    assert result.returncode == 0, result.stderr
    assert "PASSED" in result.stdout


_POINTER = _functions(
    "in_plan",
    "components_for_paths",
    "voice_worker_here",
    "on_this_host",
    "last_deployed_sha",
    "components_since_last_deploy",
    "record_deploy",
)

# The range old..new changes the api monolith and voice-runtime.
_GIT_STUB = r"""
git() {
  case "$*" in
    *cat-file*) return 0 ;;
    *diff*) printf 'apps/api/crm/service.py\napps/voice-runtime/main.py\n' ;;
  esac
}
STATE_DIR=$(mktemp -d)
printf 'old\n' > "$STATE_DIR/deployed-sha"
HEAD_SHA=new
MIGRATIONS_SKIPPED=0
"""


def _pointer_after(mode: str, plan: str) -> str:
    result = _run(
        _POINTER
        + _GIT_STUB
        + f"""
MODE={mode}
PLAN=({plan})
record_deploy
cat "$STATE_DIR/deployed-sha"
rm -rf "$STATE_DIR"
"""
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.strip().splitlines()[-1]


def test_a_partial_named_deploy_does_not_advance_the_pointer() -> None:
    assert _pointer_after("explicit", "voice-runtime") == "old"


def test_a_named_deploy_covering_every_change_advances_the_pointer() -> None:
    assert _pointer_after("explicit", "api voice-runtime workers workers-bulk") == "new"


def test_a_changed_or_all_deploy_advances_the_pointer() -> None:
    assert _pointer_after("changed", "api voice-runtime workers workers-bulk") == "new"
    assert _pointer_after("all", "api voice-runtime workers workers-bulk web nginx") == "new"


def test_the_script_and_this_prelude_name_the_same_components() -> None:
    declared = re.search(r"^readonly ALL_COMPONENTS=\((.*)\)$", SCRIPT.read_text("utf-8"), re.M)
    assert declared
    assert f"readonly ALL_COMPONENTS=({declared.group(1)})" in _PRELUDE


def _plan_for(mode: str, selected: str) -> list[str]:
    result = _run(
        _functions(
            "in_plan",
            "components_for_paths",
            "voice_worker_here",
            "on_this_host",
            "last_deployed_sha",
            "components_since_last_deploy",
            "note_loop_elsewhere",
            "resolve_plan",
        )
        + _GIT_STUB
        + f"""
MODE={mode}
SELECTED=({selected})
PLAN=()
resolve_plan >/dev/null
echo "${{PLAN[*]}}"
rm -rf "$STATE_DIR"
"""
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.strip().splitlines()[-1].split()


def test_naming_workers_deploys_the_bulk_worker_too() -> None:
    """D-929: the founder's `api voice-runtime workers web` must keep deploying both
    worker services, or a release moving a job onto the bulk queue leaves it unread."""
    plan = _plan_for("explicit", "api voice-runtime workers web")
    assert "workers" in plan
    assert "workers-bulk" in plan


def test_the_bulk_worker_can_be_deployed_alone() -> None:
    assert _plan_for("explicit", "workers-bulk") == ["workers-bulk"]


def test_a_change_the_main_worker_runs_also_deploys_the_bulk_worker() -> None:
    # `_GIT_STUB`'s range touches apps/api/crm, which both workers import.
    assert "workers-bulk" in _plan_for("changed", "")


def test_the_bulk_worker_is_watched_like_the_main_one() -> None:
    result = _run(
        _HEALTH
        + """
compose() { [[ "$1" == ps ]] && echo 0123456789abcdef; }
docker() { echo 'restarting 1'; }
wait_healthy workers-bulk
echo PASSED
"""
    )
    assert result.returncode == 1, result.stdout + result.stderr
    assert "not staying up" in result.stderr


def test_both_workers_are_swapped_before_the_api() -> None:
    loops = re.findall(r"^for component in (.*); do$", SCRIPT.read_text("utf-8"), re.M)
    assert loops
    order = " ".join(loops).split()
    assert order.index("workers") < order.index("api")
    assert order.index("workers-bulk") < order.index("api")


@pytest.mark.parametrize(
    "printed",
    [
        '{"event":"x"}',
        "INFO",
        "INFO  [alembic.runtime.migration] Context impl PostgresqlImpl.",
        "f1c40d8b6e93 (head)\nunreadable",
        "custom_rev_id",
    ],
)
def test_a_line_that_is_not_a_revision_id_is_refused_not_read_as_a_rollback(
    printed: str,
) -> None:
    result = _run(
        _functions("rolling_back_onto_a_newer_database")
        + f"""
compose() {{ echo CHECKER_CALLED; return 3; }}
DB_REVISION_BEFORE=$'{printed.replace(chr(10), "\\n")}'
if rolling_back_onto_a_newer_database; then echo SKIPPED; else echo MIGRATE; fi
"""
    )
    assert result.returncode == 1, result.stdout
    assert "SKIPPED" not in result.stdout
    assert "CHECKER_CALLED" not in result.stdout


@pytest.mark.parametrize("printed", ["f1c40d8b6e93 (head)", "f1c40d8b6e93"])
def test_a_real_revision_still_reaches_the_checker(printed: str) -> None:
    result = _run(
        _functions("rolling_back_onto_a_newer_database")
        + f"""
compose() {{ return 0; }}
DB_REVISION_BEFORE='{printed}'
if rolling_back_onto_a_newer_database; then echo SKIPPED; else echo MIGRATE; fi
"""
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "MIGRATE"


@pytest.mark.parametrize(("ready", "migrates"), [(0, False), (22, True), (7, True)])
def test_a_database_behind_the_live_release_is_migrated_though_no_revision_changed(
    ready: int, migrates: bool
) -> None:
    """A restore to before a migration leaves the recorded commit ahead of the schema, so the
    recorded commit alone may not skip the step. 22 is curl's answer to a 503, 7 to no api."""
    result = _run(
        _functions("live_schema_is_current", "in_plan", "last_deployed_sha", "run_migrations")
        + f"""
STATE_DIR=$(mktemp -d); echo 0123456789abcdef > "$STATE_DIR/deployed-sha"
MODE=changed; PLAN=(api); DB_REVISION_BEFORE=; DB_REVISION_AFTER=
git() {{ return 0; }}
curl() {{ return {ready}; }}
rolling_back_onto_a_newer_database() {{ return 1; }}
compose() {{ printf 'compose %s\n' "$*" >&2; echo 0123456789ab; }}
run_migrations
"""
    )
    assert result.returncode == 0, result.stderr
    assert ("--no-deps migrate" in result.stderr) is migrates, result.stdout + result.stderr


def test_every_revision_in_the_tree_has_the_shape_the_deploy_accepts() -> None:
    """A custom `--rev-id` would make every deploy refuse at the migration step; this
    catches it in CI instead."""
    versions = SCRIPT.parents[1] / "alembic" / "versions"
    ids = [
        match.group(1)
        for path in sorted(versions.glob("*.py"))
        if (
            match := re.search(
                r"^revision(?::\s*str)?\s*=\s*[\"']([^\"']+)[\"']",
                path.read_text(encoding="utf-8"),
                re.M,
            )
        )
    ]
    assert ids, "no alembic revisions found"
    odd = [rev for rev in ids if not re.fullmatch(r"[0-9a-f]{12}", rev)]
    assert not odd, f"revision ids vps-deploy.sh would refuse: {odd}"


def _web_after_a_build_that_does_not_answer(tmp_path: Path, answering: str, had: bool) -> str:
    """Run `deploy_web` where only the build named `answering` serves; return how it ended."""
    web = tmp_path / "apps" / "web"
    (web / ".next").mkdir(parents=True)
    (web / ".next" / "which").write_text("old", encoding="utf-8")
    result = _run(
        _functions("health_url", "answers", "put_web_back", "deploy_web")
        + ("" if had else f'\nrm -rf "{web}/.next"\n')
        + f"""
ROOT={tmp_path}
WEB_BUILD=""; WEB_BUILD_HEAP_MB=2048; SERVING=
nice() {{ shift 2; "$@"; }}
ionice() {{ shift 2; "$@"; }}
pnpm() {{ if [[ "$*" == *build* ]]; then echo new > "{web}/.next-build/which"; fi; }}
pm2() {{ if [[ "$1" == reload ]]; then SERVING=$(cat "{web}/.next/which"); fi; }}
curl() {{ [[ "$SERVING" == "{answering}" ]]; }}
mkdir -p "{web}/.next-build"
deploy_web
"""
    )
    (tmp_path / "exit").write_text(str(result.returncode), encoding="utf-8")
    return result.stdout + result.stderr


def test_a_web_build_that_does_not_answer_is_replaced_by_the_one_before_it(tmp_path: Path) -> None:
    said = _web_after_a_build_that_does_not_answer(tmp_path, answering="old", had=True)
    web = tmp_path / "apps" / "web"
    assert (tmp_path / "exit").read_text() == "1", "the deploy still fails"
    assert (web / ".next" / "which").read_text().strip() == "old", said
    assert (web / ".next-build" / "which").read_text().strip() == "new"
    assert "PREVIOUS one was put back" in said
    assert "pm2 logs" in said, "the web runs under pm2; `docker compose logs web` finds nothing"


def test_a_web_build_that_answers_is_kept(tmp_path: Path) -> None:
    said = _web_after_a_build_that_does_not_answer(tmp_path, answering="new", had=True)
    web = tmp_path / "apps" / "web"
    assert (tmp_path / "exit").read_text() == "0", said
    assert (web / ".next" / "which").read_text().strip() == "new"
    assert not (web / ".next-prev").exists()


def test_a_first_web_build_that_does_not_answer_has_nothing_to_go_back_to(tmp_path: Path) -> None:
    said = _web_after_a_build_that_does_not_answer(tmp_path, answering="old", had=False)
    assert (tmp_path / "exit").read_text() == "1"
    assert "no\n     earlier build" in said


def test_a_web_build_pm2_will_not_load_is_replaced_by_the_one_before_it(tmp_path: Path) -> None:
    """The process that served the old build still answers, over files that are gone."""
    web = tmp_path / "apps" / "web"
    (web / ".next").mkdir(parents=True)
    (web / ".next" / "which").write_text("old", encoding="utf-8")
    result = _run(
        _functions("health_url", "answers", "put_web_back", "deploy_web")
        + f"""
ROOT={tmp_path}
WEB_BUILD=""; WEB_BUILD_HEAP_MB=2048
nice() {{ shift 2; "$@"; }}
ionice() {{ shift 2; "$@"; }}
pnpm() {{ if [[ "$*" == *build* ]]; then echo new > "{web}/.next-build/which"; fi; }}
pm2() {{ [[ "$1" != reload ]]; }}
curl() {{ return 0; }}
deploy_web
"""
    )
    assert result.returncode == 1
    assert (web / ".next" / "which").read_text() == "old", result.stderr
    assert "PREVIOUS one was put back" in result.stderr


def test_a_build_left_aside_by_a_deploy_that_died_is_not_thrown_away(tmp_path: Path) -> None:
    """Killed between the two renames, a deploy leaves no `.next`: the only working build is
    `.next-prev`, and the next deploy began by deleting it."""
    web = tmp_path / "apps" / "web"
    (web / ".next-prev").mkdir(parents=True)
    (web / ".next-prev" / "which").write_text("old", encoding="utf-8")
    result = _run(
        _functions("health_url", "answers", "put_web_back", "deploy_web")
        + f"""
ROOT={tmp_path}
WEB_BUILD=""; WEB_BUILD_HEAP_MB=2048
nice() {{ shift 2; "$@"; }}
ionice() {{ shift 2; "$@"; }}
pnpm() {{ [[ "$*" != *build* ]]; }}
deploy_web
"""
    )
    assert result.returncode != 0, "this build fails too"
    assert (web / ".next" / "which").read_text() == "old", result.stderr


def _web_build_invocations(extra: str = "") -> list[str]:
    """Run `deploy_web` with pnpm, pm2, nice and ionice stubbed; return what each recorded."""
    result = _run(
        _functions("deploy_web")
        + extra
        + r"""
WEB_BUILD=""
WEB_BUILD_HEAP_MB=2048
LOG=$(mktemp)
nice() { printf 'nice %s\n' "$1 $2" >> "$LOG"; shift 2; "$@"; }
ionice() { printf 'ionice %s\n' "$1 $2" >> "$LOG"; shift 2; "$@"; }
pnpm() { printf 'pnpm %s | NODE_OPTIONS=%s | BUILD=%s\n' "$*" "${NODE_OPTIONS:-}" \
  "${WHYB_DEPLOY_BUILD:-}" >> "$LOG"; }
pm2() { return 0; }
answers() { return 0; }
deploy_web
cat "$LOG"
rm -f "$LOG"
"""
    )
    assert result.returncode == 0, result.stderr
    return [
        line
        for line in result.stdout.splitlines()
        if line.split(" ")[0] in {"nice", "ionice", "pnpm"}
    ]


def test_the_web_build_yields_to_the_live_api_and_has_a_heap_ceiling() -> None:
    """On the one-vCPU production host the web build runs beside the live api; at default
    priority with no ceiling it starved an api worker until its supervisor replaced it."""
    lines = _web_build_invocations()
    build = [line for line in lines if line.startswith("pnpm -C apps/web build")]
    assert build == ["pnpm -C apps/web build | NODE_OPTIONS=--max-old-space-size=2048 | BUILD=1"]
    install = lines.index("pnpm install --frozen-lockfile | NODE_OPTIONS= | BUILD=")
    built = lines.index(build[0])
    for at in (install, built):
        assert lines[at - 2 : at] == ["nice -n 19", "ionice -c 3"], lines


def test_an_operators_node_options_are_kept_beside_the_ceiling() -> None:
    lines = _web_build_invocations('export NODE_OPTIONS="--trace-warnings"\n')
    assert (
        "pnpm -C apps/web build | NODE_OPTIONS=--trace-warnings --max-old-space-size=2048 | BUILD=1"
        in lines
    )


def _components(*paths: str) -> list[str]:
    listed = " ".join(f"'{path}'" for path in paths)
    result = _run(
        _functions("components_for_paths") + f"\nprintf '%s\\n' {listed} | components_for_paths\n"
    )
    assert result.returncode == 0, result.stderr
    return result.stdout.split()


def test_the_receivers_inbox_claim_redeploys_voice_runtime() -> None:
    """voice-runtime loads `reliability/service.py` and `db/session.py`; a change there
    shipped to the api and the workers and left the webhook receiver on the old code."""
    for path in ("apps/api/reliability/service.py", "apps/api/db/session.py"):
        assert "voice-runtime" in _components(path), path


def _file_of(module: str) -> str:
    path = Path(*module.split("."))
    root = SCRIPT.parents[1]
    return (path / "__init__.py" if (root / path).is_dir() else path.with_suffix(".py")).as_posix()


def test_every_module_voice_runtime_loads_from_the_repository_redeploys_it() -> None:
    """The list the receiver may load is pinned in its import test; this script's arm was a
    second copy of it by hand and missed `reliability/call_claims.py`."""
    files = {_file_of(module) for module in ALLOWED_APPS_MODULES if module != "apps.api.core"}
    assert "apps/api/reliability/call_claims.py" in files
    for path in sorted(files):
        assert (SCRIPT.parents[1] / path).is_file(), path
        assert "voice-runtime" in _components(path), path


def test_the_rest_of_the_monolith_does_not_redeploy_voice_runtime() -> None:
    assert "voice-runtime" not in _components("apps/api/crm/service.py")


def test_a_script_an_operator_runs_in_the_workers_redeploys_them() -> None:
    """The image holds `scripts`, and a release changing only one said "nothing to deploy": the
    runbook's command then ran the release before."""
    root = SCRIPT.parents[1]
    said = "".join(
        path.read_text("utf-8")
        for folder in ("runbooks", "docs")
        for path in sorted((root / folder).glob("*.md"))
    )
    run_there = set(re.findall(r"exec -T\s*\\?\s*workers python -m scripts\.(\w+)", said))
    assert {"replay_repairs", "refresh_plivo_addresses", "processor_erasure"} <= run_there
    for name in sorted(run_there | {"redrive_empty_calls", "a_script_of_tomorrow"}):
        assert _components(f"scripts/{name}.py") == ["workers", "workers-bulk"], name


@pytest.mark.parametrize(
    "path",
    [
        "scripts/check_docs_drift.py",
        "scripts/host_alert.py",
        "scripts/seed_dev.py",
        "scripts/spike/kb_pgvector_latency.py",
        "scripts/backup/basebackup.sh",
        "scripts/vps-deploy.sh",
    ],
)
def test_a_script_no_container_runs_swaps_nothing(path: str) -> None:
    assert _components(path) == []


def test_a_worker_module_the_api_imports_redeploys_the_api() -> None:
    assert "api" in _components("apps/workers/redaction.py")
    assert "api" in _components("scripts/seed.py")


# --- our own call loop ---------------------------------------------------------------------------

_LOOP_PLAN = _functions(
    "in_plan",
    "components_for_paths",
    "voice_worker_here",
    "on_this_host",
    "last_deployed_sha",
    "components_since_last_deploy",
    "note_loop_elsewhere",
    "resolve_plan",
    "record_deploy",
)


def _loop_deploy(
    tmp_path: Path,
    mode: str,
    named: str,
    *changed: str,
    here: bool,
    release_has_it: bool = True,
) -> tuple[subprocess.CompletedProcess[str], list[str], str]:
    """Resolve a plan and record it. `here` is a server that runs the loop itself."""
    root = tmp_path / "srv"
    root.mkdir(exist_ok=True)
    if release_has_it:
        (root / "compose.voice.yml").write_text("name: whyb-voice\n", encoding="utf-8")
    if here:
        (root / ".env.voice").write_text("WORKER_API_TOKEN=x\n", encoding="utf-8")
    (root / "deployed-sha").write_text("old\n", encoding="utf-8")
    result = _run(
        _LOOP_PLAN
        + _GIT_STUB
        + f"""
git() {{ case "$*" in *cat-file*) return 0 ;; *diff*) printf '%s\\n' {" ".join(changed)} ;; esac }}
rm -rf "$STATE_DIR"
ROOT='{root.as_posix()}'
STATE_DIR="$ROOT"
VOICE_COMPOSE_FILE=compose.voice.yml
MODE={mode}
SELECTED=({named})
PLAN=()
resolve_plan
record_deploy >/dev/null
echo "PLAN ${{PLAN[*]}}"
"""
    )
    plan = [line for line in result.stdout.splitlines() if line.startswith("PLAN")]
    pointer = (root / "deployed-sha").read_text(encoding="utf-8").strip()
    return result, plan[0].split()[1:] if plan else [], pointer


_USUAL = "api voice-runtime workers web"
_ELSEWHERE = "pipecat cloud deploy --config-file apps/voice-worker/pcc-deploy.toml"


@pytest.mark.parametrize(
    "path",
    [
        "apps/voice-worker/voice_worker/call.py",
        "apps/voice-worker/uv.lock",
        "packages/shared/src/whyb_shared/voice_session.py",
        "compose.voice.yml",
    ],
)
def test_what_the_call_loop_is_built_from_redeploys_it(path: str) -> None:
    assert "voice-worker" in _components(path)


def test_the_rest_of_the_repository_does_not_redeploy_the_call_loop() -> None:
    for path in ("uv.lock", "apps/api/core/settings.py", "apps/workers/dial.py", "Dockerfile"):
        assert "voice-worker" not in _components(path), path
    assert _components("apps/voice-worker/serve.py") == ["voice-worker"]


@pytest.mark.parametrize("mode,named", [("explicit", _USUAL), ("changed", ""), ("all", "")])
def test_a_server_without_the_call_loop_deploys_as_it_did(
    tmp_path: Path, mode: str, named: str
) -> None:
    changed = ("apps/voice-worker/serve.py", "packages/shared/x.py")
    result, plan, pointer = _loop_deploy(tmp_path, mode, named, *changed, here=False)
    assert result.returncode == 0, result.stderr
    assert "voice-worker" not in plan and "api" in plan
    assert pointer == "new", "a component this server never runs may not hold the pointer back"
    assert result.stderr.count(_ELSEWHERE) == 1


def test_a_server_without_the_call_loop_is_told_nothing_when_it_did_not_change(
    tmp_path: Path,
) -> None:
    result, _, _ = _loop_deploy(tmp_path, "explicit", _USUAL, "apps/api/crm/x.py", here=False)
    assert result.returncode == 0 and _ELSEWHERE not in result.stderr


def test_naming_the_call_loop_on_a_server_without_it_says_how_to_have_it(tmp_path: Path) -> None:
    result, _, _ = _loop_deploy(tmp_path, "explicit", "voice-worker", "x", here=False)
    assert result.returncode == 1
    assert "runbooks/voice-worker.md" in result.stderr and _ELSEWHERE in result.stderr


@pytest.mark.parametrize("mode,named", [("explicit", _USUAL), ("changed", ""), ("all", "")])
def test_a_server_with_the_call_loop_deploys_it_when_it_changed(
    tmp_path: Path, mode: str, named: str
) -> None:
    result, plan, pointer = _loop_deploy(
        tmp_path, mode, named, "packages/shared/x.py", "apps/web/x.ts", "infra/nginx/x", here=True
    )
    assert result.returncode == 0, result.stderr
    assert plan.count("voice-worker") == 1
    assert _ELSEWHERE not in result.stderr
    # The explicit list leaves nginx out, which is waiting.
    assert pointer == ("old" if mode == "explicit" else "new")


def test_the_usual_command_leaves_a_call_loop_that_did_not_change(tmp_path: Path) -> None:
    _, plan, _ = _loop_deploy(tmp_path, "explicit", _USUAL, "apps/api/crm/x.py", here=True)
    assert "voice-worker" not in plan and "api" in plan


@pytest.mark.parametrize("mode,named", [("explicit", _USUAL), ("all", "")])
def test_a_server_with_the_call_loop_can_go_back_to_a_release_from_before_it(
    tmp_path: Path, mode: str, named: str
) -> None:
    """Everything of the loop reads as changed, because the older release has none of it."""
    changed = ("apps/voice-worker/serve.py", "compose.voice.yml", "apps/api/crm/x.py")
    result, plan, _ = _loop_deploy(tmp_path, mode, named, *changed, here=True, release_has_it=False)
    assert result.returncode == 0, result.stderr
    assert "api" in plan and "voice-worker" not in plan
    assert "left as it is" in result.stderr and _ELSEWHERE not in result.stderr


def test_the_call_loop_is_not_deployed_from_a_release_without_it(tmp_path: Path) -> None:
    result, _, _ = _loop_deploy(
        tmp_path, "explicit", "voice-worker", "x", here=True, release_has_it=False
    )
    assert result.returncode == 1 and "has no call loop" in result.stderr


def _loop_swap(running: str, *, comes_up: bool = True) -> subprocess.CompletedProcess[str]:
    """Run `deploy_voice` with `running` (of voice-a, voice-b) taking calls."""
    return _run(
        _functions("voice_port", "voice_takes_calls", "start_voice", "deploy_voice")
        + f"""
VOICE_COMPOSE_FILE=compose.voice.yml
UP=" {running} "
voice_compose() {{
  local service="${{*: -1}}"
  case "$1" in
    ps) [[ "$UP" != *" $service "* ]] || echo id ;;
    up) echo "DO $*"; {'UP+="$service "' if comes_up else ":"} ;;
    kill) echo "DO $*"; UP="${{UP/ $service / }}" ;;
  esac
}}
curl() {{
  case "$*" in
    *:8200/*) [[ "$UP" == *" voice-a "* ]] ;;
    *:8201/*) [[ "$UP" == *" voice-b "* ]] ;;
  esac
}}
deploy_voice
"""
    )


def _did(result: subprocess.CompletedProcess[str]) -> list[str]:
    return [line[3:] for line in result.stdout.splitlines() if line.startswith("DO ")]


@pytest.mark.parametrize("old,new", [("voice-a", "voice-b"), ("voice-b", "voice-a")])
def test_the_new_call_loop_takes_calls_before_the_old_one_is_told_to_leave(
    old: str, new: str
) -> None:
    result = _loop_swap(old)
    assert result.returncode == 0, result.stderr
    assert _did(result) == [f"up -d --no-build --no-deps {new}", f"kill -s SIGTERM {old}"]


def test_the_first_call_loop_on_a_server_just_starts() -> None:
    result = _loop_swap("")
    assert result.returncode == 0, result.stderr
    assert _did(result) == ["up -d --no-build --no-deps voice-a"]


def test_a_new_call_loop_that_does_not_answer_leaves_the_old_one_on_its_calls() -> None:
    result = _loop_swap("voice-a", comes_up=False)
    assert result.returncode == 1
    assert _did(result) == ["up -d --no-build --no-deps voice-b"]


def test_two_call_loops_sharing_the_calls_are_replaced_one_after_the_other() -> None:
    result = _loop_swap("voice-a voice-b")
    assert result.returncode == 0, result.stderr
    assert _did(result) == [f"up -d --no-build --no-deps {s}" for s in ("voice-a", "voice-b")]


def test_each_commit_of_the_call_loop_has_an_image_of_its_own_and_a_rollback_reuses_it() -> None:
    compose = (SCRIPT.parents[1] / "compose.voice.yml").read_text(encoding="utf-8")
    assert "image: whyb/voice-worker:${WHYB_IMAGE_TAG:-local}" in compose
    for held, built in (("return 0", False), ("return 1", True)):
        result = _run(
            _functions("build_voice_image")
            + f"""
VOICE_IMAGE_REPO=whyb/voice-worker
WHYB_IMAGE_TAG=0123456789ab
docker() {{ echo "ASKED $3"; {held}; }}
voice_compose() {{ echo "BUILT $WHYB_IMAGE_TAG"; }}
build_voice_image
"""
        )
        assert result.returncode == 0, result.stderr
        assert ("BUILT 0123456789ab" in result.stdout) is built


def test_the_call_loops_ports_are_one_list_in_three_files() -> None:
    root = SCRIPT.parents[1]
    compose = (root / "compose.voice.yml").read_text(encoding="utf-8")
    vhost = (root / "infra/nginx/voice.conf.template").read_text(encoding="utf-8")
    script = _run(_functions("voice_port") + "voice_port voice-a; voice_port voice-b").stdout
    ports = re.findall(r'ports: \["127\.0\.0\.1:(\d+):8080"\]', compose)
    assert len(ports) == 2
    assert ports == re.findall(r"server 127\.0\.0\.1:(\d+)", vhost) == script.split()


def test_only_a_server_with_the_call_loop_renders_its_public_name() -> None:
    body = _functions("render_nginx")
    line = next(x for x in body.splitlines() if "voice.conf.template" in x)
    before = body[: body.index(line)]
    assert before.rindex("if voice_worker_here; then") > before.rindex("origin-trust.conf.template")
    assert body.count("voice.conf.template") == 1


# --- a release that changes no component ---------------------------------------------------------


def _resolve_nothing(
    tmp_path: Path, *, dry_run: int
) -> tuple[subprocess.CompletedProcess[str], Path]:
    root = tmp_path / "srv"
    root.mkdir()
    (root / "deployed-sha").write_text("old\n", encoding="utf-8")
    result = _run(
        _LOOP_PLAN
        + _GIT_STUB
        + f"""
git() {{ case "$*" in *cat-file*) return 0 ;; *diff*) printf 'docs/DEPLOYMENT.md\\n' ;; esac }}
rm -rf "$STATE_DIR"
ROOT='{root.as_posix()}'
STATE_DIR="$ROOT"
MODE=changed
DRY_RUN={dry_run}
SELECTED=()
PLAN=()
resolve_plan
echo "NOT REACHED"
"""
    )
    return result, root


def test_a_release_that_changes_no_component_moves_the_pointer_to_it(tmp_path: Path) -> None:
    """Left at the older commit, the pointer kept a docs-only release looking undeployed,
    and `scripts/deploy/auto-deploy.sh` took a full pre-deploy backup every two minutes
    until the next code push, rotating the pre-migration dump out of its keep-10 window."""
    result, root = _resolve_nothing(tmp_path, dry_run=0)
    assert result.returncode == 0, result.stderr
    assert "nothing to deploy" in result.stdout
    assert "NOT REACHED" not in result.stdout
    assert (root / "deployed-sha").read_text(encoding="utf-8").strip() == "new"
    assert "nothing to deploy" in (root / "history").read_text(encoding="utf-8")


def test_a_dry_run_that_finds_nothing_records_nothing(tmp_path: Path) -> None:
    result, root = _resolve_nothing(tmp_path, dry_run=1)
    assert result.returncode == 0, result.stderr
    assert (root / "deployed-sha").read_text(encoding="utf-8").strip() == "old"
    assert not (root / "history").exists()


def test_the_deploy_is_recorded_before_the_housekeeping_prune() -> None:
    """A prune that fails after every swap succeeded must not leave the release recorded
    as undeployed, so the record is written first."""
    source = SCRIPT.read_text(encoding="utf-8")
    main = source[source.index("\npreflight\nsync_checkout\n") :]
    assert main.index("\nrecord_deploy\n") < main.index("\npost_deploy_prune\n")


@pytest.mark.skipif(shutil.which("envsubst") is None, reason="needs envsubst")
def test_the_rendered_nginx_config_outlives_a_private_tmp(tmp_path: Path) -> None:
    """With NGINX_AUTO_RELOAD unset the nginx step fails by printing `sudo install <file>`
    for a human. `whyb-autodeploy.service` runs with PrivateTmp=yes, so a render under
    /tmp named files that vanished with the unit. It renders under the state directory, and
    keeps only the newest render."""
    state = tmp_path / "state"
    stale = state / "nginx-render.old"
    stale.mkdir(parents=True)
    repo = SCRIPT.parents[1]
    result = _run(
        _functions("installed_origin_pull", "render_nginx")
        + f"""
ROOT='{repo.as_posix()}'
STATE_DIR='{state.as_posix()}'
ROOT_DOMAIN=example.test TLS_LIVE_DIR='{(tmp_path / "no-tls").as_posix()}'
ORIGIN_CERT_PATH=/x.pem ORIGIN_KEY_PATH=/x.key NGINX_CONF_DIR='{(tmp_path / "no-site").as_posix()}'
voice_worker_here() {{ return 1; }}
render_nginx
echo "STAGED $NGINX_STAGING"
"""
    )
    assert result.returncode == 0, result.stderr
    staged = Path(result.stdout.strip().splitlines()[-1].removeprefix("STAGED "))
    assert staged.parent == state
    assert (staged / "whyb-site.conf").is_file()
    assert not stale.exists()


def test_the_deploy_swallows_no_failure_with_or_true() -> None:
    """The script's header promises no `|| true`, and an operator reads that promise as
    "every failure here is loud". Two had crept into the web step."""
    code = [
        line
        for line in SCRIPT.read_text(encoding="utf-8").splitlines()
        if not line.lstrip().startswith("#")
    ]
    assert not [line for line in code if re.search(r"\|\|\s*true\b", line)]
