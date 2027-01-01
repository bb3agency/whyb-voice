"""Several changes on one card, made together, each as if it had been confirmed alone (D-1316)."""

from __future__ import annotations

import json
from collections.abc import Sequence
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy import text
from tests.conftest import business_contact
from tests.conftest import make_tenant_with_pip as _make_tenant
from tests.gemini_serving import GEMINI_LEG

from apps.api.copilot import actions as actions_module
from apps.api.copilot import change_set, service, write_tools
from apps.api.copilot.agent_setup_actions_test import _agent
from apps.api.copilot.loop_test import (  # noqa: F401  (`gemini_only` is a fixture)
    _card,
    _scripted,
    _tool_turn,
    _turn,
    gemini_only,
)
from apps.api.copilot.schemas import MAX_CHANGES_PER_SET, CopilotProposalEvent
from apps.api.copilot.write_tools_test import (
    _actor,
    _campaign_status,
    _client,
    _dnc_count,
    _headers,
    _lead_of,
    _make_campaign,
    _user_of,
)
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.ingest import lead_policy
from apps.api.tenancy.profile_service import ProfilePatch, save_profile

CONFIRM_SET = "/v1/copilot/confirm-set"


async def _plan(tenant_id: UUID, token: str, tool: str, **arguments: Any) -> CopilotProposalEvent:
    return await write_tools.plan_write(
        tool, json.dumps(arguments), actor=_actor(tenant_id, _user_of(token))
    )


async def _press(token: str, slug: str, *proposals: CopilotProposalEvent) -> list[dict[str, Any]]:
    async with _client() as http:
        response = await http.post(
            CONFIRM_SET,
            headers=_headers(token, slug),
            json={"tokens": [proposal.token for proposal in proposals]},
        )
    assert response.status_code == 200, response.text
    results = response.json()["results"]
    assert isinstance(results, list)
    return results


async def _audited(tenant_id: UUID, *actions: str) -> list[str]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text("SELECT action FROM audit_log WHERE tenant_id = :t AND action = ANY(:a)"),
            {"t": tenant_id, "a": list(actions)},
        )
        return sorted(str(row[0]) for row in rows)


async def _lead_name(tenant_id: UUID, lead_id: UUID) -> str | None:
    async with tenant_session(tenant_id) as session:
        row = await session.execute(text("SELECT name FROM leads WHERE id = :i"), {"i": lead_id})
        name = row.scalar_one()
    return None if name is None else str(name)


# --- confirming ----------------------------------------------------------------------------


async def test_every_ticked_change_is_made_in_order_with_its_own_record() -> None:
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _lead_of(tenant_id)
    campaign_id = await _make_campaign(tenant_id)
    changes = [
        await _plan(tenant_id, token, "lead_rename", lead_id=str(lead_id), name="Ravi Teja"),
        await _plan(tenant_id, token, "campaign_pause", campaign_id=str(campaign_id)),
        await _plan(tenant_id, token, "dnc_add", lead_id=str(lead_id), reason="manual"),
    ]
    results = await _press(token, slug, *changes)
    assert [result["status"] for result in results] == ["done"] * 3
    assert [result["outcome"]["tool"] for result in results] == [c.tool for c in changes]
    assert await _lead_name(tenant_id, lead_id) == "Ravi Teja"
    assert await _campaign_status(tenant_id, campaign_id) == "paused"
    assert await _dnc_count(tenant_id) == 1
    recorded = [write_tools.tool_named(change.tool) for change in changes]
    names = [tool.audit_action for tool in recorded if tool is not None]
    assert await _audited(tenant_id, *names) == sorted(names)


async def test_one_that_fails_stops_only_what_depends_on_it() -> None:
    """The campaign ended after the card was shown. FAILS IF: its failure takes back or stops
    the lead's change, or a later change to that campaign is tried anyway."""
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _lead_of(tenant_id)
    campaign_id = await _make_campaign(tenant_id)
    pause = await _plan(tenant_id, token, "campaign_pause", campaign_id=str(campaign_id))
    archive = await _plan(tenant_id, token, "campaign_pause", campaign_id=str(campaign_id))
    rename = await _plan(tenant_id, token, "lead_rename", lead_id=str(lead_id), name="Sita")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET status = 'completed' WHERE id = :i"), {"i": campaign_id}
        )
    failed, skipped, made = await _press(token, slug, pause, archive, rename)
    assert failed["status"] == "failed" and failed["detail"]
    assert (skipped["status"], skipped["detail"]) == ("skipped", change_set.SKIPPED)
    assert made["status"] == "done"
    assert await _lead_name(tenant_id, lead_id) == "Sita"
    assert await _campaign_status(tenant_id, campaign_id) == "completed"


