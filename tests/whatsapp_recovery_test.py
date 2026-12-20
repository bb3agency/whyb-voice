"""A client's WhatsApp that stopped sending starts again when its cause is over, and its owner is
told while it is not: Meta's restrictions and warnings, payment, paused messages, a dead key."""

from __future__ import annotations

import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import execution
from apps.api.actions import whatsapp as wa
from apps.api.actions.execution import CallFacts
from apps.api.actions.service import LoadedTool
from apps.api.crm import attention
from apps.api.crm.attention import attention_queue
from apps.api.db.session import tenant_session
from apps.api.notifications import service as bell
from apps.api.whatsapp import accounts, graph, token_health
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp.webhooks import extract_events
from apps.workers import whatsapp_meta
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.caller_message_support import connect_whatsapp, number_id, switch

pytestmark = [pytest.mark.rls]


@pytest.fixture(autouse=True)
def alarms(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    raised: list[str] = []
    for module in (whatsapp_meta, token_health):
        monkeypatch.setattr(module, "alert", lambda _s, code, **_k: raised.append(code))
    return raised


@pytest.fixture
def health(monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """What Meta's `health_status` says of the number: unread until a test says otherwise."""
    said: dict[str, Any] = {"read": False, "block": None}

    async def info(**_: Any) -> graph.PhoneInfo:
        return graph.PhoneInfo(
            "+91 98480 12345",
            "Shop",
            "GREEN",
            "APPROVED",
            "TIER_250",
            status="CONNECTED",
            health_read=said["read"],
            block_code=said["block"],
        )

    monkeypatch.setattr(graph, "phone_info", info)
    return said


async def _connected(**more: Any) -> tuple[UUID, UUID]:
    tenant_id, _slug, _token = await _make_tenant()
    return tenant_id, await connect_whatsapp(tenant_id, **more)


async def _account(tenant_id: UUID, account_id: UUID) -> accounts.Account:
    async with tenant_session(tenant_id) as session:
        return await accounts.get_account(session, account_id)


async def _state(tenant_id: UUID, message: cm.CallerMessage = "missed_call") -> str:
    async with tenant_session(tenant_id) as session:
        return (await cm.readiness(session, message)).state


async def _set(tenant_id: UUID, change: str, **values: Any) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(text(f"UPDATE whatsapp_accounts SET {change}"), values)


async def _report(
    tenant_id: UUID, account_id: UUID, field: str, value: dict[str, Any], *, at: int | None = None
) -> list[str]:
    """Meta's delivery, read by the receiver and applied by the worker."""
    waba = (await _account(tenant_id, account_id)).waba_id
    payload = {
        "object": "whatsapp_business_account",
        "entry": [
            {
                "id": waba,
                "time": at or int(time.time()),
                "changes": [{"field": field, "value": value}],
            }
        ],
    }
    return [
        await whatsapp_meta._apply(account_id, tenant_id, event)
        for event in extract_events(payload)
    ]


def _restriction(ends: datetime | None, *kinds: str) -> dict[str, Any]:
    end = {} if ends is None else {"expiration": int(ends.timestamp())}
    return {
        "event": "ACCOUNT_RESTRICTION",
        "restriction_info": [{"restriction_type": kind, **end} for kind in kinds],
    }


STARTING_CHATS = "RESTRICTED_BIZ_INITIATED_MESSAGING"


# --- a restriction, a warning and a ban ----------------------------------------------------


async def test_a_restriction_ends_by_itself_when_metas_time_has_passed(
    health: dict[str, Any],
) -> None:
    tenant_id, account_id = await _connected()
    ends = datetime.now(UTC) + timedelta(days=3)
    await _report(tenant_id, account_id, "account_update", _restriction(ends, STARTING_CHATS))
    assert await _state(tenant_id) == "account_problem"
    await whatsapp_meta._queue_missing(tenant_id)
    assert await _state(tenant_id) == "account_problem", "not over, and Meta said nothing new"
    await _set(tenant_id, "restricted_until = now() - interval '1 minute'")
    await whatsapp_meta._queue_missing(tenant_id)
    account = await _account(tenant_id, account_id)
    assert (account.status, account.account_alert) == ("connected", None)
    assert await _state(tenant_id) == "ready"


@pytest.mark.parametrize("by_owner", [True, False])
async def test_a_restriction_ends_once_metas_own_reading_is_clear(
    health: dict[str, Any], by_owner: bool
) -> None:
    tenant_id, account_id = await _connected()
    await _report(tenant_id, account_id, "account_update", _restriction(None, STARTING_CHATS))

    async def look() -> str:
        if by_owner:
            async with tenant_session(tenant_id) as session:
                await accounts.finish_setup(session, tenant_id=tenant_id, account_id=account_id)
        else:
            await whatsapp_meta._queue_missing(tenant_id)
        return (await _account(tenant_id, account_id)).status

    assert await look() == "needs_attention", "health unread proves nothing"
    health.update(read=True, block="131031")
    assert await look() == "needs_attention"
    health["block"] = None
    assert await look() == "connected"


async def test_a_ban_and_a_removed_app_stay_stopped(health: dict[str, Any]) -> None:
    health["read"] = True
    for value in (
        {"event": "DISABLED_UPDATE", "ban_info": {"waba_ban_state": "DISABLE"}},
        {"event": "ACCOUNT_DELETED"},
        {"event": "PARTNER_REMOVED"},
    ):
        tenant_id, account_id = await _connected()
        await _report(tenant_id, account_id, "account_update", value)
        await whatsapp_meta._queue_missing(tenant_id)
        assert (await _account(tenant_id, account_id)).status == "needs_attention", value


async def test_a_warning_is_shown_and_stops_nothing(
    health: dict[str, Any], alarms: list[str]
) -> None:
    for value, code in (
        (
            {"event": "ACCOUNT_VIOLATION", "violation_info": {"violation_type": "SPAM"}},
            "ACCOUNT_VIOLATION",
        ),
        (
            {
                "event": "DISABLED_UPDATE",
                "ban_info": {"waba_ban_state": "SCHEDULE_FOR_DISABLE"},
            },
            "SCHEDULE_FOR_DISABLE",
        ),
    ):
        tenant_id, account_id = await _connected()
        await _report(tenant_id, account_id, "account_update", value)
        account = await _account(tenant_id, account_id)
        assert (account.status, account.account_alert) == ("connected", code)
        assert await _state(tenant_id) == "ready"
    assert alarms == ["whatsapp_account_restricted"] * 2


async def test_the_restriction_on_starting_chats_is_found_among_several(
    health: dict[str, Any],
) -> None:
    tenant_id, account_id = await _connected()
    ends = datetime.now(UTC).replace(microsecond=0) + timedelta(days=1)
    value = _restriction(ends, "RESTRICTED_ADD_PHONE_NUMBER_ACTION", STARTING_CHATS)
    await _report(tenant_id, account_id, "account_update", value)
    account = await _account(tenant_id, account_id)
    assert (account.account_alert, account.restricted_until) == (STARTING_CHATS, ends)
    assert await _state(tenant_id) == "account_problem"


async def test_a_restriction_told_after_its_own_end_stops_nothing(health: dict[str, Any]) -> None:
    tenant_id, account_id = await _connected()
    over = datetime.now(UTC) - timedelta(hours=1)
    done = await _report(
        tenant_id, account_id, "account_update", _restriction(over, STARTING_CHATS)
    )
    assert done == ["already_over"]
    assert await _state(tenant_id) == "ready"


# --- payment --------------------------------------------------------------------------------


def _status(tenant_id: UUID, word: str, at: int, **more: Any) -> dict[str, Any]:
    said = {"id": f"wamid.{at}", "status": word, "timestamp": str(at), **more}
    return {"metadata": {"phone_number_id": number_id(tenant_id)}, "statuses": [said]}


async def test_a_billed_message_clears_the_payment_problem_whichever_report_carries_the_price(
    health: dict[str, Any],
) -> None:
    tenant_id, account_id = await _connected()
    now = int(time.time())
    await _set(tenant_id, "payment_error_at = to_timestamp(:at)", at=now - 60)

    async def after(word: str, at: int, **more: Any) -> str:
        await _report(tenant_id, account_id, "messages", _status(tenant_id, word, at, **more))
        return (await _account(tenant_id, account_id)).payment

    assert await after("sent", now - 30) == "problem", "no price named: not proof"
    assert await after("delivered", now - 29) == "problem"
    free = {"pricing": {"type": "free_entry_point"}}
    assert await after("sent", now - 28, **free) == "problem"
    billed = {"pricing": {"billable": True, "type": "regular", "category": "utility"}}
    assert await after("sent", now - 90, **billed) == "problem", "older than the refusal"
    assert await after("sent", now - 20, **billed) == "working"
    delivered = (await _account(tenant_id, account_id)).last_delivered_at
    assert delivered == datetime.fromtimestamp(now - 29, UTC), "sent is not delivered"


async def test_the_same_block_read_every_hour_is_not_new_every_hour(
    health: dict[str, Any],
) -> None:
    tenant_id, account_id = await _connected()
    health.update(read=True, block="131042")
    await _set(tenant_id, "send_block_code = '131031', send_block_at = now()")
    await whatsapp_meta._queue_missing(tenant_id)
    first = await _account(tenant_id, account_id)
    await whatsapp_meta._queue_missing(tenant_id)
    again = await _account(tenant_id, account_id)
    assert first.send_block_code == "131042"
    assert (again.send_block_at, again.payment_error_at) == (
        first.send_block_at,
        first.payment_error_at,
    )


# --- a paused message -----------------------------------------------------------------------


async def _paused(tenant_id: UUID, account_id: UUID, title: str, event: str = "PAUSED") -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE whatsapp_templates SET meta_template_id = '4242' "
                "WHERE purpose = 'missed_call' AND language = 'en'"
            )
        )
    value = {
        "event": event,
        "message_template_id": 4242,
        "message_template_name": "whyb_missed_call",
        "message_template_language": "en",
        "reason": "NONE",
        "other_info": {"title": title, "description": "words"},
    }
    await _report(tenant_id, account_id, "message_template_status_update", value)


