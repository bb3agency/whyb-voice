"""A selling team's week, walked over our api, workers and pages: what one day said that was no
longer true on the next, and what one place knew that another did not."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time, timedelta
from uuid import UUID

import pytest
from apps.api.campaigns import results
from apps.api.compliance.pacing import pacing_reason, said_now
from apps.api.compliance.service import PERSON_CONTACT_PACING_RULE
from apps.api.crm import swipe
from apps.api.crm.caller_lookup import caller_variables
from apps.api.db.session import tenant_session
from apps.api.worker import in_call_tools
from apps.workers import pipeline
from apps.workers.after_call_callbacks import book_requested_callback
from sqlalchemy import text
from tests.callback_test import _tenant as _calling_tenant
from tests.campaign_controls_test import _account, _campaign
from tests.person_contact_pacing_test import _call
from whyb_shared.calling_window import IST
from whyb_shared.engine import ExecutionSnapshot
from whyb_shared.extraction import ExtractionOutput
from whyb_shared.worker_api import CallbackBookIn

pytestmark = [pytest.mark.rls]


async def test_tomorrow_is_today_once_midnight_has_passed() -> None:
    """Held on Wednesday evening until Thursday morning, a person read "Can call again tomorrow"
    all Thursday morning too."""
    account = await _account()
    campaign_id = await _campaign(account, contacts=1, status="running")
    this_morning = datetime.combine(datetime.now(IST).date(), time(9, 39), tzinfo=IST)
    last_night = this_morning - timedelta(hours=12)
    said = pacing_reason(3, this_morning, now=last_night)
    assert said.endswith("tomorrow at 9:39 AM.")
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaign_contacts SET waiting_rule = 'person_contact_pacing', "
                "waiting_reason = :said, next_attempt_at = :at WHERE campaign_id = :c"
            ),
            {"said": said, "at": this_morning, "c": campaign_id},
        )
        page = await results.contacts_page(
            session, campaign_id=campaign_id, outcome=None, search=None, limit=10, offset=0
        )
    assert page.items[0]["waiting_reason"] == (
        "Called 3 times in the last 24 hours. Can call again at 9:39 AM."
    )


def test_only_the_sentence_with_a_day_in_it_is_said_again() -> None:
    now = datetime.now(UTC)
    held = "Called recently, so this campaign waits before ringing them again."
    assert said_now(held, now, now=now) == held
    paced = pacing_reason(2, now, now=now)
    assert said_now(paced, None, now=now) == "Called twice in the last 24 hours."


# --- a call back the day's limit refuses is not promised --------------------------------------


async def _rung_three_times(tenant_id: UUID, agent_id: UUID, phone: str) -> UUID:
    """Three calls of ours in the last hour: they may be rung again in 23 hours."""
    for minutes in (60, 40):
        await _call(tenant_id, agent_id, phone, ago=timedelta(minutes=minutes), status="no_answer")
    return await _call(tenant_id, agent_id, phone, ago=timedelta(minutes=20))


async def test_a_call_back_after_the_third_call_of_the_day_is_left_to_the_business_at_once() -> (
    None
):
    """The third try of a campaign was answered: "call me at six". It stood as booked until two
    hours past six, rang nobody, and only then did the owner learn that somebody had to ring."""
    tenant_id, agent_id = await _calling_tenant()
    phone = "+919812345671"
    call_id = await _rung_three_times(tenant_id, agent_id, phone)
    now = datetime.now(UTC)

    async def book(at: datetime) -> bool:
        local = at.astimezone(IST)
        asked = ExtractionOutput(
            data={},
            valid=True,
            errors={},
            callback_requested=True,
            next_step_by="business",
            requested_callback_date=local.date().isoformat(),
            requested_callback_time=f"{local:%H:%M}",
        )
        async with tenant_session(tenant_id) as session:
            return (
                await book_requested_callback(
                    session,
                    tenant_id=tenant_id,
                    agent_id=agent_id,
                    call_id=call_id,
                    engine_call_id=None,
                    phone_e164=phone,
                    call_at=now - timedelta(minutes=20),
                    extraction=asked,
                    opted_out=False,
                )
            ) is not None

    assert await book(now + timedelta(hours=1)) is False
    noon = datetime.combine((now + timedelta(days=2)).astimezone(IST).date(), time(12), tzinfo=IST)
    assert await book(noon) is True, "by then they may be rung"


async def test_a_person_booking_it_is_told_when_they_can_be_called() -> None:
    tenant_id, agent_id = await _calling_tenant()
    phone = "+919812345672"
    await _rung_three_times(tenant_id, agent_id, phone)
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        tonight, later = [
            await swipe.standing_refusal(
                session, tenant_id=tenant_id, agent_id=agent_id, phone=phone, at=at
            )
            for at in (now + timedelta(hours=3), now + timedelta(hours=36))
        ]
    assert tonight is not None and tonight.rule == PERSON_CONTACT_PACING_RULE
    assert "Can call again" in (tonight.reason or "")
    assert later is None


async def test_the_agent_offers_the_first_time_they_can_be_called(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Told so while they are still on the line, the caller agrees to a time that will come."""
    tenant_id, agent_id = await _calling_tenant()
    phone = "+919812345673"
    call_id = await _rung_three_times(tenant_id, agent_id, phone)
    now = datetime.now(UTC)
    soon = in_call_tools.Slot(now + timedelta(hours=1), now + timedelta(hours=1), "soon")

    async def passed(*_: object) -> in_call_tools.Slot:
        return soon

    monkeypatch.setattr(in_call_tools, "callback_before_booking", passed)

    async def locate(_: object) -> in_call_tools.ToolCall:
        return in_call_tools.ToolCall(
            id=call_id, agent_id=agent_id, direction="outbound", from_e164=None, to_e164=phone
        )

    out = await in_call_tools.book_callback_for(
        tenant_id,
        f"exec-{uuid.uuid4().hex}",
        CallbackBookIn.model_validate(
            {"callback_date": "today", "callback_time": "18:00", "confirmed": True}
        ),
        locate=locate,
    )
    assert out.status == "needs_confirmation" and out.booked_for
    assert "NOT booked" in out.say
    async with tenant_session(tenant_id) as session:
        booked = (await session.execute(text("SELECT count(*) FROM scheduled_callbacks"))).scalar()
    assert booked == 0


