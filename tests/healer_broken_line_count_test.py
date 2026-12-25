"""What counts as a broken call, in the verdict that opens a broken line and in the checks
that decide whether the repair held: each call once, and the same calls in both."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.healer import health, incidents
from apps.api.healer.incidents import Incident
from apps.workers import healer
from sqlalchemy import text
from tests.healer_flow_test import _call, _org


async def _signal_on_every_call(tenant_id: UUID, agent_id: UUID, *, limit: int) -> None:
    """The engine reported a failed voice on the newest `limit` calls."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO call_engine_signals (id, tenant_id, engine_call_id, kind, "
                "occurred_at) SELECT gen_random_uuid(), tenant_id, engine_call_id, "
                "'voice_failed', now() FROM calls WHERE agent_id = :a "
                "ORDER BY created_at DESC LIMIT :n"
            ),
            {"a": agent_id, "n": limit},
        )


async def test_a_short_call_the_caller_heard_fail_is_one_broken_call() -> None:
    """Two bad calls in five is not a broken line, however many ways each was bad."""
    tenant_id, agent_id, _ = await _org("once")
    start = health.window_start(datetime.now(UTC)) - health.WINDOW
    for minute in range(3):
        await _call(
            tenant_id,
            agent_id,
            at=start + timedelta(minutes=minute),
            status="completed",
            seconds=60,
        )
    for minute in (5, 6):
        await _call(
            tenant_id, agent_id, at=start + timedelta(minutes=minute), status="completed", seconds=4
        )
    await _signal_on_every_call(tenant_id, agent_id, limit=2)
    async with tenant_session(tenant_id) as session:
        [mine] = await health.count_window(session, start=start)
        assert (mine.calls, mine.short_calls, mine.failed_calls) == (5, 0, 2)
        await health.record_window(session, tenant_id=tenant_id, start=start, counts=mine)
        verdict = await health.verdict_for(session, agent_id=agent_id, now=datetime.now(UTC))
    assert verdict.broken is False


async def _repaired(tenant_id: UUID, agent_id: UUID) -> Incident:
    async with untenanted_session() as session:
        incident_id, _ = await incidents.open_incident(
            session,
            key=incidents.dedupe_key("line_protection", uuid.uuid4()),
            playbook="line_protection",
            trigger_code="agent_line_broken",
            scope="agent",
            tenant_id=tenant_id,
            agent_id=agent_id,
        )
        opened = await incidents.read_incident(session, incident_id)
        assert opened is not None
        assert await incidents.advance(
            session, opened, state="mitigated", next_in_s=0, outcome="repaired", attempted=True
        )
        await session.execute(
            text(
                "UPDATE heal_incidents SET mitigated_at = now() - interval '20 minutes' "
                "WHERE id = :i"
            ),
            {"i": incident_id},
        )
        after = await incidents.read_incident(session, incident_id)
    assert after is not None
    return after


async def test_a_line_still_cutting_callers_off_after_the_repair_is_held_not_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The line was opened for calls the caller heard fail. A minute-long call whose voice
    failed is still broken after the repair, though it neither failed outright nor was short."""
    tenant_id, agent_id, _ = await _org("recheck")
    incident = await _repaired(tenant_id, agent_id)
    for minute in range(6):
        await _call(
            tenant_id,
            agent_id,
            at=datetime.now(UTC) - timedelta(minutes=10 - minute),
            status="completed",
            seconds=60,
        )
    await _signal_on_every_call(tenant_id, agent_id, limit=6)

    async def live(*_: object) -> tuple[str, ...]:
        return ("fake",)

    async def no_keys(*_: object) -> bool:
        return False

    async def hold(*_: object, **__: object) -> str:
        return "paused"

    monkeypatch.setattr(healer, "_live_engines", live)
    monkeypatch.setattr(healer, "_waits_for_keys", no_keys)
    monkeypatch.setattr(healer, "_hold", hold)
    await healer._line_protection(incident)
    async with untenanted_session() as session:
        after = await incidents.read_incident(session, incident.id)
    assert after is not None
    assert (after.state, after.last_outcome) == ("mitigated", "held:paused")


async def test_callers_turned_away_for_want_of_credit_do_not_read_as_a_broken_line() -> None:
    """The wallet ran out after the line came back: each caller hears one sentence and is let
    go. That is not the agent breaking again."""
    tenant_id, agent_id, _ = await _org("turned")
    since = datetime.now(UTC) - timedelta(minutes=30)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE agents SET inbound_silence_reason = 'credits', "
                "inbound_silenced_at = :at WHERE id = :a"
            ),
            {"a": agent_id, "at": since},
        )
    for minute in range(6):
        await _call(
            tenant_id,
            agent_id,
            at=since + timedelta(minutes=minute + 1),
            status="completed",
            seconds=3,
        )
    async with tenant_session(tenant_id) as session:
        assert await health.calls_since(session, agent_id=agent_id, since=since) == (0, 0)
        # A line handing callers on is judged by those very calls.
        assert await health.calls_since(
            session, agent_id=agent_id, since=since, while_held=True
        ) == (6, 6)
