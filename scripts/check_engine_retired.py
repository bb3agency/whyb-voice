"""Preflight: refuse to deploy onto a database that still uses an engine this release removed.

No adapter reaches one (`whyb_shared.engine_scope.RETIRED_HANDLE_PATTERNS`: `thinnest`, D-1124;
`bolna`, D-1408): a handle it issued resolves to no engine and is left alone in our records. That
is safe only once nothing of ours still runs there, so the deploy stops, before migrations and
before any container is swapped (the `migrate` service of `compose.prod.yml` runs it first),
while the database says otherwise of any of them:

* it is the engine saved in the console (which wins over `.env`, D-1121): every new call would be
  refused;
* a live or paused agent, a live inbound line, a going campaign or a number is still on it: its
  callers would reach nobody, and a number goes on being charged to us and not to the client
  (`ALREADY_GONE` names the engine whose remains earlier deploys already accepted);
* one of its calls has not settled: its results would never be read.

Settled calls never stop a deploy: they are read from our own records.

`ENGINE=<one of them>` in `.env` is `check_deploy_env`'s refusal (`engine_retired`); this one reads
the database, which that pure gate cannot. Whether each of its recordings was copied to our
own store cannot be read from our records (a call with no copy may simply not have been
recorded), so it is counted and printed for the operator, never decided here.

Tenant tables are read tenant by tenant under their own policy; the directory is the only
admin-role read. It changes nothing.

    uv run python -m scripts.check_engine_retired

Exit 0 when the deploy may go ahead, 1 when it must not.
"""

from __future__ import annotations

import asyncio
import json
import sys
from collections.abc import Collection, Mapping
from dataclasses import dataclass
from typing import Final
from uuid import UUID

from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from sqlalchemy import text
from whyb_shared.engine_scope import RETIRED_HANDLE_PATTERNS, RETIRED_NAMED_ENGINES

#: Removed by a release already live: an operator said the engine was gone (D-1124) and every deploy
#: since has gone out with what it left, so what still names it is printed, not refused.
ALREADY_GONE: Final = frozenset({"thinnest"})
#: False on a database no migration has reached: a first deploy, with nothing to have left.
_MIGRATED: Final = text("SELECT to_regclass('public.platform_settings') IS NOT NULL")
_DIRECTORY: Final = text("SELECT id FROM organizations ORDER BY id")
_SAVED: Final = text("SELECT value FROM platform_settings WHERE key = 'engine'")
#: What one retired engine still holds for one tenant in our records: anything that would ring
#: there, calls still open, and answered calls with no copy of a recording.
_LEFT: Final = text(
    "SELECT "
    "(SELECT count(*) FROM agents WHERE engine_agent_ref ~ :mine AND deleted_at IS NULL "
    "AND archived_at IS NULL AND status IN ('live', 'paused')) "
    "+ (SELECT count(*) FROM inbound_lines WHERE engine_agent_ref ~ :mine "
    "AND archived_at IS NULL AND published_at IS NOT NULL) "
    "+ (SELECT count(*) FROM campaigns WHERE engine_agent_ref ~ :mine AND archived_at IS NULL "
    "AND status IN ('running', 'paused')) "
    "+ (SELECT count(*) FROM phone_numbers WHERE provider = :retired AND released_at IS NULL), "
    "(SELECT count(*) FROM calls WHERE engine_call_id ~ :mine "
    "AND status IN ('queued', 'ringing', 'in_progress')), "
    "(SELECT count(*) FROM calls WHERE engine_call_id ~ :mine AND status = 'completed' "
    "AND coalesce(duration_s, 0) > 0 AND recording_url IS NULL)"
)


@dataclass(frozen=True, slots=True)
class Left:
    working: int = 0
    open_calls: int = 0
    uncopied_recordings: int = 0

    def __add__(self, other: Left) -> Left:
        return Left(
            self.working + other.working,
            self.open_calls + other.open_calls,
            self.uncopied_recordings + other.uncopied_recordings,
        )