async def test_a_failed_account_setting_does_not_stop_another_one() -> None:
    """Both name the account as their record; that does not make them the same thing."""
    tenant_id, slug, token = await _make_tenant()
    facts = [{"question": "Do you have parking?", "answer": "Yes, in front."}]
    stale = await _plan(tenant_id, token, "business_profile_set", faqs=facts)
    async with tenant_session(tenant_id) as session:
        await save_profile(
            session,
            tenant_id=tenant_id,
            patch=ProfilePatch.model_validate({"faqs": [{**facts[0], "answer": "No."}]}),
            user_id=_user_of(token),
        )
    limit = await _plan(tenant_id, token, "spend_caps_set", cap_spend_inr="900", cap_minutes=None)
    made = await _press(token, slug, stale, limit)
    assert [result["status"] for result in made] == ["failed", "done"], made


async def test_pressing_twice_makes_nothing_twice() -> None:
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _lead_of(tenant_id)
    add = await _plan(tenant_id, token, "dnc_add", lead_id=str(lead_id), reason="manual")
    assert [r["status"] for r in await _press(token, slug, add)] == ["done"]
    assert [r["status"] for r in await _press(token, slug, add)] == ["already"]
    assert await _dnc_count(tenant_id) == 1


async def test_two_changes_to_the_same_settings_are_both_kept() -> None:
    """FAILS IF: "my limit is 5000 rupees" and "and 300 minutes" are both reported made and the
    second, planned before the first was, puts the first back."""
    tenant_id, slug, token = await _make_tenant()
    money = await _plan(tenant_id, token, "spend_caps_set", cap_spend_inr="5000", cap_minutes=None)
    minutes = await _plan(tenant_id, token, "spend_caps_set", cap_spend_inr=None, cap_minutes=300)
    rules: dict[str, Any] = dict.fromkeys(
        ("hours_start", "hours_end", "days", "after_hours", "detect_machines")
    )
    later = await _plan(tenant_id, token, "lead_calling_rules", **{**rules, "hours_start": "10:00"})
    days = await _plan(
        tenant_id, token, "lead_calling_rules", **{**rules, "days": ["mon", "tue", "wed"]}
    )
    made = await _press(token, slug, money, minutes, later, days)
    assert [result["status"] for result in made] == ["done"] * 4, made
    async with tenant_session(tenant_id) as session:
        caps = (
            await session.execute(text("SELECT client_cap_spend, client_cap_min FROM plans"))
        ).one()
        kept = await lead_policy.load_plan(session)
    assert (caps[0], caps[1]) == (Decimal("5000"), 300)
    assert (kept.hours_start.hour, kept.days) == (10, ("mon", "tue", "wed"))


async def test_two_changes_to_one_hand_over_are_both_kept() -> None:
    tenant_id, slug, token = await _make_tenant()
    agent_id = await _agent(tenant_id)
    priya = await business_contact(tenant_id, phone="+919000000721", label="Priya")
    both = {"agent_id": str(agent_id), "enabled": True}
    people = await _plan(
        tenant_id, token, "agent_handover_set", **both, trigger=None,
        members=[{"contact_id": str(priya), "active": True}],
    )  # fmt: skip
    assert (await _press(token, slug, people))[0]["status"] == "done"
    ravi = await business_contact(tenant_id, phone="+919000000722", label="Ravi")
    when = await _plan(
        tenant_id, token, "agent_handover_set", **both, trigger="They ask for a person",
        members=None,
    )  # fmt: skip
    more = await _plan(
        tenant_id, token, "agent_handover_set", **both, trigger=None,
        members=[{"contact_id": str(one), "active": True} for one in (priya, ravi)],
    )  # fmt: skip
    made = await _press(token, slug, more, when)
    assert [result["status"] for result in made] == ["done", "done"], made
    async with tenant_session(tenant_id) as session:
        said = await session.scalar(
            text("SELECT handoff_trigger FROM agents WHERE id = :a"), {"a": agent_id}
        )
        listed = await session.scalar(
            text("SELECT count(*) FROM agent_handoff_members WHERE agent_id = :a"),
            {"a": agent_id},
        )
    assert (said, listed) == ("They ask for a person", 2)


