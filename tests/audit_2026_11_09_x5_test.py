"""A dial refused before it was placed is proven not placed (audit 9 Nov 2026, lane X5).

X5-01: a dial the adapter refused BEFORE it asked the vendor to ring (the agent or its
calling version could not be read, or it had no opening line) raised a code
`DIAL_NOT_PLACED_CODES` did not hold. `dispatch_call` then read it as "the phone may have
rung": the campaign contact was finished for good with an escalation, and the intent row
stayed `queued`, holding an outbound line, for a call nobody placed. A throttled agent read
was also reworded as a missing agent, which sent the owner to republish.
"""

from __future__ import annotations

import pytest
from apps.api.campaigns import service as campaigns
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.engine.capabilities import DIAL_PRECONDITION_FAILED
from apps.api.engine.fake import FakeEngine
from apps.workers import campaign_dispatch
from sqlalchemy import text
from tests.dispatch_budget_test import (
    _contacts,
    _daytime,  # noqa: F401  (autouse: the dial runs inside calling hours)
    _dlt_rows,
    _launched_campaign,
    _settle_what_this_module_started,  # noqa: F401  (autouse: leaves no running campaign)
    _tenant,
)
from whyb_shared.engine import CallContext


class _UnbuildableDialEngine(FakeEngine):
    """An adapter's own refusal of a dial it could not build, raised where it is."""

    async def start_outbound_call(self, ref: str, to: str, ctx: CallContext) -> str:
        raise ProblemError(
            kind="business_rule",
            code=DIAL_PRECONDITION_FAILED,
            title="This call could not be placed",
            detail="The agent could not be read, so nobody was called.",
            remediation="Try again in a minute.",
        )


async def test_a_campaign_contact_whose_dial_was_never_built_keeps_its_place(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    number_id, template_id = await _dlt_rows(tenant_id, agent_id)
    campaign_id = await _launched_campaign(
        tenant_id, agent_id, number_id, template_id, name="Unbuilt", phones=("9876690001",)
    )
    monkeypatch.setattr("apps.api.agents.service.get_engine", lambda: _UnbuildableDialEngine())

    result = await campaign_dispatch._dispatch_for_campaign(
        tenant_id, campaign_id, 3, campaigns.DEFAULT_RETRY_POLICY
    )

    assert result["dialled"] == 0 and result["exhausted"] == 0, result
    assert await _contacts(tenant_id, campaign_id) == [("pending", 0)]
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(text("SELECT status FROM calls WHERE direction = 'outbound'"))
        ).all()
    assert [str(r[0]) for r in rows] == ["failed"], "the intent row must not hold a line"
