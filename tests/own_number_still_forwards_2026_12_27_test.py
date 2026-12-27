"""An owner whose own shop number forwards to ours is told to switch that off whenever our number
stops answering: with the account closed, the number held or given up, or the credit gone, their
callers still arrive here, and nothing we do can end a setting on their phone."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import number_holds as holds
from apps.api.db.session import tenant_session
from apps.api.forwarding.switch_off import how_to_switch_off
from apps.workers import account_closure, number_holds, wallet_alerts
from sqlalchemy import text
from tests.forwarding_fixtures import add_line, give_whyb_number, make_client, switch_on

EVERYTHING_OFF = "##002#"


class _Mail:
    def __init__(self) -> None:
        self.bodies: list[str] = []

    def send(self, *, body: str, **_: Any) -> bool:
        self.bodies.append(body)
        return True


async def _shop(monkeypatch: pytest.MonkeyPatch, *, forwards: bool) -> tuple[UUID, UUID, _Mail]:
    tenant_id, agent_id, _ = await make_client()
    await switch_on(tenant_id, agent_id)
    number_id, _ = await give_whyb_number(tenant_id, agent_id)
    if forwards:
        await add_line(tenant_id, mode="all_calls", ring_seconds=0)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE organizations SET billing_email = 'owner@example.com', "
                "plan_tier = 'prepaid' WHERE id = :t"
            ),
            {"t": tenant_id},
        )
    mail = _Mail()
    for job in (account_closure, number_holds, wallet_alerts):
        monkeypatch.setattr(job, "get_transport", lambda _purpose: mail)
    return tenant_id, number_id, mail


async def _hold(tenant_id: UUID, number_id: UUID) -> UUID:
    hold_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO phone_number_holds (id, tenant_id, number_id, reason, release_at, "
                "created_at, updated_at) VALUES (:id, :t, :n, 'wallet_negative', "
                "now() + interval '20 days', now(), now())"
            ),
            {"id": hold_id, "t": tenant_id, "n": number_id},
        )
    return hold_id


@pytest.mark.parametrize("forwards", [True, False])
async def test_every_email_that_our_number_stops_says_how_to_stop_forwarding(
    monkeypatch: pytest.MonkeyPatch, forwards: bool
) -> None:
    tenant_id, number_id, mail = await _shop(monkeypatch, forwards=forwards)
    hold_id = str(await _hold(tenant_id, number_id))

    async def no_trial(*_: Any, **__: Any) -> bool:
        return False

    monkeypatch.setattr(wallet_alerts, "trial_billing_active", no_trial)
    empty = {
        "tenant_id": str(tenant_id),
        "level": wallet_alerts.WALLET_LEVEL_EMPTY,
        "balance_inr": str(Decimal("-0.40")),
    }
    assert await wallet_alerts.notify_low_balance({}, empty) == "sent"
    for event in (holds.NOTICE_HELD, holds.NOTICE_REMINDER, holds.NOTICE_RELEASED):
        told = {"tenant_id": str(tenant_id), "event": event, "hold_ids": [hold_id]}
        assert await number_holds.notify_number_hold({}, told) == "sent"
    closed = {"tenant_id": str(tenant_id), "event": "closed", "erase_on": "2027-01-26"}
    await account_closure.notify_account_closed({}, closed)

    assert len(mail.bodies) == 5
    assert [EVERYTHING_OFF in body for body in mail.bodies] == [forwards] * 5


async def test_an_account_opened_again_is_not_told_to_stop_forwarding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, mail = await _shop(monkeypatch, forwards=True)
    back = {"tenant_id": str(tenant_id), "event": "restored"}
    await account_closure.notify_account_closed({}, back)
    assert len(mail.bodies) == 1 and EVERYTHING_OFF not in mail.bodies[0]


@pytest.mark.parametrize(
    ("line_kind", "carrier", "says"),
    [
        ("mobile", "airtel", EVERYTHING_OFF),
        ("mobile", "bsnl", EVERYTHING_OFF),
        ("mobile", "jio", "MyJio app"),
        ("mobile", "other", "Ask your phone company"),
        ("landline", "airtel", "Ask your phone company"),
    ],
)
def test_the_way_to_switch_it_off_is_that_lines_own(
    line_kind: str, carrier: str, says: str
) -> None:
    assert says in how_to_switch_off(line_kind, carrier)
