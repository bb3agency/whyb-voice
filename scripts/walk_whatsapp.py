"""A client's WhatsApp from Connect to Disconnect, through the running stack and a real browser.

    python -m scripts.walk_whatsapp                start everything, walk every part, take it down
    python -m scripts.walk_whatsapp --only payment one part of the walk (names: whatsapp.walk.mjs)
    python -m scripts.walk_whatsapp --keep         leave the stack up; run again with --again
    python -m scripts.walk_whatsapp --shots DIR    also save pictures of the screen's states

What runs is ours and real: Postgres, Redis, the object store, the API, the workers and the web
app. Meta is `tests/meta_stand.py`: its Graph API at `graph.facebook.com`, behind a certificate
only these containers trust, and its webhooks signed and posted to our real address. Meta's window
is a page the browser is served in place of `www.facebook.com`, so our own code checks its origin.
The stack's networks have no way out, so nothing here reaches Meta, AiSensy or Interakt.

The workers keep our calling hours by a clock that is always inside them (`tests/walk_workers`), so
the walk can be run at night; the hours themselves are held by the unit tests.

The walk itself is `apps/web/walk/whatsapp.walk.mjs`. Needs Docker, Node and the Chromium that
`playwright-core install chromium` puts on this machine.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
UV = "ghcr.io/astral-sh/uv:python3.12-bookworm-slim"
NGINX = "nginx:mainline"
POSTGRES = "pgvector/pgvector:pg16"
REDIS = "redis:7-alpine"
#: Containers, networks and volume of one walk are named after this, and only those are removed.
NAME = "whyb-whatsapp-walk"
INSIDE, OUTSIDE, TLS = f"{NAME}-inside", f"{NAME}-outside", f"{NAME}-tls"
#: Public, which the guard on our outbound calls requires of any address it is sent to.
WORLD_RANGE = "157.240.22.0/24"
GRAPH, HOOKS = "graph.facebook.com", "api.whyb-walk.test"
PROVIDERS = ("backend.aisensy.com", "api.interakt.ai")
#: What the browser on this machine is given: the API, and the stand-in's controls.
API_PORT, STAND_PORT, WEB_PORT = 18080, 18081, 18082
WEB_LOG = Path(tempfile.gettempdir()) / f"{NAME}-web.log"
STORES = ("whyb-dev-minio", "calevate-dev-minio")

ENV = {
    "APP_ENV": "local",
    "ENGINE": "fake",
    "DATABASE_URL": "postgresql+psycopg://whyb_app:whyb_app@postgres:5432/whyb",
    "ALEMBIC_DATABASE_URL": "postgresql+psycopg://whyb:whyb@postgres:5432/whyb",
    "REDIS_URL": "redis://redis:6379/0",
    "OBJECT_STORE_ENDPOINT": "http://store:9000",
    "OBJECT_STORE_BUCKET": "whyb-walk",
    "AWS_ACCESS_KEY_ID": "whyb",
    "AWS_SECRET_ACCESS_KEY": "whybvoice123",
    "AWS_DEFAULT_REGION": "us-east-1",
    "META_APP_ID": "2421617778451023",
    "META_APP_SECRET": "walk-app-secret",
    "WHATSAPP_SIGNUP_CONFIG_ID": "3363034750548253",
    "WHATSAPP_WEBHOOK_VERIFY_TOKEN": "walk-verify-token",
    "WHATSAPP_ONBOARDING_WEEKLY_LIMIT": "50",
    "WALK_HOOK": f"https://{HOOKS}/hooks/v1/meta/whatsapp",
    "PATH": "/opt/venv/bin:/usr/local/bin:/usr/bin:/bin",
    "PYTHONPATH": "/app:/tls",
    "PYTHONDONTWRITEBYTECODE": "1",
    "PYTHONUNBUFFERED": "1",
    "SSL_CERT_FILE": "/tls/ca.pem",
}


_CERTIFICATE = """
import datetime, sys
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
names, now = sys.argv[1:], datetime.datetime.now(datetime.UTC)
def made(subject, issuer, key, signer, *extensions):
    built = x509.CertificateBuilder().subject_name(subject).issuer_name(issuer)
    built = built.public_key(key.public_key()).serial_number(x509.random_serial_number())
    built = built.not_valid_before(now - datetime.timedelta(days=1))
    built = built.not_valid_after(now + datetime.timedelta(days=30))
    for extension, critical in extensions:
        built = built.add_extension(extension, critical)
    return built.sign(signer, hashes.SHA256())
