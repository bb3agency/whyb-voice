"""Totals and milestones on the client's pages read what they need and no more.

A spend TOTAL looks up no call (the per-agent series does), and it is the series' own total;
"your Nth call" stops at the Nth call instead of sorting the account's whole history.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Any

from apps.api.billing.history import spend_series, spent_between, today_ist
from apps.api.billing.plans import IST
from apps.api.db.session import get_engine, tenant_session
from apps.api.notifications.sources import _NTH_CALL_SQL
from sqlalchemy import event, text
from tests.conftest import create_org_with_receptionist

CALLS = 300


async def _account() -> uuid.UUID:
    created = await create_org_with_receptionist(
        name="Page Totals Traders",
        slug=f"page-totals-{uuid.uuid4().hex[:8]}",
        vertical_template="retail",
        billing_email=None,
        created_by=None,
    )
    tenant_id = uuid.UUID(str(created["id"]))
    binds = {"t": tenant_id, "a": created["agent_id"], "run": uuid.uuid4().hex, "n": CALLS}
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "created_at, started_at, ended_at, duration_s, updated_at) "
                "SELECT gen_random_uuid(), :t, :a, :run || '-' || n, 'inbound', 'completed', "
                "at, at, at, 60, now() FROM generate_series(1, :n) n, "
                "LATERAL (SELECT now() - make_interval(hours => n) AS at) w"
            ),
            binds,
        )
        await session.execute(
            text(
                "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, balance_after, "
                "occurred_at, created_at, meta) SELECT gen_random_uuid(), :t, "
                "-(1.0001 + (row_number() OVER (ORDER BY c.created_at)) * 0.0137), 'usage', "
                "c.id::text, 0, c.created_at, now(), NULL FROM calls c "
                "WHERE c.engine_call_id LIKE :run || '-%'"
            ),
            binds,
        )
        # What the series keeps out of "spent", or files under another heading.
        for delta, reason, meta in (
            (500, "topup", None),
            (-7.5, "adjustment", None),
            (-3.25, "adjustment", '{"kind": "credit_expiry"}'),
            (-11.11, "usage", '{"kind": "number_rental"}'),
        ):
            await session.execute(
                text(
                    "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, "
                    "balance_after, occurred_at, created_at, meta) VALUES (gen_random_uuid(), "
                    ":t, :d, :r, :ref, 0, now() - interval '1 hour', now(), "
                    "CAST(:m AS jsonb))"
                ),
                {"t": tenant_id, "d": delta, "r": reason, "ref": uuid.uuid4().hex, "m": meta},
            )
    return tenant_id


async def test_a_spend_total_is_the_series_total_and_looks_up_no_call() -> None:
    tenant_id = await _account()
    end = today_ist()
    start = end - timedelta(days=6)
    asked: list[str] = []

    def capture(_c: Any, _cur: Any, statement: str, *_rest: Any) -> None:
        asked.append(statement)

    async with tenant_session(tenant_id) as session:
        series = await spend_series(session, tenant_id=tenant_id, start=start, end=end)
        sync_engine = get_engine().sync_engine
        event.listen(sync_engine, "before_cursor_execute", capture)
        try:
            spent = await spent_between(
                session,
                tenant_id=tenant_id,
                start=datetime.combine(start, time.min, tzinfo=IST),
                end=datetime.combine(end + timedelta(days=1), time.min, tzinfo=IST),
            )
        finally:
            event.remove(sync_engine, "before_cursor_execute", capture)
    assert spent == series.spent_inr
    assert spent > 0
    assert len(asked) == 1, asked
    assert " calls " not in asked[0], asked[0]


async def test_the_nth_call_is_found_without_sorting_the_history() -> None:
    tenant_id = await _account()
    async with tenant_session(tenant_id) as session:
        found = (await session.execute(_NTH_CALL_SQL, {"skip": 9})).scalar_one()
        starts = (
            await session.execute(text("SELECT started_at FROM calls ORDER BY started_at LIMIT 10"))
        ).scalars()
        assert found == list(starts)[-1]
        assert found < datetime.now(UTC)
        # Priced out so a small table does not make a scan and a sort the cheaper choice.
        await session.execute(text("SET LOCAL enable_seqscan = off"))
        await session.execute(text("SET LOCAL enable_bitmapscan = off"))
        await session.execute(text("SET LOCAL enable_sort = off"))
        plan = "\n".join(
            str(row[0])
            for row in await session.execute(text(f"EXPLAIN {_NTH_CALL_SQL.text}"), {"skip": 9})
        )
    assert "ix_calls_tenant_started" in plan, plan
    assert "Sort" not in plan, plan
