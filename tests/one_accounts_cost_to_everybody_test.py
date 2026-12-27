"""What one account can make us spend stays its own trouble.

`ai_quota.PLATFORM_AI_BRAKE_INR` pauses AI help for every account until the month ends, so whatever
we pay for ourselves needs a bound of the account's own in front of it.
"""

from __future__ import annotations

import json
from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.billing import ai_quota
from apps.api.billing.models import (
    ASSIST_FEATURE_CALL_LANGUAGE,
    ASSIST_FEATURE_FIELD_SUGGESTIONS_ABSORBED,
    ASSIST_FEATURE_STANDBY,
    ASSIST_FEATURE_UNUSED,
)
from apps.api.copilot.fair_use import require_copilot_fair_use
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.main import app
from apps.api.teach import teaching
from apps.workers import caller_help, field_suggestions
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.api_security_test import _make_tenant

pytestmark = [pytest.mark.rls]


async def _spent(tenant_id: UUID, inr: Decimal, *, ago: str = "0 hours", **meta: str) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO usage_events (id, tenant_id, unit_type, qty, unit_cost_paid, ref, "
                "meta, occurred_at) VALUES (:id, :tid, 'ai_assist_ktok_in', :qty, 1, :ref, "
                "CAST(:meta AS jsonb), now() - CAST(:ago AS interval))"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "qty": inr,
                "ref": ai_quota.new_assist_ref(),
                "meta": json.dumps(meta),
                "ago": ago,
            },
        )


async def _refusals(tenant_id: UUID) -> tuple[str | None, str | None]:
    """What the dashboard's AI and Pip answer this account now."""
    said: list[str | None] = []
    for gate in (ai_quota.require_ai_assist, require_copilot_fair_use):
        async with tenant_session(tenant_id) as session:
            try:
                await gate(session, tenant_id=tenant_id)
            except ProblemError as refused:
                said.append(refused.code)
            else:
                said.append(None)
    return said[0], said[1]


@pytest.mark.parametrize(
    "meta",
    [
        {"feature": ASSIST_FEATURE_UNUSED, "unused_for": "copilot"},
        {"feature": ASSIST_FEATURE_STANDBY, "standby_for": "script_draft"},
        {"feature": ASSIST_FEATURE_FIELD_SUGGESTIONS_ABSORBED},
    ],
    ids=["wasted answers", "the standby model", "a trial's free checks"],
)
async def test_an_accounts_free_answers_end_for_the_day_and_nobody_elses_do(
    meta: dict[str, str],
) -> None:
    busy, _, _ = await _make_tenant("owner")
    other, _, _ = await _make_tenant("owner")
    below = ai_quota.OWN_COST_DAILY_INR - 1
    await _spent(busy, below, **meta)
    assert await _refusals(busy) == (None, None)
    await _spent(busy, Decimal(1), **meta)
    assert await _refusals(busy) == ("ai_help_day_used", "copilot_daily_limit_reached")
    assert await _refusals(other) == (None, None)
    for worker in (caller_help, field_suggestions):
        assert await worker._blocked(busy, absorbed=True) is True
        assert await worker._blocked(other, absorbed=True) is False


async def test_yesterdays_and_what_follows_a_call_do_not_count() -> None:
    account, _, _ = await _make_tenant("owner")
    whole = ai_quota.OWN_COST_DAILY_INR
    await _spent(account, whole, ago="25 hours", feature=ASSIST_FEATURE_UNUSED)
    await _spent(
        account, whole, feature=ASSIST_FEATURE_UNUSED, unused_for=ASSIST_FEATURE_CALL_LANGUAGE
    )
    await _spent(account, whole, feature=ASSIST_FEATURE_CALL_LANGUAGE)
    assert await _refusals(account) == (None, None)


async def test_the_voice_notes_one_account_has_heard_in_a_day_are_bounded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stored: list[str] = []

    async def keep(*, key: str, data: bytes, content_type: str) -> None:
        stored.append(key)

    monkeypatch.setattr("apps.workers.storage.store_kb_object", keep)
    monkeypatch.setattr(teaching, "VOICE_NOTES_PER_DAY", 2, raising=False)

    async def record(slug: str, token: str) -> tuple[int, str]:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
            answered = await http.post(
                "/v1/kb/teach/upload",
                data={"kind": "voice"},
                files={"file": ("note.webm", b"sound", "audio/webm")},
                headers={"Authorization": f"Bearer {token}", "X-Org-Slug": slug},
            )
        return answered.status_code, str(answered.json().get("type", "")).rsplit("/", 1)[-1]

    tenant_id, slug, token = await _make_tenant("owner")
    assert [(await record(slug, token))[0] for _ in range(2)] == [201, 201]
    assert await record(slug, token) == (429, "teach_voice_daily_cap")
    assert len(stored) == 2, "the refused note is not kept"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE kb_teachings SET created_at = created_at - interval '25 hours'")
        )
    assert (await record(slug, token))[0] == 201
