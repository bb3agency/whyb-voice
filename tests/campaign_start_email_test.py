"""The email about a planned campaign start that did not happen (D-1217)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.campaigns import scheduling
from apps.api.core.errors import ProblemError
from apps.api.core.queue import WORKER_MAX_TRIES
from apps.api.db.session import tenant_session
from apps.api.notifications.campaign_not_started import JOB
from apps.workers import notifications
from arq import Retry
from sqlalchemy import text
from tests.campaign_controls_test import Account, _campaign
from tests.campaign_journey_2026_12_25_test import (  # noqa: F401
    _daytime,
    _due,
    _fire,
    _leave_the_platform_quiet,
    _plan_start,
    _ready,
    _repeat,
    _set,
)
from tests.notification_preferences_test import _save, _Sent

pytestmark = [pytest.mark.rls]


@pytest.fixture
def mailbox(monkeypatch: pytest.MonkeyPatch) -> _Sent:
    sent = _Sent()
    monkeypatch.setattr(notifications, "get_transport", lambda _purpose: sent)
    return sent


async def _promised(account: Account) -> list[dict[str, Any]]:
    async with tenant_session(account.tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :t ORDER BY created_at, id"
            ),
            {"job": JOB, "t": str(account.tenant_id)},
        )
        return [dict(r[0]) for r in rows]


async def _no_consent(account: Account, *, contacts: int = 2) -> uuid.UUID:
    campaign_id = await _campaign(account, contacts=contacts)
    await _set(account, campaign_id, "consent_source = NULL, consent_collected_at = NULL")
    return campaign_id


async def _deliver(payload: dict[str, Any], attempt: int = 1) -> str:
    return await notifications.notify_campaign_not_started({"job_try": attempt}, payload)


async def test_a_refused_start_is_mailed_once_and_once_more_when_it_is_given_up(
    mailbox: _Sent,
) -> None:
    account = await _ready()
    campaign_id = await _no_consent(account)
    await _plan_start(account, campaign_id)
    assert await _promised(account) == []

    await _due(account, campaign_id, ago=timedelta(minutes=1))
    assert await _fire(account, campaign_id) == "blocked"
    assert await _fire(account, campaign_id) == "blocked"
    # Another reason beside the first is still the same planned start.
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("DELETE FROM campaign_contacts WHERE campaign_id = :c"), {"c": campaign_id}
        )
    assert await _fire(account, campaign_id) == "blocked"
    (refused,) = await _promised(account)
    assert await _deliver(refused) == "sent"
    mail = mailbox.mails[0]
    assert mail["subject"] == "Your planned campaign has not started"
    due = scheduling._ist_words(datetime.fromisoformat(refused["due_at"]))
    until = scheduling._ist_words(datetime.fromisoformat(refused["due_at"]) + scheduling.GRACE)
    assert f"did not start at its time, {due}." in mail["body"]
    assert "fix what Checks lists. It then starts by itself" in mail["body"]
    assert until in mail["body"]
    assert f"/campaigns/{campaign_id}" in mail["body"]
    assert "+91" not in mail["body"]

    # The same planned time, a day later.
    now = datetime.fromisoformat(refused["due_at"]) + scheduling.GRACE + timedelta(minutes=1)
    async with tenant_session(account.tenant_id) as session:
        (one,) = [
            d
            for d in await scheduling.due_schedules(session, now=now)
            if d.campaign_id == campaign_id
        ]
        assert (
            await scheduling.fire_schedule(session, tenant_id=account.tenant_id, due=one, now=now)
            == "expired"
        )
    _first, given_up = await _promised(account)
    assert given_up["stage"] == "given_up"
    mailbox.mails.clear()
    assert await _deliver(given_up) == "sent"
    assert mailbox.mails[0]["subject"] == "Your planned campaign did not start"
    assert "it is a draft again and calls nobody" in mailbox.mails[0]["body"]
    # A mail about waiting, delivered late, has nothing left to say.
    assert await _deliver(refused) == "no_longer_waiting"


async def test_a_start_moved_to_another_time_is_told_again() -> None:
    account = await _ready()
    campaign_id = await _no_consent(account)
    await _plan_start(account, campaign_id)
    for _ in range(2):
        await _due(account, campaign_id, ago=timedelta(minutes=1))
        assert await _fire(account, campaign_id) == "blocked"
        async with tenant_session(account.tenant_id) as session:
            await scheduling.unschedule_campaign(
                session, tenant_id=account.tenant_id, campaign_id=campaign_id
            )
        await _plan_start(account, campaign_id)
    assert [p["stage"] for p in await _promised(account)] == ["refused", "refused"]


@pytest.mark.parametrize(
    ("why", "stages"),
    [("refused", ["refused", "given_up"]), ("nobody", []), ("missed", ["given_up"])],
)
async def test_a_repeat_with_nobody_new_to_call_mails_nobody(why: str, stages: list[str]) -> None:
    account = await _ready()
    campaign_id = await (
        _no_consent(account)
        if why == "refused"
        else _campaign(account, contacts=0 if why == "nobody" else 1)
    )
    await _repeat(account, campaign_id)
    if why != "missed":
        await _due(account, campaign_id, ago=timedelta(minutes=1))
        assert await _fire(account, campaign_id) == "blocked"
    await _due(account, campaign_id, ago=timedelta(hours=2))
    assert await _fire(account, campaign_id) == "skipped"
    promised = await _promised(account)
    assert [p["stage"] for p in promised] == stages
    if promised:
        assert "The next run is on " in promised[-1]["todo"]


async def test_a_single_start_with_nobody_to_call_says_to_add_people() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=0)
    await _plan_start(account, campaign_id)
    await _due(account, campaign_id, ago=timedelta(minutes=1))
    assert await _fire(account, campaign_id) == "blocked"
    (one,) = await _promised(account)
    assert one["todo"].startswith("There is nobody left to call on it. Add people before ")


async def test_a_fault_of_ours_is_mailed_only_when_a_second_try_fails_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def refuses(**_: Any) -> None:
        raise ProblemError(kind="dependency", code="engine_unavailable", title="no", detail="no")

    monkeypatch.setattr(scheduling, "put_live_for_start", refuses)
    monkeypatch.setattr(scheduling, "alert", lambda *_a, **_k: None)
    account = await _ready()
    campaign_id = await _campaign(account, contacts=1)
    await _plan_start(account, campaign_id)
    await _due(account, campaign_id, ago=timedelta(seconds=5))

    async def claim(now: datetime) -> str:
        async with tenant_session(account.tenant_id) as session:
            (due,) = [
                d
                for d in await scheduling.due_schedules(session, now=now)
                if d.campaign_id == campaign_id
            ]
        return str(
            await scheduling.claim_slot_at_start(tenant_id=account.tenant_id, due=due, now=now)
        )

    now = datetime.now(UTC)
    assert await claim(now) == "blocked"
    assert await _promised(account) == []
    for tries in (1, 2):
        assert await claim(now + tries * scheduling.PUT_LIVE_RETRY) == "blocked"
        (one,) = await _promised(account)
        assert one["todo"].startswith("We could not get it ready to call. We keep trying until ")


async def test_the_owners_switch_and_an_email_nobody_accepted(
    mailbox: _Sent, monkeypatch: pytest.MonkeyPatch
) -> None:
    account = await _ready()
    campaign_id = await _no_consent(account)
    await _plan_start(account, campaign_id)
    await _due(account, campaign_id, ago=timedelta(minutes=1))
    await _fire(account, campaign_id)
    (refused,) = await _promised(account)

    mailbox.accepts = False
    alarms: list[str] = []
    monkeypatch.setattr(notifications, "alert", lambda _stage, code, **_kw: alarms.append(code))
    with pytest.raises(Retry):
        await _deliver(refused)
    assert alarms == []
    await _deliver(refused, WORKER_MAX_TRIES)
    assert alarms == ["campaign_not_started_undelivered"]

    await _save(account.tenant_id, off=["campaign_not_started:email"])
    mailbox.mails.clear()
    moved = {**refused, "stage": "given_up"}
    assert await _deliver(moved) == "email_off"
    assert mailbox.mails == []

    await _set(account, campaign_id, "archived_at = now()")
    assert await _deliver(refused) == "campaign_missing"
