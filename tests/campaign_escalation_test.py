"""Escalation after retry exhaustion (ROADMAP §3 bullet 1, FLOWS §4.5/§5).

A campaign contact that burns its dial ladder today simply stops: the contact row goes
`failed`, nobody is told, and a lead the client PAID to generate goes cold in silence.
This file pins the behaviour that closes that gap, as properties rather than as a
description of the code:

1. **Exhaustion escalates, and exactly once per contact.** A ladder that escalates on
   every exhausted attempt messages one person repeatedly about one enquiry — and the
   reaper (`_reap_stuck_dialing`) really does put an already-failed contact back on the
   ladder, so "once" cannot rest on the status transition alone.
2. **A contact still on the ladder does not escalate.** Attempt 1 of 3 is not a gap.
3. **It goes from the CLIENT'S OWN WhatsApp, or not at all** (D-1152). Not connected, not
   approved, or unpaid: nothing is sent, and the lead's timeline says why.
4. **Consent and DNC bite here too.** The follow-up is a business-initiated message to a
   consumer who did not answer a phone call, so it goes through the same
   `check_dispatch` gate every dial does (DNC read live, calling hours, the big red
   switch) AND through a `messaging` opt-in of that consumer's own — recorded, sourced,
   evidenced and time-limited (`compliance/consent.py`). No bypass, no test-only
   branch, and nothing patched: every test that sends writes the opt-in the way the
   client-facing surface writes it, and every test that is refused is refused by the
   production read.
5. **Only `arq.Retry` produces a retry.** Measured on a REAL arq worker, because a test
   that injects `job_try` into `ctx` can only prove an `if` compares two numbers.
6. **Hard rule 6.** Neither the contact's number nor the lead's ever reaches a log line.

CONCURRENCY: every test builds its own run-unique tenant and asserts only on rows it
created, so this file runs beside the other suites on the shared Postgres.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.campaigns import service as campaigns
from apps.api.compliance.consent import (
    MESSAGING_CONSENT_VALIDITY_DAYS,
    record_messaging_consent,
)
from apps.api.compliance.service import add_to_dnc
from apps.api.core.logging import JsonFormatter
from apps.api.core.queue import WORKER_MAX_TRIES, redis_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.whatsapp import caller_messages as cm
from apps.workers import caller_messages, campaign_dispatch, whatsapp
from apps.workers.caller_messages import ESCALATION_JOB_NAME, escalate_campaign_contact
from apps.workers.whatsapp import SendResult, SendStatus
from arq import Retry
from sqlalchemy import text
from tests.caller_message_support import Wire, connect_whatsapp, number_id, switch
from tests.conftest import (
    accept_agreements,
    create_campaign_as_recorded,
    create_org_with_receptionist,
    fund_wallet,
)
from tests.national_dnd_test import record_test_scrub
from tests.platform_support import requires_posix_signals
from whyb_shared.calling_window import IST, within_window

# The contact we dial and then fail to reach. A documented test-range number: it exists
# so the hard-rule-6 assertions have something to search the log output FOR.
CONTACT_TEST_E164 = "+919000000042"

_TENANTS: list[UUID] = []


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    """11:00 IST — inside the platform window, so a refusal here is never the clock."""
    fixed = datetime(2026, 8, 11, 5, 30, tzinfo=UTC) + timedelta(hours=5, minutes=30)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: fixed)


@pytest.fixture(scope="module", autouse=True)
async def _settle_what_this_module_started() -> AsyncIterator[None]:
    """Leave the shared platform as quiet as we found it: our outbox rows would
    otherwise ride every later dispatcher tick, and a job name no worker registers
    would walk them to the DLQ on somebody else's watch."""
    yield
    async with untenanted_session() as session:
        for tenant_id in _TENANTS:
            await session.execute(
                text(
                    "DELETE FROM outbox_messages WHERE job = :job AND payload->>'tenant_id' = :tid"
                ),
                {"job": ESCALATION_JOB_NAME, "tid": str(tenant_id)},
            )


# --------------------------------------------------------------------------------
# Seeding — the real path, one row at a time
# --------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Fixture:
    tenant_id: UUID
    agent_id: UUID
    campaign_id: UUID
    contact_id: UUID
    lead_id: UUID
    call_id: UUID

    @property
    def payload(self) -> dict[str, Any]:
        return {
            "tenant_id": str(self.tenant_id),
            "campaign_id": str(self.campaign_id),
            "contact_id": str(self.contact_id),
        }


async def _tenant(prefix: str) -> tuple[UUID, UUID]:
    created = await create_org_with_receptionist(
        name="Escalation Motors",
        slug=f"esc-{prefix}-{uuid.uuid4().hex[:8]}",
        vertical_template="real_estate",
        billing_email="owner@example.test",
        language="te-IN",
        created_by=None,
    )
    # The four agreements, accepted (migration a9d4e70c31b8) — supplied, never assumed
    # away, in the shape `arm_agent_for_outbound` established. Every dial, launch and
    # publish gate now refuses an organisation that has not accepted them, so a fixture
    # without this reports `agreements_not_accepted` in place of the answer under test.
    await accept_agreements(uuid.UUID(str(created["id"])))
    # And credit, for the same reason and in the same shape (D-521): `prepaid` is the
    # default motion now, so an unfunded tenant is refused `no_credits` on every
    # outbound dial and this file would report that in place of what it is about.
    await fund_wallet(uuid.UUID(str(created["id"])))
    tenant_id, agent_id = UUID(str(created["id"])), UUID(str(created["agent_id"]))
    async with tenant_session(tenant_id) as session:
        # Live + outbound: `check_dispatch` refuses a draft or inbound-only agent, and
        # this suite is about the message gate, not the agent gate.
        await session.execute(
            text("UPDATE agents SET status = 'live', direction = 'outbound' WHERE id = :a"),
            {"a": agent_id},
        )
    await switch(tenant_id, "missed_call")
    _TENANTS.append(tenant_id)
    return tenant_id, agent_id


