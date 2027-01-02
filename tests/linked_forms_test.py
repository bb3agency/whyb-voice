"""A form linked to one campaign (D-1416, `campaigns/forms`).

FAILS IF: somebody from a linked form is called by anything but the campaign, or twice; an entry
sent again or racing another changes anything; an entry that meets its campaign stopping is called
by both or by nobody; a no, a do-not-call entry or somebody done with is called; somebody is first
called after the days an enquiry may be answered in, or left out without the owner being shown; a
campaign with a form finishes by itself, or never at its end date; one tenant links, or sees, what
is another's.
"""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.callbacks.service import AGAIN_FOR_FORM_PREFIX
from apps.api.campaigns import archive, controls, forms, not_cold_calling
from apps.api.campaigns import service as campaigns
from apps.api.campaigns.scheduling import complete_or_rearm
from apps.api.compliance.service import add_to_dnc
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.crm.attention import blocked_leads
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.ingest.service import (
    create_lead_source,
    delete_source,
    ingest_lead,
    load_config,
    source_callers,
)
from apps.api.ingest.service import list_lead_sources as sources_of
from apps.workers import callbacks as callback_pass
from apps.workers import campaign_dispatch, linked_forms
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from tests.campaign_dispatch_audit_test import (  # noqa: F401 - autouse fixtures
    _TENANTS,
    _daytime,
    _roomy_platform_pool,
    _settle_what_this_module_started,
)
from tests.conftest import (
    bind_number_for_tests,
    create_campaign_as_recorded,
    verify_kyc_and_pledge_for_tests,
)
from tests.lead_dial_routes_test import _client, _dialable_tenant
from whyb_shared.calling_window import IST

pytestmark = [pytest.mark.rls]

MAPPING = {"phone": "mobile", "name": "full", "consent_field": "may_we", "Village": "village"}


def _phone() -> str:
    return f"98{uuid.uuid4().int % 100000000:08d}"


