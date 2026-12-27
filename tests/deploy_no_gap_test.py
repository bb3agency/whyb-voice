"""A deploy replaces the api, the receiver and the web with nobody meeting a closed door.

Each of the three has a second address that only a deploy uses. Two kinds of question here: do
the files that name those addresses name the same ones, and does the script do things in the one
order that leaves something answering at every moment, also when a release is broken. The script's
functions are run in bash with docker, nginx and pm2 stood in for, as `deploy_swap_gates_test`
does it.
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml
from tests.deploy_swap_gates_test import _PRELUDE, _functions

REPO = Path(__file__).resolve().parents[1]
SITE = (REPO / "infra/nginx/whyb.conf.template").read_text(encoding="utf-8")
SCRIPT = (REPO / "scripts/vps-deploy.sh").read_text(encoding="utf-8")
SERVICES = yaml.safe_load((REPO / "compose.prod.yml").read_text(encoding="utf-8"))["services"]
BASH = shutil.which("bash")

pytestmark = pytest.mark.skipif(BASH is None, reason="needs bash")

UPSTREAMS = {"api": "whyb_api", "voice-runtime": "whyb_hooks", "web": "whyb_web"}


def _upstream(component: str) -> str:
    block = re.search(rf"^upstream {UPSTREAMS[component]} \{{\n(.*?)^\}}", SITE, re.M | re.S)
    assert block, component
    return block.group(1)


def _edge_ports(component: str) -> list[str]:
    said = subprocess.run(
        [str(BASH), "-c", f"{_functions('edge_ports')}\nedge_ports {component}"],
        capture_output=True,
        text=True,
        check=True,
    )
    return said.stdout.split()


@pytest.mark.parametrize("component", sorted(UPSTREAMS))
def test_nginx_and_the_deploy_know_the_same_two_addresses(component: str) -> None:
    first, second = _edge_ports(component)
    lines = re.findall(r"^    server (.*);$", _upstream(component), re.M)
    assert lines == [f"127.0.0.1:{first} max_fails=0", f"127.0.0.1:{second} max_fails=0 backup"]
    for name, port in ((component, first), (f"{component}-standby", second)):
        assert re.search(rf"^    {name}\) +printf 'http://127\.0\.0\.1:{port}/", SCRIPT, re.M), name


@pytest.mark.parametrize("component", ["api", "voice-runtime"])
def test_the_second_copy_is_the_same_service_on_the_second_port(component: str) -> None:
    live, standby = SERVICES[component], SERVICES[f"{component}-standby"]
    first, second = _edge_ports(component)
    inside = live["ports"][0].rsplit(":", 1)[1]
    assert live["ports"] == [f"127.0.0.1:{first}:{inside}"]
    assert standby["ports"] == [f"127.0.0.1:{second}:{inside}"]
    assert standby["profiles"] == ["standby"], "`up` with no names must not start it"
    differ = {key for key in {*live, *standby} if live.get(key) != standby.get(key)}
    assert differ == {"ports", "profiles"}


def test_no_server_closes_an_idle_connection_before_nginx_does() -> None:
    held = {int(value) for value in re.findall(r"^    keepalive_timeout (\d+)s;$", SITE, re.M)}
    assert len(held) == 1, held
    for component in ("api", "voice-runtime"):
        flag = next(a for a in SERVICES[component]["command"] if "timeout-keep-alive" in a)
        assert int(flag.split("=")[1]) > max(held), component


#: docker, nginx and pm2 as far as the functions under test reach them. `LIVE` names what answers,
#: and every step that matters is written to `$LOG` in the order it happened.
_WORLD = r"""
D=$(mktemp -d); LOG=$D/log; : > "$LOG"
NGINX_CONF_DIR=$D/conf.d; NGINX_SNIPPET_DIR=$D/snippets; NGINX_STAGING_ROOT=$D/staging
NGINX_APPLY=$D/apply; NGINX_AUTO_RELOAD=1; STANDBY_MIN_AVAILABLE_MB=0
STANDBY_UP=(); STANDBY_SERVES=0
mkdir -p "$NGINX_CONF_DIR" "$NGINX_SNIPPET_DIR" "$NGINX_STAGING_ROOT"/{conf.d,snippets}
echo > "$NGINX_SNIPPET_DIR/whyb-proxy.conf"
cp "$SITE_TEMPLATE" "$NGINX_CONF_DIR/whyb-site.conf"
sudo() {
  if [[ "$*" == *" -l "* ]]; then return 0; fi
  cp "$NGINX_STAGING_ROOT"/conf.d/*.conf "$NGINX_CONF_DIR/"
  echo "nginx prefers $(preferred)" >> "$LOG"
}
preferred() { grep -oE '127\.0\.0\.1:[0-9]+ max_fails=0;' "$NGINX_CONF_DIR/whyb-site.conf" \
  | grep -oE ':[0-9]+' | tr -d ':\n' | sed 's/..../& /g; s/ $//'; }
docker() {
  case "$1" in
    ps) local service=${*: -1}; service=${service##*=}
        if [[ "$LIVE$DEAD" == *"<$service>"* ]]; then echo "$service"; fi ;;
    rm) echo "remove $2" >> "$LOG"; LIVE=${LIVE//"<$2>"/}; DEAD=${DEAD//"<$2>"/} ;;
  esac
}
compose() {
  if [[ -n "${NO_STANDBY_SERVICE:-}" && "$*" == *standby* ]]; then return 1; fi
  case "$*" in
    *up*) echo "start ${*: -1}" >> "$LOG"
          if [[ " $BROKEN " == *" ${*: -1} "* ]]; then
            LIVE=${LIVE//"<${*: -1}>"/}; DEAD+="<${*: -1}>"
          else LIVE+="<${*: -1}>"; fi ;;
  esac
}
curl() {
  local port; port=$(grep -oE ':[0-9]+/' <<<"${*: -1}" | tr -d ':/')
  case $port in
    8000) [[ "$LIVE" == *"<api>"* ]] ;;
    8001) [[ "$LIVE" == *"<api-standby>"* ]] ;;
    8100) [[ "$LIVE" == *"<voice-runtime>"* ]] ;;
    8101) [[ "$LIVE" == *"<voice-runtime-standby>"* ]] ;;
  esac
}
BROKEN=""; DEAD=""; LIVE="<api><voice-runtime>"
trap 'leave_no_standby; echo ---; cat "$LOG"' EXIT
"""

_BESIDE = (
    "health_url",
    "answers",
    "wait_healthy",
    "wait_settled",
    "swap_service",
    "edge_ports",
    "point_edge",
    "start_beside",
    "standby_container",
    "stop_beside",
    "clear_old_standby",
    "swap_beside",
    "leave_no_standby",
)


def _deploy(body: str) -> tuple[int, str, list[str]]:
    result = subprocess.run(
        [str(BASH), "-s"],
        input=_PRELUDE
        + f"SITE_TEMPLATE={REPO / 'infra/nginx/whyb.conf.template'}\n"
        + _functions(*_BESIDE)
        + _WORLD
        + body,
        capture_output=True,
        text=True,
        timeout=60,
    )
    said, _, log = result.stdout.partition("---\n")
    return result.returncode, said + result.stderr, log.splitlines()


def test_the_traffic_moves_before_a_live_service_is_touched_and_back_before_the_copy_goes() -> None:
    code, said, log = _deploy("start_beside api voice-runtime\nswap_beside api voice-runtime\n")
    assert code == 0, said
    assert log == [
        "start api-standby",
        "start voice-runtime-standby",
        "nginx prefers 3000 8001 8101",
        "start api",
        "start voice-runtime",
        "nginx prefers 3000 8000 8100",
        "remove api-standby",
        "remove voice-runtime-standby",
    ]


def test_a_release_that_cannot_start_is_found_with_the_live_one_untouched() -> None:
    code, said, log = _deploy("BROKEN=api-standby\nstart_beside api\nswap_beside api\n")
    assert code == 1
    assert "the live one was left alone" in said
    assert log == ["start api-standby", "remove api-standby"]


def test_the_copy_stays_when_it_is_all_that_answers() -> None:
    """The live container was replaced and its successor does not come up."""
    code, said, log = _deploy("BROKEN=api\nstart_beside api\nswap_beside api\n")
    assert code == 1
    assert "LEAVE IT" in said
    assert log == ["start api-standby", "nginx prefers 3000 8001 8100", "start api"]


def test_the_next_deploy_takes_over_from_a_copy_that_is_serving() -> None:
    code, said, log = _deploy(
        "point_edge second api\nLIVE='<api-standby><voice-runtime>'\nclear_old_standby api\n"
    )
    assert code == 0, said
    assert log == [
        "nginx prefers 3000 8001 8100",
        "start api",
        "nginx prefers 3000 8000 8100",
        "remove api-standby",
    ]


#: The part of the main program that replaces the api and the receiver.
_SWAP = SCRIPT[
    SCRIPT.index("\nbeside=()\nfor service in api") : SCRIPT.index("\n# After the api and the rec")
]


@pytest.mark.parametrize(
    ("what", "settings"),
    [
        ("a deploy with no room for a second copy", "STANDBY_MIN_AVAILABLE_MB=999999999"),
        ("a rollback to a release from before the second copy", "NO_STANDBY_SERVICE=1"),
    ],
)
@pytest.mark.parametrize("live", ["", "<api>"])
def test_what_a_dead_deploy_left_serving_never_outlives_the_next_one(
    what: str, settings: str, live: str
) -> None:
    """nginx still prefers the copy, so a deploy that only replaced the api itself said DEPLOYED
    while everybody went on reaching the release that had failed."""
    code, said, log = _deploy(
        _functions("in_plan", "edge_has_standby", "room_for_standby", "can_run_beside")
        + f"{settings}\nROOT=$D; echo '  api-standby:' > $D/$COMPOSE_FILE\n"
        + 'if [[ -n "${NO_STANDBY_SERVICE:-}" ]]; then echo > $D/$COMPOSE_FILE; fi\n'
        + f"PLAN=(api); point_edge second api; LIVE='{live}<api-standby><voice-runtime>'\n"
        + _SWAP
    )
    assert code == 0, (what, said)
    assert "remove api-standby" in log, (what, log)
    assert [line for line in log if line.startswith("nginx")][-1] == "nginx prefers 3000 8000 8100"
    assert "start api" in log
    if not live:
        assert log.index("start api") < log.index("remove api-standby")


def test_a_deploy_that_is_stopped_takes_its_second_copy_away() -> None:
    """A signal ends the script with an exit trap that reads 0."""
    code, said, log = _deploy("start_beside api\nkill -TERM $$\n")
    assert code != 0, said
    assert log == ["start api-standby", "remove api-standby"]


def test_moving_the_traffic_there_and_back_leaves_the_installed_file_as_it_was() -> None:
    """The nginx step compares what is installed byte for byte."""
    code, said, _ = _deploy(
        "point_edge second api web\npoint_edge first web api\n"
        'cmp "$SITE_TEMPLATE" "$NGINX_CONF_DIR/whyb-site.conf"\n'
    )
    assert code == 0, said


def test_an_operator_who_keeps_nginx_to_himself_still_gets_the_second_address() -> None:
    """Without the reload switch nginx is left alone; the copy still answers as `backup`."""
    code, said, log = _deploy("NGINX_AUTO_RELOAD=0\nstart_beside api\nswap_beside api\n")
    assert code == 0, said
    assert log == ["start api-standby", "start api", "remove api-standby"]


_WEB = ("start_web_beside", "stop_web_beside", "put_web_back", "deploy_web")

#: The web as pm2 runs it: what each process serves is the build under the directory it was
#: started on, at the moment it was started. What `BAD` matches (`build@process`) never answers.
_WEB_WORLD = r"""
web=$D/apps/web; ROOT=$D
mkdir -p "$web/.next"; echo old > "$web/.next/which"
WEB_BUILD=""; WEB_BUILD_HEAP_MB=2048; BAD=${BAD:-none}
can_run_beside() { return 0; }
declare -A ON=([whyb-web]=old)
nice() { shift 2; "$@"; }
ionice() { shift 2; "$@"; }
pnpm() { if [[ "$*" == *build* ]]; then echo new > "$web/.next-build/which"; fi; }
pm2() {
  local name=whyb-web dir=.next
  if [[ "$*" == *standby* ]]; then name=whyb-web-standby; dir=.next-standby; fi
  case $1 in
    describe) [[ -n "${ON[$name]:-}" ]] ;;
    delete) unset "ON[$name]"; echo "pm2 delete $name" >> "$LOG" ;;
    save) SAVED=${!ON[*]} ;;
    start|reload)
      ON[$name]=$(cat "$web/$dir/which"); echo "pm2 $1 $name: ${ON[$name]}" >> "$LOG"
      if env | grep -q ^RUNNER_TRACKING_ID=; then echo "$name ends with the job" >> "$LOG"; fi ;;
  esac
}
curl() {
  local name=whyb-web; if [[ "$*" == *:3001/* ]]; then name=whyb-web-standby; fi
  [[ -n "${ON[$name]:-}" && "${ON[$name]}@$name" != $BAD ]]
}
"""


def _deploy_web(settings: str = "") -> tuple[int, str, list[str]]:
    body = _functions(*_WEB) + settings + _WEB_WORLD
    return _deploy(body + 'deploy_web; ls -A "$web" >> "$LOG"\n')


def test_the_new_web_serves_from_its_second_address_while_the_live_one_is_replaced() -> None:
    code, said, log = _deploy_web()
    assert code == 0, said
    assert log == [
        "pm2 start whyb-web-standby: new",
        "nginx prefers 3001 8000 8100",
        "pm2 delete whyb-web",
        "pm2 start whyb-web: new",
        "nginx prefers 3000 8000 8100",
        "pm2 delete whyb-web-standby",
        ".next",
    ]


def test_the_new_web_outlives_the_job_that_started_it() -> None:
    """GitHub's runner stops, when a job ends, every process that carries its variable: the web of
    27 Dec 2026 was stopped one second after DEPLOYED, and a visitor read a 502."""
    code, said, log = _deploy_web("export RUNNER_TRACKING_ID=github_1\n")
    assert code == 0, said
    assert "pm2 start whyb-web: new" in log
    assert not [line for line in log if line.endswith("ends with the job")]


def test_a_reboot_after_a_deploy_does_not_bring_the_second_web_back() -> None:
    """pm2 starts what its saved list holds, and the list is saved while both run."""
    body = _functions(*_WEB) + _WEB_WORLD + 'deploy_web; echo "saved: $SAVED" >> "$LOG"\n'
    code, said, log = _deploy(body)
    assert code == 0, said
    assert log[-1] == "saved: whyb-web"


def test_a_second_web_left_serving_goes_when_there_is_no_room_for_a_new_one() -> None:
    world = "can_run_beside() { return 1; }\nON[whyb-web-standby]=failed\npoint_edge second web\n"
    code, said, log = _deploy(_functions(*_WEB) + _WEB_WORLD + world + "deploy_web\n")
    assert code == 0, said
    assert log == [
        "nginx prefers 3001 8000 8100",
        "pm2 reload whyb-web: new",
        "nginx prefers 3000 8000 8100",
        "pm2 delete whyb-web-standby",
    ]


def test_pm2_reads_the_second_webs_definition_as_one() -> None:
    """pm2 takes a `.config.cjs` file for a definition and runs any other script as a program,
    under the file's own name (seen on pm2 7.0.3: `ecosystem.standby` online, nothing answering)."""
    named = set(re.findall(r'pm2 start "\$(?:web|ROOT/apps/web)/([^"]+)"', SCRIPT))
    assert named == {"ecosystem.config.cjs", "ecosystem.standby.config.cjs"}
    for name in named:
        assert (REPO / "apps/web" / name).is_file(), name


def test_a_web_build_that_cannot_start_never_reaches_the_live_one() -> None:
    code, said, log = _deploy_web("BAD='new@*'\n")
    assert code == 1
    assert "the live one was left alone" in said
    assert log == ["pm2 start whyb-web-standby: new", "pm2 delete whyb-web-standby"]


def test_a_web_that_fails_only_on_its_own_address_goes_back_to_the_build_before() -> None:
    code, said, log = _deploy_web("BAD=new@whyb-web\n")
    assert code == 1
    assert "PREVIOUS one was put back" in said
    assert log == [
        "pm2 start whyb-web-standby: new",
        "nginx prefers 3001 8000 8100",
        "pm2 delete whyb-web",
        "pm2 start whyb-web: new",
        "pm2 reload whyb-web: old",
        "nginx prefers 3000 8000 8100",
        "pm2 delete whyb-web-standby",
    ]


def test_the_image_made_ahead_is_the_one_the_deploy_would_make() -> None:
    """`--build-only` runs `docker build` on a copy of the commit; compose must ask for no more."""
    assert SERVICES["api"]["build"] == {"context": ".", "dockerfile": "Dockerfile"}
    assert 'docker build --tag "$ref" "$tree"' in SCRIPT


def test_an_image_already_there_is_not_made_again_and_an_unknown_commit_is_refused() -> None:
    world = """
IMAGE_REPO=whyb/app; ROOT=/x; STATE_DIR=$D
git() { [[ "$*" != *cat-file* || -z "${UNKNOWN:-}" ]]; }
docker() { echo "docker $1 $2" >> "$LOG"; }
last_deployed_sha() { :; }
"""
    sha = "a" * 40
    code, said, log = _deploy(_functions("build_ahead") + world + f"build_ahead {sha}\n")
    assert (code, log) == (0, ["docker image inspect"]), said
    code, said, log = _deploy(_functions("build_ahead") + world + f"UNKNOWN=1\nbuild_ahead {sha}\n")
    assert code == 1 and "is not a commit" in said and log == []
