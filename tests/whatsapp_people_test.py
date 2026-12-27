"""A WhatsApp STOP or a failed delivery always finds its person (D-1246).

Meta leaves the number out of what a person with a WhatsApp username writes. The runs are real:
the webhook reader, the job that applies an event, the action executor and its run log.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from apps.api.actions import execution, service
from apps.api.actions import whatsapp as wa
from apps.api.actions.execution import CallFacts
from apps.api.compliance.consent import read_messaging_consent, record_messaging_consent
from apps.api.compliance.deletion import request_erasure
from apps.api.compliance.service import DispatchDecision
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.integrations import egress_guard
from apps.api.whatsapp import history, people
from apps.api.whatsapp.webhooks import extract_events, person_ref
from apps.workers import retention
from apps.workers.action_audit import record_action_invocation
from sqlalchemy import text
from tests.call_notices_holders_test import _campaign
from tests.call_notices_repair_migration_test import load_revision, rls_bound_owner
from tests.dispatch_budget_test import _tenant as _outbound_tenant
from tests.whatsapp_client_screen_test import (
    _client,
    _connected,
    _entry,
    _ingest,
    fake_graph,  # noqa: F401
    meta_app,  # noqa: F401
)

pytestmark = [pytest.mark.rls, pytest.mark.usefixtures("meta_app", "fake_graph")]

PHONE, OTHER = "+919876512345", "+919876599999"
USER = "IN.13491208655302741918"
SOON = timedelta(seconds=5)


@pytest.fixture(autouse=True)
async def _wired(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    async def _public(host: str, port: int) -> tuple[str, ...]:
        return ("157.240.1.1",)

    async def _log(job: str, payload: dict[str, Any], **_: Any) -> None:
        await record_action_invocation({}, payload)

    async def _open(*_: Any, **__: Any) -> DispatchDecision:
        """The account's own gate (papers, hours, credit) is not what these tests are about."""
        return DispatchDecision(allowed=True)

    monkeypatch.setattr(egress_guard, "resolve_addresses", _public)
    monkeypatch.setattr(execution, "enqueue", _log)
    monkeypatch.setattr(wa, "check_dispatch", _open)
    yield


async def _agrees(tenant: UUID, phone: str = PHONE) -> None:
    async with tenant_session(tenant) as session:
        await record_messaging_consent(
            session,
            tenant_id=tenant,
            raw_phone=phone,
            status="granted",
            source="web_form_optin",
            evidence={"form": "enquiry"},
        )


async def _may_message(tenant: UUID, phone: str = PHONE) -> bool:
    async with tenant_session(tenant) as session:
        held = await read_messaging_consent(session, tenant_id=tenant, raw_phone=phone)
    return held.messageable


async def _held(tenant: UUID) -> list[tuple[str, str]]:
    async with tenant_session(tenant) as session:
        rows = await session.execute(text("SELECT person_ref, phone_e164 FROM whatsapp_people"))
        return [(str(r[0]), str(r[1])) for r in rows]


async def _reports(waba: str, **value: Any) -> list[str]:
    at = datetime.now(UTC) + SOON
    metadata = {"phone_number_id": "555000111"}
    return await _ingest(
        _entry("messages", {"metadata": metadata, **value}, waba=waba, at=int(at.timestamp()))
    )


def _status(word: str, message: str, phone: str | None = PHONE, **more: Any) -> dict[str, Any]:
    at = datetime.now(UTC) + SOON
    found = {"id": message, "status": word, "timestamp": str(int(at.timestamp())), **more}
    return found if phone is None else {**found, "recipient_id": phone[1:]}


def _stop(message: str = "wamid.stop", **more: Any) -> dict[str, Any]:
    at = datetime.now(UTC) + SOON
    return {
        "id": message,
        "timestamp": str(int(at.timestamp())),
        "type": "text",
        "text": {"body": "STOP"},
        **more,
    }


async def _agreed() -> tuple[UUID, UUID, str]:
    tenant = await _client()
    account, waba = await _connected(tenant)
    await _agrees(tenant)
    return tenant, account, waba


async def test_a_stop_that_names_only_a_whatsapp_id_is_that_persons() -> None:
    """FAILS IF: a person who writes STOP under a username, answering nothing, goes on being
    messaged."""
    tenant, _account, waba = await _agreed()
    await _reports(waba, statuses=[_status("delivered", "wamid.a", recipient_user_id=USER)])
    assert await _held(tenant) == [(person_ref(USER), PHONE)], "the id itself is not kept"

    await _reports(waba, messages=[_stop(from_user_id="IN.1")])
    assert await _may_message(tenant), "somebody else's STOP"
    await _reports(waba, messages=[_stop("wamid.b", from_user_id=USER)])
    assert not await _may_message(tenant)
    assert await _held(tenant) == [], "nothing is left for it to end"