async def _campaign(
    tenant_id: UUID,
    agent_id: UUID,
    *,
    phone: str = CONTACT_TEST_E164,
    status: str = "running",
    classification: str = "promotional",
) -> UUID:
    number_id, template_id = uuid7(), uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO phone_numbers (id, tenant_id, agent_id, e164, series, dlt_status, "
                "created_at, updated_at) "
                "VALUES (:id, :tid, :aid, :e, '140', 'registered', now(), now())"
            ),
            {
                "id": number_id,
                "tid": tenant_id,
                # BOUND TO THE CAMPAIGN'S AGENT (D-424): the launch gate refuses a campaign
                # whose approved number is not the number its agent dials from.
                "aid": agent_id,
                "e": f"+9180{uuid.uuid4().int % 10**8:08d}",
            },
        )
        await session.execute(
            text(
                "INSERT INTO dlt_templates (id, tenant_id, kind, classification, body, status, "
                "created_at, updated_at) VALUES (:id, :tid, 'voice', 'promotional', :body, "
                "'approved', now(), now())"
            ),
            {"id": template_id, "tid": tenant_id, "body": "Hello from {#var#}, an AI assistant."},
        )
        campaign_id = await create_campaign_as_recorded(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            name="Escalation offers",
            classification=classification,
            number_id=number_id,
            dlt_template_id=template_id,
            concurrency=2,
            consent_source="existing_customer",
            consent_collected_at=datetime.now(UTC) - timedelta(days=7),
        )
        await campaigns.add_contacts(
            session,
            tenant_id=tenant_id,
            campaign_id=campaign_id,
            contacts=[{"phone": phone, "name": "Ravi"}],
        )
        # The national DND scrub SEC-COMP §3 asks for (migration a1c8e40f27b9).
        # A promotional campaign is launch-ready only once an access provider has
        # preference-scrubbed its list, so this fixture supplies the fact through the
        # production writer — `tests/national_dnd_test.py` proves the refusal is real.
        await record_test_scrub(session, campaign_id)
        await session.execute(
            text("UPDATE campaigns SET status = :s WHERE id = :c"),
            {"s": status, "c": campaign_id},
        )
    return UUID(str(campaign_id))


async def _dialled_contact(prefix: str, *, attempts: int = 3) -> Fixture:
    """A contact that has been dialled `attempts` times and whose last call went
    unanswered — the state the post-call pipeline hands to `resolve_campaign_contact`.

    The lead exists because the pipeline upserts one for every terminal call before it
    resolves the contact (pipeline steps 4 and 7), which is what gives the escalation a
    timeline to be recorded on.
    """
    tenant_id, agent_id = await _tenant(prefix)
    campaign_id = await _campaign(tenant_id, agent_id)
    return await dialled(tenant_id, agent_id, campaign_id, attempts=attempts)


async def dialled(
    tenant_id: UUID,
    agent_id: UUID,
    campaign_id: UUID,
    *,
    attempts: int = 3,
    phone: str = CONTACT_TEST_E164,
) -> Fixture:
    call_id, lead_id = uuid7(), uuid7()
    async with tenant_session(tenant_id) as session:
        contact_id = (
            await session.execute(
                text("SELECT id FROM campaign_contacts WHERE campaign_id = :c"),
                {"c": campaign_id},
            )
        ).scalar()
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, started_at, ended_at, duration_s, created_at, "
                "updated_at) VALUES (:id, :tid, :aid, :ecid, 'outbound', 'no_answer', "
                "'+911140000000', :to, now(), now(), 0, now(), now())"
            ),
            {
                "id": call_id,
                "tid": tenant_id,
                "aid": agent_id,
                "ecid": f"exec_{call_id.hex[:12]}",
                "to": phone,
            },
        )
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "data, schema_version, first_call_id, last_call_id, call_count, "
                "is_repeat_caller, created_at, updated_at) VALUES (:id, :tid, :aid, :phone, "
                "'Ravi', 'campaign', 'new', '{}'::jsonb, 1, :cid, :cid, 1, false, now(), now())"
            ),
            {
                "id": lead_id,
                "tid": tenant_id,
                "aid": agent_id,
                "phone": phone,
                "cid": call_id,
            },
        )
        # `calls.lead_id` is set AFTER the lead exists — the two tables reference each
        # other, and this is the order the pipeline writes them in.
        await session.execute(
            text("UPDATE calls SET lead_id = :lid WHERE id = :cid"),
            {"lid": lead_id, "cid": call_id},
        )
        await session.execute(
            text(
                "UPDATE campaign_contacts SET status = 'dialing', attempts = :n, "
                "last_call_id = :cid, last_attempt_at = now(), updated_at = now() WHERE id = :id"
            ),
            {"n": attempts, "cid": call_id, "id": contact_id},
        )
    return Fixture(
        tenant_id=tenant_id,
        agent_id=agent_id,
        campaign_id=campaign_id,
        contact_id=UUID(str(contact_id)),
        lead_id=lead_id,
        call_id=call_id,
    )


