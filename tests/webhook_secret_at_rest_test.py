"""The secret a client's own webhook is signed with is sealed in the database, as the secrets of
lead sources are (D-735): a copy of the table signs nothing.
"""

from __future__ import annotations

import asyncio
import base64
import importlib.util
import json
import uuid
from pathlib import Path

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from apps.api.core.envelope import KekRing, build_ring, seal
from apps.api.core.errors import ProblemError
from apps.api.core.sealed_text import is_sealed, open_text, pack
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.integrations import routes, service
from apps.api.integrations.sealed_signing import signing_secret_context
from apps.api.ops.secret_service import count_tenant_credential_keks, rewrap_tenant_credentials
from sqlalchemy import create_engine, text
from tests.api_security_test import _make_tenant


async def _endpoint(tenant: uuid.UUID) -> service.CreatedEndpoint:
    async with tenant_session(tenant) as session:
        return await service.create_webhook_endpoint(
            session,
            tenant_id=tenant,
            url="https://93.184.216.34/hook",
            events=["lead.created"],
            include_recording_url=False,
            include_transcript=False,
            include_raw_transcript=False,
            role="owner",
        )


async def _held(tenant: uuid.UUID, endpoint: uuid.UUID) -> tuple[str, str | None]:
    async with tenant_session(tenant) as session:
        row = (
            await session.execute(
                text("SELECT secret_ref, previous_secret_ref FROM outbound_webhooks WHERE id = :i"),
                {"i": endpoint},
            )
        ).one()
    return row[0], row[1]


async def _loaded(tenant: uuid.UUID, endpoint: uuid.UUID) -> dict[str, object]:
    async with tenant_session(tenant) as session:
        loaded = await service.load_endpoint(session, endpoint)
    assert loaded is not None
    return loaded


async def _fingerprint(tenant: uuid.UUID, endpoint: uuid.UUID) -> str | None:
    async with tenant_session(tenant) as session:
        (row,) = await routes._endpoint_rows(session, "WHERE id = :id", {"id": endpoint})
    return row.secret_fingerprint


async def _write(tenant: uuid.UUID, endpoint: uuid.UUID, stored: str) -> None:
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE outbound_webhooks SET secret_ref = :s WHERE id = :i"),
            {"s": stored, "i": endpoint},
        )


@pytest.mark.asyncio
async def test_a_new_webhooks_secret_is_sealed_and_still_signs() -> None:
    tenant = (await _make_tenant())[0]
    made = await _endpoint(tenant)

    stored, _ = await _held(tenant, made.id)
    assert is_sealed(stored) and made.secret not in stored
    assert (await _loaded(tenant, made.id))["secret"] == made.secret
    assert await _fingerprint(tenant, made.id) == service.secret_fingerprint(made.secret)


@pytest.mark.asyncio
async def test_a_replaced_secret_is_sealed_and_both_sign_until_the_old_one_ends() -> None:
    tenant = (await _make_tenant())[0]
    made = await _endpoint(tenant)
    async with tenant_session(tenant) as session:
        rotated = await service.rotate_endpoint_secret(
            session, tenant_id=tenant, endpoint_id=made.id, grace_minutes=60
        )

    stored, before = await _held(tenant, made.id)
    assert is_sealed(stored) and is_sealed(before)
    loaded = await _loaded(tenant, made.id)
    assert (loaded["secret"], loaded["previous_secret"]) == (rotated.secret, made.secret)


@pytest.mark.asyncio
async def test_a_secret_written_before_the_column_was_sealed_still_signs() -> None:
    tenant = (await _make_tenant())[0]
    made = await _endpoint(tenant)
    await _write(tenant, made.id, "written-in-the-clear")

    assert (await _loaded(tenant, made.id))["secret"] == "written-in-the-clear"