def called(name):
    return x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
root, leaf = ec.generate_private_key(ec.SECP256R1()), ec.generate_private_key(ec.SECP256R1())
authority = called("whyb walk")
usage = x509.KeyUsage(True, False, False, False, False, True, True, False, False)
ca = made(authority, authority, root, root, (x509.BasicConstraints(True, 0), True), (usage, True),
          (x509.SubjectKeyIdentifier.from_public_key(root.public_key()), False))
cert = made(called("walk"), authority, leaf, root,
            (x509.SubjectAlternativeName([x509.DNSName(n) for n in names]), False),
            (x509.AuthorityKeyIdentifier.from_issuer_public_key(root.public_key()), False))
pem = serialization.Encoding.PEM
open("/tls/ca.pem", "wb").write(ca.public_bytes(pem))
open("/tls/cert.pem", "wb").write(cert.public_bytes(pem))
open("/tls/key.pem", "wb").write(leaf.private_bytes(
    pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
# The guarded outbound client reads no SSL_CERT_FILE, only certifi's list.
open("/tls/sitecustomize.py", "w").write(
    'import certifi; certifi.where = lambda: "/tls/ca.pem"')
"""

_BUCKET = """
from apps.api.core.settings import get_settings
from apps.workers.storage import _client
_client().create_bucket(Bucket=get_settings().object_store_bucket)
"""

_PREPARE = "alembic upgrade head && python -m scripts.seed && python -c '{bucket}'"


def docker(*args: str, check: bool = True, stdin: str | None = None) -> str:
    done = subprocess.run(
        ["docker", *args], capture_output=True, text=True, encoding="utf-8", input=stdin
    )
    if check and done.returncode:
        sys.exit(f"docker {' '.join(args[:6])}\n{done.stdout}{done.stderr}")
    return done.stdout.strip()


def _flags(env: dict[str, str]) -> list[str]:
    return [part for key, value in env.items() for part in ("-e", f"{key}={value}")]


def environment(venv: str) -> None:
    """Fill the volume once. The walk's own networks have no way out, so this one does."""
    here = ["run", "--rm", "-v", f"{venv}:/opt/venv"]
    python = ["test", "-x", "/opt/venv/bin/python"]
    if subprocess.run(["docker", *here, UV, *python], capture_output=True).returncode == 0:
        return
    print(f"making the Python environment in the volume {venv}", flush=True)
    env = {"UV_PROJECT_ENVIRONMENT": "/opt/venv", "UV_LINK_MODE": "copy"}
    tree = ["-v", f"{ROOT.as_posix()}:/app", "-w", "/app"]
    docker(*here, *tree, *_flags(env), UV, "sh", "-c", "uv sync --frozen --all-packages")


def _front() -> str:
    """The world's side: Meta's host to the stand-in, our hook address to the API."""

    def server(name: str, target: str) -> str:
        return (
            "server { listen 443 ssl; ssl_certificate /tls/cert.pem; "
            "ssl_certificate_key /tls/key.pem; resolver 127.0.0.11 valid=1s; "
            f"server_name {name}; location / {{ set $to {target}; proxy_pass http://$to; "
            "proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto https; "
            "client_max_body_size 8m; } }\n"
        )

    outside = " ".join((GRAPH, *PROVIDERS))
    return "events {}\nhttp {\n" + server(outside, "meta:9000") + server(HOOKS, "api:8000") + "}\n"


def _door() -> str:
    """This machine's side: the two ports the browser is given, and nothing else."""

    def server(port: int, target: str) -> str:
        return (
            f"server {{ listen {port}; resolver 127.0.0.11 valid=1s; location / {{ "
            f"set $to {target}; proxy_pass http://$to; proxy_http_version 1.1; "
            "proxy_set_header Host $http_host; proxy_buffering off; proxy_read_timeout 1h; } }\n"
        )

    return (
        "events {}\nhttp {\n"
        + server(API_PORT, "api:8000")
        + server(STAND_PORT, "meta:9000")
        + "}\n"
    )


def _python(venv: str) -> list[str]:
    return [
        *("-v", f"{venv}:/opt/venv:ro", "-v", f"{ROOT.as_posix()}:/app:ro"),
        *("-v", f"{TLS}:/tls:ro", "-w", "/app", *_flags(ENV)),
    ]


def start(name: str, *args: str, inside: bool = True, world: list[str] | None = None) -> None:
    home = ["--network", INSIDE, "--network-alias", name] if inside else []
    docker("create", "--name", f"{NAME}-{name}", *home, *args)
    if world is not None:
        docker("network", "connect", *world, OUTSIDE, f"{NAME}-{name}")
    docker("start", f"{NAME}-{name}")


def until(what: str, *command: str, limit_s: int = 120) -> None:
    for _ in range(limit_s):
        if subprocess.run(["docker", *command], capture_output=True).returncode == 0:
            return
        time.sleep(1)
    sys.exit(f"{what} did not come up: docker logs {NAME}-{what}")


def keep(name: str, text: str) -> None:
    put = ["run", "--rm", "-i", "-v", f"{TLS}:/tls", UV, "sh", "-c", f"cat > /tls/{name}"]
    docker(*put, stdin=text)


def up(venv: str) -> None:
    environment(venv)
    store = next((image for image in STORES if docker("images", "-q", image)), None)
    if store is None:
        sys.exit("the object store's image is missing: docker compose build minio")
    docker("network", "create", "--internal", INSIDE)
    docker("network", "create", "--internal", "--subnet", WORLD_RANGE, OUTSIDE)
    docker("volume", "create", TLS)
    made = ["-v", f"{TLS}:/tls", "-v", f"{venv}:/opt/venv:ro", UV, "/opt/venv/bin/python"]
    docker("run", "--rm", *made, "-c", _CERTIFICATE, GRAPH, HOOKS, *PROVIDERS)
    keep("front.conf", _front())
    keep("door.conf", _door())

    account = {"POSTGRES_USER": "whyb", "POSTGRES_PASSWORD": "whyb"}
    start("postgres", "--tmpfs", "/var/lib/postgresql/data", *_flags(account), POSTGRES)
    start("redis", REDIS, "redis-server", "--save", "")
    keys = {"MINIO_ROOT_USER": "whyb", "MINIO_ROOT_PASSWORD": "whybvoice123"}
    start("store", *_flags(keys), store, "server", "/data")
    until("postgres", "exec", f"{NAME}-postgres", "pg_isready", "-U", "whyb", "-h", "127.0.0.1")
    stack = _python(venv)
    print("migrating and seeding", flush=True)
    prepare = _PREPARE.format(bucket=_BUCKET)
    docker("run", "--rm", "--network", INSIDE, *stack, UV, "sh", "-ec", prepare)

    start("meta", *stack, UV, "python", "-m", "tests.meta_stand", world=[])
    names = [part for name in (GRAPH, HOOKS, *PROVIDERS) for part in ("--alias", name)]
    nginx = ["-v", f"{TLS}:/tls:ro", NGINX, "nginx", "-g", "daemon off;", "-c"]
    start("front", *nginx, "/tls/front.conf", world=names)
    api = "uvicorn apps.api.main:app --host 0.0.0.0 --port 8000"
    start("api", *stack, UV, *api.split(), world=[])
    for name, which in (("workers", "WorkerSettings"), ("workers-bulk", "BulkWorkerSettings")):
        start(name, *stack, UV, "python", "-m", "tests.walk_workers", which, world=[])
    ask = "import urllib.request as u; u.urlopen('http://127.0.0.1:8000/healthz/live')"
    until("api", "exec", f"{NAME}-api", "python", "-c", ask)

    # The one container this machine can reach, and it only passes requests in.
    ports = [p for port in (API_PORT, STAND_PORT) for p in ("-p", f"127.0.0.1:{port}:{port}")]
    docker("create", "--name", f"{NAME}-door", *ports, *nginx, "/tls/door.conf")
    docker("network", "connect", INSIDE, f"{NAME}-door")
    docker("start", f"{NAME}-door")


def down() -> None:
    held = docker("ps", "-aq", "--filter", f"name=^{NAME}-").split()
    if held:
        docker("rm", "-f", "-v", *held)
    docker("network", "rm", INSIDE, OUTSIDE, check=False)
    docker("volume", "rm", TLS, check=False)


def _tool(name: str) -> str:
    found = shutil.which(name)
    if found is None:
        sys.exit(f"{name} is not installed on this machine")
    return found


def web() -> subprocess.Popen[bytes]:
    """The web app on this machine, pointed at the walk's API."""
    env = {**os.environ, "NEXT_PUBLIC_API_BASE_URL": f"http://localhost:{API_PORT}"}
    env.pop("NEXT_PUBLIC_AUTH_MODE", None)
    # Not under `.next`: Next clears that folder as it starts, and waits for ever on an open file.
    log = WEB_LOG.open("wb")
    next_js = str(ROOT / "apps/web/node_modules/next/dist/bin/next")
    running = subprocess.Popen(
        [_tool("node"), next_js, "dev", "-p", str(WEB_PORT)],
        cwd=ROOT / "apps/web",
        env=env,
        stdout=log,
        stderr=subprocess.STDOUT,
    )
    for _ in range(120):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{WEB_PORT}/auth/sign-in", timeout=60)
            return running
        except OSError as exc:
            if getattr(exc, "code", None) is not None:  # any answer is the server being up
                return running
            time.sleep(1)
    running.kill()
    sys.exit(f"the web app did not come up: {WEB_LOG}")


def walk(venv: str, only: str, shots: str) -> int:
    made = docker(
        *("run", "--rm", "--network", INSIDE, *_python(venv), UV),
        *("python", "-m", "tests.whatsapp_walk_world"),
    )
    world = next(line for line in made.splitlines() if line.startswith("WORLD "))
    told = {
        "world": json.loads(world.removeprefix("WORLD ")),
        "api": f"http://localhost:{API_PORT}",
        "meta": f"http://127.0.0.1:{STAND_PORT}/control",
        "webPort": WEB_PORT,
        "only": [part for part in only.split(",") if part],
        "shots": shots,
    }
    script = [_tool("node"), "walk/whatsapp.walk.mjs", json.dumps(told)]
    return subprocess.run(script, cwd=ROOT / "apps/web").returncode


def main() -> None:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--only", default="", help="parts of the walk, comma separated")
    parser.add_argument("--keep", action="store_true", help="leave the stack up afterwards")
    parser.add_argument("--again", action="store_true", help="walk on the stack left up")
    parser.add_argument("--down", action="store_true", help="take the stack down and stop")
    parser.add_argument("--shots", default="", help="folder for pictures of the screen")
    parser.add_argument("--venv", default="whyb-walk-api-venv", help="Docker volume")
    args = parser.parse_args()
    if args.down:
        down()
        return
    if not args.again:
        down()
        up(args.venv)
    failed = 1
    site = web()
    try:
        failed = walk(args.venv, args.only, str(Path(args.shots).resolve()) if args.shots else "")
    finally:
        site.kill()
        if args.keep or args.again:
            print(f"left up: docker logs {NAME}-api and the rest; --down removes it")
        else:
            down()
    sys.exit(failed)


if __name__ == "__main__":
    main()