# --- somebody a message was played to rings back -----------------------------------------------


async def test_a_ring_back_after_a_played_message_keeps_the_name_on_the_list() -> None:
    """A message makes no record of a person. When they rang back the owner read "No name yet", and
    the sheet and the CRM got a nameless row, of somebody the owner's own list names."""
    account = await _account()
    campaign_id = await _campaign(account, contacts=1, status="running")
    phone = "+919876500000"
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE campaign_contacts SET phone_e164 = :p, name = 'Qadir' "), {"p": phone}
        )
    await _call(
        account.tenant_id,
        account.agent_id,
        phone,
        ago=timedelta(hours=1),
        campaign_id=campaign_id,
        status="completed",
    )
    async with tenant_session(account.tenant_id) as session:
        known = await caller_variables(session, agent_id=account.agent_id, phone_e164=phone)
        stranger = await caller_variables(
            session, agent_id=account.agent_id, phone_e164="+919876500009"
        )
    assert known["name"] == "Qadir" and "name" not in stranger

    rang_back = ExecutionSnapshot(
        engine_call_id=f"exec-{uuid.uuid4().hex}",
        direction="inbound",
        status="completed",
        raw_status="completed",
        terminal=True,
        billable_ready=True,
        from_e164=phone,
        to_e164="+911140000000",
        started_at=datetime.now(UTC),
        engine="fake",
    )
    call_id = await pipeline._upsert_call(account.tenant_id, account.agent_id, rang_back, None)
    lead_id = await pipeline._upsert_lead(
        account.tenant_id,
        account.agent_id,
        call_id,
        rang_back,
        direction="inbound",
        data={},
        schema_version=1,
    )
    async with tenant_session(account.tenant_id) as session:
        name = await session.scalar(text("SELECT name FROM leads WHERE id = :l"), {"l": lead_id})
    assert name == "Qadir"
