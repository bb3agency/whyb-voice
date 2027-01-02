"""The quick facts an owner sees in a campaign's or line's script reach its calls.

FAILS IF: a holder's own quick facts are dropped when the agent's pinned facts are laid into its
instructions, the pinned facts are lost beside them, or a fact in both is said twice.
"""

from __future__ import annotations

from uuid import UUID

from apps.api.agents.t0_block import with_knowledge_of, with_script_facts
from apps.api.teach import pinned
from tests.holder_frame_test import (
    BOOKING,
    _agent_with_script,
    _campaign_config,
    _dlt_campaign,
    _line,
    _line_config,
)
from whyb_shared.call_script import FaqEntry, quick_fact_lines

SIZE = FaqEntry(question="How big is each home?", answer="1,850 square feet")
OPEN = FaqEntry(question="When are you open?", answer="10 AM to 6 PM")


async def test_the_scripts_own_facts_reach_the_call_beside_the_pinned_ones() -> None:
    from apps.api.db.session import tenant_session

    tenant_id, agent_id = await _agent_with_script("Greet, then help.")
    tid, aid = UUID(str(tenant_id)), UUID(str(agent_id))
    script = BOOKING.model_copy(update={"faqs": [SIZE, OPEN]})
    campaign_id, line_id = await _dlt_campaign(tid, aid), await _line(tid, aid)
    for config in (
        await _campaign_config(tid, campaign_id, script),
        await _line_config(tid, line_id, script),
    ):
        assert "A: 1,850 square feet" in config.system_prompt
    async with tenant_session(tid) as session:
        await pinned.pin_pairs(
            session,
            tenant_id=tid,
            pairs=[("Is there parking?", "Yes, for 40 cars"), (OPEN.question, OPEN.answer)],
            created_by=None,
        )
        await pinned.recompile_agent(session, tenant_id=tid, agent_id=aid)
    said = (await _campaign_config(tid, campaign_id, script)).system_prompt
    assert "A: 1,850 square feet" in said and "A: Yes, for 40 cars" in said
    assert said.count("A: 10 AM to 6 PM") == 1
    assert said.count("[QUICK FACTS]") == 1


def test_a_script_with_no_facts_of_its_own_is_left_as_it_was() -> None:
    agent = "[IDENTITY] Asha.\n\n[QUICK FACTS] These win.\nQ: Parking?\nA: Yes\n\n[T0 FACTS]\nx"
    body = with_knowledge_of(agent, "[GOAL]\nTake the order.\n", identity="Asha.")
    assert with_script_facts(body, []) == body
    assert with_script_facts("[GOAL]\nTake it.\n", []) == "[GOAL]\nTake it.\n"
    # A longer question that holds a shorter one's words is another fact.
    near = with_script_facts(body, [("Parking?", "Yes, free")])
    assert quick_fact_lines([("Parking?", "Yes, free")]) in near and "A: Yes\n" in near
