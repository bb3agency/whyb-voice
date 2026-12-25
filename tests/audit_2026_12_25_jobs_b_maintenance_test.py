"""A maintenance window whose worker stopped halfway, or whose agents refused the restore."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.agents import service as agents_service
from apps.api.core.loadshed import get_platform_status, set_platform_status
from apps.api.core.redis import get_redis
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.ops.maintenance import InFlight, begin_drain, complete_window, schedule_window
from apps.workers import maintenance
from sqlalchemy import text
from tests.maintenance_tick_test import _answers, _campaign, _campaign_status, _clear, _live_tenant

BUSY = InFlight(calls=1, jobs=0, tenants_unreached=0, complete=True)


@pytest.fixture
async def window() -> AsyncIterator[uuid.UUID]:
    await _clear()
    await get_redis().delete(maintenance.COMPLETION_OWED_KEY)
    now = datetime.now(UTC)
    async with untenanted_session() as session:
        made = await schedule_window(
            session,
            reason="Planned work.",
            starts_at=now + timedelta(seconds=30),
            ends_at=now + timedelta(hours=1),
            actor_id=None,
        )
    yield made.id
    await _clear()
    await get_redis().delete(maintenance.COMPLETION_OWED_KEY)
    await set_platform_status(mode="normal", actor_id=None)


async def _open(window_id: uuid.UUID) -> None:
    async with untenanted_session() as session:
        assert await begin_drain(session, window_id=window_id, max_drain_minutes=15)


async def _end_now(window_id: uuid.UUID) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE platform_maintenance_windows SET starts_at = now() - interval '1 hour', "
                "ends_at = now() - interval '1 second' WHERE id = :id"
            ),
            {"id": window_id},
        )


async def test_a_campaign_the_opening_edge_missed_is_paused_while_it_drains(
    window: uuid.UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, agent_id = await _live_tenant()
    campaign_id = await _campaign(tenant_id, agent_id)
    # The worker moved the window and stopped before it reached the campaigns.
    await _open(window)
    monkeypatch.setattr(maintenance, "probe_in_flight", _answers(BUSY))

    assert (await maintenance.maintenance_tick({})).startswith("draining")
    assert await _campaign_status(tenant_id, campaign_id) == "paused"


async def test_a_worker_stopped_as_the_window_ends_leaves_nothing_shut(
    window: uuid.UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, agent_id = await _live_tenant()
    campaign_id = await _campaign(tenant_id, agent_id)
    await _open(window)
    async with tenant_session(tenant_id) as session:
        await maintenance.pause_campaigns_for_maintenance(session, window_id=window)
    await set_platform_status(mode="maintenance", actor_id=None)
    await _end_now(window)

    async def _stopped(*_args: Any, **_kwargs: Any) -> bool:
        async with untenanted_session() as session:
            assert await complete_window(session, window_id=window)
        raise RuntimeError("the worker stopped here")

    monkeypatch.setattr(maintenance, "complete_window", _stopped)
    with pytest.raises(RuntimeError):
        await maintenance.maintenance_tick({})
    monkeypatch.undo()

    await maintenance.maintenance_tick({})
    assert (await get_platform_status(force_refresh=True)).mode == "normal"
    assert await _campaign_status(tenant_id, campaign_id) == "running"


async def test_an_agent_that_refused_the_restore_is_tried_again(
    window: uuid.UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    _tenant_id, agent_id = await _live_tenant()
    await _open(window)
    await _end_now(window)
    publish = agents_service.publish_agent

    async def _refuses(session: Any, **kwargs: Any) -> Any:
        if kwargs["agent_id"] == agent_id:
            raise RuntimeError("the platform did not answer")
        return await publish(session, **kwargs)

    monkeypatch.setattr(agents_service, "publish_agent", _refuses)
    await maintenance.maintenance_tick({})

    async with untenanted_session() as session:
        owed = (
            await session.execute(
                text(
                    "SELECT count(*) FROM live_apply_runs WHERE agent_id = :a "
                    "AND reasons ? 'maintenance_ended'"
                ),
                {"a": agent_id},
            )
        ).scalar_one()
    assert owed == 1


async def test_a_line_that_refused_the_restore_is_tried_again(
    window: uuid.UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    _tenant_id, agent_id = await _live_tenant()
    await _open(window)
    await _end_now(window)
    publish = agents_service.publish_agent

    async def _line_refuses(session: Any, **kwargs: Any) -> Any:
        published = await publish(session, **kwargs)
        if kwargs["agent_id"] == agent_id:
            session.info[agents_service.HOLDER_REFUSALS_KEY] = [RuntimeError("refused")]
        return published

    monkeypatch.setattr(agents_service, "publish_agent", _line_refuses)
    await maintenance.maintenance_tick({})

    async with untenanted_session() as session:
        owed = (
            await session.execute(
                text("SELECT count(*) FROM live_apply_runs WHERE agent_id = :a"), {"a": agent_id}
            )
        ).scalar_one()
    assert owed == 1