async def _exhausted_contact(prefix: str) -> Fixture:
    """...and then the ladder is spent, through the real closing step. This is the state
    the escalation job is handed."""
    fixture = await _dialled_contact(prefix)
    assert await _resolve(fixture) == "failed"
    return fixture


async def _resolve(fixture: Fixture) -> str | None:
    """The real closing step: an unanswered call decides its contact's fate."""
    async with tenant_session(fixture.tenant_id) as session:
        return await campaign_dispatch.resolve_campaign_contact(
            session,
            tenant_id=fixture.tenant_id,
            call_id=fixture.call_id,
            call_status="no_answer",
        )


async def _redial(fixture: Fixture) -> None:
    """What `_reap_stuck_dialing` does to a stranded contact: back on the ladder, past
    its budget, with the attempt counter still climbing."""
    async with tenant_session(fixture.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaign_contacts SET status = 'dialing', attempts = attempts + 1, "
                "updated_at = now() WHERE id = :id"
            ),
            {"id": fixture.contact_id},
        )


async def _escalations_queued(fixture: Fixture) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = :job "
                    "AND payload->>'contact_id' = :cid"
                ),
                {"job": ESCALATION_JOB_NAME, "cid": str(fixture.contact_id)},
            )
        ).all()
    return [dict(row[0]) for row in rows]


async def _escalation_events(fixture: Fixture) -> list[dict[str, Any]]:
    async with tenant_session(fixture.tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT payload FROM lead_events WHERE lead_id = :lid "
                    "AND type = 'notification' AND payload->>'kind' = 'campaign_escalation'"
                ),
                {"lid": fixture.lead_id},
            )
        ).all()
    return [dict(row[0]) for row in rows]


async def _contact_status(fixture: Fixture) -> str:
    async with tenant_session(fixture.tenant_id) as session:
        return str(
            (
                await session.execute(
                    text("SELECT status FROM campaign_contacts WHERE id = :id"),
                    {"id": fixture.contact_id},
                )
            ).scalar()
        )


def _capture_alerts(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str, Any]]:
    fired: list[tuple[str, str, Any]] = []

    def _record(stage: str, code: str, **kwargs: Any) -> None:
        fired.append((stage, code, kwargs.get("detail")))

    monkeypatch.setattr(caller_messages, "alert", _record)
    return fired


async def _connected(fixture: Fixture) -> None:
    async with tenant_session(fixture.tenant_id) as session:
        held = (await session.execute(text("SELECT count(*) FROM whatsapp_accounts"))).scalar()
    if not held:
        await connect_whatsapp(fixture.tenant_id)


async def _enable(monkeypatch: pytest.MonkeyPatch, fixture: Fixture, *answers: Any) -> Wire:
    """The client's WhatsApp connected with the message approved, and a REAL recorded
    messaging opt-in, written through `compliance.consent.record_messaging_consent` and read
    back by the worker's own gate. Only the wire is a stand-in."""
    sink = _wire(monkeypatch, *answers)
    await _connected(fixture)
    await _opt_in(fixture)
    return sink


def _wire(monkeypatch: pytest.MonkeyPatch, *answers: Any) -> Wire:
    sink = Wire()
    if answers:
        sink.answers = list(answers)
    monkeypatch.setattr(cm, "send_prepared", sink)
    return sink


async def _opt_in(fixture: Fixture, *, phone: str = CONTACT_TEST_E164) -> None:
    """The consumer says yes, on the call they DID take, exactly as the capture surface
    records it: a named source, a call id and a transcript span."""
    async with tenant_session(fixture.tenant_id) as session:
        await record_messaging_consent(
            session,
            tenant_id=fixture.tenant_id,
            raw_phone=phone,
            status="granted",
            source="inbound_call_verbal",
            call_id=fixture.call_id,
            evidence={"transcript_span": "turn 4", "asked": "shall I WhatsApp you the details?"},
        )


# --------------------------------------------------------------------------------
# 1. Exhaustion escalates — once, and only once
# --------------------------------------------------------------------------------


async def test_an_exhausted_contact_queues_an_escalation(monkeypatch: pytest.MonkeyPatch) -> None:
    """The gap ROADMAP §3 records: today this contact just stops."""
    fixture = await _dialled_contact("queue")

    assert await _resolve(fixture) == "failed"
    assert await _contact_status(fixture) == "failed"

    queued = await _escalations_queued(fixture)
    assert len(queued) == 1, "an exhausted ladder must hand the lead to the follow-up channel"
    assert queued[0]["campaign_id"] == str(fixture.campaign_id)
    assert queued[0]["tenant_id"] == str(fixture.tenant_id)
    assert "phone" not in " ".join(queued[0]).lower()
    assert CONTACT_TEST_E164 not in str(queued[0]), "ids travel through the queue, not numbers"


