"""A webhook is told "already taken" only once its work is queued or done.

The receivers in the api commit their claim before they queue its job. A process that dies between
the two leaves a claim nobody is working on, and the sender's next try is what brings the event
back: answered 200 as a repeat, it would never be sent again.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Awaitable, Callable
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from apps.api.appointments import calendar_sync
from apps.api.appointments import hook_routes as calendar_hook
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.ingest import meta
from apps.api.main import app as api_app
from apps.api.notifications import resend_hook_routes
from apps.api.ops import service_hook_routes
from apps.api.reliability.service import (
    CLAIM_LEASE,
    body_hash,
    claim_inbox_event,
    mark_inbox_enqueued,
)
from apps.api.whatsapp import hook_routes
from apps.api.whatsapp.webhooks import extract_events
from redis.exceptions import RedisError
from sqlalchemy import text
from tests.meta_lead_ads_test import (
    _daytime,  # noqa: F401 — the autouse clock fixture; the gate refuses to dial at night
    _notification,
    _retriever,
    _tenant_with_meta_source,
    _wire,
)
from tests.meta_lead_ads_test import _signed as _lead_signed
from tests.resend_bounces_test import SECRET as RESEND_SECRET
from tests.resend_bounces_test import _address, _payload
from tests.resend_bounces_test import _signed as _resend_signed
from tests.whatsapp_embedded_signup_test import APP_SECRET, _delivery, _signed, _waba

Post = Callable[[], Awaitable[httpx.Response]]


async def _claimed_by_one_that_died(provider: str, key: str, digest: str) -> UUID:
    async with untenanted_session() as session:
        claim = await claim_inbox_event(
            session, provider=provider, event_key=key, payload_hash=digest
        )
    assert claim.state == "claimed"
    return claim.row_id


async def _lease_over(row_id: UUID) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE webhook_inbox_events SET updated_at = now() - :age WHERE id = :id"),
            {"age": CLAIM_LEASE * 2, "id": row_id},
        )


def _posts(path: str, body: bytes, headers: dict[str, str]) -> Post:
    async def post() -> httpx.Response:
        transport = httpx.ASGITransport(app=api_app)
        async with httpx.AsyncClient(transport=transport, base_url="http://api.test") as http:
            return await http.post(path, content=body, headers=headers)

    return post


def _queue(monkeypatch: pytest.MonkeyPatch, module: Any) -> list[dict[str, Any]]:
    queued: list[dict[str, Any]] = []

    async def enqueue(job: str, payload: dict[str, Any], **_: Any) -> str:
        queued.append(payload)
        return job

    monkeypatch.setattr(module, "enqueue", enqueue)
    return queued


async def test_a_repeat_in_hand_is_told_apart_from_one_that_is_queued() -> None:
    key = _address()
    row = await _claimed_by_one_that_died("in-hand-test", key, "h")

    async def again() -> tuple[str, bool]:
        async with untenanted_session() as session:
            claim = await claim_inbox_event(
                session, provider="in-hand-test", event_key=key, payload_hash="h"
            )
        assert claim.row_id == row
        return claim.state, claim.in_hand

    assert await again() == ("duplicate", True)
    async with untenanted_session() as session:
        await mark_inbox_enqueued(session, row_id=row)
    assert await again() == ("duplicate", False)


async def test_a_bounce_whose_receiver_died_is_asked_for_until_it_is_queued(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "resend_webhook_secret", RESEND_SECRET)
    queued = _queue(monkeypatch, resend_hook_routes)
    body = json.dumps(_payload("email.bounced", _address())).encode()
    headers = _resend_signed(body)
    post = _posts(resend_hook_routes.PATH, body, headers)
    row = await _claimed_by_one_that_died(
        "resend", headers["svix-id"], hashlib.sha256(body).hexdigest()
    )
    assert (await post()).status_code == 503
    assert queued == []
    await _lease_over(row)
    assert (await post()).json() == {"accepted": True, "duplicate": False}
    assert (await post()).json() == {"accepted": True, "duplicate": True}
    assert len(queued) == 1


async def test_a_service_word_whose_receiver_died_is_asked_for_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "cloudflare_webhook_secret", "ours")
    monkeypatch.setattr(
        service_hook_routes,
        "from_cloudflare",
        lambda _: service_hook_routes.Told("r2", "low", "2026-12-31T10:00:00+05:30", "x"),
    )
    queued = _queue(monkeypatch, service_hook_routes)
    body = json.dumps({"text": _address()}).encode()
    digest = hashlib.sha256(body).hexdigest()
    post = _posts("/hooks/v1/cloudflare", body, {"cf-webhook-auth": "ours"})
    row = await _claimed_by_one_that_died("cloudflare", digest, digest)
    assert (await post()).status_code == 503
    await _lease_over(row)
    assert (await post()).json()["duplicate"] is False
    assert len(queued) == 1


async def test_one_whatsapp_event_in_hand_does_not_hold_back_the_others(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "meta_app_secret", APP_SECRET)
    queued = _queue(monkeypatch, hook_routes)
    delivery = _delivery(_waba())
    body = json.dumps(delivery).encode()
    keys = [event.key() for event in extract_events(delivery)]
    post = _posts("/hooks/v1/meta/whatsapp", body, _signed(body))
    row = await _claimed_by_one_that_died(hook_routes.INBOX_PROVIDER, keys[0], keys[0])
    assert (await post()).status_code == 503
    assert len(queued) == len(keys) - 1
    await _lease_over(row)
    assert (await post()).json() == {"received": len(keys), "accepted": 1, "duplicate": 1}
    assert len(queued) == len(keys)


async def test_a_lead_whose_receiver_died_is_deferred_and_lands(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent, webhook_id = await _tenant_with_meta_source()
    _wire(monkeypatch, _retriever(phone="9876512302", name="In Hand", consent=None))
    notification = _notification(leadgen_id="900000000000778")
    raw, headers = _lead_signed(notification)
    (told,) = meta.extract_lead_notifications(notification)
    post = _posts(f"/hooks/v1/ingest/meta/{webhook_id}", raw, headers)
    row = await _claimed_by_one_that_died(
        meta.inbox_provider(webhook_id), told.leadgen_id, body_hash(told.provenance())
    )
    assert (await post()).status_code == 503
    await _lease_over(row)
    assert (await post()).json()["accepted"] == 1
    async with tenant_session(tenant_id) as session:
        assert (await session.execute(text("SELECT count(*) FROM leads"))).scalar() == 1


async def test_a_calendar_notice_the_queue_did_not_take_is_asked_for_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def ours(*_: Any, **__: Any) -> UUID:
        return uuid4()

    async def away(*_: Any, **__: Any) -> str:
        raise RedisError

    monkeypatch.setattr(calendar_sync, "channel_named", ours)
    monkeypatch.setattr(calendar_hook, "enqueue", away)
    told = await _posts(
        calendar_sync.HOOK_PATH,
        b"",
        {
            "X-Goog-Channel-ID": str(uuid4()),
            "X-Goog-Channel-Token": calendar_sync.token_for(uuid4(), "s"),
            "X-Goog-Resource-State": "exists",
        },
    )()
    assert told.status_code == 503
    assert told.json()["type"].endswith("calendar_notice_not_queued")
