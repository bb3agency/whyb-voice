"""The "save our number" WhatsApp (D-746, D-1152): off by default, from the client's own number,
once per caller per client ever, never to a do-not-call number or a caller without a messaging
opt-in, in the caller's language when the message is approved in it."""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.compliance import consent
from apps.api.compliance.service import DispatchDecision, add_to_dnc
from apps.api.core.queue import WORKER_MAX_TRIES
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.forwarding import save_number
from apps.workers import caller_messages as worker
from apps.workers import forwarding
from arq import Retry
from sqlalchemy import text
from tests.caller_message_support import Wire, connect_whatsapp, number_id, switch
from tests.caller_message_support import wire as wire
from tests.forwarding_fixtures import give_whyb_number, make_client

pytestmark = [pytest.mark.rls]

CALLER = "+919811100001"


@pytest.fixture(autouse=True)
def _gates(monkeypatch: pytest.MonkeyPatch) -> None:
    # An engine that calls only from numbers on its own account, so the client's number, which
    # is not one, is no caller id (`agents.service.resolve_caller_id`) and the message names
    # the line called.
    monkeypatch.setattr(get_settings(), "engine", "bolna")

    async def _gate(
        session: Any, *, tenant_id: UUID, phone_e164: str, **_: Any
    ) -> DispatchDecision:
        # The real do-not-call read, without the dial gate's agent and account checks.
        from apps.api.compliance.dnc import check_number

        suppressed = (await check_number(session, tenant_id=tenant_id, raw=phone_e164)).suppressed
        return DispatchDecision(allowed=not suppressed, rule="dnc" if suppressed else None)

    monkeypatch.setattr("apps.api.actions.whatsapp.check_dispatch", _gate)


async def _call(tenant_id: UUID, *, language: str | None = None, caller: str = CALLER) -> UUID:
    """One more booked call from the caller to this client's number."""
    call_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                "from_e164, to_e164, status, outcome_tag, summary_language, started_at, "
                "created_at, updated_at) SELECT :id, tenant_id, agent_id, :e, 'inbound', :f, "
                "e164, 'completed', 'call_back_booked', :lang, now(), now(), now() "
                "FROM phone_numbers LIMIT 1"
            ),
            {"id": call_id, "e": f"in_{call_id}", "f": caller, "lang": language},
        )
    return call_id


async def _booked_call(
    *,
    switched_on: bool = True,
    opted_in: bool = True,
    connected: bool = True,
    templates: dict[str, str] | None = None,
    language: str | None = None,
) -> tuple[UUID, UUID]:
    tenant_id, agent_id, _ = await make_client("save")
    await give_whyb_number(tenant_id, agent_id)
    if connected:
        await connect_whatsapp(tenant_id, templates=templates)
    await switch(tenant_id, "save_number", on=switched_on)
    call_id = await _call(tenant_id, language=language)
    if opted_in:
        async with tenant_session(tenant_id) as session:
            await consent.record_messaging_consent(
                session,
                tenant_id=tenant_id,
                raw_phone=CALLER,
                status="granted",
                source="web_form_optin",
                evidence={"form": "booking-form-v1"},
            )
    return tenant_id, call_id


async def _send(tenant_id: UUID, call_id: UUID, attempt: int = 1) -> str:
    return await worker.send_save_number_message(
        {"job_try": attempt}, {"tenant_id": str(tenant_id), "call_id": str(call_id)}
    )


