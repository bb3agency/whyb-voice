"""A card shows what is being confirmed: which person, which number, which words.

The planner's `summary` is also kept in the activity log and sent back to the model, so the
person and the words are in `current` and `proposed`, which only the browser gets.
"""

from __future__ import annotations

import json
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.conftest import business_contact, declare_calling_numbers_for_tests
from tests.kb_proposals_test import _args as _knowledge_args
from tests.lead_dial_routes_test import _daytime, _dialable_tenant, _lead  # noqa: F401

from apps.api.agents import publishing
from apps.api.copilot import write_tools
from apps.api.copilot.actions import on_card
from apps.api.copilot.console_actions import _applied_words
from apps.api.copilot.console_actions_test import _later, _suppress
from apps.api.copilot.lead_actions_test import _lead as _lead_and_phone
from apps.api.copilot.lead_actions_test import _opt_out
from apps.api.copilot.write_tools_test import _principal, _user_of
from apps.api.db.session import tenant_session

pytestmark = pytest.mark.anyio


async def _propose(tenant_id: UUID, token: str, name: str, args: dict[str, Any]) -> Any:
    return await write_tools.plan_write(
        name,
        json.dumps(args),
        actor=write_tools.actor_for(_principal(tenant_id, _user_of(token))),
    )


async def _name_lead(tenant_id: UUID, lead_id: UUID, name: str) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE leads SET name = :n WHERE id = :i"), {"n": name, "i": lead_id}
        )


def test_a_person_with_no_name_is_told_by_the_end_of_the_number() -> None:
    assert on_card("Ravi", "+919800000045") == "Ravi (number ending 45)"
    assert on_card(None, "+919800000045") == "the number ending 45"


async def test_the_do_not_call_cards_name_the_person() -> None:
    tenant_id, _slug, token = await _make_tenant()
    lead_id, phone = await _lead_and_phone(tenant_id)
    await _name_lead(tenant_id, lead_id, "Ravi")
    who = f"Ravi (number ending {phone[-2:]})"
    card = await _propose(
        tenant_id, token, "dnc_add", {"lead_id": str(lead_id), "reason": "manual"}
    )
    assert who in card.proposed and phone not in json.dumps(card.model_dump(mode="json"))
    await _suppress(tenant_id, lead_id, "manual")
    card = await _propose(tenant_id, token, "dnc_remove", {"lead_id": str(lead_id)})
    assert who in card.proposed


async def test_a_restored_opt_out_shows_the_words_kept_as_evidence() -> None:
    tenant_id, _slug, token = await _make_tenant()
    lead_id, phone = await _lead_and_phone(tenant_id)
    await _name_lead(tenant_id, lead_id, "Ravi")
    await _opt_out(tenant_id, phone)
    note = "He asked at the shop on Tuesday to be called about his order."
    card = await _propose(
        tenant_id,
        token,
        "dnc_restore",
        {"lead_id": str(lead_id), "ground": "asked_to_be_called", "note": note},
    )
    assert "Ravi" in card.proposed and note in card.proposed


async def test_a_call_card_shows_who_is_rung_and_what_the_agent_is_told() -> None:
    tenant_id, agent_id, _slug, headers = await _dialable_tenant()
    await declare_calling_numbers_for_tests(tenant_id, agent_id)
    token = headers["Authorization"].split(" ", 1)[1]
    lead_id, phone = await _lead(tenant_id, agent_id)
    await _name_lead(tenant_id, lead_id, "Ravi")
    known = await _propose(
        tenant_id,
        token,
        "call_place",
        {"lead_id": str(lead_id), "agent_id": str(agent_id), "note": "the quote"},
    )
    assert f"Ravi (number ending {phone[-2:]})" in known.proposed
    assert "the quote" in known.proposed

    # A number typed in the chat is shown whole: a digit Pip read wrong rings a stranger.
    typed = await _propose(
        tenant_id,
        token,
        "call_place",
        {"phone": "98480 12345", "agent_id": str(agent_id), "note": None},
    )
    assert "+919848012345" in typed.proposed and "+919848012345" not in typed.summary

    booked = await _propose(
        tenant_id,
        token,
        "callback_book",
        {
            "lead_id": str(lead_id),
            "agent_id": str(agent_id),
            "at": _later(),
            "note": "the revised quote",
        },
    )
    assert "Ravi" in booked.proposed and "the revised quote" in booked.proposed


async def test_a_fact_that_goes_live_without_review_is_shown_before_it_is_confirmed() -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
    args = json.loads(_knowledge_args(agent_id))
    card = await _propose(tenant_id, token, "propose_knowledge", args)
    assert card.proposed == args["body"]
    assert args["name"] in card.summary and args["body"] not in card.summary


async def test_a_new_rule_for_handing_over_is_shown() -> None:
    tenant_id, _slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
    contact = await business_contact(tenant_id)
    rule = "The caller asks for a refund."
    args = {
        "agent_id": str(agent_id),
        "enabled": True,
        "trigger": rule,
        "members": [{"contact_id": str(contact), "active": True}],
    }
    card = await _propose(tenant_id, token, "agent_handover_set", args)
    assert rule in card.summary


@pytest.mark.parametrize(
    ("status", "synced", "said"),
    [
        ("live", True, "Script version 2 is live."),
        ("live", False, "trying that one again"),
        ("paused", False, "No caller hears it until the agent is put on the phone."),
    ],
)
async def test_applying_a_script_says_live_only_when_callers_hear_it(
    status: str, synced: bool, said: str
) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        await session.execute(text("UPDATE agents SET status = :s"), {"s": status})
        result = publishing.ApplyResult(
            agent_id=agent_id, applied=True, live_version=2, engine_synced=synced
        )
        assert said in await _applied_words(session, agent_id, result)