async def _queued_check(tenant_id: UUID) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = 'check_whatsapp_template' "
                    "AND payload->>'tenant_id' = :t AND payload ? 'paused_at'"
                ),
                {"t": str(tenant_id)},
            )
        ).all()
    ((payload,),) = rows
    return dict(payload)


@pytest.mark.parametrize("event", ["PAUSED", "APPROVED", "UNPAUSED"])
async def test_a_pause_is_over_when_meta_says_unpause_whatever_event_names_it(
    health: dict[str, Any], event: str
) -> None:
    tenant_id, account_id = await _connected(templates={"en": "approved"})
    await _paused(tenant_id, account_id, "FIRST_PAUSE")
    assert await _state(tenant_id) == "paused"
    await _paused(tenant_id, account_id, "UNPAUSE", event)
    assert await _state(tenant_id) == "ready"


async def test_a_pause_whose_end_is_never_reported_is_asked_about(
    health: dict[str, Any], alarms: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    due: list[datetime] = []
    words = iter(["PAUSED", "APPROVED"])

    async def later(_job: str, _payload: dict[str, Any], **kw: Any) -> str:
        due.append(kw["_defer_until"])
        return "id"

    async def status(**_: Any) -> tuple[str, None]:
        return next(words), None

    monkeypatch.setattr(whatsapp_meta, "enqueue", later)
    monkeypatch.setattr(graph, "template_status", status)
    tenant_id, account_id = await _connected(templates={"en": "approved"})
    await _paused(tenant_id, account_id, "FIRST_PAUSE")
    alarms.clear()
    payload = await _queued_check(tenant_id)
    assert await whatsapp_meta.check_whatsapp_template({}, payload) == "scheduled"
    wait = due[0] - datetime.now(UTC)
    assert timedelta(hours=2, minutes=58) < wait <= timedelta(hours=3), "Meta's first pause"

    async with tenant_session(tenant_id) as session:
        moved = (
            await session.execute(
                text(
                    "UPDATE whatsapp_templates SET decided_at = decided_at - interval '4 hours' "
                    "WHERE status = 'paused' RETURNING decided_at"
                )
            )
        ).scalar_one()
    payload["paused_at"] = moved.isoformat()
    assert await whatsapp_meta.check_whatsapp_template({}, payload) == "still_paused"
    assert await _state(tenant_id) == "paused"
    assert await whatsapp_meta.check_whatsapp_template({}, payload) == "approved"
    assert await _state(tenant_id) == "ready"
    assert await whatsapp_meta.check_whatsapp_template({}, payload) == "settled"
    assert alarms == []


# --- the owner is told ----------------------------------------------------------------------


async def _told(tenant_id: UUID) -> list[tuple[str, str | None]]:
    async with tenant_session(tenant_id) as session:
        queue = await attention_queue(session)
        feed = await bell.feed(session, tenant_id=tenant_id, user_id=None, limit=50)
    items = [i for i in queue["items"] if i["kind"] == "whatsapp_stopped"]
    on_bell = [i.title for i in feed.items if i.kind == "whatsapp_stopped"]
    assert sorted(on_bell) == sorted(i["title"] for i in items), "the bell says the same"
    return [(i["title"], i["rule"]) for i in items]


async def test_the_owner_is_told_what_stopped_their_whatsapp_until_it_is_over() -> None:
    tenant_id, _ = await _connected()
    assert await _told(tenant_id) == []
    for change, title, rule in (
        ("token_invalid_at = now()", "WhatsApp is not sending", "whatsapp_reconnect"),
        ("payment_error_at = now()", "Meta could not take payment", "whatsapp_payment"),
        (
            "status = 'needs_attention', account_alert = 'DISABLE', account_alert_at = now()",
            "WhatsApp is not sending",
            "whatsapp_stopped",
        ),
        (
            "status = 'needs_attention', setup_error = 'whatsapp_register_failed'",
            "WhatsApp is not sending",
            "whatsapp_setup",
        ),
        (
            "send_block_code = '131031', send_block_at = now()",
            "WhatsApp is not sending",
            "whatsapp_stopped",
        ),
    ):
        await _set(tenant_id, change)
        assert await _told(tenant_id) == [(title, rule)], change
        await _set(
            tenant_id,
            "token_invalid_at = NULL, payment_error_at = NULL, status = 'connected', "
            "account_alert = NULL, setup_error = NULL, send_block_code = NULL",
        )
    assert await _told(tenant_id) == []
    await _set(tenant_id, "token_expires_at = now() + interval '2 days'")
    ((title, rule),) = await _told(tenant_id)
    assert title.startswith("WhatsApp stops on ") and rule == "whatsapp_expiring"


@pytest.mark.parametrize(
    ("held", "rule"),
    [
        ("rejected", "whatsapp_refused"),
        ("deleted", "whatsapp_removed"),
        ("submit_failed", "whatsapp_unsent"),
        ("pending", None),
        ("paused", None),
    ],
)
async def test_a_message_that_cannot_go_is_told_only_while_it_is_switched_on(
    held: str, rule: str | None
) -> None:
    tenant_id, _ = await _connected(templates={"en": held}, messages=("missed_call",))
    assert await _told(tenant_id) == []
    await switch(tenant_id, "missed_call")
    expected = [] if rule is None else [("“Missed your call” is not going out", rule)]
    assert await _told(tenant_id) == expected


async def test_one_client_is_never_told_of_anothers() -> None:
    mine, _ = await _connected()
    other, _ = await _connected()
    await _set(other, "token_invalid_at = now()")
    assert await _told(mine) == [] and len(await _told(other)) == 1


# --- a dead key during a call ----------------------------------------------------------------


@pytest.mark.parametrize(
    ("status", "body", "outcome"),
    [
        (401, {"error": {"code": 190}}, "auth_failed"),
        (400, {"error": {"code": 190}}, "auth_failed"),
        (400, {"error": {"code": 131026}}, "http_400"),
    ],
)
async def test_a_dead_key_met_on_a_call_is_the_connections_fault(
    monkeypatch: pytest.MonkeyPatch, status: int, body: dict[str, Any], outcome: str
) -> None:
    tenant_id, account_id = await _connected()
    credential = (await _account(tenant_id, account_id)).credential_id

    async def allowed(*_: Any, **kw: Any) -> str:
        return str(kw["recipient_e164"])

    async def answer(*_: Any, **__: Any) -> httpx.Response:
        return httpx.Response(status, json=body)

    monkeypatch.setattr(wa, "assert_recipient_may_be_messaged", allowed)
    monkeypatch.setattr(execution, "_send", answer)
    tool = LoadedTool(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        agent_id=uuid.uuid4(),
        kind="whatsapp",
        provider="meta_cloud",
        name="send_details",
        description="Send the details.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=credential,
        config={"recipient_param": "to", "template": "details", "language": "en"},
        params=[{"name": "to", "source": "lead_var", "lead_var": "caller_phone"}],
    )
    async with tenant_session(tenant_id) as session:
        result = await execution.execute_action(
            session,
            tool=tool,
            received={},
            source="in_call",
            audit=False,
            call=CallFacts(call_ref="c1", caller_e164="+919811100002", direction="inbound"),
        )
    assert (result.ok, result.status) == (False, outcome)
    rules = [rule for _, rule in await _told(tenant_id)]
    assert rules == (["whatsapp_reconnect"] if outcome == "auth_failed" else [])


async def test_one_dead_key_is_told_once_under_the_action_that_met_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, account_id = await _connected()
    await _set(tenant_id, "token_invalid_at = now()")
    credential = (await _account(tenant_id, account_id)).credential_id
    met = attention._Stopped(
        str(credential), "WhatsApp stopped working", ["Asha"], datetime.now(UTC), []
    )

    async def stopped(_session: Any) -> list[attention._Stopped]:
        return [met]

    monkeypatch.setattr(attention, "_stopped_accounts", stopped)
    async with tenant_session(tenant_id) as session:
        items = (await attention_queue(session))["items"]
    assert [i["title"] for i in items] == ["WhatsApp stopped working"]