async def _rows(tenant_id: UUID) -> list[tuple[str, str | None]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(text("SELECT status, refusal_code FROM save_number_messages"))
        return [(str(r[0]), r[1]) for r in rows]


async def test_switched_off_nothing_is_queued_or_sent(wire: Wire) -> None:
    tenant_id, call_id = await _booked_call(switched_on=False)
    async with tenant_session(tenant_id) as session:
        assert not await save_number.queue_if_booked(session, tenant_id=tenant_id, call_id=call_id)
    assert await _send(tenant_id, call_id) == "switched_off"
    assert wire.sent == []


async def test_a_booking_queues_it_once_and_the_caller_gets_it_once_from_the_clients_number(
    wire: Wire,
) -> None:
    tenant_id, call_id = await _booked_call(language="en-IN")
    async with tenant_session(tenant_id) as session:
        assert await save_number.queue_if_booked(session, tenant_id=tenant_id, call_id=call_id)
        assert not await save_number.queue_if_booked(session, tenant_id=tenant_id, call_id=call_id)
    assert await _send(tenant_id, call_id) == "sent"
    assert await _send(tenant_id, call_id) == "already_sent"
    assert await _send(tenant_id, await _call(tenant_id)) == "already_sent"
    assert len(wire.sent) == 1
    request: Any = wire.sent[0]
    assert request.url.endswith(f"/{number_id(tenant_id)}/messages")
    assert request.headers["Authorization"] == f"Bearer EAA-{tenant_id}"
    assert f"+{request.json_body['to']}" == CALLER
    async with tenant_session(tenant_id) as session:
        ours = (await session.execute(text("SELECT e164 FROM phone_numbers"))).scalar_one()
        stored = (
            await session.execute(text("SELECT caller_ref FROM save_number_messages"))
        ).scalar_one()
        metered = (
            await session.execute(
                text("SELECT count(*) FROM usage_events WHERE unit_type = 'whatsapp_msg'")
            )
        ).scalar_one()
    assert wire.template() == ("whyb_save_our_number", "en", ["Forwarding Business", ours])
    assert await _rows(tenant_id) == [("sent", None)]
    assert CALLER not in str(stored), "the number itself is never stored"
    assert metered == 0, "Meta charges the client for it, so it is no cost of ours"


async def test_a_do_not_call_number_is_refused(wire: Wire) -> None:
    tenant_id, call_id = await _booked_call()
    async with tenant_session(tenant_id) as session:
        await add_to_dnc(session, tenant_id=tenant_id, phone_e164=CALLER, source="manual")
    assert await _send(tenant_id, call_id) == "refused blocked_dnc"
    assert wire.sent == []


async def test_a_caller_without_a_messaging_opt_in_is_refused(wire: Wire) -> None:
    tenant_id, call_id = await _booked_call(opted_in=False)
    assert await _send(tenant_id, call_id) == "refused recipient_not_opted_in"
    assert await _send(tenant_id, await _call(tenant_id)) == "already_sent"
    assert wire.sent == []


@pytest.mark.parametrize(
    ("language", "locale"),
    [
        ("hi-IN", "hi"),
        ("en-IN", "en"),
        # The message has no Telugu yet, and no language read on the call means the agent's,
        # which is Telugu (`make_client`): both get the English.
        ("te-IN", "en"),
        (None, "en"),
    ],
)
async def test_the_language_follows_the_caller_where_the_message_is_approved_in_it(
    wire: Wire, language: str | None, locale: str
) -> None:
    tenant_id, call_id = await _booked_call(language=language)
    await _send(tenant_id, call_id)
    assert wire.template()[1] == locale


async def test_nothing_is_sent_from_anywhere_until_the_client_can_send_it(wire: Wire) -> None:
    """Not connected, then waiting for Meta, then approved: the caller who booked while it could
    not go gets it after another booking, once."""
    tenant_id, first = await _booked_call(connected=False)
    assert await _send(tenant_id, first) == "refused whatsapp_not_connected"
    assert await _rows(tenant_id) == [("refused", "whatsapp_not_connected")]
    await connect_whatsapp(tenant_id, templates={"en": "pending", "hi": "pending"})
    assert await _send(tenant_id, first) == "already_sent", "one call asks once"
    assert await _send(tenant_id, await _call(tenant_id)) == "refused whatsapp_template_waiting"
    assert wire.sent == []
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE whatsapp_templates SET status = 'approved'"))
    assert await _send(tenant_id, await _call(tenant_id)) == "sent"
    assert await _send(tenant_id, await _call(tenant_id)) == "already_sent"
    assert len(wire.sent) == 1


async def test_a_send_that_reached_nobody_is_retried_and_goes_once(wire: Wire) -> None:
    """arq retries a job only for `Retry`; a plain exception would end it on the first try."""
    wire.answers = [httpx.ConnectError("no route"), Wire.taken()]
    tenant_id, call_id = await _booked_call()
    with pytest.raises(Retry):
        await _send(tenant_id, call_id)
    assert await _send(tenant_id, call_id, attempt=2) == "sent"
    assert await _send(tenant_id, call_id, attempt=3) == "already_sent"
    assert len(wire.sent) == 2


async def test_silence_is_never_sent_again(wire: Wire) -> None:
    """A read timeout follows a request Meta can have acted on."""
    wire.answers = [httpx.ReadTimeout("slow"), Wire.taken()]
    tenant_id, call_id = await _booked_call()
    assert await _send(tenant_id, call_id) == "failed whatsapp_unanswered"
    assert await _send(tenant_id, call_id, attempt=2) == "already_sent"
    assert await _send(tenant_id, await _call(tenant_id)) == "already_sent"
    assert len(wire.sent) == 1


async def test_a_worker_that_died_mid_send_leaves_a_claim_nobody_sends_over(wire: Wire) -> None:
    tenant_id, call_id = await _booked_call()
    async with tenant_session(tenant_id) as session:
        ref = save_number.caller_ref(tenant_id, CALLER)
        claim = await worker._claim_caller(session, tenant_id=tenant_id, ref=ref, call_id=call_id)
    assert claim is not None
    with pytest.raises(Retry):
        await _send(tenant_id, call_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE save_number_messages SET updated_at = now() - interval '5 minutes'")
        )
    assert await _send(tenant_id, call_id, attempt=2) == "unanswered"
    assert await _rows(tenant_id) == [("failed", "whatsapp_unanswered")]
    assert wire.sent == []


async def test_the_last_attempt_records_the_failure_and_alarms(
    wire: Wire, monkeypatch: pytest.MonkeyPatch
) -> None:
    alarms: list[str] = []
    monkeypatch.setattr(worker, "alert", lambda _stage, code, **_kw: alarms.append(code))
    wire.answers = [Wire.refused(400, 130429)]
    tenant_id, call_id = await _booked_call()
    assert await _send(tenant_id, call_id, attempt=WORKER_MAX_TRIES) == "failed"
    assert alarms == ["save_number_message_undelivered"]
    assert await _rows(tenant_id) == [("failed", "whatsapp_not_reached")]


async def test_the_forwarded_lines_sweep_keeps_going_past_a_failing_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    broken, healthy = uuid.uuid4(), uuid.uuid4()
    alarms: list[str] = []
    visited: list[UUID] = []

    async def _tenants() -> list[UUID]:
        return [broken, healthy]

    async def _one(tenant_id: UUID) -> tuple[bool, int]:
        visited.append(tenant_id)
        if tenant_id == broken:
            raise RuntimeError("database went away")
        return True, 2

    monkeypatch.setattr(forwarding, "live_tenants", _tenants)
    monkeypatch.setattr(forwarding, "_sweep_tenant_lines", _one)
    monkeypatch.setattr(forwarding, "alert", lambda _s, code, **_kw: alarms.append(code))

    assert await forwarding.sweep_forwarded_lines({}) == "quiet:1 late:2 failed:1 unreached:0"
    assert sorted(visited) == sorted([broken, healthy])
    assert alarms == ["forwarded_lines_sweep_incomplete"]