def _text(value: object) -> str:
    """A `platform_settings` value as the string it holds (stored as JSON)."""
    if isinstance(value, str):
        try:
            loaded = json.loads(value)
        except ValueError:
            return value
        return loaded if isinstance(loaded, str) else value
    return value if isinstance(value, str) else ""


async def is_migrated() -> bool:
    async with untenanted_session() as session:
        return bool((await session.execute(_MIGRATED)).scalar_one())


async def saved_engine() -> str:
    """The engine saved in the console; empty where none is."""
    async with untenanted_session() as session:
        return _text((await session.execute(_SAVED)).scalar_one_or_none())


async def what_is_left(engines: Collection[str]) -> dict[str, Left]:
    """What each of `engines` still holds, over every account."""
    async with admin_session() as directory:
        tenants = [UUID(str(t)) for t in (await directory.execute(_DIRECTORY)).scalars()]
    total = dict.fromkeys(engines, Left())
    for tenant_id in tenants:
        async with tenant_session(tenant_id) as session:
            for engine in engines:
                row = (
                    await session.execute(
                        _LEFT, {"mine": RETIRED_HANDLE_PATTERNS[engine], "retired": engine}
                    )
                ).one()
                total[engine] += Left(*(int(value) for value in row))
    return total


def engines_counted(selected: str) -> list[str]:
    """The retired engines whose records can be told apart. One whose handles carry no name is
    not, where the test double runs: unnamed handles are its own there (`is_retired_handle`), so
    a CI or local database is not read as one that engine left behind."""
    return [
        name
        for name in RETIRED_HANDLE_PATTERNS
        if name in RETIRED_NAMED_ENGINES or selected != "fake"
    ]


def refusals(selected: str, left: Mapping[str, Left]) -> list[str]:
    """Every reason this deploy must stop, as a sentence naming what to do. Pure."""
    found: list[str] = []
    if selected in RETIRED_HANDLE_PATTERNS:
        found.append(
            f"The engine saved in the console is {selected}, which this release no longer has. "
            "Switch to our own loop on the release now running, then deploy again."
        )
    for engine, held in left.items():
        if held.working and engine not in ALREADY_GONE:
            found.append(
                f"{held.working} live agent(s), line(s), going campaign(s) or number(s) are "
                f"still on {engine}, which this release no longer has, so their callers would "
                "reach nobody. On the release now running, publish or move each to our own loop, "
                "archive the agents and stop the campaigns nobody needs, and release the "
                "numbers, then deploy again."
            )
        if held.open_calls:
            found.append(
                f"{held.open_calls} call(s) on {engine} have not settled, so their results "
                "would never be read. Let the release now running settle them, then deploy "
                "again."
            )
    return found


async def main_async() -> int:
    if not await is_migrated():
        print("check_engine_retired: OK (an empty database)")
        return 0
    selected = await saved_engine() or get_settings().engine
    left = await what_is_left(engines_counted(selected))
    found = refusals(selected, left)
    for sentence in found:
        print(f"[engine_retired] {sentence}", file=sys.stderr)
    for engine, held in left.items():
        if held.working and engine in ALREADY_GONE:
            print(
                f"check_engine_retired: {held.working} live or paused agent(s), line(s), "
                f"campaign(s) or number(s) still name {engine}, which is gone. An agent's next "
                "publish makes it again on our own loop; archive or release what nobody needs.",
                file=sys.stderr,
            )
        if held.uncopied_recordings:
            print(
                f"check_engine_retired: {held.uncopied_recordings} answered call(s) on {engine} "
                "have no recording in our store. It recorded them only if their notices said so; "
                "any it kept can no longer be copied.",
                file=sys.stderr,
            )
    if found:
        return 1
    print("check_engine_retired: OK")
    return 0


def main() -> int:
    return asyncio.run(main_async())


if __name__ == "__main__":
    sys.exit(main())
