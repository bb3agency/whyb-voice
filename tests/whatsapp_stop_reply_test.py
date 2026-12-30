"""A person who answers a business's WhatsApp message with STOP is not messaged again."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.compliance.consent import read_messaging_consent, record_messaging_consent
from apps.api.db.session import tenant_session
from apps.api.whatsapp.webhooks import extract_events, message_ref
from apps.workers import whatsapp_meta
from sqlalchemy import text
from tests.whatsapp_client_screen_test import (
    _client,
    _connected,
    _entry,
    _ingest,
    fake_graph,  # noqa: F401
    meta_app,  # noqa: F401
)

PHONE = "+919876512345"


def _message(at: datetime, **content: Any) -> dict[str, Any]:
    return {
        "metadata": {"phone_number_id": "555000111"},
        "messages": [
            {"from": PHONE[1:], "id": "wamid.x", "timestamp": str(int(at.timestamp())), **content}
        ],
    }


STOPS = (
    {"type": "text", "text": {"body": " STOP. "}},
    {"type": "button", "button": {"text": "Unsubscribe", "payload": "Unsubscribe"}},
    {"type": "interactive", "interactive": {"button_reply": {"id": "1", "title": "Opt-out"}}},
    {"type": "text", "text": {"body": "STOP 🙏"}},
    {"type": "text", "text": {"body": "Stop…"}},
    {"type": "text", "text": {"body": "Please stop"}},
    {"type": "text", "text": {"body": "stop pls ✋🏽"}},
)
OTHERS = (
    {"type": "text", "text": {"body": "Does the bus stop near your shop?"}},
    {"type": "text", "text": {"body": "ok 👍"}},
    {"type": "text", "text": {"body": "please 🙏"}},
    {"type": "text", "text": {"body": "stop వద్దు"}},
    {"type": "text", "text": "stop"},
    {"type": "image", "image": {"id": "1"}},
)


@pytest.mark.parametrize("content", [*STOPS, *OTHERS])
def test_only_a_message_that_is_nothing_but_a_stop_counts(content: dict[str, Any]) -> None:
    [event] = extract_events(_entry("messages", _message(datetime.now(UTC), **content)))
    assert (event.detail.get("stop") == "yes") == (content in STOPS)
    assert "shop" not in json.dumps(event.payload()), "what was written goes no further"


async def _opted_in() -> tuple[uuid.UUID, str]:
    tenant_id = await _client()
    _account_id, waba = await _connected(tenant_id)
    async with tenant_session(tenant_id) as session:
        await record_messaging_consent(
            session,
            tenant_id=tenant_id,
            raw_phone=PHONE,
            status="granted",
            source="web_form_optin",
            evidence={"form": "enquiry"},
        )
    return tenant_id, waba


@pytest.mark.usefixtures("meta_app", "fake_graph")
@pytest.mark.parametrize(
    ("content", "sent", "messageable"),
    [
        (STOPS[0], timedelta(seconds=5), False),
        (OTHERS[0], timedelta(seconds=5), True),
        # Meta's repeat of an old one, after the person said yes again.
        (STOPS[0], timedelta(days=-2), True),
    ],
)
async def test_a_stop_ends_the_permission_to_message(
    content: dict[str, Any], sent: timedelta, messageable: bool
) -> None:
    tenant_id, waba = await _opted_in()
    at = datetime.now(UTC) + sent
    value = _message(at, **content)
    await _ingest(_entry("messages", value, waba=waba, at=int(at.timestamp())))
    async with tenant_session(tenant_id) as session:
        held = await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=PHONE)
    assert held.messageable is messageable


@pytest.mark.usefixtures("meta_app", "fake_graph")
@pytest.mark.parametrize("known", [True, False])
async def test_a_stop_from_somebody_meta_gives_no_number_for_is_theirs(known: bool) -> None:
    """A person who writes under a WhatsApp username: Meta leaves their number out and says which
    message they answered.

    FAILS IF: their STOP is dropped, and the business goes on messaging them."""
    tenant_id, waba = await _opted_in()
    at = datetime.now(UTC) + timedelta(seconds=5)
    async with tenant_session(tenant_id) as session:
        agent = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        lead = uuid.uuid4()
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status) "
                "VALUES (:id, :tid, :agent, :phone, 'manual', 'new')"
            ),
            {"id": lead, "tid": tenant_id, "agent": agent, "phone": PHONE},
        )
        await session.execute(
            text(
                "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor) VALUES "
                "(:id, :tid, :lead, 'notification', jsonb_build_object('channel', 'whatsapp', "
                "'kind', 'client_follow_up', 'status', 'sent', 'message_ref', "
                "CAST(:ref AS text)), 'system')"
            ),
            {
                "id": uuid.uuid4(),
                "tid": tenant_id,
                "lead": lead,
                "ref": message_ref("wamid.ours" if known else "wamid.another"),
            },
        )
    value = _message(at, **STOPS[1], context={"id": "wamid.ours", "from": "919800000000"})
    del value["messages"][0]["from"]
    value["messages"][0]["from_user_id"] = "IN.1234567890"
    await _ingest(_entry("messages", value, waba=waba, at=int(at.timestamp())))
    async with tenant_session(tenant_id) as session:
        held = await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=PHONE)
    assert held.messageable is not known


def test_a_message_that_names_nobody_at_all_is_left() -> None:
    value = _message(datetime.now(UTC), **STOPS[0])
    del value["messages"][0]["from"]
    assert [e.kind for e in extract_events(_entry("messages", value))] == ["activity"]


@pytest.mark.usefixtures("meta_app", "fake_graph")
async def test_a_stop_that_could_not_be_written_is_tried_until_it_is(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: three tries that failed end it, and the business goes on messaging them."""
    tenant_id, waba = await _opted_in()
    at = datetime.now(UTC) + timedelta(seconds=5)
    [event] = extract_events(
        _entry("messages", _message(at, **STOPS[0]), waba=waba, at=int(at.timestamp()))
    )
    kept: list[tuple[dict[str, Any], timedelta]] = []

    async def queue(_job: str, payload: dict[str, Any], **more: Any) -> str:
        kept.append((payload, more["_defer_by"]))
        return "kept"

    async def down(*_args: Any, **_more: Any) -> None:
        raise ConnectionError

    monkeypatch.setattr(whatsapp_meta, "enqueue", queue)
    last = {"job_try": whatsapp_meta.WORKER_MAX_TRIES}
    with monkeypatch.context() as broken:
        broken.setattr(whatsapp_meta, "_withdraw_messages", down)
        assert await whatsapp_meta.ingest_whatsapp_event(last, {"event": event.payload()}) == "kept"
        [(payload, wait)] = kept
        assert wait == timedelta(minutes=30)
        over = {**payload, "round": 48}
        assert await whatsapp_meta.ingest_whatsapp_event(last, over) == "abandoned"
    await whatsapp_meta.ingest_whatsapp_event({"job_try": 1}, payload)
    async with tenant_session(tenant_id) as session:
        held = await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=PHONE)
    assert not held.messageable