@pytest.mark.asyncio
async def test_a_secret_copied_from_another_endpoint_does_not_open_and_the_list_still_answers() -> (
    None
):
    tenant = (await _make_tenant())[0]
    mine, other = await _endpoint(tenant), await _endpoint(tenant)
    await _write(tenant, mine.id, (await _held(tenant, other.id))[0])

    with pytest.raises(ProblemError):
        await _loaded(tenant, mine.id)
    assert await _fingerprint(tenant, mine.id) is None
    # Its owner gets out of it by asking for a new one.
    async with tenant_session(tenant) as session:
        fresh = await service.rotate_endpoint_secret(
            session, tenant_id=tenant, endpoint_id=mine.id, grace_minutes=0
        )
    assert (await _loaded(tenant, mine.id))["secret"] == fresh.secret


def _ring(active: bytes, retired: bytes | None = None) -> KekRing:
    def key(seed: bytes) -> str:
        return base64.b64encode(seed * 32).decode()

    return build_ring(kek=key(active), retired=key(retired) if retired else None, app_env="prod")


@pytest.mark.asyncio
async def test_a_key_rotation_counts_and_moves_it() -> None:
    tenant = (await _make_tenant())[0]
    made = await _endpoint(tenant)
    context = signing_secret_context(tenant, made.id)
    await _write(tenant, made.id, pack(seal(made.secret, context=context, ring=_ring(b"\x91"))))
    rotating = _ring(b"\x92", retired=b"\x91")

    before = await count_tenant_credential_keks(ring=rotating, tenant_ids=[tenant])
    moved = await rewrap_tenant_credentials(ring=rotating, tenant_ids=[tenant])
    after = await count_tenant_credential_keks(ring=rotating, tenant_ids=[tenant])

    assert (before.pending, moved.rewrapped, after.pending) == (1, 1, 0)
    stored, _ = await _held(tenant, made.id)
    label = json.loads(base64.urlsafe_b64decode(stored.removeprefix("sealed:v1:")))["kek_id"]
    assert label == rotating.active.kek_id
    with pytest.raises(ProblemError):
        open_text(stored, context=signing_secret_context(uuid.uuid4(), made.id))


def _run_revision(step: str) -> None:
    """One step of `e5a1f8c3b742`, committed, as the deploy runs it."""
    stem = "e5a1f8c3b742_seal_client_webhook_signing_secrets"
    path = Path(__file__).resolve().parent.parent / "alembic" / "versions" / f"{stem}.py"
    spec = importlib.util.spec_from_file_location(stem, path)
    assert spec is not None and spec.loader is not None
    revision = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(revision)
    settings = get_settings()
    owner = create_engine(settings.alembic_database_url or settings.database_url)
    try:
        with (
            owner.begin() as connection,
            Operations.context(MigrationContext.configure(connection)),
        ):
            getattr(revision, step)()
    finally:
        owner.dispose()


@pytest.mark.asyncio
async def test_the_migration_seals_older_secrets_and_its_downgrade_opens_them() -> None:
    tenant = (await _make_tenant())[0]
    made, unopenable, sheet = [await _endpoint(tenant) for _ in range(3)]
    await _write(tenant, made.id, made.secret)
    # Sealed for another endpoint: nothing opens it here, and it must not stop the others.
    await _write(tenant, unopenable.id, pack(seal("lost", context="somewhere else")))
    lost, _ = await _held(tenant, unopenable.id)
    connection_id = str(uuid.uuid4())
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "UPDATE outbound_webhooks SET kind = 'google_sheets', secret_ref = :s WHERE id = :i"
            ),
            {"s": connection_id, "i": sheet.id},
        )

    await asyncio.to_thread(_run_revision, "upgrade")
    stored, _ = await _held(tenant, made.id)
    assert is_sealed(stored)
    assert (await _loaded(tenant, made.id))["secret"] == made.secret
    assert (await _held(tenant, sheet.id))[0] == connection_id

    await asyncio.to_thread(_run_revision, "downgrade")
    try:
        assert (await _held(tenant, made.id))[0] == made.secret
        assert (await _held(tenant, unopenable.id))[0] == lost
        assert (await _held(tenant, sheet.id))[0] == connection_id
    finally:
        await asyncio.to_thread(_run_revision, "upgrade")