class World:
    """One account with a running service campaign and a form linked to it."""

    tenant: UUID
    agent: UUID
    campaign: UUID
    form: UUID
    headers: dict[str, str]

    async def run(self, sql: str, **params: Any) -> Any:
        async with tenant_session(self.tenant) as session:
            return await session.execute(text(sql), params)

    async def one(self, sql: str, **params: Any) -> Any:
        return (await self.run(sql, **params)).first()

    async def new_form(self, campaign: UUID | None, kind: str = "address") -> UUID:
        async with tenant_session(self.tenant) as session:
            source, _secret = await create_lead_source(
                session,
                tenant_id=self.tenant,
                source="website_form",
                mapping=MAPPING,
                supplied_secret=None,
                name="Farm visit sign-up",
                entry_kind=kind,
            )
            if campaign is not None:
                await forms.link(session, source_id=source, campaign_id=campaign)
        return source

    async def fill(
        self,
        phone: str,
        *,
        may_we: str = "Yes",
        village: str = "Kothur",
        form: UUID | None = None,
        at: datetime | None = None,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        source = form or self.form
        async with tenant_session(self.tenant) as session:
            config = await load_config(session, source)
            assert config is not None
            return await ingest_lead(
                session,
                config=config,
                payload={"mobile": phone, "full": "Ravi", "may_we": may_we, "village": village},
                received_at=now.timestamp() if now else time.time(),
                submitted_at=at,
            )

    async def person(self, phone: str) -> Any:
        return await self.one(
            "SELECT status, attempts, included, left_out, custom ->> 'Village' AS village, "
            "form_id, form_asked_at, call_before, next_attempt_at, waiting_rule, id "
            "FROM campaign_contacts WHERE campaign_id = :c AND phone_e164 = :p",
            c=self.campaign,
            p=f"+91{phone}",
        )

    async def called(self, phone: str, *, ago: timedelta, status: str = "connected") -> UUID:
        """The campaign's call with them, as the pipeline leaves it."""
        call = uuid7()
        lead = (await self.one("SELECT id FROM leads WHERE phone_e164 = :p", p=f"+91{phone}"))[0]
        await self.run(
            "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
            "campaign_id, lead_id, status, started_at, created_at, updated_at) VALUES (:id, :t, "
            ":a, :e, 'outbound', :p, :c, :l, :st, :at, :at, now())",
            id=call,
            t=self.tenant,
            a=self.agent,
            e=f"exec_{call.hex[:12]}",
            p=f"+91{phone}",
            c=self.campaign,
            l=lead,
            st="completed" if status == "connected" else "no_answer",
            at=datetime.now(UTC) - ago,
        )
        await self.run(
            "UPDATE campaign_contacts SET status = :st, attempts = 1, last_call_id = :call, "
            "last_attempt_at = :at, form_asked_at = LEAST(form_asked_at, :at) "
            "WHERE campaign_id = :c AND phone_e164 = :p",
            st=status,
            call=call,
            at=datetime.now(UTC) - ago,
            c=self.campaign,
            p=f"+91{phone}",
        )
        return call

    async def tick(self, slots: int = 3) -> dict[str, int]:
        return await campaign_dispatch._dispatch_for_campaign(
            self.tenant, self.campaign, slots, campaigns.DEFAULT_RETRY_POLICY
        )

    async def dialled(self) -> list[str]:
        rows = await self.run(
            "SELECT to_e164 FROM calls WHERE direction = 'outbound' ORDER BY created_at, id"
        )
        return [str(r[0]) for r in rows.all()]

    async def count(self, table: str, where: str = "true", **params: Any) -> int:
        return int((await self.one(f"SELECT count(*) FROM {table} WHERE {where}", **params))[0])

    async def status(self) -> str:
        return str(
            (await self.one("SELECT status FROM campaigns WHERE id = :c", c=self.campaign))[0]
        )

    async def notes(self, phone: str) -> list[dict[str, Any]]:
        rows = await self.run(
            "SELECT e.payload FROM lead_events e JOIN leads l ON l.id = e.lead_id "
            "WHERE l.phone_e164 = :p AND e.type = 'note' ORDER BY e.created_at, e.id",
            p=f"+91{phone}",
        )
        return [r[0] for r in rows.all()]


async def _campaign(world: World, *, classification: str = "service", people: int = 0) -> UUID:
    async with tenant_session(world.tenant) as session:
        number = await bind_number_for_tests(session, world.tenant, world.agent)
        campaign_id = await create_campaign_as_recorded(
            session,
            tenant_id=world.tenant,
            agent_id=world.agent,
            name="Farm visits",
            classification=classification,
            number_id=number,
            dlt_template_id=None,
            concurrency=3,
            consent_source="existing_customer",
            consent_collected_at=datetime.now(UTC) - timedelta(days=7),
        )
        if people:
            await campaigns.add_contacts(
                session,
                tenant_id=world.tenant,
                campaign_id=campaign_id,
                contacts=[{"phone": _phone(), "name": f"Listed {n}"} for n in range(people)],
            )
    return campaign_id


async def _launch(world: World, campaign_id: UUID) -> None:
    async with tenant_session(world.tenant) as session:
        await campaigns.launch_campaign(session, tenant_id=world.tenant, campaign_id=campaign_id)


async def _world(*, people: int = 0, launch: bool = True) -> World:
    world = World()
    world.tenant, world.agent, _slug, world.headers = await _dialable_tenant()
    await verify_kyc_and_pledge_for_tests(world.tenant)
    _TENANTS.append(world.tenant)
    world.campaign = await _campaign(world, people=people)
    world.form = await world.new_form(world.campaign)
    if launch:
        await _launch(world, world.campaign)
    return world


# --- one owner ------------------------------------------------------------------------------


async def test_whoever_fills_it_in_is_called_by_the_campaign_and_by_nothing_else() -> None:
    world = await _world()
    phone = _phone()
    taken = await world.fill(phone)
    assert taken["dispatched"] is False and taken["blocked"] is None
    person = await world.person(phone)
    assert (person.status, person.attempts, person.village) == ("pending", 0, "Kothur")
    assert person.form_id == world.form
    assert person.call_before - person.form_asked_at == timedelta(days=7)
    assert await world.count("follow_up_runs") == 0
    assert await world.count("scheduled_callbacks") == 0
    assert (await world.tick())["dialled"] == 1
    assert await world.dialled() == [f"+91{phone}"]
    lead = await world.one("SELECT agent_id, name, data ->> 'Village' FROM leads")
    assert tuple(lead) == (world.agent, "Ravi", "Kothur")


async def test_a_form_of_the_account_goes_to_its_own_calls_and_not_to_the_campaign() -> None:
    world = await _world()
    other = await world.new_form(None, kind="signed")
    phone = _phone()
    await world.fill(phone, form=other)
    assert await world.person(phone) is None
    assert await world.count("follow_up_runs") == 1


async def test_people_from_a_form_go_ahead_of_a_long_list() -> None:
    world = await _world(people=6)
    phone = _phone()
    await world.fill(phone)
    await world.tick(slots=1)
    assert await world.dialled() == [f"+91{phone}"]


async def test_moving_a_form_changes_who_calls_from_then_on() -> None:
    world = await _world()
    first, second = _phone(), _phone()
    await world.fill(first)
    async with tenant_session(world.tenant) as session:
        assert await forms.unlink(session, source_id=world.form, campaign_id=world.campaign)
    await world.fill(second)
    assert await world.person(first) is not None, "who joined stays"
    assert await world.person(second) is None
    assert await world.count("follow_up_runs") == 1


async def test_the_source_says_which_campaign_calls_its_people() -> None:
    world = await _world()
    plain = await world.new_form(None, kind="signed")
    async with tenant_session(world.tenant) as session:
        rows = await sources_of(session)
        callers = await source_callers(session, rows)
    by_id = {row.id: row for row in rows}
    assert by_id[world.form].campaign_id == world.campaign
    assert by_id[world.form].campaign_name == "Farm visits"
    assert callers[world.form].caller.chosen_by == "campaign"
    assert callers[world.form].caller.agent_id == world.agent
    assert by_id[plain].campaign_id is None and by_id[plain].campaign_name is None


# --- may we call ----------------------------------------------------------------------------


@pytest.mark.parametrize("answer", ["No", "", "Maybe", "Yes, but do not call"])
async def test_anything_but_a_yes_is_kept_and_never_called(answer: str) -> None:
    world = await _world()
    phone = _phone()
    taken = await world.fill(phone, may_we=answer)
    assert taken["blocked"] == "no_form_consent"
    assert await world.person(phone) is None
    assert await world.count("leads") == 1
    assert (await world.one("SELECT entries FROM inbound_webhooks WHERE id = :f", f=world.form))[
        0
    ] == 1


async def test_a_no_after_a_yes_stops_the_call_and_a_yes_after_it_brings_them_back() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.fill(phone, may_we="No")
    assert (await world.tick()).get("dialled") == 0
    assert (await world.person(phone)).status == "dnc_blocked"
    await world.fill(phone, may_we="Yes")
    assert (await world.person(phone)).status == "pending"
    assert (await world.tick())["dialled"] == 1


async def test_somebody_on_the_do_not_call_list_is_kept_and_shown_and_not_called() -> None:
    world = await _world()
    phone = _phone()
    async with tenant_session(world.tenant) as session:
        await add_to_dnc(session, tenant_id=world.tenant, phone_e164=f"+91{phone}", source="manual")
    taken = await world.fill(phone)
    assert taken["blocked"] == "campaign_dnc"
    assert await world.person(phone) is None
    assert {"kind": "form_to_campaign", "outcome": "dnc"} in await world.notes(phone)


async def test_people_a_form_brings_need_no_second_tick() -> None:
    """They asked to be contacted, which is what the tick says of everybody."""
    world = await _world()
    async with tenant_session(world.tenant) as session:
        await not_cold_calling.confirm(
            session,
            campaign_id=world.campaign,
            statement_version=not_cold_calling.STATEMENT_VERSION,
            user_id=None,
        )
    await world.fill(_phone())
    async with tenant_session(world.tenant) as session:
        progress = await campaigns.campaign_progress(session, world.campaign)
        assert progress["not_cold_calling"]["needed"] is False
        await campaigns.add_contacts(
            session,
            tenant_id=world.tenant,
            campaign_id=world.campaign,
            contacts=[{"phone": _phone()}],
        )
        progress = await campaigns.campaign_progress(session, world.campaign)
    assert progress["not_cold_calling"]["needed"] is True


async def test_an_old_tick_holds_a_list_and_not_the_people_of_a_form() -> None:
    world = await _world()
    await world.run(
        "UPDATE campaigns SET consent_collected_at = now() - interval '400 days' WHERE id = :c",
        c=world.campaign,
    )
    phone = _phone()
    await world.fill(phone)
    assert (await world.tick())["dialled"] == 1
    async with tenant_session(world.tenant) as session:
        await campaigns.add_contacts(
            session,
            tenant_id=world.tenant,
            campaign_id=world.campaign,
            contacts=[{"phone": _phone()}],
        )
        held = await campaigns.dispatch_blockers(
            session, tenant_id=world.tenant, campaign_id=world.campaign
        )
    assert "consent_too_old" in [b.rule for b in held]


# --- the same person again ------------------------------------------------------------------


async def test_while_they_wait_a_second_entry_only_changes_their_answers() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.fill(phone, village="Nandigama")
    person = await world.person(phone)
    assert (person.status, person.village) == ("pending", "Nandigama")
    assert await world.count("campaign_contacts") == 1
    assert (await world.tick())["dialled"] == 1
    assert (await world.tick())["dialled"] == 0


async def test_within_the_hours_an_entry_after_the_call_is_the_same_request() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.called(phone, ago=timedelta(hours=2))
    await world.fill(phone, village="Nandigama")
    person = await world.person(phone)
    assert (person.status, person.village) == ("connected", "Nandigama")
    assert await world.count("scheduled_callbacks") == 0


async def test_after_the_hours_it_is_a_new_request_that_goes_on_from_the_last_call() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    call = await world.called(phone, ago=timedelta(hours=get_settings().form_again_hours + 1))
    await world.fill(phone, village="Nandigama")
    booked = await world.one(
        "SELECT source_call_id, source_execution_id, note, status FROM scheduled_callbacks"
    )
    assert booked.source_call_id == call and booked.status == "scheduled"
    assert booked.source_execution_id.startswith(AGAIN_FOR_FORM_PREFIX)
    assert booked.note == forms.AGAIN_AIM
    await world.fill(phone, village="Kothur")
    assert await world.count("scheduled_callbacks") == 1, "asked for once"


async def test_somebody_done_with_the_campaign_is_kept_and_not_called_again() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    call = await world.called(phone, ago=timedelta(days=3))
    await world.run("UPDATE calls SET goal_reached = 'yes' WHERE id = :c", c=call)
    await world.run(
        "INSERT INTO call_extractions (id, tenant_id, call_id, schema_version, data) "
        "VALUES (:i, :t, :c, 1, '{}')",
        i=uuid7(),
        t=world.tenant,
        c=call,
    )
    taken = await world.fill(phone)
    assert taken["blocked"] == "campaign_done"
    assert await world.count("scheduled_callbacks") == 0
    assert {"kind": "form_to_campaign", "outcome": "done"} in await world.notes(phone)


async def test_somebody_the_owner_left_out_stays_out() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    async with tenant_session(world.tenant) as session:
        await controls.leave_out(
            session, tenant_id=world.tenant, campaign_id=world.campaign, phones=[phone]
        )
    taken = await world.fill(phone)
    assert taken["blocked"] == "campaign_left_out"
    assert (await world.tick())["dialled"] == 0


async def test_a_person_of_the_list_who_fills_it_in_keeps_no_deadline() -> None:
    world = await _world()
    phone = _phone()
    async with tenant_session(world.tenant) as session:
        await campaigns.add_contacts(
            session,
            tenant_id=world.tenant,
            campaign_id=world.campaign,
            contacts=[{"phone": phone, "name": "Ravi"}],
        )
    await world.fill(phone)
    person = await world.person(phone)
    assert person.call_before is None and person.form_asked_at is not None


# --- the days an enquiry may be answered in -------------------------------------------------


async def test_an_entry_that_came_too_late_is_shown_to_the_owner_and_not_called() -> None:
    world = await _world()
    phone = _phone()
    taken = await world.fill(phone, at=datetime.now(UTC) - timedelta(days=8))
    assert taken["blocked"] == forms.TOO_LATE_RULE
    assert await world.person(phone) is None
    async with tenant_session(world.tenant) as session:
        shown = await blocked_leads(session)
    assert [item.rule for item in shown.items] == [forms.TOO_LATE_RULE]
    assert "Call them yourself" in shown.items[0].detail


async def test_a_second_entry_that_came_too_late_books_no_call() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.called(phone, ago=timedelta(days=9))
    await world.run("UPDATE campaign_contacts SET form_asked_at = now() - interval '9 days'")
    await world.fill(phone, at=datetime.now(UTC) - timedelta(days=8))
    assert await world.count("scheduled_callbacks") == 0


async def test_somebody_whose_time_passed_while_it_was_paused_is_left_out_and_shown() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.run("UPDATE campaigns SET status = 'paused' WHERE id = :c", c=world.campaign)
    await world.run(
        "UPDATE campaign_contacts SET call_before = now() - interval '1 minute' "
        "WHERE campaign_id = :c",
        c=world.campaign,
    )
    looks, late = await linked_forms._one_account(world.tenant)
    assert (looks, late) == (0, 1)
    person = await world.person(phone)
    assert (person.included, person.left_out, person.waiting_rule) == (
        False,
        "late",
        forms.TOO_LATE_RULE,
    )
    async with tenant_session(world.tenant) as session:
        assert (await blocked_leads(session)).total == 1
    # Asking again is a new request, and has days of its own.
    await world.fill(phone)
    person = await world.person(phone)
    assert (person.included, person.left_out, person.status) == (True, None, "pending")


async def test_the_claim_never_passes_the_deadline_and_neither_do_the_tries() -> None:
    world = await _world()
    fresh, tried = _phone(), _phone()
    await world.fill(fresh)
    await world.fill(tried)
    await world.run(
        "UPDATE campaign_contacts SET attempts = 1, last_attempt_at = now() - interval '1 day' "
        "WHERE phone_e164 = :p",
        p=f"+91{tried}",
    )
    await world.run("UPDATE campaign_contacts SET call_before = now() - interval '1 second'")
    assert (await world.tick())["dialled"] == 0
    assert (await world.person(fresh)).left_out == "late"
    assert (await world.person(tried)).status == "failed"


async def test_one_setting_shortens_the_days_of_every_enquiry(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "inquiry_call_window_days", 2)
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    person = await world.person(phone)
    assert person.call_before - person.form_asked_at == timedelta(days=2)
    window = await world.one(
        "SELECT expires_at - captured_at FROM consent_ledger WHERE status = 'granted'"
    )
    assert window[0] == timedelta(days=2)


async def test_a_second_call_is_not_made_past_the_days_either() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.called(phone, ago=timedelta(days=3))
    await world.fill(phone)
    await world.run("UPDATE campaign_contacts SET call_before = now() - interval '1 second'")
    await world.run("UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute'")
    assert (await callback_pass.dispatch_due_callbacks(world.tenant, slots=3))["dialled"] == 0
    row = await world.one("SELECT status, last_refusal_reason FROM scheduled_callbacks")
    assert row.status == "missed" and "too long ago" in row.last_refusal_reason


async def test_an_entry_while_their_call_is_booked_keeps_that_call_in_time() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.called(phone, ago=timedelta(days=3))
    await world.fill(phone)
    await world.run(
        "UPDATE campaign_contacts SET call_before = now() - interval '1 second', "
        "form_asked_at = now() - interval '7 days', last_attempt_at = now() - interval '8 days'"
    )
    await world.fill(phone)
    assert await world.count("scheduled_callbacks") == 1
    await world.run("UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute'")
    assert (await callback_pass.dispatch_due_callbacks(world.tenant, slots=3))["dialled"] == 1


async def test_somebody_left_out_as_late_after_a_call_that_never_rang_is_taken_again() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.called(phone, ago=timedelta(days=8), status="pending")
    # Ours to have placed and not placed: the try was given back, and its call's id stayed.
    await world.run(
        "UPDATE campaign_contacts SET attempts = 0, call_before = now() - interval '1 day', "
        "form_asked_at = now() - interval '8 days'"
    )
    async with tenant_session(world.tenant) as session:
        assert await forms.leave_out_late(session, tenant_id=world.tenant) == 1
    assert (await world.fill(phone))["blocked"] is None
    person = await world.person(phone)
    assert (person.status, person.included, person.left_out) == ("pending", True, None)


async def test_in_time_the_agent_goes_on_from_the_last_call() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.called(phone, ago=timedelta(days=3))
    await world.fill(phone)
    await world.run("UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute'")
    assert (await callback_pass.dispatch_due_callbacks(world.tenant, slots=3))["dialled"] == 1
    calls = await world.run(
        "SELECT campaign_id FROM calls WHERE to_e164 = :p ORDER BY created_at DESC", p=f"+91{phone}"
    )
    assert [r[0] for r in calls.all()] == [world.campaign, world.campaign]


# --- a day's most people --------------------------------------------------------------------


async def test_people_past_the_days_most_are_kept_for_the_days_after(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "form_new_people_per_day", 2)
    world = await _world()
    phones = [_phone() for _ in range(5)]
    for phone in phones:
        await world.fill(phone)
    today = forms.ist_today(datetime.now(UTC))
    days = []
    for phone in phones:
        opens = (await world.person(phone)).next_attempt_at
        days.append(0 if opens is None else (forms.ist_today(opens) - today).days)
    assert days == [0, 0, 1, 1, 2]
    assert (await world.tick(slots=5))["dialled"] == 2
    async with tenant_session(world.tenant) as session:
        _refusal, linked = await forms.linked(session, world.campaign)
    assert (linked[0].entries, linked[0].waiting, linked[0].waiting_for_a_day) == (5, 3, 3)


async def test_past_the_most_an_account_form_waits_for_the_owner(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "form_new_people_per_day", 1)
    world = await _world()
    form = await world.new_form(None)
    first, second = _phone(), _phone()
    await world.fill(first, form=form)
    await world.fill(second, form=form)
    assert await world.count("follow_up_runs") == 2
    assert await world.count("lead_call_holds", "status = 'held'") == 1
    assert await world.count("calls") == 0, "a worker places the first one's call"


# --- the campaign waits, pauses and ends ----------------------------------------------------


async def test_it_starts_with_nobody_and_waits_for_people_without_finishing() -> None:
    world = await _world()
    await world.tick()
    assert await world.status() == "running"
    async with tenant_session(world.tenant) as session:
        progress = await campaigns.campaign_progress(session, world.campaign)
        listed = await campaigns.list_campaigns(session)
    assert progress["waiting_for_people"] is True
    assert listed[0]["waiting_for_people"] is True
    told = "job = 'notify_campaign_finished' AND payload ->> 'campaign_id' = :c"
    assert await world.count("outbox_messages", told, c=str(world.campaign)) == 0
    phone = _phone()
    await world.fill(phone)
    async with tenant_session(world.tenant) as session:
        progress = await campaigns.campaign_progress(session, world.campaign)
    assert progress["waiting_for_people"] is False


async def test_without_a_form_an_empty_list_still_may_not_start() -> None:
    world = await _world(launch=False)
    async with tenant_session(world.tenant) as session:
        await forms.unlink(session, source_id=world.form, campaign_id=world.campaign)
        found = await campaigns.launch_blockers(
            session, tenant_id=world.tenant, campaign_id=world.campaign
        )
    assert "no_contacts" in [b.rule for b in found]


async def test_a_form_switched_off_keeps_no_campaign_open() -> None:
    world = await _world()
    await world.run("UPDATE inbound_webhooks SET active = false WHERE id = :f", f=world.form)
    await world.tick()
    assert await world.status() == "completed"
    assert (
        await world.one("SELECT campaign_id FROM inbound_webhooks WHERE id = :f", f=world.form)
    )[0] is None


async def test_while_it_plays_a_message_its_form_is_the_accounts_to_call() -> None:
    world = await _world(people=1)
    spoken = _phone()
    await world.fill(spoken)
    await world.called(spoken, ago=timedelta(days=3))
    await world.run("UPDATE campaigns SET plays_message = true WHERE id = :c", c=world.campaign)
    before = await world.count("campaign_contacts")
    for phone in (spoken, _phone()):
        assert (await world.fill(phone))["blocked"] is None
    assert await world.count("campaign_contacts") == before
    assert await world.count("follow_up_runs") == 2, "a message cannot answer who asks for a call"
    async with tenant_session(world.tenant) as session:
        (source,) = await sources_of(session)
        caller = (await source_callers(session, [source]))[source.id]
        assert caller.caller.chosen_by != "campaign" and caller.follow_up_name is not None
        assert not await forms.keeps_open(session, world.campaign)


async def test_a_repeat_with_a_form_stays_open_until_its_end_date() -> None:
    world = await _world()
    until = (datetime.now(UTC) + timedelta(days=2)).isoformat()
    await world.run(
        "UPDATE campaigns SET schedule = CAST(:s AS jsonb) WHERE id = :c",
        s=json.dumps(
            {
                "kind": "recurring",
                "start_at": until,
                "until": until,
                "rule": {"days": [1], "at": "10:00"},
            }
        ),
        c=world.campaign,
    )
    await world.tick()
    assert await world.status() == "running"
    phone = _phone()
    await world.fill(phone)
    await world.run(
        "UPDATE campaigns SET schedule = NULL, ends_at = now() - interval '1 minute' WHERE id = :c",
        c=world.campaign,
    )
    await world.tick()
    assert await world.status() == "completed"
    assert await world.person(phone) is None
    assert len(await _back(world)) == 1


async def _back(world: World) -> list[dict[str, Any]]:
    rows = await world.run(
        "SELECT payload FROM outbox_messages WHERE job = :j AND payload ->> 'tenant_id' = :t "
        "ORDER BY created_at",
        j=forms.BACK_TO_ACCOUNT_JOB,
        t=str(world.tenant),
    )
    return [dict(r[0]) for r in rows.all()]


@pytest.mark.parametrize("end", ["stop", "archive", "delete"])
async def test_when_it_ends_its_form_and_whoever_it_never_called_go_to_the_account(
    end: str,
) -> None:
    world = await _world(launch=end != "delete")
    waiting, late, spoken = _phone(), _phone(), _phone()
    for phone in (waiting, late, spoken):
        await world.fill(phone)
    await world.run(
        "UPDATE campaign_contacts SET call_before = now() - interval '1 second' "
        "WHERE phone_e164 = :p",
        p=f"+91{late}",
    )
    await world.called(spoken, ago=timedelta(hours=1))
    if end == "delete":
        # A draft that called nobody: its history would keep it from being deleted.
        await world.run("UPDATE calls SET campaign_id = NULL")
    async with tenant_session(world.tenant) as session:
        if end == "stop":
            await controls.stop_campaign(session, campaign_id=world.campaign)
        elif end == "archive":
            await archive.archive_campaign(
                session, campaign_id=world.campaign, by=None, realm="client"
            )
        else:
            await archive.delete_campaign(session, campaign_id=world.campaign)
    assert await world.person(waiting) is None
    [job] = await _back(world)
    assert len(job["people"]) == 1
    told = await world.one("SELECT title, detail FROM notification_deliveries WHERE channel='bell'")
    assert told.title == "“Farm visits” has ended"
    assert told.detail.startswith("Its form and 1 person it had not called go to “Call new")
    assert await linked_forms.call_form_people({}, job) == "started=1 of=1"
    assert await linked_forms.call_form_people({}, job) == "started=0 of=1", "a retry starts nobody"
    assert await world.count("follow_up_runs") == 1
    run = await world.one("SELECT phone_e164 FROM follow_up_runs")
    assert run[0] == f"+91{waiting}"
    after = _phone()
    await world.fill(after)
    assert await world.count("follow_up_runs") == 2


async def test_somebody_who_asked_again_goes_back_too_when_it_ends() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    await world.called(phone, ago=timedelta(days=3))
    await world.fill(phone)
    async with tenant_session(world.tenant) as session:
        await controls.stop_campaign(session, campaign_id=world.campaign)
    callback = await world.one("SELECT status, last_refusal_reason FROM scheduled_callbacks")
    assert tuple(callback) == ("cancelled", forms.GIVEN_BACK_REASON)
    [job] = await _back(world)
    assert await linked_forms.call_form_people({}, job) == "started=1 of=1"


async def _handed(world: World, phone: str) -> dict[str, Any]:
    lead = (await world.one("SELECT id FROM leads WHERE phone_e164 = :p", p=f"+91{phone}"))[0]
    return {
        "tenant_id": str(world.tenant),
        "campaign_id": str(world.campaign),
        "handing": str(uuid7()),
        "people": [[str(lead), None]],
    }


async def test_people_handed_to_calls_that_are_off_are_shown_to_the_owner() -> None:
    world = await _world()
    plain = await world.new_form(None, kind="signed")
    phone = _phone()
    await world.fill(_phone(), form=plain)
    await world.fill(phone)
    await world.run("UPDATE follow_ups SET status = 'off' WHERE starter = 'call_new_leads'")
    assert await linked_forms.call_form_people({}, await _handed(world, phone)) == "started=0 of=1"
    async with tenant_session(world.tenant) as session:
        shown = await blocked_leads(session)
    assert "follow_up_off" in [item.rule for item in shown.items]


async def test_somebody_the_account_is_with_already_or_who_was_erased_is_not_started() -> None:
    world = await _world()
    plain = await world.new_form(None, kind="signed")
    phone = _phone()
    await world.fill(phone, form=plain)
    assert await linked_forms.call_form_people({}, await _handed(world, phone)) == "started=0 of=1"
    assert await world.count("follow_up_runs") == 1
    job = await _handed(world, phone)
    await world.run("UPDATE leads SET deleted_at = now()")
    assert await linked_forms.call_form_people({}, job) == "started=0 of=1"


async def test_a_key_bound_to_other_agents_may_not_send_to_a_campaign() -> None:
    world = await _world()

    def refuse(_agent: UUID) -> None:
        raise ProblemError.not_found("Agent")

    async with tenant_session(world.tenant) as session:
        config = await load_config(session, world.form)
        assert config is not None
        with pytest.raises(ProblemError):
            await ingest_lead(
                session,
                config=config,
                payload={"mobile": _phone(), "may_we": "yes"},
                received_at=time.time(),
                agent_allowed=refuse,
            )
    assert await world.count("leads") == 0


async def test_a_portal_linked_to_a_campaign_is_as_old_as_the_enquiry_it_sends() -> None:
    world = await _world()
    async with tenant_session(world.tenant) as session:
        source, _secret = await create_lead_source(
            session,
            tenant_id=world.tenant,
            source="indiamart",
            mapping={},
            supplied_secret=None,
        )
        await forms.link(session, source_id=source, campaign_id=world.campaign)
    phone = _phone()
    asked = (datetime.now(IST) - timedelta(days=2)).replace(microsecond=0)
    async with tenant_session(world.tenant) as session:
        config = await load_config(session, source)
        assert config is not None
        await ingest_lead(
            session,
            config=config,
            payload={
                "SENDER_MOBILE": phone,
                "QUERY_TYPE": "W",
                "QUERY_TIME": asked.strftime("%Y-%m-%d %H:%M:%S"),
                "UNIQUE_QUERY_ID": uuid.uuid4().hex,
            },
            received_at=time.time(),
        )
    person = await world.person(phone)
    assert person.form_asked_at == asked and person.call_before == asked + timedelta(days=7)


async def test_everybody_called_once_is_told_while_it_goes_on_waiting() -> None:
    world = await _world(people=1)
    await world.tick()
    await world.run("UPDATE campaign_contacts SET status = 'connected'")
    await world.tick()
    assert await world.status() == "running"
    told = "job = 'notify_campaign_first_round' AND payload ->> 'campaign_id' = :c"
    assert await world.count("outbox_messages", told, c=str(world.campaign)) == 1


async def test_it_says_goodbye_once() -> None:
    world = await _world()
    async with tenant_session(world.tenant) as session:
        await controls.stop_campaign(session, campaign_id=world.campaign)
    async with tenant_session(world.tenant) as session:
        await archive.archive_campaign(session, campaign_id=world.campaign, by=None, realm="client")
    assert await world.count("notification_deliveries", "channel = 'bell'") == 1


async def test_a_paused_campaign_keeps_its_form_and_says_how_many_wait() -> None:
    world = await _world()
    async with tenant_session(world.tenant) as session:
        await campaigns.set_campaign_status(
            session, campaign_id=world.campaign, to_status="paused", from_statuses=("running",)
        )
    await world.fill(_phone())
    await world.fill(_phone())
    assert (await world.tick())["dialled"] == 0
    async with tenant_session(world.tenant) as session:
        _refusal, linked = await forms.linked(session, world.campaign)
    assert linked[0].waiting == 2


async def test_an_unlinked_repeat_goes_back_to_its_next_run() -> None:
    world = await _world()
    await world.run(
        'UPDATE campaigns SET schedule = \'{"kind": "recurring"}\' WHERE id = :c', c=world.campaign
    )
    async with tenant_session(world.tenant) as session:
        await forms.unlink(session, source_id=world.form, campaign_id=world.campaign)
        assert not await forms.keeps_open(session, world.campaign)
        assert await complete_or_rearm(session, campaign_id=world.campaign) == "scheduled"


# --- races ----------------------------------------------------------------------------------


async def test_two_entries_at_once_make_one_person() -> None:
    world = await _world()
    phone = _phone()
    await asyncio.gather(*(world.fill(phone, village=v) for v in ("A", "B", "C", "D")))
    assert await world.count("campaign_contacts") == 1
    row = await world.one(
        "SELECT entries, calls_that_day FROM inbound_webhooks WHERE id = :f", f=world.form
    )
    assert tuple(row) == (4, 1)


async def test_entries_that_meet_a_stop_are_each_called_by_exactly_one() -> None:
    world = await _world()
    phones = [_phone() for _ in range(8)]

    async def stop() -> None:
        await asyncio.sleep(0.02)
        async with tenant_session(world.tenant) as session:
            await controls.stop_campaign(session, campaign_id=world.campaign)

    await asyncio.gather(stop(), *(world.fill(phone) for phone in phones))
    for job in await _back(world):
        await linked_forms.call_form_people({}, job)
    assert await world.count("campaign_contacts") == 0
    runs = await world.run("SELECT phone_e164 FROM follow_up_runs")
    assert sorted(str(r[0]) for r in runs.all()) == sorted(f"+91{p}" for p in phones)


async def test_an_entry_read_before_a_move_goes_to_whoever_has_the_form_now() -> None:
    world = await _world()
    other = await _campaign(world)
    phone = _phone()
    async with tenant_session(world.tenant) as session:
        config = await load_config(session, world.form)
        await forms.link(session, source_id=world.form, campaign_id=other)
    assert config is not None and config.campaign_id == world.campaign
    async with tenant_session(world.tenant) as session:
        await ingest_lead(
            session,
            config=config,
            payload={"mobile": phone, "full": "Ravi", "may_we": "yes"},
            received_at=time.time(),
        )
    assert await world.person(phone) is None
    assert await world.count("campaign_contacts", "campaign_id = :c", c=other) == 1


# --- which campaign may have one, and whose -------------------------------------------------


@pytest.mark.parametrize(
    ("sets", "says"),
    [
        ("plays_message = true", "plays a message"),
        ("classification = 'promotional'", "promotional"),
        ("status = 'cancelled'", "has ended"),
        ("status = 'completed'", "has ended"),
        ("archived_at = now(), archived_by_realm = 'client'", "archived"),
    ],
)
async def test_a_campaign_that_cannot_take_people_as_they_come_takes_no_form(
    sets: str, says: str
) -> None:
    world = await _world(launch=False)
    other = await _campaign(world)
    await world.run(f"UPDATE campaigns SET {sets} WHERE id = :c", c=other)
    async with _client() as http:
        page = await http.get(f"/v1/campaigns/{other}/forms", headers=world.headers)
        refused = await http.put(f"/v1/campaigns/{other}/forms/{world.form}", headers=world.headers)
    assert says in page.json()["refusal"]
    assert refused.status_code == 422 and says in refused.json()["detail"], refused.text


async def test_another_tenants_campaign_and_form_are_not_found() -> None:
    world, stranger = await _world(launch=False), await _world(launch=False)
    async with _client() as http:
        for method, path in (
            ("GET", f"/v1/campaigns/{stranger.campaign}/forms"),
            ("PUT", f"/v1/campaigns/{stranger.campaign}/forms/{world.form}"),
            ("PUT", f"/v1/campaigns/{world.campaign}/forms/{stranger.form}"),
            ("DELETE", f"/v1/campaigns/{world.campaign}/forms/{stranger.form}"),
        ):
            answer = await http.request(method, path, headers=world.headers)
            assert answer.status_code == 404, (method, path, answer.text)
        made = await http.post(
            "/v1/lead-sources",
            headers=world.headers,
            json={"source": "website_form", "campaign_id": str(stranger.campaign)},
        )
    assert made.status_code == 404
    assert await world.count("inbound_webhooks") == 1, "nothing half made"


async def test_the_key_itself_refuses_another_tenants_campaign() -> None:
    world, stranger = await _world(launch=False), await _world(launch=False)
    with pytest.raises(IntegrityError):
        await world.run(
            "UPDATE inbound_webhooks SET campaign_id = :c WHERE id = :f",
            c=stranger.campaign,
            f=world.form,
        )


async def test_the_routes_link_move_and_give_back() -> None:
    world = await _world(launch=False)
    other = await _campaign(world)
    async with _client() as http:
        moved = await http.put(f"/v1/campaigns/{other}/forms/{world.form}", headers=world.headers)
        assert moved.status_code == 204, moved.text
        here = (await http.get(f"/v1/campaigns/{other}/forms", headers=world.headers)).json()
        listed = (await http.get("/v1/lead-sources", headers=world.headers)).json()["items"][0]
        gone = await http.delete(f"/v1/campaigns/{other}/forms/{world.form}", headers=world.headers)
        again = await http.delete(
            f"/v1/campaigns/{other}/forms/{world.form}", headers=world.headers
        )
    assert [f["id"] for f in here["forms"]] == [str(world.form)]
    assert here["forms"][0]["kind"] == "website" and here["refusal"] is None
    assert "secret" not in json.dumps(here) and "token" not in json.dumps(here)
    assert (listed["campaign_id"], listed["campaign_name"]) == (str(other), "Farm visits")
    assert (gone.status_code, again.status_code) == (204, 404)
    audited = await world.run(
        "SELECT action FROM audit_log WHERE action LIKE 'campaign.form_%' AND tenant_id = :t",
        t=world.tenant,
    )
    assert sorted(r[0] for r in audited.all()) == ["campaign.form_linked", "campaign.form_unlinked"]


async def test_a_campaign_has_a_bound_on_its_forms(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(forms, "MAX_LINKED", 1)
    world = await _world(launch=False)
    with pytest.raises(ProblemError) as refused:
        await world.new_form(world.campaign)
    assert refused.value.code == "campaign_forms_full"


async def test_reading_the_forms_costs_the_same_for_one_and_for_many() -> None:
    world = await _world(launch=False)
    for _ in range(4):
        await world.new_form(world.campaign)
    asked: list[str] = []
    async with tenant_session(world.tenant) as session:
        execute = session.execute

        async def counting(statement: Any, *args: Any, **kwargs: Any) -> Any:
            asked.append(str(statement))
            return await execute(statement, *args, **kwargs)

        session.execute = counting  # type: ignore[method-assign]
        _refusal, linked = await forms.linked(session, world.campaign)
    assert len(linked) == 5 and len(asked) == 2


async def test_deleting_a_form_keeps_everybody_it_brought_on_the_campaign() -> None:
    world = await _world()
    phone = _phone()
    await world.fill(phone)
    async with tenant_session(world.tenant) as session:
        gone = await delete_source(session, webhook_id=world.form)
    assert (gone.campaign_id, gone.entries) == (world.campaign, 1)
    person = await world.person(phone)
    assert (person.status, person.included, person.form_id) == ("pending", True, None)
    assert person.form_asked_at is not None
    assert await world.count("leads", "phone_e164 = :p", p=f"+91{phone}") == 1
    await world.tick()
    assert await world.dialled() == [f"+91{phone}"]


async def test_deleting_a_google_form_stops_its_sheet_being_read() -> None:
    world = await _world()
    form = await world.new_form(world.campaign, kind="sheet")
    await world.run(
        "INSERT INTO form_sheets (id, tenant_id, webhook_id, spreadsheet_id, worksheet, "
        "time_column) VALUES (:id, :t, :w, 'sheet', 'Form responses 1', 'Timestamp')",
        id=uuid7(),
        t=world.tenant,
        w=form,
    )
    async with tenant_session(world.tenant) as session:
        await delete_source(session, webhook_id=form)
    assert await world.count("form_sheets") == 0
