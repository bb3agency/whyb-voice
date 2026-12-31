"""What the engine D-1408 removed left in the console's stores: its saved settings go with
b6d3f1a8e592, the list of engines that were gone with c7e4a2b9f603, and its sealed key is never
opened."""

from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from alembic.config import Config
from alembic.script import ScriptDirectory
from apps.api.db.session import untenanted_session
from apps.api.ops.secret_service import read_secrets, resolve_secrets
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

ROOT = Path(__file__).resolve().parents[1]


async def _operator(session: AsyncSession) -> uuid.UUID:
    operator = uuid.uuid4()
    await session.execute(
        text("INSERT INTO admin_users (id, name, role) VALUES (:id, 'Ops', 'superadmin')"),
        {"id": operator},
    )
    return operator


@pytest.mark.parametrize(
    ("revision", "gone"),
    [
        ("b6d3f1a8e592", ("bolna_telephony_provider", "call_acknowledgements")),
        ("c7e4a2b9f603", ("closed_engines",)),
    ],
)
async def test_the_migration_deletes_only_the_settings_nothing_declares(
    revision: str, gone: tuple[str, ...]
) -> None:
    config = Config(str(ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(ROOT / "alembic"))
    script = ScriptDirectory.from_config(config).get_revision(revision)
    assert script is not None
    async with untenanted_session() as session:
        operator = await _operator(session)
        await session.execute(text("DELETE FROM platform_settings"))
        for key in (*gone, "call_turn_silence_ms"):
            await session.execute(
                text(
                    "INSERT INTO platform_settings (key, value, updated_by) "
                    "VALUES (:k, to_jsonb(1), :by)"
                ),
                {"k": key, "by": operator},
            )
        await session.execute(text(script.module._RETIRED_SQL))
        left = list(await session.scalars(text("SELECT key FROM platform_settings")))
        await session.rollback()
    assert left == ["call_turn_silence_ms"]


async def test_a_stored_key_nothing_declares_is_neither_opened_nor_reported(
    caplog: pytest.LogCaptureFixture,
) -> None:
    async with untenanted_session() as session:
        operator = await _operator(session)
        # Bytes no key of ours opens: opening them would be an error an operator is paged about.
        await session.execute(
            text(
                "INSERT INTO platform_secrets (key, version, ciphertext, nonce, dek_wrapped, "
                "dek_nonce, kek_version, last_four, created_by) VALUES "
                "('bolna_api_key', 1, 'x', 'x', 'x', 'x', 1, 'abcd', :by)"
            ),
            {"by": operator},
        )
        resolved = await resolve_secrets(session)
        listed = {record.key for record in await read_secrets(session)}
        await session.rollback()
    assert "bolna_api_key" not in resolved.values
    assert "bolna_api_key" not in resolved.unreadable
    assert "bolna_api_key" not in listed
    assert "platform_secret_unreadable" not in caplog.text
