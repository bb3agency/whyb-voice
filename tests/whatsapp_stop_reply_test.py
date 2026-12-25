"""A person who answers a business's WhatsApp message with STOP is not messaged again."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.compliance.consent import read_messaging_consent, record_messaging_consent
from apps.api.db.session import tenant_session
from apps.api.whatsapp.webhooks import extract_events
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
)
OTHERS = (
    {"type": "text", "text": {"body": "Does the bus stop near your shop?"}},
    {"type": "text", "text": {"body": "ok 👍"}},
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
