"""The notes already written about calls name their days by date (D-1422)."""

from __future__ import annotations

import importlib.util
import uuid
from datetime import UTC, datetime
from pathlib import Path
from types import ModuleType

import pytest
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist

pytestmark = [pytest.mark.rls, pytest.mark.asyncio]

_VERSIONS = Path(__file__).resolve().parents[1] / "alembic" / "versions"


def _migration() -> ModuleType:
    (path,) = _VERSIONS.glob("e7c3a9d5b1f8_*.py")
    spec = importlib.util.spec_from_file_location("dated_notes_migration", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


async def test_old_notes_are_put_right_and_nothing_else_is(monkeypatch: pytest.MonkeyPatch) -> None:
    org = await create_org_with_receptionist(
        name="Dated Traders",
        slug=f"dated-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email="owner@example.com",
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(org["id"]))
    old, plain = uuid.uuid4(), uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(text("SELECT id FROM agents LIMIT 1"))
        for call_id, step in (
            (old, "Call them back next year to check if they have started using the app."),
            (plain, "Call them back once the price is ready."),
        ):
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, direction, status, started_at, "
                    "summary, next_step, created_at, updated_at) VALUES (:id, :t, :a, 'outbound', "
                    "'completed', :at, 'They said \"call me tomorrow\".', :step, now(), "
                    "'2026-12-21T00:00:00Z')"
                ),
                {
                    "id": call_id,
                    "t": tenant_id,
                    "a": agent_id,
                    "at": datetime(2026, 12, 20, 9, 0, tzinfo=UTC),
                    "step": step,
                },
            )

        def correct(connection: object) -> None:
            module = _migration()
            monkeypatch.setattr(module.op, "get_bind", lambda: connection, raising=False)
            module.upgrade()
            module.upgrade()

        await (await session.connection()).run_sync(correct)
        rows = {
            row.id: row
            for row in (
                await session.execute(text("SELECT id, summary, next_step, updated_at FROM calls"))
            ).all()
        }
    assert rows[old].next_step == (
        "Call them back in 2027 to check if they have started using the app."
    )
    assert rows[plain].next_step == "Call them back once the price is ready."
    for row in rows.values():
        assert row.summary == 'They said "call me tomorrow".'
        assert row.updated_at == datetime(2026, 12, 21, tzinfo=UTC)
