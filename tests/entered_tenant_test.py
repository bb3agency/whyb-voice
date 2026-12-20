"""`enter_tenant`: one transaction that turns to several clients (hard rule 1).

While one client is entered, no row of another can be read or written, however the first was
reached, and nothing of any of them is left on the connection the pool hands out next.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from uuid import UUID

import pytest
import pytest_asyncio
from apps.api.agents.models import Agent
from apps.api.core.settings import get_settings
from apps.api.db import session as sessions
from apps.api.db.session import enter_tenant, tenant_session, untenanted_session
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from tests.conftest import create_org_with_receptionist

pytestmark = [pytest.mark.rls]


async def _client() -> tuple[UUID, UUID]:
    """(tenant, its agent)."""
    org = await create_org_with_receptionist(
        name="Entered Co",
        slug=f"entered-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        created_by=None,
    )
    return UUID(str(org["id"])), UUID(str(org["agent_id"]))


async def _seen(session: AsyncSession, *agents: UUID) -> set[UUID]:
    rows = await session.execute(
        text("SELECT id FROM agents WHERE id = ANY(:ids)"), {"ids": list(agents)}
    )
    return {UUID(str(row[0])) for row in rows}


async def _rename(session: AsyncSession, agent: UUID, name: str) -> int:
    done = await session.execute(
        text("UPDATE agents SET name = :n WHERE id = :a RETURNING id"), {"n": name, "a": agent}
    )
    return len(done.all())


async def _name(tenant: UUID, agent: UUID) -> str:
    async with tenant_session(tenant) as session:
        found = await session.execute(text("SELECT name FROM agents WHERE id = :a"), {"a": agent})
        return str(found.scalar_one())


async def _connection(session: AsyncSession) -> tuple[int, str]:
    """The server process behind the session, and the client set on it."""
    row = (
        await session.execute(
            text("SELECT pg_backend_pid(), COALESCE(current_setting('app.tenant_id', true), '')")
        )
    ).one()
    return int(row[0]), str(row[1])


async def test_only_the_client_entered_last_can_be_read_or_written() -> None:
    (one, agent_one), (two, agent_two) = await _client(), await _client()
    async with untenanted_session() as session:
        assert await _seen(session, agent_one, agent_two) == set()
        for tenant, own, other in (
            (one, agent_one, agent_two),
            (two, agent_two, agent_one),
            (one, agent_one, agent_two),
        ):
            await enter_tenant(session, tenant)
            assert await _seen(session, agent_one, agent_two) == {own}
            assert await _rename(session, other, "Taken") == 0
            assert await _rename(session, own, f"Own {own}") == 1
    assert await _name(one, agent_one) == f"Own {agent_one}"
    assert await _name(two, agent_two) == f"Own {agent_two}"


async def test_a_row_for_another_client_is_refused_and_the_first_ones_change_goes_too() -> None:
    (one, agent_one), (two, agent_two) = await _client(), await _client()
    before = await _name(one, agent_one)
    with pytest.raises(DBAPIError, match="row-level security"):
        async with untenanted_session() as session:
            await enter_tenant(session, one)
            assert await _rename(session, agent_one, "Half done") == 1
            await enter_tenant(session, two)
            await session.execute(
                text(
                    "INSERT INTO dnc_list (id, tenant_id, phone_e164, scope, source, added_at) "
                    "VALUES (:id, :t, '+919000000001', 'tenant', 'call_optout', now())"
                ),
                {"id": uuid.uuid4(), "t": one},
            )
    assert await _name(one, agent_one) == before
    assert await _seen_by(two, agent_two)


async def _seen_by(tenant: UUID, agent: UUID) -> bool:
    async with tenant_session(tenant) as session:
        return await _seen(session, agent) == {agent}


@pytest_asyncio.fixture
async def clients_agent() -> tuple[UUID, UUID]:
    return await _client()


@pytest_asyncio.fixture
async def pool_of_one(
    clients_agent: tuple[UUID, UUID], monkeypatch: pytest.MonkeyPatch
) -> AsyncIterator[None]:
    """Every session on one connection, so the next is sure to get the one just given back. After
    the client is made, which holds two at once."""
    engine = create_async_engine(get_settings().database_url, pool_size=1, max_overflow=0)
    monkeypatch.setattr(
        sessions, "_sessionmaker", async_sessionmaker(engine, expire_on_commit=False)
    )
    yield
    await engine.dispose()


@pytest.mark.usefixtures("pool_of_one")
@pytest.mark.parametrize("fails", [False, True])
async def test_nothing_is_left_set_on_the_pooled_connection(
    clients_agent: tuple[UUID, UUID], fails: bool
) -> None:
    tenant, agent = clients_agent
    held = 0
    try:
        async with untenanted_session() as session:
            await enter_tenant(session, tenant)
            held, entered = await _connection(session)
            assert entered == str(tenant)
            if fails:
                raise RuntimeError("deliberate")
    except RuntimeError:
        assert fails
    async with untenanted_session() as session:
        assert await _connection(session) == (held, "")
        assert await _seen(session, agent) == set()


async def test_an_object_of_the_client_before_is_not_handed_out_again() -> None:
    """The session keeps what the ORM loaded, and `get` answers from there without asking."""
    (one, agent_one), (two, agent_two) = await _client(), await _client()
    async with untenanted_session() as session:
        await enter_tenant(session, one)
        first = await session.get(Agent, agent_one)
        assert first is not None
        await enter_tenant(session, two)
        assert await session.get(Agent, agent_one) is None
        second = await session.get(Agent, agent_two)
        assert second is not None
        await enter_tenant(session, one)
        assert await session.get(Agent, agent_two) is None
        assert await session.get(Agent, agent_one) is not first


async def test_a_change_the_orm_still_holds_is_written_under_its_own_client() -> None:
    (one, agent_one), (two, agent_two) = await _client(), await _client()
    async with untenanted_session() as session:
        for tenant, agent in ((one, agent_one), (two, agent_two)):
            await enter_tenant(session, tenant)
            held = await session.get(Agent, agent)
            assert held is not None
            held.name = f"Held {agent}"
    assert await _name(one, agent_one) == f"Held {agent_one}"
    assert await _name(two, agent_two) == f"Held {agent_two}"


async def test_a_session_that_is_one_clients_is_not_turned_to_another() -> None:
    (one, agent_one), (two, agent_two) = await _client(), await _client()
    async with tenant_session(one) as session:
        for tenant in (two, one):
            with pytest.raises(RuntimeError, match="untenanted_session"):
                await enter_tenant(session, tenant)
        assert (await _connection(session))[1] == str(one)
        assert await _seen(session, agent_one, agent_two) == {agent_one}
        assert await _rename(session, agent_one, "Still mine") == 1
    assert await _name(one, agent_one) == "Still mine"
