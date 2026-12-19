"""Replay one agent's call mistakes and the rules against them, on the server, by hand (D-1156).

What the healer does every hour (`apps/workers/speech_heal`), run once for one agent and changing
nothing: for each mistake its calls on the voice engine in use showed, the moment is answered again
with the rules the agent has and with the next rule against it. Prints kinds and numbers, never a
word of a call or a rule built from one, and stops at the rupee limit you give:

    sudo -u whyb bash -lc 'cd /var/www/whyb && docker compose -p whyb -f compose.prod.yml exec -T \\
      workers python -m scripts.replay_repairs --client <slug> --agent "<name or id>" --max-inr 25'

It asks the agent's own model, so it costs money: our cost, on the platform's ledger, inside the
day's ceilings as well (`speech_heal_client_daily_inr`, `speech_heal_platform_daily_inr`). The
client's owner must have Pip on, as for the healer itself.
"""

from __future__ import annotations

import argparse
import asyncio
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from apps.api.agents.call_mistakes import LESSONS
from apps.api.agents.mistake_states import Sighting
from apps.api.copilot.consent import account_content_may_reach_models
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session, tenant_session
from apps.api.engine.hosted_platform import runs_our_call_rules
from apps.workers import speech_heal as worker
from apps.workers.repair_replay import CannotReplayError, Purse
from sqlalchemy import text

#: What `--max-inr` may ask for at most: one agent's replays never need more.
MOST_INR = Decimal(200)


async def _find(client: str, agent: str) -> tuple[UUID, UUID, str]:
    async with admin_session() as session:
        tenant = (
            await session.execute(
                text("SELECT id FROM organizations WHERE slug = :s AND deleted_at IS NULL"),
                {"s": client},
            )
        ).scalar_one_or_none()
    if tenant is None:
        raise SystemExit(f"No client has the address {client!r}.")
    async with tenant_session(tenant) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT id, name FROM agents WHERE deleted_at IS NULL "
                    "AND status <> 'archived' AND (CAST(id AS text) = :a "
                    "OR lower(name) = lower(:a)) ORDER BY name"
                ),
                {"a": agent},
            )
        ).all()
    if len(rows) != 1:
        raise SystemExit(f"{len(rows)} live agents of {client!r} match {agent!r}; give its id.")
    return tenant, rows[0][0], str(rows[0][1])


def _line(kind: str, seen: list[Sighting], found: str) -> str:
    return f"{LESSONS[kind].label}\n    {kind}, on {len(seen)} call(s): {found}"


async def replay(client: str, agent: str, limit: Decimal) -> int:
    if not runs_our_call_rules(get_settings().engine):
        raise SystemExit("The voice engine in use does not run our call rules; nothing to replay.")
    tenant_id, agent_id, name = await _find(client, agent)
    async with tenant_session(tenant_id) as session:
        if not await account_content_may_reach_models(session, tenant_id=tenant_id):
            raise SystemExit("The client's owner has Pip off, so no call may be replayed.")
    read = await worker.read_agent(tenant_id, agent_id, datetime.now(UTC))
    if read is None:
        raise SystemExit("That agent was archived or deleted.")
    purse = Purse(tenant_id, limit=limit)
    print(f"{name}: {len(read.seen)} kind(s) of mistake on calls of the engine in use.")
    for kind in sorted(read.seen, key=lambda k: -len(read.seen[k])):
        try:
            found = await worker.show_repair(read, kind, purse)
        except CannotReplayError as stopped:
            print(_line(kind, read.seen[kind], f"stopped: {stopped.reason}"))
            break
        print(_line(kind, read.seen[kind], found))
    print(f"Cost: Rs {purse.spent:.2f} of the Rs {limit} allowed. Nothing was changed.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawTextHelpFormatter
    )
    parser.add_argument("--client", required=True, help="The client's address (its slug).")
    parser.add_argument("--agent", required=True, help="The agent's name or id.")
    parser.add_argument(
        "--max-inr", type=Decimal, default=Decimal(25), help="The most it may cost, in rupees."
    )
    given = parser.parse_args()
    if not 0 < given.max_inr <= MOST_INR:
        parser.error(f"--max-inr is above 0 and at most {MOST_INR}")
    return asyncio.run(replay(given.client, given.agent, given.max_inr))


if __name__ == "__main__":
    raise SystemExit(main())
