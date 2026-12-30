"""The Agents page counts a business's calls from an index alone (`ix_calls_agent_outcomes`)."""

from __future__ import annotations

import pytest
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.credit_lots_helpers import make_tenant

pytestmark = pytest.mark.rls


async def test_the_totals_are_read_from_the_index() -> None:
    """FAILS IF: a column the totals read is not in the index, or its condition is another."""
    tenant_id = await make_tenant("agents-page-index")
    async with tenant_session(tenant_id) as session:
        for setting in ("enable_seqscan", "enable_bitmapscan"):
            await session.execute(text("SELECT set_config(:name, 'off', true)"), {"name": setting})
        plan = await session.scalars(
            text(
                "EXPLAIN SELECT c.agent_id, c.outcome_tag, count(*), "
                "count(*) FILTER (WHERE c.direction = 'inbound'), "
                "count(*) FILTER (WHERE c.status = 'completed'), "
                "max(coalesce(c.started_at, c.created_at)) "
                "FROM calls c WHERE c.forwarding_test_id IS NULL "
                "GROUP BY c.agent_id, c.outcome_tag"
            )
        )
        lines = "\n".join(plan)
    assert "Index Only Scan using ix_calls_agent_outcomes" in lines, lines
