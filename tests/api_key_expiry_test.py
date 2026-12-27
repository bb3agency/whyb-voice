"""An owner hears that an API key their software uses is about to stop, before it does."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.api_keys.service import RENEW_FROM
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import api_key_expiry
from sqlalchemy import text
from tests.api_keys_test import make_key
from tests.lead_dial_routes_test import _dialable_tenant


async def _key(*, lapses_in: timedelta, used_ago: timedelta | None) -> tuple[uuid.UUID, uuid.UUID]:
    tenant_id, _agent, slug, headers = await _dialable_tenant()
    await make_key(headers, slug)
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        key_id = (
            await session.execute(
                text(
                    "UPDATE api_keys SET created_at = :made, expires_at = :exp, "
                    "last_used_at = :used RETURNING id"
                ),
                {
                    "made": now - timedelta(days=80),
                    "exp": now + lapses_in,
                    "used": now - used_ago if used_ago is not None else None,
                },
            )
        ).scalar_one()
    return tenant_id, key_id


async def _promise(tenant_id: uuid.UUID, *, later: timedelta = timedelta()) -> int:
    async with tenant_session(tenant_id) as session:
        return await api_key_expiry.promise_notices(
            session, tenant_id=tenant_id, now=datetime.now(UTC) + later
        )


@pytest.mark.parametrize(
    ("lapses_in", "used_ago", "told"),
    [
        (timedelta(days=10), timedelta(days=1), 1),
        (timedelta(days=30), timedelta(days=1), 0),
        (timedelta(days=-1), timedelta(days=2), 0),
        # Nothing depends on it.
        (timedelta(days=10), timedelta(days=60), 0),
        (timedelta(days=10), None, 0),
    ],
)
async def test_only_a_key_in_use_that_is_about_to_lapse_is_announced(
    lapses_in: timedelta, used_ago: timedelta | None, told: int
) -> None:
    tenant_id, _key_id = await _key(lapses_in=lapses_in, used_ago=used_ago)
    assert await _promise(tenant_id) == told
    assert await _promise(tenant_id) == 0, "the next day promises it no second time"


async def test_a_key_still_not_renewed_is_announced_once_more_in_its_last_days() -> None:
    tenant_id, _key_id = await _key(lapses_in=timedelta(days=10), used_ago=timedelta(days=1))
    assert await _promise(tenant_id) == 1
    assert await _promise(tenant_id, later=timedelta(days=4)) == 0
    assert await _promise(tenant_id, later=timedelta(days=8)) == 1
    assert await _promise(tenant_id, later=timedelta(days=9)) == 0


class _Mail:
    name = "recorded"

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    def send(self, **kwargs: Any) -> bool:
        self.sent.append(kwargs)
        return True


async def test_the_owner_is_told_by_email_and_on_the_bell_and_not_after_renewing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mail = _Mail()
    monkeypatch.setattr(api_key_expiry, "get_transport", lambda _purpose=None: mail)
    tenant_id, key_id = await _key(lapses_in=timedelta(days=10), used_ago=timedelta(days=1))
    payload = {"tenant_id": str(tenant_id), "key_id": str(key_id)}

    assert await api_key_expiry.notify_api_key_expiring({"job_try": 1}, payload) == "sent"
    assert "n8n box" in mail.sent[0]["subject"]
    assert "/integrations/developers" in mail.sent[0]["body"]
    async with untenanted_session() as session:
        (bell,) = (
            await session.execute(
                text("SELECT message FROM platform_announcements WHERE target_tenant_id = :t"),
                {"t": tenant_id},
            )
        ).scalars()
    assert "n8n box" in bell and "Renew it" in bell

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE api_keys SET expires_at = now() + make_interval(days => :d)"),
            {"d": RENEW_FROM.days + 60},
        )
    mail.sent.clear()
    said = await api_key_expiry.notify_api_key_expiring({"job_try": 1}, payload)
    assert said == "nothing_to_tell" and mail.sent == []


def test_a_long_name_never_costs_the_owner_the_notice() -> None:
    said = api_key_expiry.in_app_message("K" * 400, datetime.now(UTC))
    assert len(said) <= api_key_expiry.MAX_MESSAGE_CHARS and said.endswith("software working.")