async def test_a_pair_is_kept_only_for_somebody_who_may_be_messaged() -> None:
    tenant = await _client()
    _account, waba = await _connected(tenant)
    wrote = {"from": PHONE[1:], "from_user_id": USER, "text": {"body": "Hello"}}
    await _reports(waba, messages=[_stop("wamid.1", **wrote)])
    assert await _held(tenant) == []
    await _agrees(tenant)
    await _reports(waba, messages=[_stop("wamid.2", **wrote)])
    await _reports(waba, messages=[_stop("wamid.3", **wrote)])
    assert await _held(tenant) == [(person_ref(USER), PHONE)]

    async with tenant_session(tenant) as session:
        assert await people.forget_lapsed(session) == 0
        await session.execute(
            text("UPDATE whatsapp_people SET phone_e164 = :other"), {"other": OTHER}
        )
    await retention.sweep_tenant(tenant)
    assert await _held(tenant) == [], "nobody at that number may be messaged"


def test_a_report_without_the_id_says_no_number() -> None:
    entry = _entry("messages", {"statuses": [_status("delivered", "wamid.a")]})
    (event,) = extract_events(entry)
    assert "to_e164" not in event.detail


async def test_another_client_sees_none_of_it() -> None:
    tenant, _account, waba = await _agreed()
    await _reports(waba, statuses=[_status("read", "wamid.a", recipient_user_id=USER)])
    stranger = await _client()
    assert len(await _held(tenant)) == 1
    assert await _held(stranger) == []
    async with tenant_session(stranger) as session:
        assert await people.number_of(session, person_ref=person_ref(USER)) is None
        gone = await session.execute(text("DELETE FROM whatsapp_people"))
        assert gone.rowcount == 0  # type: ignore[attr-defined]
    with pytest.raises(Exception, match="row-level security"):
        async with tenant_session(stranger) as session:
            await session.execute(
                text(
                    "INSERT INTO whatsapp_people (id, tenant_id, person_ref, phone_e164) "
                    "VALUES (:i, :t, 'r', :p)"
                ),
                {"i": uuid7(), "t": tenant, "p": PHONE},
            )


async def test_an_erased_person_is_forgotten_and_a_late_report_does_not_bring_them_back() -> None:
    tenant, _account, waba = await _agreed()
    await _agrees(tenant, OTHER)
    for phone, user in ((PHONE, USER), (OTHER, "IN.2")):
        await _reports(
            waba, statuses=[_status("delivered", f"wamid.{user}", phone, recipient_user_id=user)]
        )
    async with tenant_session(tenant) as session:
        asked = await request_erasure(session, tenant_id=tenant, phone_e164=PHONE)
    await retention.execute_deletion_request(
        {}, {"tenant_id": str(tenant), "request_id": str(asked.id)}
    )
    assert await _held(tenant) == [(person_ref("IN.2"), OTHER)]
    await _reports(waba, statuses=[_status("read", "wamid.late", recipient_user_id=USER)])
    assert await _held(tenant) == [(person_ref("IN.2"), OTHER)]


# --- a WhatsApp an agent sends during a call --------------------------------------------------


async def _call_with_a_send(
    tenant: UUID, account: UUID, *, recipient: str = PHONE
) -> tuple[UUID, str]:
    """A call from `PHONE` whose agent messaged `recipient`: the tool, and the run's outcome."""
    tool_id, call_ref = uuid7(), f"pc-{uuid.uuid4()}"
    async with tenant_session(tenant) as session:
        agent = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        known = {"t": tenant, "a": agent}
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164) VALUES (:i, :t, :a, :e, 'inbound', 'completed', :p)"
            ),
            {"i": uuid7(), "e": call_ref, "p": PHONE, **known},
        )
        await session.execute(
            text(
                "INSERT INTO action_tools (id, tenant_id, agent_id, kind, provider, name, "
                "description, enabled, trigger, credential_id, config, params) SELECT :i, :t, :a, "
                "'whatsapp', 'meta_cloud', 'send_details', 'Sends the details.', true, "
                "'during_call', credential_id, jsonb_build_object('recipient_param', 'to', "
                "'template', 'order_ready', 'language', 'en', 'phone_number_id', "
                "phone_number_id), CAST(:params AS jsonb) FROM whatsapp_accounts WHERE id = :acc"
            ),
            {
                "i": tool_id,
                "acc": account,
                "params": '[{"name": "to", "source": "ai", "type": "string", "description": "To"}]',
                **known,
            },
        )

    def meta(_: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"messages": [{"id": "wamid.sent"}]})

    async with tenant_session(tenant) as session:
        tool = await service.get_tool(session, tool_id=tool_id)
        assert tool is not None
        async with httpx.AsyncClient(transport=httpx.MockTransport(meta)) as client:
            result = await execution.execute_action(
                session,
                tool=tool,
                received={"to": recipient},
                source="in_call",
                client=client,
                call=CallFacts(call_ref=call_ref, caller_e164=PHONE, direction="inbound"),
            )
    assert "wamid" not in str(result.payload), result.payload
    return tool_id, result.status


