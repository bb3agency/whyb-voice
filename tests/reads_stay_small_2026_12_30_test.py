"""What a big account reads: a page or a job reads the days it shows, or the people it is about,
and not every call or every contact the account ever had. Asserted on the rows the plan read, on
a history the owner's statistics know of."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any, Final

import pytest
import pytest_asyncio
from apps.api.admin import health
from apps.api.agents.mistake_fixes import Holder
from apps.api.analytics import service as analytics
from apps.api.analytics.service import resolve_window
from apps.api.campaigns import account_improve, cut_short, diagnose, improve_fixes
from apps.api.db.session import (
    admin_session,
    get_engine,
    tenant_session,
    untenanted_session,
)
from apps.api.forwarding import quiet
from apps.api.kb import insights
from apps.api.notifications import daily_summary
from apps.api.quality.sampling import draw_week_sample, ist_week_start
from apps.api.tenancy import setup_nudges
from apps.workers import call_translation, pipeline
from sqlalchemy import event, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from tests.conftest import create_org_with_receptionist
from whyb_shared.config import Settings

pytestmark = [pytest.mark.rls, pytest.mark.asyncio(loop_scope="module")]

#: Calls a day, over this many days, and people on each campaign's list.
A_DAY: Final = 6
DAYS: Final = 400
CONTACTS: Final = 1500
CAMPAIGNS: Final = 4


class Big:
    tenant: uuid.UUID
    agent: uuid.UUID
    campaign: uuid.UUID
    #: Somebody on every campaign's list, tried once and not reached, who has just rung in.
    call: uuid.UUID


@pytest_asyncio.fixture(scope="module", loop_scope="module")
async def big() -> Big:
    made = await create_org_with_receptionist(
        name="Long History Traders",
        slug=f"long-history-{uuid.uuid4().hex[:8]}",
        vertical_template="retail",
        billing_email=None,
        created_by=None,
    )
    out = Big()
    out.tenant, out.agent = uuid.UUID(str(made["id"])), uuid.UUID(str(made["agent_id"]))
    binds = {"t": out.tenant, "a": out.agent, "run": uuid.uuid4().hex, "n": A_DAY * DAYS}
    async with tenant_session(out.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status) "
                "SELECT gen_random_uuid(), :t, :a, 'List ' || n, 'service', 'completed' "
                "FROM generate_series(1, :c) n"
            ),
            {**binds, "c": CAMPAIGNS},
        )
        # Oldest first, as they are written; every number rings once a week or so.
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, campaign_id, outcome_tag, created_at, started_at, ended_at, "
                "duration_s, updated_at) SELECT gen_random_uuid(), :t, :a, :run || '-' || n, "
                "CASE WHEN n % 2 = 0 THEN 'inbound' ELSE 'outbound' END, 'completed', "
                "CASE WHEN n % 2 = 0 THEN '+91000001' || lpad((n % 40)::text, 4, '0') END, "
                "CASE WHEN n % 2 = 1 THEN '+91000001' || lpad((n % 40)::text, 4, '0') END, "
                "CASE WHEN n % 2 = 1 THEN (SELECT id FROM campaigns WHERE tenant_id = :t "
                "  ORDER BY name LIMIT 1) END, 'needs_you', "
                "at, at, at + interval '1 minute', 60, now() FROM generate_series(1, :n) n, "
                "LATERAL (SELECT now() - make_interval(hours => (:n - n) * 4) "
                "  - interval '2 hours' AS at) w"
            ),
            binds,
        )
        await session.execute(
            text(
                "INSERT INTO campaign_contacts (id, tenant_id, campaign_id, phone_e164, name, "
                "status, attempts, last_call_id) SELECT gen_random_uuid(), :t, k.id, "
                "'+91000001' || lpad(n::text, 4, '0'), 'Person ' || n, 'failed', 1, "
                "(SELECT id FROM calls WHERE tenant_id = :t ORDER BY created_at LIMIT 1) "
                "FROM campaigns k, generate_series(0, :people - 1) n WHERE k.tenant_id = :t"
            ),
            {**binds, "people": CONTACTS},
        )
        out.campaign = await session.scalar(
            text("SELECT campaign_id FROM calls WHERE campaign_id IS NOT NULL LIMIT 1")
        )
        out.call = await session.scalar(
            text(
                "SELECT id FROM calls WHERE direction = 'inbound' ORDER BY created_at DESC LIMIT 1"
            )
        )
    owner_url = Settings().alembic_database_url
    assert owner_url, "ALEMBIC_DATABASE_URL required: ANALYZE needs the table owner"
    engine = create_async_engine(owner_url)
    try:
        async with engine.begin() as conn:
            await conn.execute(text("ANALYZE calls"))
            await conn.execute(text("ANALYZE campaign_contacts"))
    finally:
        await engine.dispose()
    return out


def _nodes(plan: dict[str, Any]) -> Iterator[dict[str, Any]]:
    yield plan
    for child in plan.get("Plans", ()):
        yield from _nodes(child)


#: Indexes that find an account's calls, an agent's or a campaign's, of every day.
ALL_OF_THEM: Final = (
    "ix_calls_tenant_id",
    "ix_calls_agent_id",
    "ix_calls_needs_you",
    "ix_calls_campaign_started",
)


@asynccontextmanager
async def _without_all_of_an_account(tenant: uuid.UUID) -> AsyncIterator[AsyncSession]:
    """The account's session, as the app's own role, where `ALL_OF_THEM` are gone until it ends.

    On an account as small as this one, reading every call costs nothing, so PostgreSQL may prefer
    it whatever the statement says. Without them it reads the days alone when it can, and every
    call when the statement does not let it: the question here."""
    settings = Settings()
    assert settings.alembic_database_url, "ALEMBIC_DATABASE_URL required: an index is its owner's"
    app_role = make_url(settings.database_url).username
    engine = create_async_engine(settings.alembic_database_url)
    try:
        async with AsyncSession(engine) as session:
            for name in ALL_OF_THEM:
                await session.execute(text(f"DROP INDEX {name}"))
            # Other accounts' calls decide what PostgreSQL expects of a date: where they have just
            # made thousands, it takes the last days to be nearly everything. As `replica`, nothing
            # that hangs on a call is looked for, so they go in one step.
            await session.execute(text("SET LOCAL session_replication_role = replica"))
            await session.execute(
                text("DELETE FROM calls WHERE tenant_id <> :t"), {"t": str(tenant)}
            )
            await session.execute(text("ANALYZE calls"))
            await session.execute(text(f"SET LOCAL ROLE {app_role}"))
            await session.execute(
                text("SELECT set_config('app.tenant_id', :t, true)"), {"t": str(tenant)}
            )
            await session.execute(text("SET LOCAL cpu_tuple_cost = 100"))
            yield session
            await session.rollback()
            # The table's row count is the one thing ANALYZE writes that a rollback leaves.
            await session.execute(text("ANALYZE calls"))
            await session.commit()
    finally:
        await engine.dispose()


async def _read(
    tenant: uuid.UUID,
    table: str,
    ask: Callable[[AsyncSession], Awaitable[Any]],
    count: Callable[[dict[str, Any]], int],
    *,
    fewest: bool = False,
) -> int:
    """`count` over every node that reads `table`, in the statements `ask` makes, each planned
    again as it stood."""
    asked: list[tuple[str, Any]] = []

    def capture(_c: Any, _cur: Any, statement: str, params: Any, *_rest: Any) -> None:
        if table in statement:
            asked.append((statement, params))

    engine = get_engine().sync_engine
    async with tenant_session(tenant) as session:
        event.listen(engine, "before_cursor_execute", capture)
        try:
            await ask(session)
        finally:
            event.remove(engine, "before_cursor_execute", capture)
        await session.rollback()
    assert asked, f"nothing read {table}"
    read = 0
    for statement, params in asked:
        async with (
            _without_all_of_an_account(tenant) if fewest else tenant_session(tenant) as session
        ):
            connection = await session.connection()
            plan = await connection.exec_driver_sql(
                "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + statement, params
            )
            for node in _nodes(plan.scalar_one()[0]["Plan"]):
                if node.get("Relation Name") == table:
                    read += count(node)
            await session.rollback()
    return read


def _rows(node: dict[str, Any]) -> int:
    left_out = node.get("Rows Removed by Filter", 0)
    return int((node["Actual Rows"] + left_out) * node["Actual Loops"])


def _pages(node: dict[str, Any]) -> int:
    return int(node["Shared Hit Blocks"] + node["Shared Read Blocks"])


async def _run(session: AsyncSession, sql: str, params: dict[str, Any]) -> None:
    await session.execute(text(sql), params)


async def _health(session: AsyncSession, tenant: uuid.UUID) -> None:
    async with admin_session() as directory:
        account = await health.read_account(directory, tenant_id=tenant)
    assert account is not None
    await health.tenant_health(session, account=account)


NOW: Final = datetime.now(UTC)
DAY: Final = timedelta(days=1)
#: What each reads, and the most days of calls that is.
WINDOWED: Final[
    dict[str, tuple[int, Callable[[Big], Callable[[AsyncSession], Awaitable[Any]]]]]
] = {
    "a campaign's early hang-ups": (
        31,
        lambda b: lambda s: diagnose.early_hang_ups(s, Holder("campaign", b.campaign)),
    ),
    "how the calling numbers do": (
        8 * 7,
        lambda b: lambda s: account_improve.number_health(s, now=NOW),
    ),
    "the campaigns and lines compared": (
        30,
        lambda b: lambda s: account_improve.compare_holders(s, include_spend=False, now=NOW),
    ),
    "the calls before and since a fix": (
        30 + 5,
        lambda b: (
            lambda s: improve_fixes._counts(
                s,
                [
                    improve_fixes.Repair(
                        kind="too_long",
                        place="agent",
                        place_id=b.agent,
                        name="Asha",
                        agent_id=b.agent,
                        at=NOW - 5 * DAY,
                        heard_from=NOW - 5 * DAY,
                    )
                ],
            )
        ),
    ),
    "whether a forwarded number is normally rung": (
        60,
        lambda b: lambda s: quiet.normally_gets_calls(s, before=NOW),
    ),
    "the day's figures": (
        2,
        lambda b: (
            lambda s: _run(
                s,
                str(daily_summary._CALLS_SQL),
                {"start": NOW - DAY, "end": NOW, "missed": ["no_answer"]},
            )
        ),
    ),
    "the health of an account": (30, lambda b: lambda s: _health(s, b.tenant)),
    "what an agent's callers asked": (
        10,
        lambda b: (
            lambda s: _run(
                s, insights._OUTCOMES_SQL, {"aid": b.agent, "since": NOW - 7 * DAY, "until": NOW}
            )
        ),
    ),
    "calls that needed a person": (
        30,
        lambda b: (
            lambda s: _run(
                s, setup_nudges._NEEDS_YOU_SQL, {"tid": b.tenant, "since": NOW - 14 * DAY}
            )
        ),
    ),
    "the week drawn for a listen": (
        8,
        lambda b: (
            lambda s: draw_week_sample(
                s, tenant_id=b.tenant, week_start=ist_week_start(NOW) - 7 * DAY
            )
        ),
    ),
    "calls nobody has settled": (
        3,
        lambda b: (
            lambda s: _run(
                s,
                pipeline._OUTSTANDING_CALLS_SQL,
                {
                    "after": timedelta(minutes=10),
                    "horizon": DAY,
                    "terminal": ["completed", "failed"],
                    "set_aside": [],
                    "unconfirmed": "dial:%",
                    "handles": ".*",
                    "cap": 50,
                },
            )
        ),
    ),
    "calls past asking about": (
        3,
        lambda b: (
            lambda s: _run(
                s,
                pipeline._EXPIRED_CALLS_SQL,
                {
                    "horizon": DAY,
                    "window": timedelta(hours=1),
                    "terminal": ["completed", "failed"],
                    "set_aside": [],
                    "unconfirmed": "dial:%",
                    "handles": ".*",
                    "cap": 50,
                },
            )
        ),
    ),
    "notes in another language": (
        40,
        lambda b: (
            lambda s: _run(
                s,
                call_translation._NOTES_CANDIDATES_SQL,
                {"window": 7 * DAY, "batch": 20, "before_at": None, "before_id": None},
            )
        ),
    ),
}


async def test_no_session_compiles_a_plan() -> None:
    async with untenanted_session() as session:
        assert await session.scalar(text("SHOW jit")) == "off"


@pytest.mark.parametrize("what", WINDOWED)
async def test_a_read_of_some_days_reads_those_days(big: Big, what: str) -> None:
    days, ask = WINDOWED[what]
    read = await _read(big.tenant, "calls", ask(big), _rows, fewest=True)
    # Twice over: a statement may join the call back, and an index range is not exact.
    assert read <= 2 * A_DAY * (days + 2), f"{what} read {read}, of {A_DAY * DAYS} calls"


async def test_a_page_of_callers_reads_only_their_contacts(big: Big) -> None:
    async def ask(session: AsyncSession) -> None:
        found = await analytics.call_groups(
            session,
            window=resolve_window(days=7, to=None),
            by="caller",
            agent_id=None,
            test_calls=False,
        )
        assert {row.label for row in found.groups} <= {f"Person {n}" for n in range(CONTACTS)}
        assert found.groups

    # Each of at most 25 people, once for each campaign: an index read of a few pages.
    assert await _read(big.tenant, "campaign_contacts", ask, _pages) <= 25 * CAMPAIGNS * 6


async def test_a_call_that_ends_reads_only_its_own_persons_contacts(big: Big) -> None:
    async def ask(session: AsyncSession) -> None:
        # They had been tried on every list and not reached, and rang back.
        assert await cut_short.settle_spoken(session, big.call) == CAMPAIGNS

    assert await _read(big.tenant, "campaign_contacts", ask, _rows) <= CAMPAIGNS * 8


async def test_people_on_the_do_not_call_list_are_looked_up_together(big: Big) -> None:
    async with tenant_session(big.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO dnc_list (id, tenant_id, phone_e164, scope) SELECT gen_random_uuid(), "
                ":t, '+91000001' || lpad(n::text, 4, '0'), 'tenant' FROM generate_series(3, 4) n"
            ),
            {"t": big.tenant},
        )
    async with tenant_session(big.tenant) as session:
        found = await account_improve.contact_health(session)
    assert (found.on_dnc, found.unreachable) == (2, CONTACTS)
    # On a big account the list was asked once for each person: two pages for each of them.
    asked = await _read(big.tenant, "dnc_list", account_improve.contact_health, _pages)
    assert asked < CONTACTS