async def test_a_change_that_calls_or_spends_cannot_ride_in_a_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The browser never offers one; a request put together by hand must not get past the card
    that states its cost."""
    tenant_id, slug, token = await _make_tenant()
    campaign_id = await _make_campaign(tenant_id)
    dear = await _plan_with_cost(monkeypatch, tenant_id, token, str(campaign_id))
    assert dear.own_card
    (result,) = await _press(token, slug, dear)
    assert (result["status"], result["detail"]) == ("failed", change_set.NOT_IN_A_SET)
    assert await _campaign_status(tenant_id, campaign_id) == "running"


async def _plan_with_cost(
    monkeypatch: pytest.MonkeyPatch, tenant_id: UUID, token: str, campaign_id: str
) -> CopilotProposalEvent:
    from dataclasses import replace

    tool = write_tools.tool_named("campaign_pause")
    assert tool is not None
    planner = tool.plan

    async def priced(*args: Any) -> actions_module.Plan:
        return replace(await planner(*args), cost="Calls are billed per minute.")

    with monkeypatch.context() as patched:
        patched.setitem(write_tools._BY_NAME, "campaign_pause", replace(tool, plan=priced))
        return await _plan(tenant_id, token, "campaign_pause", campaign_id=campaign_id)


async def test_another_accounts_token_and_a_forged_one_are_refused() -> None:
    tenant_id, _slug, token = await _make_tenant()
    _other, other_slug, other_token = await _make_tenant()
    lead_id = await _lead_of(tenant_id)
    add = await _plan(tenant_id, token, "dnc_add", lead_id=str(lead_id), reason="manual")
    forged = add.model_copy(update={"token": add.token[:-4] + "AAAA"})
    results = await _press(other_token, other_slug, add, forged)
    assert [result["status"] for result in results] == ["failed", "failed"]
    assert await _dnc_count(tenant_id) == 0


async def test_when_the_single_use_check_is_away_nothing_runs_and_the_card_keeps_its_button(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, slug, token = await _make_tenant()
    lead_id = await _lead_of(tenant_id)
    add = await _plan(tenant_id, token, "dnc_add", lead_id=str(lead_id), reason="manual")

    class _Away:
        async def set(self, *args: Any, **kwargs: Any) -> bool:
            raise ConnectionError("away")

    monkeypatch.setattr(write_tools, "get_redis", lambda: _Away())
    async with _client() as http:
        response = await http.post(
            CONFIRM_SET, headers=_headers(token, slug), json={"tokens": [add.token]}
        )
    assert response.status_code >= 500 or response.status_code == 424
    assert "copilot_confirm_unavailable" in response.text
    assert await _dnc_count(tenant_id) == 0


def test_the_console_cannot_put_more_on_a_card_than_a_set_carries() -> None:
    bounds = type(get_settings()).model_fields["copilot_changes_per_card"].metadata
    assert max(getattr(bound, "le", 0) for bound in bounds) == MAX_CHANGES_PER_SET


def test_what_calls_messages_or_starts_calling_is_never_beside_others() -> None:
    """Their cards state no cost, so it is said on the tool itself."""
    for name in (
        "follow_up_publish",
        "follow_up_resume",
        "lead_source_switch",
        "campaign_contacts_add",
    ):
        tool = write_tools.tool_named(name)
        assert tool is not None and tool.own_card, name


# --- preparing -----------------------------------------------------------------------------


def _planned(monkeypatch: pytest.MonkeyPatch, cards: dict[str, CopilotProposalEvent | str]) -> None:
    """`plan_write` answering by tool: a card, or a refusal's reason."""

    async def _plan_write(name: str, arguments: str, **kwargs: Any) -> CopilotProposalEvent:
        found = cards[name]
        if isinstance(found, str):
            raise write_tools.WriteRefusedError(found, plain=found)
        return found

    monkeypatch.setattr(write_tools, "plan_write", _plan_write)


async def _ran() -> tuple[list[CopilotProposalEvent], str]:
    from apps.api.copilot.loop_test import PAYLOAD, TOOL_CONTEXT

    events = [
        e
        async for e in service.run_copilot(
            PAYLOAD, tenant_leg=GEMINI_LEG, tool_context=TOOL_CONTEXT
        )
    ]
    assert events[-1].spend is not None
    return (
        [e.proposal for e in events if e.proposal is not None],
        "".join(e.text for e in events if e.text),
    )


