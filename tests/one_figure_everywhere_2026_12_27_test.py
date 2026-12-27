"""The same figure under the same words is the same figure, wherever it is read.

What each screen, Pip and the emails say is compared with a count made here from the calls the
test wrote.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.admin import service as admin_service
from apps.api.analytics import service as analytics
from apps.api.copilot import context
from apps.api.crm import service as crm
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.analytics_test import _agent, _ist, _today_ist
from tests.api_security_test import _make_tenant

pytestmark = [pytest.mark.rls]


async def _call(session: AsyncSession, at: datetime | None = None, **column: Any) -> uuid.UUID:
    """A completed one-minute incoming call an hour ago, or what `column` says instead."""
    moment = at or datetime.now(UTC) - timedelta(hours=1)
    row: dict[str, Any] = {
        "id": uuid7(),
        "agent_id": await _agent(session),
        "engine_call_id": f"one-{uuid.uuid4().hex}",
        "direction": "inbound",
        "status": "completed",
        "started_at": moment,
        "created_at": moment,
        "duration_s": 60,
        **column,
    }
    names = ", ".join(row)
    await session.execute(
        text(
            f"INSERT INTO calls (tenant_id, updated_at, {names}) VALUES "
            "((SELECT tenant_id FROM agents LIMIT 1), now(), "
            f"{', '.join(':' + name for name in row)})"
        ),
        row,
    )
    return uuid.UUID(str(row["id"]))


async def _stat(session: AsyncSession, key: str, *, days: int = 7) -> int:
    band = await analytics.stats(
        session,
        window=analytics.resolve_window(days=days, to=None),
        agent_id=None,
        test_calls=False,
    )
    return next(int(m.value or 0) for m in band.metrics if m.key == key)


async def test_the_last_seven_days_are_the_same_days_on_every_screen() -> None:
    """A call a minute short of 168 hours ago was in Pip's week, the operator's and half the home
    screen's, and in none of the figures beside them."""
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    now = datetime.now(UTC)
    calls = [
        now - timedelta(days=7) + timedelta(minutes=1),
        _ist(today - timedelta(days=6), 0),
        _ist(today - timedelta(days=7), 23, 59),
        now - timedelta(minutes=1),
    ]
    async with tenant_session(tenant_id) as session:
        for at in calls:
            await _call(session, at, outcome_tag="answered", sentiment="positive")
        await _call(session, paid_test_call=True, direction="outbound")
        first = analytics.resolve_window(days=7, to=None).start_at
        counted = sum(at >= first for at in calls)
        assert counted in (2, 3)

        home = await crm.dashboard(session)
        assert sum(day.total for day in home.daily_7d) == counted
        assert await _stat(session, "calls") == counted
        assert home.calls_7d == counted
        assert home.calls_connected_7d == counted
        assert home.outcome_split == {"answered": counted}
        assert home.sentiment_split == {"positive": counted}
        assert home.calls_prev_7d == len(calls) - counted
        assert (await context._read_counts(session)).calls_last_7_days == counted
    async with admin_session() as session:
        [row] = await admin_service.tenant_overview(session, tenant_id=tenant_id)
        assert row["calls_7d"] == counted
