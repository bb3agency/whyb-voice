"""A new person who does not pick up is called twice more (D-1401), for a new account and for one
that never chose otherwise."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.follow_ups import runner, starters
from sqlalchemy import create_engine, text
from tests.callback_dispatch_test import _daytime, _dialable_tenant
from tests.follow_ups_support import set_new_lead_call

__all__ = ["_daytime"]

_IN_FORCE = text(
    "SELECT v.number, v.steps->0->>'retries', v.steps->0->>'retry_minutes', "
    "v.steps->0->>'agent_id' FROM follow_ups f "
    "JOIN follow_up_versions v ON v.id = f.live_version_id "
    "WHERE f.tenant_id = :t AND f.starter = 'call_new_leads'"
)


def _revision(number: str = "e1b8d5a3c720") -> Any:
    path = next((Path(__file__).parents[1] / "alembic" / "versions").glob(f"{number}_*.py"))
    spec = importlib.util.spec_from_file_location(f"revision_{number}", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_an_account_that_never_chose_gets_the_two_more_and_one_that_did_keeps_its_own(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a client who chose one call finds us calling three times."""
    # As every account was made until now.
    monkeypatch.setattr(get_settings(), "new_lead_retries", 0)
    never, _ = await _dialable_tenant()
    chose, agent_id = await _dialable_tenant()
    async with tenant_session(never) as session:
        await runner.ensure_call_new_leads(session, tenant_id=never)
    await set_new_lead_call(chose, agent_id=agent_id, retries=0)
    async with tenant_session(chose) as session:
        user = await session.scalar(text("SELECT user_id FROM memberships LIMIT 1"))
    url = (get_settings().alembic_database_url or get_settings().database_url).replace(
        "+asyncpg", "+psycopg"
    )
    sync, revision = create_engine(url), _revision()
    try:
        with sync.connect() as connection:
            transaction = connection.begin()
            try:

                def held(tenant: UUID) -> tuple[Any, ...]:
                    return tuple(connection.execute(_IN_FORCE, {"t": tenant}).one())

                connection.execute(text("SELECT set_config('app.tenant_id', :t, true)"), {"t": ""})
                for table in ("follow_ups", "follow_up_versions"):
                    connection.execute(text(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY"))
                before, theirs = held(never), held(chose)
                assert before[1] == "0"
                connection.execute(
                    text(
                        "INSERT INTO follow_up_versions (id, tenant_id, follow_up_id, number, "
                        "steps, trigger, settings, published_by) SELECT gen_random_uuid(), "
                        "v.tenant_id, v.follow_up_id, v.number + 1, v.steps, v.trigger, "
                        "v.settings, CAST(:u AS uuid) FROM follow_ups f JOIN follow_up_versions v "
                        "ON v.id = f.live_version_id WHERE f.tenant_id = :t"
                    ),
                    {"t": chose, "u": user or agent_id},
                )
                connection.execute(
                    text(
                        "UPDATE follow_ups f SET live_version_id = v.id FROM follow_up_versions v "
                        "WHERE v.follow_up_id = f.id AND v.published_by IS NOT NULL "
                        "AND f.tenant_id = :t"
                    ),
                    {"t": chose},
                )
                with Operations.context(MigrationContext.configure(connection)):
                    revision.upgrade()
                    for table in ("follow_ups", "follow_up_versions"):
                        connection.execute(text(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY"))
                    assert held(never) == (before[0] + 1, "2", "60", before[3])
                    assert held(chose) == (theirs[0] + 1, "0", theirs[2], theirs[3])
                    revision.downgrade()
                    for table in ("follow_ups", "follow_up_versions"):
                        connection.execute(text(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY"))
                    assert held(never) == before
            finally:
                transaction.rollback()
    finally:
        sync.dispose()


async def test_naming_the_agent_is_no_choice_of_one_call(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAILS IF: setting up an agent, which names it here, leaves its new people called once."""
    monkeypatch.setattr(get_settings(), "new_lead_retries", 0)
    named, agent_id = await _dialable_tenant()
    waits, other = await _dialable_tenant()
    await set_new_lead_call(named, agent_id=agent_id)
    await set_new_lead_call(waits, agent_id=other, wait_minutes=10)
    url = (get_settings().alembic_database_url or get_settings().database_url).replace(
        "+asyncpg", "+psycopg"
    )
    sync, revision = create_engine(url), _revision("a9c3e7f5b148")
    try:
        with sync.connect() as connection:
            transaction = connection.begin()
            try:
                connection.execute(text("SELECT set_config('app.tenant_id', '', true)"))
                for table in ("follow_ups", "follow_up_versions"):
                    connection.execute(text(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY"))
                connection.execute(text(revision._ADD))
                connection.execute(text(revision._IN_FORCE))
                after = tuple(connection.execute(_IN_FORCE, {"t": named}).one())
                assert after[1:] == ("2", "60", str(agent_id))
                assert connection.execute(_IN_FORCE, {"t": waits}).one()[1] == "0"
            finally:
                transaction.rollback()
    finally:
        sync.dispose()


async def test_new_accounts_and_the_ready_made_ones_follow_the_console(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "new_lead_retries", 1)
    monkeypatch.setattr(get_settings(), "new_lead_retry_minutes", 45)
    tenant_id, _ = await _dialable_tenant()
    async with tenant_session(tenant_id) as session:
        offered = {s.key: s for s in await starters.for_account(session)}
        await runner.ensure_call_new_leads(session, tenant_id=tenant_id)
        [live] = await runner.live_follow_ups(session, "new_lead")
    for step in (
        live.steps[0],
        offered["call_new_leads"].steps[0],
        offered["qualify_new_leads"].steps[0],
    ):
        assert (step.retries, step.retry_minutes) == (1, 45)  # type: ignore[union-attr]