async def _run_status(tenant: UUID) -> str:
    async with tenant_session(tenant) as session:
        return str(
            (await session.execute(text("SELECT status FROM action_invocations"))).scalar_one()
        )


@pytest.mark.parametrize(("recipient", "stopped"), [(PHONE, PHONE), (OTHER, None)])
async def test_a_stop_that_answers_a_message_sent_on_a_call(
    recipient: str, stopped: str | None
) -> None:
    """FAILS IF: the caller's STOP is lost, or one from somebody else the agent messaged for them
    ends the caller's permission instead."""
    tenant, account, waba = await _agreed()
    await _agrees(tenant, OTHER)
    assert (await _call_with_a_send(tenant, account, recipient=recipient))[1] == "delivered"
    await _reports(waba, messages=[_stop(from_user_id=USER, context={"id": "wamid.sent"})])
    assert await _may_message(tenant) is (stopped is None)
    assert await _may_message(tenant, OTHER)


async def test_a_message_sent_on_a_call_that_never_arrived_is_said() -> None:
    tenant, account, waba = await _agreed()
    await _call_with_a_send(tenant, account)
    failed = _status("failed", "wamid.sent", errors=[{"code": 131026}])
    assert await _reports(waba, statuses=[failed]) == ["send_failure_recorded"]
    assert await _run_status(tenant) == "not_delivered"
    async with tenant_session(tenant) as session:
        credential = (
            await session.execute(text("SELECT credential_id FROM whatsapp_accounts"))
        ).scalar_one()
        (sent,) = await history.recent(session, account_id=account, credential_id=credential)
    assert (sent.source, sent.outcome, sent.phone_last4) == ("call", "not_delivered", "2345")


# --- the migration ----------------------------------------------------------------------------


async def test_a_repeat_stuck_for_good_is_ended_and_the_migration_goes_back() -> None:
    """Under an owner that row-level security binds, as production's is.

    FAILS IF: a campaign waits for ever, or one that still has a start is touched."""
    tenant, agent = await _outbound_tenant()
    campaigns = [await _campaign(tenant, agent) for _ in range(4)]
    never, ran, waiting, draft = campaigns
    revision = load_revision("e8b3d5f1c7a4_whatsapp_people_and_stuck_repeats")
    with rls_bound_owner() as (connection, become):
        # A later revision (b7e2c9a4d6f3) refuses such a row; this one met them.
        connection.execute(
            text("ALTER TABLE campaigns DROP CONSTRAINT ck_campaigns_scheduled_has_a_start")
        )
        for campaign, status, schedule, launched in (
            (never, "scheduled", None, None),
            (ran, "scheduled", None, datetime.now(UTC)),
            (waiting, "scheduled", '{"start_at": "2027-01-01T04:30:00+00:00"}', None),
            (draft, "draft", None, None),
        ):
            connection.execute(
                text(
                    "UPDATE campaigns SET status = :s, schedule = CAST(:sched AS jsonb), "
                    "launched_at = :l WHERE id = :c"
                ),
                {"s": status, "sched": schedule, "l": launched, "c": campaign},
            )
        become()
        with Operations.context(MigrationContext.configure(connection)):
            revision.downgrade()
            gone = connection.execute(text("SELECT to_regclass('whatsapp_people')")).scalar()
            assert gone is None
            revision.upgrade()
        forced = connection.execute(
            text(
                "SELECT relname, relrowsecurity AND relforcerowsecurity FROM pg_class "
                "WHERE relname IN ('campaigns', 'whatsapp_people') ORDER BY 1"
            )
        ).all()
        assert [tuple(r) for r in forced] == [("campaigns", True), ("whatsapp_people", True)]
        connection.execute(text("RESET ROLE"))
        found = {
            row[0]: row[1]
            for row in connection.execute(
                text("SELECT id, status FROM campaigns WHERE id = ANY(:ids)"), {"ids": campaigns}
            )
        }
    assert found == {never: "draft", ran: "completed", waiting: "scheduled", draft: "draft"}
