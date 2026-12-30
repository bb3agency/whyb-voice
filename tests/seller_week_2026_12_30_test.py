"""A selling team's week, walked over our api, workers and pages: what one day said that was no
longer true on the next, and what one place knew that another did not."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, time, timedelta
from uuid import UUID

import pytest
from apps.api.campaigns import results
from apps.api.campaigns.waiting import waiting_reason
from apps.api.compliance import dnc
from apps.api.compliance.pacing import (
    PERSON_ON_A_CALL_REASON,
    PERSON_ON_A_CALL_RULE,
    pacing_reason,
    said_now,
)
from apps.api.compliance.service import PERSON_CONTACT_PACING_RULE
from apps.api.copilot.console_reads import _campaign_detail
from apps.api.copilot.tools import ToolContext
from apps.api.crm import swipe
from apps.api.crm.caller_lookup import caller_variables
from apps.api.db.session import tenant_session
from apps.api.worker import in_call_tools
from apps.workers import pipeline
from apps.workers.after_call_callbacks import book_requested_callback
from apps.workers.callbacks import (
    JUST_SPOKEN_REASON,
    TALKED_AT_ITS_TIME_REASON,
    dispatch_due_callbacks,
)
from sqlalchemy import text
from tests.audit_2026_12_24_after_call_test import CALLER, _promise, _sql
from tests.audit_2026_12_24_after_call_test import _call as _rang_in
from tests.callback_dispatch_test import _dialable_tenant
from tests.callback_test import _tenant as _calling_tenant
from tests.campaign_controls_test import _account, _campaign, _lead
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


def test_somebody_on_a_call_is_not_said_to_be_on_it_after_it_ended() -> None:
    """Their place in the list waits half an hour, and the call they were on was over in one
    minute: "You are already on a call with this person" stood for the other twenty-nine."""
    said = waiting_reason(PERSON_ON_A_CALL_RULE, PERSON_ON_A_CALL_REASON)
    assert said == "They were on another call with you."
    assert waiting_reason("spend_cap", "Your limit is reached.") == "Your limit is reached."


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


# --- a call back whose person is talking with us at its time -------------------------------------


@pytest.mark.parametrize("minutes_ago,rung", [(4, 0), (90, 1)])
async def test_somebody_who_rang_in_at_the_promised_time_is_not_rung_again(
    monkeypatch: pytest.MonkeyPatch, minutes_ago: int, rung: int
) -> None:
    """Promised a call at seven, they rang in at one minute to, and were rung ten minutes after
    they hung up about what they had just settled. A talk of an hour and a half before is another
    matter: that promise is kept."""
    monkeypatch.setattr(
        "apps.api.compliance.service.ist_now", lambda: datetime(2026, 8, 11, 11, 0, tzinfo=UTC)
    )
    tenant_id, agent_id = await _dialable_tenant()
    callback_id = await _promise(tenant_id, agent_id, None)
    await _sql(
        tenant_id,
        "UPDATE scheduled_callbacks SET booked_at = now() - interval '1 day' WHERE id = :c",
        c=callback_id,
    )
    talk = await _rang_in(tenant_id, agent_id, outcome="answered")
    await _sql(
        tenant_id,
        "UPDATE calls SET duration_s = 80, started_at = now() - make_interval(mins => :ago), "
        "ended_at = now() - make_interval(mins => :ago), "
        "created_at = now() - make_interval(mins => :ago) WHERE id = :c",
        c=talk,
        ago=minutes_ago,
    )
    outcome = await dispatch_due_callbacks(tenant_id, 5)
    row = (
        await _sql(
            tenant_id,
            "SELECT status, last_refusal_reason FROM scheduled_callbacks "
            "WHERE id = :c AND phone_e164 = :p",
            c=callback_id,
            p=CALLER,
        )
    ).one()
    assert outcome["dialled"] == rung
    if not rung:
        assert tuple(row) == ("cancelled", TALKED_AT_ITS_TIME_REASON)


async def test_nor_while_that_talk_is_still_being_written_up(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Whether they talked is not known yet: the call back waits, and is neither made nor lost."""
    monkeypatch.setattr(
        "apps.api.compliance.service.ist_now", lambda: datetime(2026, 8, 11, 11, 0, tzinfo=UTC)
    )
    tenant_id, agent_id = await _dialable_tenant()
    callback_id = await _promise(tenant_id, agent_id, None)
    await _sql(
        tenant_id,
        "UPDATE scheduled_callbacks SET booked_at = now() - interval '1 day' WHERE id = :c",
        c=callback_id,
    )
    talk = await _rang_in(tenant_id, agent_id)
    await _sql(
        tenant_id,
        "UPDATE calls SET outcome_tag = NULL, duration_s = 80, ended_at = now(), "
        "created_at = now() WHERE id = :c",
        c=talk,
    )
    assert (await dispatch_due_callbacks(tenant_id, 5))["dialled"] == 0
    waits = await _sql(
        tenant_id,
        "SELECT status, last_refusal_reason FROM scheduled_callbacks WHERE id = :c",
        c=callback_id,
    )
    assert tuple(waits.one()) == ("scheduled", JUST_SPOKEN_REASON)


# --- somebody who asked never to be called ------------------------------------------------------


async def test_pip_says_of_a_person_to_follow_up_that_they_may_not_be_rung() -> None:
    """Interested on the campaign's call, and on the do-not-call list since they rang to say so:
    Pip named them first among the people to follow up."""
    account = await _account()
    campaign_id = await _campaign(account, contacts=1, status="running")
    phone = "+919876500000"
    lead_id = await _lead(account, phone=phone, status="interested")
    call_id = await _call(
        account.tenant_id,
        account.agent_id,
        phone,
        ago=timedelta(hours=1),
        campaign_id=campaign_id,
        status="completed",
    )
    await _sql(
        account.tenant_id, "UPDATE calls SET lead_id = :l WHERE id = :c", l=lead_id, c=call_id
    )

    async def says() -> str:
        async with tenant_session(account.tenant_id) as session:
            return await _campaign_detail(
                session,
                ToolContext(account.tenant_id, "owner"),
                {"campaign_id": str(campaign_id)},
            )

    assert "never to be rung" not in await says()
    async with tenant_session(account.tenant_id) as session:
        await dnc.add_numbers(
            session, tenant_id=account.tenant_id, raw_numbers=[phone], source="manual"
        )
    assert "on the do-not-call list, never to be rung" in await says()