async def test_a_contact_still_on_the_ladder_does_not_escalate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Attempt 1 of 3 is a retry, not a dead end. Escalating here would message someone
    while we are still trying to phone them."""
    fixture = await _dialled_contact("early", attempts=1)

    assert await _resolve(fixture) == "pending"
    assert await _escalations_queued(fixture) == []


async def test_escalation_fires_once_even_when_the_reaper_re_ladders_the_contact(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """`_reap_stuck_dialing` returns a stranded contact to `pending` with its attempt
    count intact and no ceiling on it, so a contact can reach "exhausted" more than
    once. One enquiry, one follow-up: the outbox row already written is what says so."""
    fixture = await _dialled_contact("twice")

    assert await _resolve(fixture) == "failed"
    await _redial(fixture)
    assert await _resolve(fixture) == "failed"

    assert len(await _escalations_queued(fixture)) == 1, (
        "a second exhaustion of the same contact must not message them again"
    )


async def test_the_escalation_is_queued_in_the_callers_transaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Transactional outbox: a contact that never finished failing has nobody to
    follow up. Both writes share a fate or neither happens."""
    fixture = await _dialled_contact("atomic")

    class _RollbackError(Exception):
        pass

    with pytest.raises(_RollbackError):
        async with tenant_session(fixture.tenant_id) as session:
            await campaign_dispatch.resolve_campaign_contact(
                session,
                tenant_id=fixture.tenant_id,
                call_id=fixture.call_id,
                call_status="no_answer",
            )
            raise _RollbackError

    assert await _contact_status(fixture) == "dialing", "the rollback took the status back"
    assert await _escalations_queued(fixture) == [], "...and the escalation with it"


# --------------------------------------------------------------------------------
# 2. A refusal is visible, never silent
# --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("templates", "reason"),
    [
        (None, "whatsapp_not_connected"),
        ({"en": "pending", "hi": "pending"}, "whatsapp_template_waiting"),
        ({"en": "rejected", "hi": "rejected"}, "whatsapp_template_refused"),
    ],
)
async def test_what_the_client_cannot_send_yet_is_recorded_and_pages_nobody(
    monkeypatch: pytest.MonkeyPatch, templates: dict[str, str] | None, reason: str
) -> None:
    """The client's own screen shows it with the button that fixes it, so an operator paged
    once per contact would only learn to ignore it."""
    fixture = await _exhausted_contact("cannot")
    sink = _wire(monkeypatch)
    await _opt_in(fixture)
    if templates is not None:
        await connect_whatsapp(fixture.tenant_id, templates=templates)
    fired = _capture_alerts(monkeypatch)

    result = await escalate_campaign_contact({"job_try": 1}, fixture.payload)

    assert result == f"rejected {reason}"
    events = await _escalation_events(fixture)
    assert len(events) == 1
    assert events[0]["delivered"] is False and events[0]["reason"] == reason
    assert events[0]["contact_id"] == str(fixture.contact_id)
    assert sink.sent == [] and fired == []


async def test_a_message_meta_will_not_charge_for_is_recorded_and_not_tried_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fixture = await _exhausted_contact("unpaid")
    sink = await _enable(monkeypatch, fixture, Wire.refused(400, 131042))
    fired = _capture_alerts(monkeypatch)

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == (
        "rejected whatsapp_payment_problem"
    )

    async with tenant_session(fixture.tenant_id) as session:
        ready = await cm.readiness(session, "missed_call")
    assert ready.state == "payment", "the owner's screen says what stopped it"
    assert len(sink.sent) == 1 and fired == []


async def test_nobody_is_messaged_outside_the_calling_hours(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fixture = await _exhausted_contact("night")
    sink = await _enable(monkeypatch, fixture)
    night = datetime(2026, 8, 11, 22, 30, tzinfo=UTC)
    morning = datetime(2026, 8, 11, 11, 0, tzinfo=UTC)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: night)
    queued: list[tuple[Any, datetime]] = []

    async def _enqueue(job: str, payload: Any, *, _defer_until: datetime, **_: Any) -> str:
        queued.append((payload, _defer_until))
        return job

    monkeypatch.setattr(caller_messages, "enqueue", _enqueue)

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == (
        "later blocked_calling_hours"
    )
    assert sink.sent == []
    (events,) = [await _escalation_events(fixture)]
    assert (events[0]["status"], events[0]["delivered"]) == ("scheduled", False)
    assert queued[0][0] == fixture.payload
    assert datetime.fromisoformat(events[0]["due"]) == queued[0][1]
    # The gate asks India's clock; whatever the hour here, the wait ends when its hours open.
    opens = queued[0][1].astimezone(IST)
    assert within_window(opens)

    # A job lost with the queue is found by the hourly sweep.
    assert await caller_messages._sweep_client(fixture.tenant_id) == (0, 0)
    async with tenant_session(fixture.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE lead_events SET payload = jsonb_set(payload, '{due}', "
                "to_jsonb(CAST(now() - interval '1 hour' AS text)))"
            )
        )
    assert await caller_messages._sweep_client(fixture.tenant_id) == (0, 1)
    assert queued[1][0] == fixture.payload

    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: morning)
    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "sent"
    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "duplicate"
    assert len(sink.sent) == 1


