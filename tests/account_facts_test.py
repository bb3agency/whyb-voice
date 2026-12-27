"""One dial reads its account once, and what a late change must stop is still read at the gate."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.compliance import service as gate
from apps.api.compliance.account_facts import AccountFacts, read_account_facts
from apps.api.db.session import get_engine, tenant_session
from sqlalchemy import event, text
from tests.dispatch_scale_test import _tenant

PHONE = "+919812355501"


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    fixed = datetime(2026, 8, 11, 5, 30, tzinfo=UTC) + timedelta(hours=5, minutes=30)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: fixed)


async def _ask(
    session: Any, tenant_id: uuid.UUID, agent_id: uuid.UUID, facts: AccountFacts | None
) -> str | None:
    decision = await gate.check_dispatch(
        session,
        tenant_id=tenant_id,
        agent_id=agent_id,
        phone_e164=PHONE,
        halt_read_by_caller=True,
        facts=facts,
    )
    return decision.rule


async def test_the_gate_asks_the_accounts_row_and_its_trial_once() -> None:
    tenant_id, agent_id = await _tenant()
    seen: list[str] = []

    def record(_c: Any, _cur: Any, statement: str, *_rest: Any) -> None:
        seen.append(statement)

    engine = get_engine().sync_engine
    async with tenant_session(tenant_id) as session:
        event.listen(engine, "before_cursor_execute", record)
        try:
            await _ask(session, tenant_id, agent_id, None)
        finally:
            event.remove(engine, "before_cursor_execute", record)
    assert sum("FROM tenant_trials" in s for s in seen) == 1
    for column in ("plan_tier", "calls_from_1600_only", "outbound_requires_consent"):
        assert sum(column in s for s in seen) <= 1, column


async def test_facts_read_before_a_late_change_do_not_let_the_call_through() -> None:
    """An opt-out, a spending stop or an empty wallet committed after the account was read, by
    another connection, stops this very dial."""
    tenant_id, agent_id = await _tenant()
    changes = (
        (
            "dnc",
            "INSERT INTO dnc_list (id, tenant_id, phone_e164, scope, source, added_at, "
            "created_at) VALUES (gen_random_uuid(), :tid, :phone, 'tenant', 'caller', now(), "
            "now())",
        ),
        (
            "no_credits",
            "INSERT INTO credit_ledger (id, tenant_id, delta, reason, balance_after, ref, "
            "occurred_at, created_at) VALUES (gen_random_uuid(), :tid, -1, 'usage', 0, :phone, "
            "clock_timestamp() + interval '1 second', now())",
        ),
        (
            "spend_cap",
            "INSERT INTO spend_state (tenant_id, month, minutes_used, spend_used, billed_inr, "
            "capped, created_at, updated_at) VALUES (:tid, to_char(now() AT TIME ZONE "
            "'Asia/Kolkata', 'YYYY-MM'), 0, 0, 0, true, now(), now()) ON CONFLICT (tenant_id) "
            "DO UPDATE SET capped = true, month = EXCLUDED.month",
        ),
    )
    async with tenant_session(tenant_id) as session:
        facts = await read_account_facts(session, tenant_id=tenant_id)
        assert await _ask(session, tenant_id, agent_id, facts) not in {r for r, _ in changes}
        for rule, statement in changes:
            async with tenant_session(tenant_id) as elsewhere:
                await elsewhere.execute(
                    text(statement),
                    {"tid": tenant_id, "phone": PHONE}
                    if ":phone" in statement
                    else {"tid": tenant_id},
                )
            assert await _ask(session, tenant_id, agent_id, facts) == rule


async def test_one_accounts_facts_are_refused_for_another() -> None:
    (mine, agent_id), (other, _agent) = await _tenant(), await _tenant()
    async with tenant_session(other) as session:
        facts = await read_account_facts(session, tenant_id=other)
    async with tenant_session(mine) as session:
        with pytest.raises(ValueError, match="another account"):
            await _ask(session, mine, agent_id, facts)
