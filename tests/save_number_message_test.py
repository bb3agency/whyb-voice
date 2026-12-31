"""The "save our number" WhatsApp (D-746, D-1152): off by default, from the client's own number,
once per caller per client ever, never to a do-not-call number or a caller without a messaging
opt-in, in the caller's language when the message is approved in it."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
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


class Gate:
    """The rule the dispatch gate answers with before it looks at the person, or none."""

    rule: str | None = None


@pytest.fixture
def gate() -> Gate:
    return Gate()


@pytest.fixture
def later(monkeypatch: pytest.MonkeyPatch) -> list[datetime]:
    """When each message put off is queued for."""
    due: list[datetime] = []

    async def _enqueue(job: str, payload: Any, *, _defer_until: datetime, **_: Any) -> str:
        assert job == save_number.SEND_JOB
        due.append(_defer_until)
        return job

    monkeypatch.setattr(worker, "enqueue", _enqueue)
    return due


@pytest.fixture(autouse=True)
def _gates(monkeypatch: pytest.MonkeyPatch, gate: Gate) -> None:
    # An engine that calls only from numbers on its own account, so the client's number, which
    # is not one, is no caller id (`agents.service.resolve_caller_id`) and the message names
    # the line called.
    monkeypatch.setattr(get_settings(), "engine", "pipecat")

    async def _gate(
        session: Any, *, tenant_id: UUID, phone_e164: str, **_: Any
    ) -> DispatchDecision:
        # The real do-not-call read, without the dial gate's agent and account checks.
        if gate.rule is not None:
            return DispatchDecision(allowed=False, rule=gate.rule)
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
        await _opt_in(tenant_id)
    return tenant_id, call_id


async def _opt_in(tenant_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await consent.record_messaging_consent(
            session,
            tenant_id=tenant_id,
            raw_phone=CALLER,
            status="granted",
            source="web_form_optin",
            evidence={"form": "booking-form-v1"},
        )


async def _due(tenant_id: UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (await session.execute(text("SELECT due_at FROM save_number_messages"))).scalar_one()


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
    assert await _send(tenant_id, call_id) == "already_sent", "one call asks once"
    assert wire.sent == []
    await _opt_in(tenant_id)
    assert await _send(tenant_id, await _call(tenant_id)) == "sent", "they agreed since"


async def test_a_booking_at_night_is_answered_when_the_hours_open(
    wire: Wire, gate: Gate, later: list[datetime]
) -> None:
    tenant_id, call_id = await _booked_call()
    gate.rule = "calling_hours"
    assert await _send(tenant_id, call_id) == "later blocked_calling_hours"
    assert await _rows(tenant_id) == [("scheduled", "blocked_calling_hours")]
    assert (await _due(tenant_id)) == later[0] > datetime.now(UTC)
    gate.rule = None
    assert await _send(tenant_id, call_id) == "sent"
    assert await _send(tenant_id, call_id) == "already_sent"
    assert len(wire.sent) == 1


async def test_everything_is_asked_again_when_the_hours_open(
    wire: Wire, gate: Gate, later: list[datetime]
) -> None:
    stopped, off, gone = [await _booked_call() for _ in range(3)]
    gate.rule = "calling_hours"
    for tenant_id, call_id in (stopped, off, gone):
        await _send(tenant_id, call_id)
    gate.rule = None
    async with tenant_session(stopped[0]) as session:
        await add_to_dnc(session, tenant_id=stopped[0], phone_e164=CALLER, source="manual")
    await switch(off[0], "save_number", on=False)
    async with tenant_session(gone[0]) as session:
        await session.execute(text("UPDATE whatsapp_templates SET status = 'deleted'"))
    assert await _send(*stopped) == "refused blocked_dnc"
    assert await _send(*off) == "switched_off"
    assert await _send(*gone) == "refused whatsapp_template_removed"
    assert await _rows(off[0]) == [("refused", "switched_off")]
    assert wire.sent == []
    async with tenant_session(stopped[0]) as session:
        await session.execute(text("DELETE FROM dnc_list"))
    assert await _send(stopped[0], await _call(stopped[0])) == "already_sent", (
        "do-not-call is final"
    )


@pytest.mark.parametrize("rule", ["big_red_switch", "platform_maintenance"])
async def test_our_own_halt_is_waited_out_for_a_day_at_most(
    wire: Wire, gate: Gate, later: list[datetime], rule: str
) -> None:
    tenant_id, call_id = await _booked_call()
    gate.rule = rule
    assert await _send(tenant_id, call_id) == f"later blocked_{rule}"
    assert timedelta(minutes=50) < later[0] - datetime.now(UTC) <= timedelta(hours=1)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE calls SET started_at = now() - interval '23.5 hours'"))
    assert await _send(tenant_id, call_id) == f"refused blocked_{rule}", "past a day, it ends"
    gate.rule = None
    assert await _send(tenant_id, await _call(tenant_id)) == "sent", "a new booking asks again"


async def test_a_message_a_day_old_is_not_sent(wire: Wire) -> None:
    tenant_id, call_id = await _booked_call()
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE calls SET started_at = now() - interval '25 hours'"))
    assert await _send(tenant_id, call_id) == "refused too_late"
    assert wire.sent == []


async def test_an_answer_that_cannot_be_noted_is_still_recorded(
    wire: Wire, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The note on the account is a second thought; losing it must not lose what was sent."""

    async def _broken(*_: Any, **__: Any) -> None:
        raise RuntimeError("database went away")

    monkeypatch.setattr(worker.cm, "note", _broken)
    tenant_id, call_id = await _booked_call()
    assert await _send(tenant_id, call_id) == "sent"
    assert await _rows(tenant_id) == [("sent", None)]


async def test_the_sweep_closes_a_dead_claim_and_queues_a_lost_message(
    wire: Wire, gate: Gate, later: list[datetime]
) -> None:
    dead, call_id = await _booked_call()
    async with tenant_session(dead) as session:
        ref = save_number.caller_ref(dead, CALLER)
        await worker._claim_caller(session, tenant_id=dead, ref=ref, call_id=call_id)
    assert await worker._sweep_client(dead) == (0, 0), "a try under way is left alone"
    async with tenant_session(dead) as session:
        await session.execute(
            text("UPDATE save_number_messages SET updated_at = now() - interval '5 minutes'")
        )
    assert await worker._sweep_client(dead) == (1, 0)
    assert await _rows(dead) == [("failed", "whatsapp_unanswered")]
    assert await _send(dead, await _call(dead)) == "already_sent", "it may have gone"

    lost, call_id = await _booked_call()
    gate.rule = "calling_hours"
    await _send(lost, call_id)
    assert await worker._sweep_client(lost) == (0, 0)
    async with tenant_session(lost) as session:
        await session.execute(
            text("UPDATE save_number_messages SET due_at = now() - interval '1 hour'")
        )
    later.clear()
    assert await worker._sweep_client(lost) == (0, 1)
    assert len(later) == 1 and wire.sent == []
    async with tenant_session(lost) as session:
        await session.execute(
            text("UPDATE save_number_messages SET due_at = now() - interval '25 hours'")
        )
    assert await worker._sweep_client(lost) == (0, 0), "it is not queued every hour for ever"
    assert await _rows(lost) == [("refused", "too_late")]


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
