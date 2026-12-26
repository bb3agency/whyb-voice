"""One rule for which list a call's ending is read against (D-1226): its own campaign's or
Inbound line's, and never what its agent's list was before, wherever the ending is shown,
counted or branched on."""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents.call_outcomes import outcomes_for_call
from apps.api.analytics.proof import result_counts
from apps.api.billing.plans import IST
from apps.api.copilot.follow_up_actions import _ingredients
from apps.api.crm.attention import attention_queue
from apps.api.crm.service import get_call
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.follow_ups import starters
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist


def _outcome(key: str, label: str) -> dict[str, str]:
    return {"key": key, "label": label, "meaning": "x", "lead_status": "hot"}


#: What the agent's list was. The starting set has a key of the same name that is no goal.
_AGENTS = [_outcome("interested", "Ready to buy")]


async def _account() -> tuple[UUID, UUID]:
    created = await create_org_with_receptionist(
        name="Endings Clinic",
        slug=f"ends-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id, agent_id = created["id"], created["agent_id"]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE agents SET business_outcomes = CAST(:o AS jsonb), direction = 'both', "
                "status = 'live', engine_agent_ref = :r WHERE id = :a"
            ),
            {"o": json.dumps(_AGENTS), "a": agent_id, "r": f"own-{agent_id}"},
        )
    return tenant_id, agent_id


async def _line(session: Any, tenant_id: UUID, agent_id: UUID, outcomes: Any) -> UUID:
    line_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO inbound_lines (id, tenant_id, name, agent_id, engine_agent_ref, "
            "published_at, business_outcomes) VALUES (:i, :t, 'Front desk', :a, :r, now(), "
            "CAST(:o AS jsonb))"
        ),
        {
            "i": line_id,
            "t": tenant_id,
            "a": agent_id,
            "r": f"ref-{line_id}",
            "o": None if outcomes is None else json.dumps(outcomes),
        },
    )
    return line_id


async def _campaign(session: Any, tenant_id: UUID, agent_id: UUID) -> UUID:
    campaign_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, "
            "status) VALUES (:i, :t, :a, 'Diwali', 'service', 'running')"
        ),
        {"i": campaign_id, "t": tenant_id, "a": agent_id},
    )
    return campaign_id


@pytest.mark.parametrize("job", ["line", "campaign"])
async def test_a_job_with_no_list_yet_is_never_shown_by_its_agents_old_one(job: str) -> None:
    tenant_id, agent_id = await _account()
    lead_id, call_id = uuid7(), uuid7()
    async with tenant_session(tenant_id) as session:
        line_id = await _line(session, tenant_id, agent_id, None) if job == "line" else None
        campaign_id = await _campaign(session, tenant_id, agent_id) if job == "campaign" else None
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "created_at, updated_at) VALUES (:i, :t, :a, '+919876543210', 'Ravi', "
                "'outbound_call', 'hot', now(), now())"
            ),
            {"i": lead_id, "t": tenant_id, "a": agent_id},
        )
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, lead_id, engine_call_id, direction, "
                "status, campaign_id, inbound_line_id, business_outcome, business_outcome_label, "
                "started_at, created_at, updated_at) VALUES (:i, :t, :a, :l, :e, 'outbound', "
                "'completed', :c, :n, 'interested', 'Interested', now(), now(), now())"
            ),
            {
                "i": call_id,
                "t": tenant_id,
                "a": agent_id,
                "l": lead_id,
                "e": f"e-{call_id}",
                "c": campaign_id,
                "n": line_id,
            },
        )
        read = {
            o.key: o.lead_status
            for o in await outcomes_for_call(session, tenant_id=tenant_id, call_id=call_id)
        }
        assert read["interested"] == "interested"

        shown = await get_call(session, call_id)
        today = datetime.now(IST).date()
        counted = await result_counts(session, start=today, end=today)
        queue = await attention_queue(session)
    assert shown.business_outcome_lead_status == "interested"
    assert counted.goals_reached == 0
    hot = next(i for i in queue["items"] if i["kind"] == "lead_hot")
    assert "Interested" not in hot["title"]


async def test_a_follow_up_branches_on_what_the_line_that_carries_its_call_can_end_with() -> None:
    """A follow-up's call goes out on the agent's live line and is read against that line's
    list. The agent's old list can no longer be edited, so steps built on it met no call."""
    tenant_id, agent_id = await _account()
    async with tenant_session(tenant_id) as session:
        before = await starters._account(session)
        assert [o.key for o in before.outcomes] == ["interested"]
        await _line(session, tenant_id, agent_id, [_outcome("wants_visit", "Wants a visit")])
        account = await starters._account(session)
        told = await _ingredients(session)
    assert account.agent == agent_id
    assert [o.key for o in account.outcomes] == ["wants_visit"]
    branches = [getattr(step, "on", {}) for one in starters.build(account) for step in one.steps]
    assert any("wants_visit" in on for on in branches)
    assert next(line for line in told if str(agent_id) in line).endswith("outcomes: wants_visit")