async def test_a_missed_call_a_day_old_is_not_news(monkeypatch: pytest.MonkeyPatch) -> None:
    fixture = await _exhausted_contact("old")
    sink = await _enable(monkeypatch, fixture)
    async with tenant_session(fixture.tenant_id) as session:
        await session.execute(
            text("UPDATE campaign_contacts SET last_attempt_at = now() - interval '25 hours'")
        )
    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "rejected too_late"
    assert sink.sent == []


async def test_a_claim_left_half_sent_is_closed_by_the_sweep(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: the answer's transaction failing leaves "being sent" for ever."""
    fixture = await _exhausted_contact("halfsent")
    sink = await _enable(monkeypatch, fixture)
    real = caller_messages._Row.write

    async def _fails_on_the_answer(self: Any, session: Any, *, status: str, **more: Any) -> None:
        if status == "delivered":
            raise RuntimeError("database went away")
        await real(self, session, status=status, **more)

    monkeypatch.setattr(caller_messages._Row, "write", _fails_on_the_answer)
    with pytest.raises(RuntimeError):
        await escalate_campaign_contact({"job_try": 1}, fixture.payload)
    monkeypatch.setattr(caller_messages._Row, "write", real)
    assert (await _escalation_events(fixture))[0]["status"] == "sending"
    async with tenant_session(fixture.tenant_id) as session:
        await session.execute(
            text("UPDATE lead_events SET updated_at = now() - interval '5 minutes'")
        )
    assert await caller_messages._sweep_client(fixture.tenant_id) == (1, 0)
    assert (await _escalation_events(fixture))[0]["status"] == "unanswered"
    assert await escalate_campaign_contact({"job_try": 2}, fixture.payload) == "duplicate"
    assert len(sink.sent) == 1


async def test_switched_off_nothing_is_queued_or_sent(monkeypatch: pytest.MonkeyPatch) -> None:
    fixture = await _dialled_contact("off")
    sink = await _enable(monkeypatch, fixture)
    await switch(fixture.tenant_id, "missed_call", on=False)

    assert await _resolve(fixture) == "failed"

    assert await _escalations_queued(fixture) == []
    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "switched_off"
    assert sink.sent == [] and await _escalation_events(fixture) == []


# --------------------------------------------------------------------------------
# 3. Consent and DNC bite on the message too
# --------------------------------------------------------------------------------


async def test_a_number_on_the_dnc_list_is_never_messaged(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Hard rule 5 does not stop at dialling. A person who asked not to be contacted
    and then did not answer the phone is the LAST person a follow-up may reach, and the
    list is read live at send time — not trusted from the launch scrub."""
    fixture = await _exhausted_contact("dnc")
    sink = await _enable(monkeypatch, fixture)
    fired = _capture_alerts(monkeypatch)
    async with tenant_session(fixture.tenant_id) as session:
        await add_to_dnc(
            session, tenant_id=fixture.tenant_id, phone_e164=CONTACT_TEST_E164, source="test"
        )

    result = await escalate_campaign_contact({"job_try": 1}, fixture.payload)

    assert result == "rejected blocked_dnc"
    assert len(sink.sent) == 0, "the number is never handed to a processor to find out"
    events = await _escalation_events(fixture)
    assert events[0]["delivered"] is False and events[0]["reason"] == "blocked_dnc"
    assert fired == [], "honouring an opt-out is the system working, not an incident"


async def test_a_recipient_with_no_recorded_opt_in_is_refused_not_retried(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A business-initiated WhatsApp message needs the RECIPIENT's opt-in to the WABA.
    Consent to be CALLED (the campaign's list provenance) is not that, and the caller
    consent ledger records what a caller agreed to during a call this person never
    took. Nothing we hold today can evidence it — so the honest answer is a refusal,
    recorded, and never a retry: the same row is just as un-opted-in in two minutes."""
    fixture = await _exhausted_contact("noptin")
    sink = _wire(monkeypatch)
    await _connected(fixture)
    fired = _capture_alerts(monkeypatch)

    result = await escalate_campaign_contact({"job_try": 1}, fixture.payload)

    assert result == "rejected recipient_not_opted_in"
    assert len(sink.sent) == 0
    events = await _escalation_events(fixture)
    assert events[0]["delivered"] is False
    assert fired == [], "an un-opted-in consumer is the default state, not an alert per contact"


async def test_a_recorded_opt_in_is_what_turns_the_escalation_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The point of the slice. Same contact, same job, same transport — the ONLY thing
    that differs from the test above is one `consent_ledger` row, and it is the
    difference between a follow-up that is refused and one that is sent.

    Written as a before/after in one test on purpose: two separate tests could both pass
    with a gate that is stuck open or stuck shut.
    """
    fixture = await _exhausted_contact("optin")
    sink = _wire(monkeypatch)
    await _connected(fixture)
    _capture_alerts(monkeypatch)

    before = await escalate_campaign_contact({"job_try": 1}, fixture.payload)
    assert before == "rejected recipient_not_opted_in"
    assert len(sink.sent) == 0

    await _opt_in(fixture)

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "sent"
    assert len(sink.sent) == 1, "a recorded opt-in must actually reach the transport"
    request: Any = sink.sent[0]
    assert f"+{request.json_body['to']}" == CONTACT_TEST_E164
    assert request.url.endswith(f"/{number_id(fixture.tenant_id)}/messages"), "the client's number"
    events = await _escalation_events(fixture)
    assert len(events) == 1, "one record per contact, updated as the outcome changes"
    assert events[0]["delivered"] is True


async def test_a_withdrawal_supersedes_the_opt_in_without_editing_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Hard rule 4: the ledger is INSERT-only, so "I have changed my mind" is a new row
    and the read takes the latest. The grant must still be there afterwards — it is the
    proof that we were once allowed, which is exactly what a complaint asks for."""
    fixture = await _exhausted_contact("withdrawn")
    sink = await _enable(monkeypatch, fixture)
    _capture_alerts(monkeypatch)
    async with tenant_session(fixture.tenant_id) as session:
        await record_messaging_consent(
            session,
            tenant_id=fixture.tenant_id,
            raw_phone=CONTACT_TEST_E164,
            status="withdrawn",
            # No evidence, no call: a refusal is never obstructed.
            source="staff_recorded_request",
        )

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == (
        "rejected recipient_not_opted_in"
    )
    assert len(sink.sent) == 0

    async with tenant_session(fixture.tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT status FROM consent_ledger WHERE tenant_id = :t AND purpose = "
                    "'messaging' ORDER BY captured_at"
                ),
                {"t": fixture.tenant_id},
            )
        ).all()
    assert [str(row[0]) for row in rows] == ["granted", "withdrawn"], (
        "the withdrawal is an APPEND; the grant it supersedes is never edited away"
    )