def _titles(card: CopilotProposalEvent) -> list[str]:
    return [card.title, *(change.title for change in card.more)]


def _calls(*names: str) -> Sequence[Any]:
    return _tool_turn(*((name, "{}") for name in names))


async def test_all_the_changes_of_a_turn_are_on_one_card(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _planned(
        monkeypatch,
        {
            "campaign_pause": _card("Pause Diwali"),
            "lead_rename": _card("Rename Ravi", object_id="o2"),
            "dnc_add": _card("Stop calling Sita", object_id="o3"),
        },
    )
    sent = _scripted(monkeypatch, [list(_calls("campaign_pause", "lead_rename", "dnc_add"))])
    cards, said = await _ran()
    assert len(sent) == 1, "nothing more is asked of the model"
    assert [_titles(card) for card in cards] == [
        ["Pause Diwali", "Rename Ravi", "Stop calling Sita"]
    ]
    assert said == ""


async def test_one_with_a_cost_is_left_off_and_named(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _planned(
        monkeypatch,
        {
            "campaign_launch": _card("Start Diwali", own_card=True),
            "lead_rename": _card("Rename Ravi", object_id="o2"),
        },
    )
    _scripted(monkeypatch, [list(_calls("campaign_launch", "lead_rename"))])
    cards, said = await _ran()
    assert [_titles(card) for card in cards] == [["Rename Ravi"]]
    assert said == "Not on this card yet: Start Diwali. Ask me for that next."


async def test_a_refused_one_goes_back_and_the_others_are_kept(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: one refusal loses the changes that were fine, or the answer says nothing was
    changed beside a card that offers one."""
    _planned(
        monkeypatch,
        {"campaign_pause": "That campaign is not running.", "lead_rename": _card("Rename Ravi")},
    )
    sent = _scripted(
        monkeypatch,
        [
            list(_calls("campaign_pause", "lead_rename")),
            _turn(content="That campaign has already ended."),
        ],
    )
    cards, said = await _ran()
    assert [_titles(card) for card in cards] == [["Rename Ravi"]]
    assert said == "That campaign has already ended."
    answers = [str(m["content"]) for m in sent[1] if m["role"] == "tool"]
    assert answers[0].startswith("NOTHING was proposed") and answers[1].startswith("PREPARED")


async def test_a_change_mended_on_the_next_turn_joins_the_card_once(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cards: dict[str, CopilotProposalEvent | str] = {
        "campaign_pause": "Use the campaign's id.",
        "lead_rename": _card("Rename Ravi"),
    }
    _planned(monkeypatch, cards)
    sent = _scripted(
        monkeypatch,
        [
            list(_calls("campaign_pause", "lead_rename")),
            list(_calls("campaign_pause", "lead_rename")),
        ],
    )
    from apps.api.copilot.loop_test import PAYLOAD, TOOL_CONTEXT

    shown: list[CopilotProposalEvent] = []
    async for event in service.run_copilot(
        PAYLOAD, tenant_leg=GEMINI_LEG, tool_context=TOOL_CONTEXT
    ):
        if len(sent) == 2:
            cards["campaign_pause"] = _card("Pause Diwali", object_id="o2")
        if event.proposal is not None:
            shown.append(event.proposal)
    assert [_titles(card) for card in shown] == [["Rename Ravi", "Pause Diwali"]]


async def test_a_card_holds_only_as_many_as_the_console_allows(
    gemini_only: None,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "copilot_changes_per_card", 2)
    names = ("campaign_pause", "lead_rename", "dnc_add")
    _planned(monkeypatch, {name: _card(name, object_id=name) for name in names})
    _scripted(monkeypatch, [list(_calls(*names))])
    cards, said = await _ran()
    assert [len(_titles(card)) for card in cards] == [2]
    assert said == "One card holds 2 changes. Ask me for the rest next."


def test_the_stored_conversation_names_every_change_on_the_card() -> None:
    card, _ = change_set.card_of(
        [change_set.Prepared(_card("Pause Diwali")), change_set.Prepared(_card("Rename Ravi"))],
        limit=5,
    )
    assert change_set.heading_of(card) == ("2 changes", "Pause Diwali; Rename Ravi.")
    assert change_set.heading_of(_card("Pause")) == ("Pause", "Pause, once you confirm.")
