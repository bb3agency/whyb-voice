"""A person the owner leaves out while a batch is in flight is not rung off the claim.

The dispatcher claims a batch, commits the claim, then dials one contact at a time. Leaving
someone out (`controls.leave_out`, `set_included`) only switches `included` off, which the
claim reads and the dial loop did not, so a person left out while the contact before them
was ringing was still called.
"""

from __future__ import annotations

from typing import Any

import pytest
from apps.api.campaigns import controls
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.fake import FakeEngine
from apps.workers import campaign_dispatch
from sqlalchemy import text
from tests.campaign_dispatch_audit_test import (  # noqa: F401 - autouse fixtures
    _calls_placed,
    _daytime,
    _launched,
    _roomy_platform_pool,
    _settle_what_this_module_started,
    _tick_one_campaign,
)
from whyb_shared.engine import CallContext


async def test_a_person_left_out_between_two_dials_is_not_rung(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, campaign_id, _, _ = await _launched(phones=("9876650001", "9876650002"))
    original = FakeEngine.start_outbound_call
    dialled: list[str] = []

    async def leave_out_after_first(self: FakeEngine, ref: str, to: str, ctx: CallContext) -> str:
        handle = await original(self, ref, to, ctx)
        dialled.append(to)
        if len(dialled) == 1:
            # The owner leaves #2 out while #1 rings: its own committed request.
            async with tenant_session(tenant_id) as session:
                await controls.leave_out(
                    session, tenant_id=tenant_id, campaign_id=campaign_id, phones=["9876650002"]
                )
        return handle

    monkeypatch.setattr(FakeEngine, "start_outbound_call", leave_out_after_first)
    await _tick_one_campaign(tenant_id, campaign_id)

    assert dialled == ["+919876650001"], f"a person left out was dialled off the claim: {dialled}"
    assert await _calls_placed(tenant_id) == 1
    async with tenant_session(tenant_id) as session:
        status, attempts, included, last_call = (
            await session.execute(
                text(
                    "SELECT status, attempts, included, last_call_id FROM campaign_contacts "
                    "WHERE campaign_id = :c AND phone_e164 = '+919876650002'"
                ),
                {"c": campaign_id},
            )
        ).one()
    # Nobody rang, so the claim is undone whole, and switched off it is not claimed again.
    assert (status, attempts, included, last_call) == ("pending", 0, False, None)


async def test_a_person_given_to_a_member_between_two_dials_is_not_rung(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """D-1413: a member of the business has them to call, so the agent does not."""
    tenant_id, agent_id, campaign_id, _, _ = await _launched(phones=("9876650011", "9876650012"))
    member, lead = uuid7(), uuid7()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email, name) VALUES (:i, :e, 'Kiran')"),
            {"i": member, "e": f"{member}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (:i, :t, :u, 'staff')"
            ),
            {"i": uuid7(), "t": tenant_id, "u": member},
        )
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "created_at, updated_at) VALUES (:i, :t, :a, '+919876650012', 'Ravi', 'campaign', "
                "'new', now(), now())"
            ),
            {"i": lead, "t": tenant_id, "a": agent_id},
        )
    original = FakeEngine.start_outbound_call
    dialled: list[str] = []

    async def give_after_first(self: FakeEngine, ref: str, to: str, ctx: CallContext) -> str:
        handle = await original(self, ref, to, ctx)
        dialled.append(to)
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE leads SET assigned_to = :u, handed_at = now() WHERE id = :l"),
                {"u": member, "l": lead},
            )
        return handle

    monkeypatch.setattr(FakeEngine, "start_outbound_call", give_after_first)
    await _tick_one_campaign(tenant_id, campaign_id)

    assert dialled == ["+919876650011"]
    assert await _calls_placed(tenant_id) == 1
    async with tenant_session(tenant_id) as session:
        attempts = await session.scalar(
            text("SELECT attempts FROM campaign_contacts WHERE phone_e164 = '+919876650012'")
        )
    assert attempts == 0, "nobody rang, so no try was spent"


@pytest.mark.parametrize("change", ["stop", "leave out"])
async def test_nobody_is_rung_after_a_change_made_while_the_gate_was_deciding(
    monkeypatch: pytest.MonkeyPatch, change: str
) -> None:
    """FAILS IF: Stop has answered, and the person whose gate was being asked is rung after it."""
    tenant_id, _, campaign_id, _, _ = await _launched(phones=("9876670001",))
    decide = campaign_dispatch.check_dispatch

    async def slowly(*args: Any, **kwargs: Any) -> Any:
        decision = await decide(*args, **kwargs)
        async with tenant_session(tenant_id) as session:
            if change == "stop":
                await controls.stop_campaign(session, campaign_id=campaign_id)
            else:
                await controls.leave_out(
                    session, tenant_id=tenant_id, campaign_id=campaign_id, phones=["9876670001"]
                )
        return decision

    monkeypatch.setattr(campaign_dispatch, "check_dispatch", slowly)
    await _tick_one_campaign(tenant_id, campaign_id)

    assert await _calls_placed(tenant_id) == 0
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT attempts, last_call_id, waiting_rule FROM campaign_contacts")
            )
        ).one()
    rule = {
        "stop": campaign_dispatch.CAMPAIGN_STOPPED_RULE,
        "leave out": campaign_dispatch.CONTACT_LEFT_OUT_RULE,
    }[change]
    assert tuple(row) == (0, None, rule), "nobody rang, so the claim is undone whole"


async def test_people_still_included_are_rung_as_before() -> None:
    tenant_id, _, campaign_id, _, _ = await _launched(phones=("9876660001", "9876660002"))
    await _tick_one_campaign(tenant_id, campaign_id)
    assert await _calls_placed(tenant_id) == 2
