"""Archiving a campaign calls off the call-backs it promised, and the owner is told how many
before they confirm (D-1218)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.callbacks import service as callbacks
from apps.api.callbacks.routes import _view
from apps.api.campaigns import archive
from apps.api.copilot import console_reads
from apps.api.copilot.campaign_actions import CAMPAIGN_ARCHIVE, CAMPAIGN_RESTORE
from apps.api.copilot.write_tools_test import _actor
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import campaign_archive_notice as notice
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.callback_campaign_hold_test import (  # noqa: F401
    CALLER,
    OTHER,
    _book,
    _campaign,
    _daytime,
    _row,
)
from tests.callback_dispatch_test import _dialable_tenant
from tests.campaign_controls_test import _account, _client

pytestmark = pytest.mark.anyio


async def _promise_on_the_call(tenant_id: uuid.UUID, callback_id: uuid.UUID) -> uuid.UUID:
    """The words the after-call reading leaves on the call a call-back was booked on."""
    async with tenant_session(tenant_id) as session:
        row = await session.execute(
            text(
                "UPDATE calls c SET outcome_tag = 'call_back_booked', next_step_by = 'business', "
                "next_step = 'Call back booked.' FROM scheduled_callbacks s "
                "WHERE s.id = :i AND c.id = s.source_call_id RETURNING c.id"
            ),
            {"i": callback_id},
        )
        return uuid.UUID(str(row.scalar_one()))


async def _says(tenant_id: uuid.UUID, call_id: uuid.UUID) -> tuple[Any, ...]:
    async with tenant_session(tenant_id) as session:
        row = await session.execute(
            text("SELECT outcome_tag, next_step FROM calls WHERE id = :c"), {"c": call_id}
        )
        return tuple(row.one())


async def _call_offs(tenant_id: uuid.UUID, campaign_id: uuid.UUID) -> int:
    async with untenanted_session() as session:
        return int(
            (
                await session.execute(
                    text(
                        "SELECT count(*) FROM audit_log WHERE tenant_id = :t AND object_id = :o "
                        "AND action = 'callbacks.called_off'"
                    ),
                    {"t": tenant_id, "o": str(campaign_id)},
                )
            ).scalar_one()
        )


@pytest.mark.parametrize("status", ["running", "paused", "completed"])
async def test_the_owner_sees_how_many_and_archiving_calls_them_off(status: str) -> None:
    account = await _account()
    tenant_id, agent_id = account.tenant_id, account.agent_id
    campaign_id = await _campaign(tenant_id, agent_id, status=status)
    other = await _campaign(tenant_id, agent_id, status="running")
    later = datetime.now(UTC) + timedelta(days=1)
    first = await _book(tenant_id, agent_id, campaign_id=campaign_id, requested_at=later)
    second = await _book(
        tenant_id, agent_id, campaign_id=campaign_id, phone=OTHER, requested_at=later
    )
    elsewhere = await _book(
        tenant_id, agent_id, campaign_id=other, phone="+919812345692", requested_at=later
    )
    outside = await _book(
        tenant_id, agent_id, campaign_id=None, phone="+919812345693", requested_at=later
    )
    call_id = await _promise_on_the_call(tenant_id, first)

    async with _client() as client:
        client.headers.update(account.headers)
        before = (await client.get(f"/v1/campaigns/{campaign_id}")).json()
        assert before["call_backs_waiting"] == 2
        done = (await client.post(f"/v1/campaigns/{campaign_id}/archive")).json()
        assert done["call_backs_called_off"] == 2
        again = (await client.post(f"/v1/campaigns/{campaign_id}/archive")).json()
        assert (again["changed"], again["call_backs_called_off"]) == (False, 0)
        back = (await client.post(f"/v1/campaigns/{campaign_id}/restore")).json()
        assert (back["changed"], back["call_backs_called_off"]) == (True, 0)
        after = (await client.get(f"/v1/campaigns/{campaign_id}")).json()
        assert after["call_backs_waiting"] == 0

    for callback_id in (first, second):
        row = await _row(tenant_id, callback_id)
        assert row["status"] == "cancelled", "Restore does not bring it back"
        assert _view(row).explanation == "Its campaign was archived."
    assert await _says(tenant_id, call_id) == ("answered", None)
    for callback_id in (elsewhere, outside):
        assert (await _row(tenant_id, callback_id))["status"] == "scheduled"
    assert await _call_offs(tenant_id, campaign_id) == 1
    async with tenant_session(tenant_id) as session:
        listing = await console_reads._callbacks_list(session, None, {})  # type: ignore[arg-type]
    assert "Its campaign was archived." in listing


async def test_a_call_back_booked_after_its_campaign_was_put_away_is_not_rung() -> None:
    """A call already on when the campaign is archived finishes, and may still promise one."""
    tenant_id, agent_id = await _dialable_tenant()
    campaign_id = await _campaign(tenant_id, agent_id, status="completed")
    async with tenant_session(tenant_id) as session:
        await archive.archive_campaign(session, campaign_id=campaign_id, by=None, realm="client")
    due = datetime.now(UTC) - timedelta(minutes=1)
    callback_id = await _book(tenant_id, agent_id, campaign_id=campaign_id, requested_at=due)
    async with tenant_session(tenant_id) as session:
        assert await callbacks.claim_due(session, limit=5) == []
    outcome = await dispatch_due_callbacks(tenant_id, slots=5)
    assert (outcome["dialled"], outcome["settled"]) == (0, 1), outcome
    row = await _row(tenant_id, callback_id)
    assert row["last_refusal_rule"] == callbacks.CAMPAIGN_ARCHIVED_RULE


@pytest.mark.parametrize(
    ("waiting", "off", "back"),
    [
        (0, "", ""),
        (1, "The call-back it promised is called off.", "The call-back does not come back."),
        (2, "The 2 call-backs it promised are called off.", "The call-backs do not come back."),
    ],
)
async def test_pips_card_says_how_many_before_the_owner_confirms(
    waiting: int, off: str, back: str
) -> None:
    tenant_id, agent_id = await _dialable_tenant()
    campaign_id = await _campaign(tenant_id, agent_id, status="paused")
    for phone in (CALLER, OTHER)[:waiting]:
        await _book(
            tenant_id,
            agent_id,
            campaign_id=campaign_id,
            phone=phone,
            requested_at=datetime.now(UTC) + timedelta(days=1),
        )
    args = {"campaign_id": str(campaign_id)}
    actor = _actor(tenant_id, uuid.uuid4())
    async with tenant_session(tenant_id) as session:
        plan = await CAMPAIGN_ARCHIVE.plan(session, actor, args)
        assert off in plan.summary and str(plan.reversal).endswith(back)
        assert ("call-back" in plan.summary) is bool(waiting)
        assert (await CAMPAIGN_ARCHIVE.execute(session, actor, args)).applied
        assert await callbacks.waiting_of_campaign(session, campaign_id) == 0
        restore = await CAMPAIGN_RESTORE.plan(session, actor, args)
    assert "Call-backs called off when it was archived do not come back." in restore.summary


def test_the_client_hears_of_them_when_our_team_archived_it() -> None:
    def said(call_backs: int) -> str:
        return notice.compose(
            event=notice.EVENT_ARCHIVED,
            business="Controls Motors",
            campaign="Service due",
            reason="Asked by phone",
            slug="controls",
            call_backs=call_backs,
        ).text

    assert "call-back" not in said(0)
    assert "The call-back it had promised was called off, and Restore does not bring it back." in (
        " ".join(said(1).split())
    )
    assert "The 3 call-backs it had promised were called off" in " ".join(said(3).split())