async def test_an_opt_in_older_than_the_validity_window_is_not_current(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Meta publishes no expiry, but TRAI's 2025 amendment refuses indefinite consent
    and DPDP binds consent to the purpose it was given for — so a stale opt-in is a
    record of something that WAS true. The row survives; the permission does not."""
    fixture = await _exhausted_contact("stale")
    sink = _wire(monkeypatch)
    await _connected(fixture)
    _capture_alerts(monkeypatch)
    stale = datetime.now(UTC) - timedelta(days=MESSAGING_CONSENT_VALIDITY_DAYS + 1)
    async with tenant_session(fixture.tenant_id) as session:
        # Appended directly rather than through the service, because the service stamps
        # `captured_at = now()` — the only way to have an old opt-in is to have had one.
        await session.execute(
            text(
                "INSERT INTO consent_ledger (id, tenant_id, call_id, phone_e164, purpose, "
                "status, consent_source, captured_at, evidence, created_at) VALUES (:id, :t, "
                ":c, :p, 'messaging', 'granted', 'web_form_optin', :at, "
                "CAST(:ev AS jsonb), :at)"
            ),
            {
                "id": uuid7(),
                "t": fixture.tenant_id,
                "c": fixture.call_id,
                "p": CONTACT_TEST_E164,
                "at": stale,
                "ev": '{"form": "enquiry-v1", "notice_version": "2024-01"}',
            },
        )

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == (
        "rejected recipient_not_opted_in"
    )
    assert len(sink.sent) == 0, "a year-old opt-in does not authorise today's message"


async def test_consent_to_be_called_back_is_not_consent_to_be_messaged(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The purpose column is load-bearing, not decorative. A caller who agreed to a
    callback and to being recorded has said nothing about a WhatsApp message from a
    WABA they have never heard of — Meta requires an opt-in that names the business and
    the channel, and DPDP §6 forbids reusing consent given for another purpose."""
    fixture = await _exhausted_contact("purpose")
    sink = _wire(monkeypatch)
    await _connected(fixture)
    _capture_alerts(monkeypatch)
    async with tenant_session(fixture.tenant_id) as session:
        for purpose in ("callback", "recording", "marketing"):
            await session.execute(
                text(
                    "INSERT INTO consent_ledger (id, tenant_id, call_id, phone_e164, purpose, "
                    "status, captured_at, created_at) VALUES (:id, :t, :c, :p, :purpose, "
                    "'granted', now(), now())"
                ),
                {
                    "id": uuid7(),
                    "t": fixture.tenant_id,
                    "c": fixture.call_id,
                    "p": CONTACT_TEST_E164,
                    "purpose": purpose,
                },
            )

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == (
        "rejected recipient_not_opted_in"
    )
    assert len(sink.sent) == 0


async def test_the_template_carries_no_consumer_data(monkeypatch: pytest.MonkeyPatch) -> None:
    """What crosses to a foreign processor is the CLIENT's business name — so the
    recipient knows who is contacting them, which Meta requires — and nothing else. No
    lead name, no call summary, no extracted field."""
    fixture = await _exhausted_contact("template")
    sink = await _enable(monkeypatch, fixture)

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "sent"

    assert sink.template() == ("whyb_missed_call", "en", ["Escalation Motors"])
    assert "Ravi" not in str(sink.sent[0].json_body)


async def test_the_follow_up_is_in_the_contacts_language_where_it_is_approved(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The contact never answered, so the call has no language and the agent's (Telugu)
    decides — once the template is approved in Telugu. Until then it is the English."""
    for prefix, held, language in (
        ("localete", {"en": "approved", "te": "approved"}, "te"),
        ("localefb", {"en": "approved", "te": "pending"}, "en"),
    ):
        fixture = await _exhausted_contact(prefix)
        await connect_whatsapp(fixture.tenant_id, templates=held)
        sink = await _enable(monkeypatch, fixture)
        assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "sent"
        assert sink.template()[1] == language


# --------------------------------------------------------------------------------
# 4. The delivery record — and it is not sent twice
# --------------------------------------------------------------------------------


async def test_a_delivered_escalation_is_recorded_and_never_repeated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fixture = await _exhausted_contact("delivered")
    sink = await _enable(monkeypatch, fixture)

    first = await escalate_campaign_contact({"job_try": 1}, fixture.payload)
    second = await escalate_campaign_contact({"job_try": 1}, fixture.payload)

    assert (first, second) == ("sent", "duplicate")
    assert len(sink.sent) == 1, "a replayed outbox row must not message the person twice"
    events = await _escalation_events(fixture)
    assert len(events) == 1
    assert events[0]["delivered"] is True
    assert events[0]["campaign_id"] == str(fixture.campaign_id)


async def test_a_retry_re_sends_instead_of_being_deduped_away(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The trap in the idempotence check: a recorded ATTEMPT must not satisfy it, or
    every retry returns `duplicate` and the ladder is decorative."""
    fixture = await _exhausted_contact("second-try")
    await _enable(monkeypatch, fixture, Wire.refused(500, 131000))
    _capture_alerts(monkeypatch)
    with pytest.raises(Retry):
        await escalate_campaign_contact({"job_try": 1}, fixture.payload)

    succeeding = await _enable(monkeypatch, fixture)
    assert await escalate_campaign_contact({"job_try": 2}, fixture.payload) == "sent"

    assert len(succeeding.sent) == 1, "the retry must reach the transport again"
    events = await _escalation_events(fixture)
    assert len(events) == 1, "one record per contact, whatever it took to deliver"
    assert events[0]["delivered"] is True


async def test_the_hot_lead_alert_and_the_escalation_cannot_answer_for_each_other(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Both write `lead_events.type = 'notification'` with `channel = 'whatsapp'` — the
    type column is a fixed CHECK enum and this milestone ships no migration — so `kind`
    is the discriminator, and a delivered hot-lead alert must not make an un-sent
    follow-up look done."""
    fixture = await _exhausted_contact("crosstalk")
    async with tenant_session(fixture.tenant_id) as session:
        await whatsapp._record_attempt(
            session,
            tenant_id=fixture.tenant_id,
            lead_id=fixture.lead_id,
            call_id=fixture.call_id,
            result=SendResult(SendStatus.DELIVERED),
            attempts=1,
            triggers=["urgency"],
            template="whyb_hot_lead_v1",
        )
    sink = await _enable(monkeypatch, fixture)

    assert await escalate_campaign_contact({"job_try": 1}, fixture.payload) == "sent"
    assert len(sink.sent) == 1, "the hot-lead alert's success must not mark the follow-up done"

    events = await _escalation_events(fixture)
    assert len(events) == 1
    async with tenant_session(fixture.tenant_id) as session:
        hot = (
            await session.execute(
                text(
                    "SELECT payload FROM lead_events WHERE lead_id = :lid "
                    "AND payload->>'call_id' = :cid AND payload->>'kind' IS NULL"
                ),
                {"lid": fixture.lead_id, "cid": str(fixture.call_id)},
            )
        ).all()
    assert len(hot) == 1 and dict(hot[0][0])["delivered"] is True, "the alert row survives"


async def test_silence_and_a_dead_worker_are_never_sent_over(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A read timeout, or a worker that died after its claim, may have reached the person."""
    silent = await _exhausted_contact("silent")
    sink = await _enable(monkeypatch, silent, httpx.ReadTimeout("slow"), Wire.taken())
    assert await escalate_campaign_contact({"job_try": 1}, silent.payload) == "unanswered"
    assert await escalate_campaign_contact({"job_try": 2}, silent.payload) == "duplicate"
    assert len(sink.sent) == 1

    died = await _exhausted_contact("died")
    sink = await _enable(monkeypatch, died)
    async with tenant_session(died.tenant_id) as session:
        claimed = await caller_messages._claim_contact(
            session, tenant_id=died.tenant_id, contact_id=died.contact_id, attempt=1
        )
    assert not isinstance(claimed, str)
    with pytest.raises(Retry):
        await escalate_campaign_contact({"job_try": 2}, died.payload)
    async with tenant_session(died.tenant_id) as session:
        await session.execute(
            text("UPDATE lead_events SET updated_at = now() - interval '5 minutes'")
        )
    assert await escalate_campaign_contact({"job_try": 3}, died.payload) == "unanswered"
    assert sink.sent == []


# --------------------------------------------------------------------------------
# 5. The ladder, measured on a real arq worker
# --------------------------------------------------------------------------------


async def _run_one_job_to_exhaustion(func: Any, payload: Any, *, max_tries: int) -> int:
    """Run ONE job on a REAL arq worker until it stops being retried; return the number
    of attempts the worker actually made.

    Nothing is simulated: `ctx["job_try"]` is written by arq, the retry decision is
    arq's, and the count comes back from the worker. Copied in shape from
    `tests/reliability_audit_test.py`, which is where this harness was proven.
    """
    from arq import create_pool
    from arq.worker import Worker

    run_id = uuid7().hex
    queue_name = f"escalation:{run_id}"
    attempts = 0
    real = func

    async def counting(ctx: dict[str, Any], *args: Any, **kwargs: Any) -> Any:
        nonlocal attempts
        attempts += 1
        return await real(ctx, *args, **kwargs)

    # arq registers a function under its __qualname__; a closure's own qualname would
    # never match what we enqueue.
    counting.__name__ = func.__name__
    counting.__qualname__ = func.__name__
    worker = Worker(
        functions=[counting],
        redis_settings=redis_settings(),
        queue_name=queue_name,
        max_tries=max_tries,
        burst=True,
        poll_delay=0.02,
        keep_result=1,
        retry_jobs=True,
        handle_signals=False,
    )
    pool = await create_pool(redis_settings(), default_queue_name=queue_name)
    enqueued = await pool.enqueue_job(func.__name__, payload, _job_id=run_id)
    assert enqueued is not None, "the harness must actually enqueue the job it measures"
    try:
        stagnant, seen = 0, 0
        for _ in range(max_tries * 4):
            await worker.main()
            if attempts >= max_tries:
                break
            if attempts == seen:
                stagnant += 1
                if attempts and stagnant >= 2:
                    break
            else:
                stagnant, seen = 0, attempts
            await asyncio.sleep(0.05)
    finally:
        await worker.close()
        await pool.aclose()
    return attempts


@requires_posix_signals
async def test_a_transport_blip_really_is_retried_by_a_real_worker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """arq 0.28 retries for `Retry`, `RetryJob` and `CancelledError` and NOTHING else,
    so a plain raise would make `max_tries` decorative and this ladder imaginary."""
    fixture = await _exhausted_contact("ladder")
    await _enable(monkeypatch, fixture, httpx.ConnectTimeout("slow"))
    _capture_alerts(monkeypatch)
    # The real ladder is measured in tens of seconds; its SHAPE is what is under test.
    monkeypatch.setattr(caller_messages, "RETRY_BACKOFF_S", (0.02, 0.02))

    attempts = await _run_one_job_to_exhaustion(
        escalate_campaign_contact, fixture.payload, max_tries=WORKER_MAX_TRIES
    )

    assert attempts == WORKER_MAX_TRIES, (
        f"a transport blip must climb the whole budget; the worker ran it {attempts} time(s)"
    )
    events = await _escalation_events(fixture)
    assert len(events) == 1, "one record per contact, updated as the ladder walks"
    assert events[0]["delivered"] is False
    assert events[0]["attempts"] == WORKER_MAX_TRIES


@requires_posix_signals
async def test_a_rejection_stops_on_the_first_attempt_on_a_real_worker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A refusal is a verdict, not a blip: three retries reach the same answer a minute
    later."""
    fixture = await _exhausted_contact("verdict")
    sink = await _enable(monkeypatch, fixture, Wire.refused(400, 132001))
    _capture_alerts(monkeypatch)

    attempts = await _run_one_job_to_exhaustion(
        escalate_campaign_contact, fixture.payload, max_tries=WORKER_MAX_TRIES
    )

    assert attempts == 1, f"a verdict must not be retried; the worker ran it {attempts} time(s)"
    assert len(sink.sent) == 1


async def test_the_last_attempt_tells_a_human(monkeypatch: pytest.MonkeyPatch) -> None:
    """Exhaustion is the end of the ladder, not the end of the story: the lead is still
    cold and only a person can do anything about it."""
    fixture = await _exhausted_contact("exhausted")
    await _enable(monkeypatch, fixture, Wire.refused(500, 131000))
    fired = _capture_alerts(monkeypatch)

    result = await escalate_campaign_contact({"job_try": WORKER_MAX_TRIES}, fixture.payload)

    assert "exhausted" in result
    assert [(stage, code) for stage, code, _ in fired] == [
        ("WORKER_DELIVERY", "campaign_escalation_exhausted")
    ]


# --------------------------------------------------------------------------------
# 6. Hard rule 6 — no number in any log line
# --------------------------------------------------------------------------------


async def test_no_phone_number_reaches_the_logs(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """Asserted through the real `JsonFormatter`, because that is what production
    writes: a record whose extras look clean can still stringify a number into `msg`.

    Every branch that could be tempted to "just log which number we skipped" is walked:
    delivered, refused for consent, and exhausted.
    """
    formatter = JsonFormatter()
    with caplog.at_level(logging.DEBUG):
        delivered = await _exhausted_contact("nolog-ok")
        await _enable(monkeypatch, delivered)
        assert await escalate_campaign_contact({"job_try": 1}, delivered.payload) == "sent"

        refused = await _exhausted_contact("nolog-consent")
        _wire(monkeypatch)
        _capture_alerts(monkeypatch)
        await escalate_campaign_contact({"job_try": 1}, refused.payload)

        failing = await _exhausted_contact("nolog-fail")
        await _enable(monkeypatch, failing, Wire.refused(500, 131000))
        _capture_alerts(monkeypatch)
        await escalate_campaign_contact({"job_try": WORKER_MAX_TRIES}, failing.payload)

        # ...and the enqueue side, which is the one holding the contact row.
        queued = await _dialled_contact("nolog-queue")
        await _resolve(queued)

    rendered = "\n".join(formatter.format(record) for record in caplog.records)
    assert CONTACT_TEST_E164 not in rendered
    assert CONTACT_TEST_E164.lstrip("+") not in rendered
