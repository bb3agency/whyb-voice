"""Scheduled work leaves a closed account alone, and a reopened one catches up.

Closing keeps the account's rows, its agents live among them, until the erasure date, so a sweep
that reads "not deleted" still finds it. Every publish to one is refused (`account_closed`), and
nobody there can open the dashboard an email or a phone alert points at.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest
from apps.api.admin.closure_routes import close_account_confirmation
from apps.api.billing import credit_expiry as lots_expiry
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.follow_ups import runner
from apps.api.follow_ups import service as follow_up_rows
from apps.api.healer import incidents, protection
from apps.api.tenancy import closure
from apps.workers import (
    call_translation,
    credit_expiry,
    follow_ups,
    healer,
    kb_aggregation,
    live_apply,
    maintenance,
    owner_digest,
    push_alerts,
    rate_card_notice,
    trial_notices,
    wallet_alerts,
)
from apps.workers.fleet_walk import WalkBudget
from sqlalchemy import text
from tests import healer_flow_test as healer_flow
from tests import tenant_closure_test as closing
from tests.follow_ups_support import publish as publish_follow_up
from tests.live_apply_support import drain_live_apply
from tests.trial_notices_test import _open as open_trial
from tests.trial_notices_test import _tenant as trial_tenant

pytestmark = [pytest.mark.rls]


async def _close(tenant_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await closure.close_account(session, tenant_id=tenant_id, reason="left", closed_by=None)


async def _reopen(tenant_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await closure.restore_account(session, tenant_id=tenant_id)


async def test_a_saved_setting_is_not_failed_on_a_closed_accounts_agent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.agents.live_apply import queue_live_apply, recent_runs

    tenant_id, _agent, _ = await healer_flow._published("closed-apply")
    await _close(tenant_id)
    alarms: list[str] = []
    monkeypatch.setattr(live_apply, "alert", lambda _stage, code, **_: alarms.append(code))
    async with tenant_session(tenant_id) as session:
        run_id = await queue_live_apply(session, scope="tenant", tenant_id=tenant_id, reason="test")
    await drain_live_apply(tenant_id)
    async with untenanted_session() as session:
        (run,) = [run for run in await recent_runs(session, limit=500) if run.id == run_id]
    assert (run.status, run.failed, run.retrying, run.applied) == ("done", 0, 0, 0)
    assert alarms == []


async def test_reopening_brings_the_accounts_agents_up_to_date() -> None:
    token, tenant_id = await closing._admin(), await closing._tenant()
    await closing._close(token, tenant_id, confirm=close_account_confirmation(tenant_id))
    async with closing._client() as http:
        response = await http.delete(
            closing.BASE.format(tenant_id=tenant_id), headers={"Authorization": f"Bearer {token}"}
        )
    assert response.status_code == 200, response.text
    async with untenanted_session() as session:
        covered = (
            await session.execute(
                text(
                    "SELECT count(*) FROM live_apply_runs WHERE reasons ? 'account_reopened' "
                    "AND (tenant_id = :t OR scope = 'platform')"
                ),
                {"t": tenant_id},
            )
        ).scalar_one()
    assert covered >= 1


async def test_a_finished_maintenance_window_does_not_count_it_as_a_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent, _ = await healer_flow._published("closed-window")
    await _close(tenant_id)
    reached: list[tuple[UUID, bool]] = []

    class _Progress:
        remaining = (tenant_id,)

        @classmethod
        async def read(cls, _window: Any, _step: str) -> _Progress:
            return cls()

        async def passed(self, tenant: UUID, *, done: bool) -> None:
            reached.append((tenant, done))

    monkeypatch.setattr(maintenance, "_RestoreProgress", _Progress)
    outcome = await maintenance._restore_scripts(SimpleNamespace(id=uuid.uuid4()), WalkBudget())  # type: ignore[arg-type]
    assert (outcome.applied, outcome.failed) == (0, 0)
    assert reached == [(tenant_id, True)]


async def test_an_outage_neither_holds_a_closed_account_nor_waits_for_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id, _ = await healer_flow._published("closed-outage")
    incident_id = await healer_flow._incident(tenant_id=tenant_id, agent_id=agent_id)
    async with tenant_session(tenant_id) as session:
        await protection.protect_agent(
            session,
            tenant_id=tenant_id,
            incident_id=incident_id,
            agent_id=agent_id,
            kind="platform_outage",
        )
    assert await healer_flow._reason(tenant_id, agent_id) == "healer"
    await _close(tenant_id)

    async def _tenants() -> list[UUID]:
        return [tenant_id]

    monkeypatch.setattr(healer, "_platform_tenants", _tenants)
    incident: Any = SimpleNamespace(
        id=incident_id, playbook="engine_outage", state="open", last_outcome=None
    )
    # Closed while it was held: the hold is given back in our own books, with no publish.
    assert await healer._restore_platform(incident, actor_type="healer", actor_id=None) == 0
    assert await healer_flow._reason(tenant_id, agent_id) is None

    async def _engine(_session: Any, _incident: Any) -> str:
        return "fake"

    async def _moved(*_a: Any, **_k: Any) -> None:
        return None

    monkeypatch.setattr(incidents, "outage_engine", _engine)
    monkeypatch.setattr(healer, "SELECTABLE_ENGINES", ("fake",))
    monkeypatch.setattr(healer, "_advance", _moved)
    await healer._engine_outage(incident)
    assert await healer_flow._reason(tenant_id, agent_id) is None


async def test_a_follow_up_waits_while_the_account_is_closed() -> None:
    tenant_id, _agent, _ = await healer_flow._org("closed-follow")
    follow_up_id = await publish_follow_up(
        tenant_id, steps=[{"id": "s1", "kind": "end", "goal": False}]
    )
    async with tenant_session(tenant_id) as session:
        row = await follow_up_rows.get(session, follow_up_id)
        assert row.live_version_id is not None
        live = await runner.version(session, row.live_version_id)
        started = await runner.start_run(
            session,
            tenant_id=tenant_id,
            follow_up=live,
            lead_id=None,
            phone_e164="+919000000088",
            trigger_ref="manual:closed",
        )
    assert started.run is not None
    payload = {"tenant_id": str(tenant_id), "run_id": str(started.run.id)}
    await _close(tenant_id)
    assert await follow_ups.drive_follow_up_run({"job_try": 1}, payload) == "account_closed"
    assert await follow_ups._tenant_tick(tenant_id, has_due=True, has_dates=True, slow=True) == 0
    await _reopen(tenant_id)
    # Open again, and paused until the owner resumes it (`tenancy/reopened`).
    assert await follow_ups.drive_follow_up_run({"job_try": 1}, payload) == "steps=0"
    async with tenant_session(tenant_id) as session:
        await follow_up_rows.resume(session, follow_up_id, tenant_id=tenant_id)
    assert await follow_ups.drive_follow_up_run({"job_try": 1}, payload) == "steps=1"


async def test_nobody_at_a_closed_account_is_alerted_or_written_to(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = datetime.now(UTC)
    tenant_id = await trial_tenant()
    await open_trial(tenant_id, days=3)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET owner_digest_enabled = true WHERE id = :t"),
            {"t": tenant_id},
        )
        agent_id = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        await session.execute(text("UPDATE agents SET status = 'live'"))
        slot = (
            await session.execute(
                text("SELECT owner_digest_slot FROM organizations WHERE id = :t"), {"t": tenant_id}
            )
        ).scalar_one()

    async def _asked() -> tuple[bool, ...]:
        """Whether each sweep's own list of accounts or recipients holds this one."""
        async with admin_session() as directory:
            digests = (await directory.execute(owner_digest._OPTED_IN, {"slot": slot})).scalars()
            translated = (
                await directory.execute(text(call_translation._LIVE_TENANTS_SQL))
            ).scalars()
            prices = (
                await directory.execute(
                    text(rate_card_notice._WALLET_TENANTS),
                    {"tiers": ["self_serve"], "after": None, "limit": 1_000_000},
                )
            ).scalars()
            asked = [tenant_id in set(rows) for rows in (digests, translated, prices)]
        async with tenant_session(tenant_id) as session:
            knowledge = await session.execute(text(kb_aggregation._AGENT_SQL), {"aid": agent_id})
            return (*asked, knowledge.first() is not None)

    lot = lots_expiry.LapsingLot(
        lot_id=uuid.uuid4(), expires_at=now + timedelta(days=3), credits_inr=Decimal(1)
    )

    async def _lots(_session: Any, *, now: datetime) -> list[Any]:
        return [lot]

    async def _found(_session: Any, *, since: datetime, now: datetime) -> list[Any]:
        raise AssertionError("a closed account's alerts are not looked for")

    monkeypatch.setattr(credit_expiry, "lapsing_lots", _lots)
    assert await _asked() == (True, True, True, True)
    await _close(tenant_id)
    assert await _asked() == (False, False, False, False)
    assert await credit_expiry._promise_lapse_notices(tenant_id, now=now) == 0
    ends_soon = now + timedelta(days=2, hours=12)
    assert await trial_notices.notify_ending_if_due(tenant_id, now=ends_soon) == "none"
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE tenant_trials SET status = 'expired', ended_at = now()"))
    low = {"tenant_id": str(tenant_id), "level": "low", "balance_inr": "10"}
    assert await wallet_alerts.notify_low_balance({"job_try": 1}, low) == "tenant_missing"
    monkeypatch.setattr(push_alerts, "candidates", _found)
    assert await push_alerts.sweep_one(tenant_id, first_subscribed_at=now, now=now) == 0
