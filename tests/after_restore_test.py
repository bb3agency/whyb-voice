"""What a restore undid and the law does not let us undo is done again (`scripts/after_restore.py`).

The kept cluster is a copy of the tables it is read for, in a schema of its own that the script's
connection sees first: the script reads it with the same statements it sends to a real one.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator

import pytest
from apps.api.compliance.deletion import DELETION_JOB, request_erasure
from apps.api.core.loadshed import get_platform_status, set_platform_status
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers.retention import execute_deletion_request, sweep_tenants
from scripts import after_restore
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine
from tests.campaigns_test import _tenant
from tests.retention_scale_test import _call, _org

ERASED = "+919812300001"
STILL_OPEN = "+919812300002"
SAID_STOP = "+919812300003"
UNTOUCHED = "+919812300004"
READ = (
    "organizations",
    "dnc_list",
    "consent_ledger",
    "deletion_requests",
    "tenant_erasure_requests",
)


async def _lead(tenant_id: uuid.UUID, agent_id: uuid.UUID, phone: str) -> uuid.UUID:
    lead_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status, data, "
                "created_at, updated_at) VALUES (:id, :tid, :aid, :phone, 'manual', 'new', '{}', "
                "now(), now())"
            ),
            {"id": lead_id, "tid": tenant_id, "aid": agent_id, "phone": phone},
        )
    return lead_id


async def _phone_of(tenant_id: uuid.UUID, lead_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        found = await session.scalar(
            text("SELECT phone_e164 FROM leads WHERE id = :id"), {"id": lead_id}
        )
    return str(found)


@pytest.fixture
async def kept() -> AsyncIterator[tuple[AsyncEngine, AsyncEngine, str]]:
    """(the owner's engine, the engine the script reads the kept cluster with, its schema)."""
    settings = get_settings()
    schema = f"kept_{uuid.uuid4().hex[:12]}"
    owner = create_async_engine(settings.alembic_database_url or "")
    reader = create_async_engine(
        settings.database_url, connect_args={"options": f"-csearch_path={schema},public"}
    )
    try:
        yield owner, reader, schema
    finally:
        await reader.dispose()
        async with owner.begin() as conn:
            await conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
        await owner.dispose()
        await set_platform_status(outbound_halted=False, actor_id=None)


async def test_a_restore_does_not_bring_back_who_was_erased_or_said_stop(
    kept: tuple[AsyncEngine, AsyncEngine, str],
) -> None:
    owner, reader, schema = kept
    tenant_id, agent_id = await _tenant()
    erased_lead = await _lead(tenant_id, agent_id, ERASED)
    open_lead = await _lead(tenant_id, agent_id, STILL_OPEN)
    other_lead = await _lead(tenant_id, agent_id, UNTOUCHED)

    # After the moment that will be restored to: one person erased, one erasure still under way,
    # one person who asked for no more calls and withdrew their consent.
    async with tenant_session(tenant_id) as session:
        done = await request_erasure(session, tenant_id=tenant_id, phone_e164=ERASED)
    await execute_deletion_request({}, {"tenant_id": str(tenant_id), "request_id": str(done.id)})
    assert await _phone_of(tenant_id, erased_lead) != ERASED
    async with tenant_session(tenant_id) as session:
        waiting = await request_erasure(session, tenant_id=tenant_id, phone_e164=STILL_OPEN)
        await session.execute(
            text(
                "INSERT INTO dnc_list (id, tenant_id, phone_e164, scope, source, added_at, "
                "created_at) VALUES (gen_random_uuid(), :tid, :phone, 'tenant', 'caller', now(), "
                "now())"
            ),
            {"tid": tenant_id, "phone": SAID_STOP},
        )

    async with owner.begin() as conn:
        # The kept cluster is this moment...
        await conn.execute(text(f"CREATE SCHEMA {schema}"))
        for table in READ:
            key = "id" if table == "organizations" else "tenant_id"
            await conn.execute(
                text(
                    f"CREATE TABLE {schema}.{table} AS "
                    f"SELECT * FROM public.{table} WHERE {key} = :t"
                ),
                {"t": tenant_id},
            )
        await conn.execute(
            text(
                f"INSERT INTO {schema}.consent_ledger (id, tenant_id, call_id, phone_e164, "
                "purpose, status, captured_at, created_at) VALUES (gen_random_uuid(), :t, "
                "gen_random_uuid(), :phone, 'marketing', 'withdrawn', now(), now())"
            ),
            {"t": tenant_id, "phone": SAID_STOP},
        )
        await conn.execute(text(f"GRANT USAGE ON SCHEMA {schema} TO whyb_app"))
        await conn.execute(text(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO whyb_app"))
        # ...and the restored one is before all of it.
        await conn.execute(
            text("DELETE FROM public.deletion_requests WHERE tenant_id = :t"), {"t": tenant_id}
        )
        await conn.execute(
            text("DELETE FROM public.dnc_list WHERE tenant_id = :t"), {"t": tenant_id}
        )
        await conn.execute(
            text("UPDATE public.leads SET phone_e164 = :p WHERE id = :id"),
            {"p": ERASED, "id": erased_lead},
        )

    said = await after_restore.run(reader, apply=False)
    assert (said.do_not_call, said.consent, said.certificates, said.erasures_filed) == (1, 1, 1, 2)
    assert (await get_platform_status(force_refresh=True)).outbound_halted is False
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text("SELECT count(*) FROM deletion_requests")) == 0

    said = await after_restore.run(reader, apply=True)
    assert (said.do_not_call, said.consent, said.certificates, said.erasures_filed) == (1, 1, 1, 2)
    assert (await get_platform_status(force_refresh=True)).outbound_halted is True
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(
            text("SELECT count(*) FROM dnc_list WHERE phone_e164 = :p"), {"p": SAID_STOP}
        )
        assert (
            await session.scalar(
                text("SELECT status FROM consent_ledger WHERE phone_e164 = :p"), {"p": SAID_STOP}
            )
            == "withdrawn"
        )
        certificate = await session.scalar(
            text("SELECT proof IS NOT NULL FROM deletion_requests WHERE id = :id"), {"id": done.id}
        )
        assert certificate is True
        filed = (
            (
                await session.execute(
                    text("SELECT id FROM deletion_requests WHERE completed_at IS NULL")
                )
            )
            .scalars()
            .all()
        )
    assert len(filed) == 2 and waiting.id in filed

    for request_id in filed:
        async with untenanted_session() as session:
            assert await session.scalar(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = :job "
                    "AND payload->>'request_id' = :id"
                ),
                {"job": DELETION_JOB, "id": str(request_id)},
            )
        await execute_deletion_request(
            {}, {"tenant_id": str(tenant_id), "request_id": str(request_id)}
        )
    assert await _phone_of(tenant_id, erased_lead) != ERASED
    assert await _phone_of(tenant_id, open_lead) != STILL_OPEN
    assert await _phone_of(tenant_id, other_lead) == UNTOUCHED

    said = await after_restore.run(reader, apply=True)
    assert (said.do_not_call, said.consent, said.certificates, said.erasures_filed) == (0, 0, 0, 0)


async def test_words_a_restore_brought_back_are_emptied_the_next_night(
    kept: tuple[AsyncEngine, AsyncEngine, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """The note that a client's old calls are empty is not in the database, so a restore leaves it
    standing beside the words it brought back."""
    owner, reader, schema = kept
    async with owner.begin() as conn:
        await conn.execute(text(f"CREATE SCHEMA {schema}"))
        for table in READ:
            await conn.execute(text(f"CREATE TABLE {schema}.{table} (LIKE public.{table})"))
        await conn.execute(text(f"GRANT USAGE ON SCHEMA {schema} TO whyb_app"))
        await conn.execute(text(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO whyb_app"))
    tenant_id, agent_id = await _org()
    call_id = await _call(tenant_id, agent_id, days_ago=500)
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 1
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE transcript_turns SET text = 'words again' WHERE call_id = :c"),
            {"c": call_id},
        )
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 0

    await after_restore.run(reader, apply=False)
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 0, "looking changes nothing"
    assert (await after_restore.run(reader, apply=True)).looked_through
    assert (await sweep_tenants([tenant_id]))["transcripts"] == 1

    async def _down() -> int:
        raise ConnectionError("no store")

    monkeypatch.setattr(after_restore, "forget_words_marks", _down)
    assert (await after_restore.run(reader, apply=True)).looked_through is None


def test_it_refuses_to_read_the_restored_database_as_the_kept_one(
    capsys: pytest.CaptureFixture[str],
) -> None:
    from sqlalchemy.engine import make_url

    port = make_url(get_settings().database_url).port
    assert after_restore.main(["--preserved-port", str(port)]) == 2
    assert "restored database itself" in capsys.readouterr().err
