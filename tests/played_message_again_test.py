"""A person a campaign's message was played to is called again (founder, 29 Dec 2026: "they should
hear the message again thats it").

FAILS IF: Call again, a call-back booked for later or Pip has the agent talk to them while their
campaign plays a message; an older message is played; a call with no message to play is placed, or
an agent placed on it; a rule of any other call is passed by; or two presses ring them twice.
"""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.campaigns import played_message
from apps.api.copilot import call_actions
from apps.api.copilot.actions import ToolActor
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.vendor_http import EngineRejectedError
from apps.workers import callbacks, pipeline
from httpx import ASGITransport
from sqlalchemy import text
from tests.campaign_controls_test import Account
from tests.dispatch_budget_test import (
    _daytime,  # noqa: F401  (autouse: the dial runs inside calling hours)
    _settle_what_this_module_started,  # noqa: F401  (autouse: leaves no running campaign)
)
from tests.played_message_test import _all, _message, _Remembers, _running, _tick, engine
from whyb_shared.calling_window import IST

__all__ = ["engine"]


@pytest.fixture
async def http() -> AsyncIterator[httpx.AsyncClient]:
    from apps.api.main import app

    async with httpx.AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as client:
        yield client


@dataclass(slots=True)
class Heard:
    """Somebody on a running campaign whose first call played its message, unanswered."""

    account: Account
    campaign: UUID
    call: UUID
    phone: str
    message: UUID

    @property
    def tenant(self) -> UUID:
        return self.account.tenant_id

    async def run(self, statement: str, **binds: Any) -> None:
        async with tenant_session(self.tenant) as session:
            await session.execute(text(statement), binds)

    async def person(self) -> tuple[str, int]:
        [row] = await _all(self.tenant, "SELECT status, attempts FROM campaign_contacts")
        return str(row.status), int(row.attempts)

    async def calls(self) -> list[Any]:
        return await _all(
            self.tenant,
            "SELECT id, campaign_id, played_message_id, lead_id, engine_call_id, status "
            "FROM calls WHERE id <> :c ORDER BY created_at",
            c=self.call,
        )


async def _owner(tenant: UUID, agent: UUID) -> Account:
    user = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email) VALUES (:u, :e)"),
            {"u": user, "e": f"{user}@example.com"},
        )
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (gen_random_uuid(), :t, :u, 'owner')"
            ),
            {"t": tenant, "u": user},
        )
    return Account(tenant, agent, f"dev:client:{user}")


@pytest.fixture
async def heard(engine: _Remembers) -> Heard:
    phone = f"98{uuid.uuid4().int % 10**8:08d}"
    tenant, campaign = await _running(phone)
    message = await _message(tenant, campaign)
    assert (await _tick(tenant, campaign))["dialled"] == 1
    [call] = await _all(tenant, "SELECT id, agent_id FROM calls")
    made = Heard(await _owner(tenant, call.agent_id), campaign, call.id, f"+91{phone}", message)
    await made.run(
        "UPDATE calls SET status = 'no_answer', ended_at = now(), engine_call_id = 'fake-' || id"
    )
    await made.run(
        "UPDATE campaign_contacts SET status = 'pending', next_attempt_at = now() + interval '1 h'"
    )
    engine.played.clear()
    return made


async def _press(http: httpx.AsyncClient, heard: Heard, call: UUID | None = None) -> httpx.Response:
    return await http.post(
        f"/v1/calls/{call or heard.call}/callback", headers=heard.account.headers
    )


async def _may(http: httpx.AsyncClient, heard: Heard, call: UUID | None = None) -> dict[str, Any]:
    answer = await http.get(
        f"/v1/calls/{call or heard.call}/callback", headers=heard.account.headers
    )
    assert answer.status_code == 200, answer.text
    return dict(answer.json())


async def _later(http: httpx.AsyncClient, heard: Heard, *, hours: int = 0) -> httpx.Response:
    at = (datetime.now(IST) + timedelta(days=1)).replace(hour=11 + hours, minute=0, second=0)
    return await http.post(
        "/v1/one-calls",
        headers={**heard.account.headers, "Idempotency-Key": uuid.uuid4().hex},
        json={"call_id": str(heard.call), "at": at.isoformat()},
    )


async def _due(heard: Heard) -> None:
    await heard.run("UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute'")
    await callbacks.dispatch_due_callbacks(heard.tenant, 3)


# --- Call again -------------------------------------------------------------------------------


async def test_call_again_plays_the_message_of_now_once_however_often_it_is_pressed(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    may = await _may(http, heard)
    assert (may["eligible"], may["plays_message"]) == (True, True), may
    newer = await _message(heard.tenant, heard.campaign, seconds="12.0")

    pressed = await asyncio.gather(_press(http, heard), _press(http, heard))
    assert any(a.status_code == 200 and a.json()["status"] == "queued" for a in pressed)
    await _press(http, heard)
    assert engine.talked == 0 and [m.message_id for m in engine.played] == [newer]
    [again] = await heard.calls()
    assert (again.campaign_id, again.played_message_id) == (heard.campaign, newer)
    # It is one of the campaign's own tries, so the campaign does not ring them beside it.
    assert await heard.person() == ("dialing", 2)

    await pipeline.run_post_call_pipeline(
        {},
        {
            "tenant_id": str(heard.tenant),
            "call_id": str(again.id),
            "engine": "fake",
            "execution_id": again.engine_call_id,
        },
    )
    assert await heard.person() == ("connected", 2)
    assert not await _all(heard.tenant, "SELECT 1 FROM leads")
    assert not await _all(heard.tenant, "SELECT 1 FROM transcript_turns")


async def test_who_heard_it_after_the_last_try_is_not_among_those_never_reached(
    http: httpx.AsyncClient, heard: Heard
) -> None:
    await heard.run("UPDATE campaign_contacts SET status = 'failed', attempts = 3")
    assert (await _press(http, heard)).json()["status"] == "queued"
    [again] = await heard.calls()
    # As the call's own report files it, before the pipeline runs.
    await heard.run("UPDATE calls SET status = 'completed' WHERE id = :c", c=again.id)
    await pipeline.run_post_call_pipeline(
        {},
        {
            "tenant_id": str(heard.tenant),
            "call_id": str(again.id),
            "engine": "fake",
            "execution_id": again.engine_call_id,
        },
    )
    assert await heard.person() == ("connected", 3)


async def test_the_agent_talks_once_the_campaign_lets_it(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    async with tenant_session(heard.tenant) as session:
        await played_message.set_plays(session, campaign_id=heard.campaign, plays_message=False)
    may = await _may(http, heard)
    assert (may["eligible"], may["plays_message"]) == (True, False), may
    assert (await _press(http, heard)).json()["status"] == "queued"
    assert (engine.talked, engine.played) == (1, [])


@pytest.mark.parametrize(
    ("change", "says"),
    [
        ("UPDATE campaigns SET message_id = NULL", "has no message to play. Add one"),
        ("UPDATE campaigns SET archived_at = now()", "Restore the campaign first"),
        ("UPDATE campaigns SET status = 'cancelled'", "Start the campaign again first"),
        ("DELETED", "This campaign was deleted"),
        (
            "UPDATE campaign_messages SET body = 'Flat 50% off! Buy now and get a discount.'",
            "Take the offer out",
        ),
    ],
)
async def test_with_no_message_to_play_nobody_is_rung_and_the_reason_says_what_to_do(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard, change: str, says: str
) -> None:
    await heard.run("UPDATE campaigns SET classification = 'service'")
    if change == "DELETED":
        # As a deleted one reads: the call names a campaign that is no longer there.
        change = "UPDATE calls SET campaign_id = gen_random_uuid(), played_message_id = NULL"
    await heard.run(change)
    may = await _may(http, heard)
    assert (may["eligible"], may["plays_message"]) == (False, True) and says in may["reason"]
    refused = await _press(http, heard)
    assert refused.status_code == 422 and says in refused.text
    later = await _later(http, heard)
    assert later.status_code == 422 and says in later.text
    assert (engine.talked, engine.played, await heard.calls()) == (0, [], [])


async def test_a_message_still_being_made_is_waited_for(
    http: httpx.AsyncClient, heard: Heard
) -> None:
    await heard.run("UPDATE campaigns SET message_id = NULL")
    await heard.run(
        "INSERT INTO campaign_messages (id, tenant_id, campaign_id, source) "
        "SELECT gen_random_uuid(), tenant_id, id, 'typed' FROM campaigns"
    )
    assert "still being made. Try again in a minute." in (await _may(http, heard))["reason"]


async def test_the_rules_of_every_other_call_hold(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard, monkeypatch: pytest.MonkeyPatch
) -> None:
    with monkeypatch.context() as late:
        late.setattr(
            "apps.api.compliance.service.ist_now",
            lambda: datetime(2026, 8, 11, 22, 0, tzinfo=IST),
        )
        assert (await _press(http, heard)).json()["blocked_rule"] == "calling_hours"
    await heard.run(
        "INSERT INTO dnc_list (id, tenant_id, phone_e164, scope, source, added_at, created_at) "
        "VALUES (gen_random_uuid(), :t, :p, 'tenant', 'manual', now(), now())",
        t=heard.tenant,
        p=heard.phone,
    )
    assert (await _press(http, heard)).json()["blocked_rule"] == "dnc"
    assert engine.played == [] and await heard.person() == ("pending", 1)


async def test_after_two_calls_back_a_person_should_make_the_next(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    call = heard.call
    for number in (1, 2):
        answer = await _press(http, heard, call)
        assert answer.json()["follow_up_number"] == number, answer.text
        call = UUID(answer.json()["call_id"])
        await heard.run(
            "UPDATE calls SET status = 'no_answer', engine_call_id = 'fake-' || id WHERE id = :c",
            c=call,
        )
    assert (await _may(http, heard, call))["rule"] == "callback_chain_exhausted"
    assert (engine.talked, len(engine.played)) == (0, 2)


async def test_a_call_refused_before_it_rang_gives_the_try_back(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def refuses(*_a: Any, **_k: Any) -> str:
        raise EngineRejectedError(status=400)

    with monkeypatch.context() as patch:
        patch.setattr(engine, "start_played_call", refuses)
        assert (await _press(http, heard)).status_code >= 400
    assert await heard.person() == ("pending", 1)
    assert (await _press(http, heard)).json()["status"] == "queued"
    assert len(engine.played) == 1


# --- booked for later --------------------------------------------------------------------------


async def test_a_call_booked_for_later_plays_the_message_at_its_time(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    first = await _later(http, heard)
    assert first.json()["status"] == "scheduled", first.text
    moved = await _later(http, heard, hours=2)
    assert (moved.json()["callback_id"], moved.json()["rescheduled"]) == (
        first.json()["callback_id"],
        True,
    )
    [listed] = (await http.get("/v1/callbacks", headers=heard.account.headers)).json()
    assert listed["plays_message"] is True

    newer = await _message(heard.tenant, heard.campaign)
    await _due(heard)
    await _due(heard)
    assert engine.talked == 0 and [m.message_id for m in engine.played] == [newer]
    [again] = await heard.calls()
    assert again.campaign_id == heard.campaign and await heard.person() == ("dialing", 2)


async def test_a_booked_call_with_no_message_left_is_ended_and_no_agent_rings(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    assert (await _later(http, heard)).json()["status"] == "scheduled"
    await heard.run("UPDATE campaigns SET message_id = NULL")
    await _due(heard)
    [row] = await _all(heard.tenant, "SELECT status, last_refusal_reason FROM scheduled_callbacks")
    assert row.status == "refused" and "has no message to play" in row.last_refusal_reason
    assert (engine.talked, engine.played) == (0, [])


async def test_a_booked_call_waits_for_a_message_still_being_made(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    assert (await _later(http, heard)).json()["status"] == "scheduled"
    await heard.run("UPDATE campaigns SET message_id = NULL")
    await heard.run(
        "INSERT INTO campaign_messages (id, tenant_id, campaign_id, source) "
        "SELECT gen_random_uuid(), tenant_id, id, 'typed' FROM campaigns"
    )
    await _due(heard)
    [row] = await _all(heard.tenant, "SELECT status, last_refusal_rule FROM scheduled_callbacks")
    assert (row.status, row.last_refusal_rule) == ("scheduled", played_message.MESSAGE_MAKING)
    assert (engine.talked, engine.played) == (0, [])


async def test_a_booked_call_has_the_agent_talk_once_the_campaign_lets_it(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    assert (await _later(http, heard)).json()["status"] == "scheduled"
    await heard.run("UPDATE campaigns SET plays_message = false")
    await _due(heard)
    assert (engine.talked, engine.played) == (1, [])


async def test_a_booked_call_refused_before_it_rang_gives_the_try_back(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def refuses(*_a: Any, **_k: Any) -> str:
        raise EngineRejectedError(status=400)

    assert (await _later(http, heard)).json()["status"] == "scheduled"
    monkeypatch.setattr(engine, "start_played_call", refuses)
    await _due(heard)
    assert await heard.person() == ("pending", 1)


# --- Pip ----------------------------------------------------------------------------------------


async def test_pips_card_says_that_the_message_plays(heard: Heard) -> None:
    actor = ToolActor(
        user_id=uuid.uuid4(), tenant_id=heard.tenant, role="owner", impersonating=False
    )
    async with tenant_session(heard.tenant) as session:
        plan = await call_actions._plan_call_back(session, actor, {"call_id": str(heard.call)})
    assert plan.summary == "They hear this campaign's message again. No agent talks to them."
    assert "₹0.75 for each started 30 seconds" in str(plan.cost)
    assert "Lead" in str(plan.proposed), "their name on the campaign's list"


async def test_a_call_somebody_made_from_elsewhere_is_still_the_agents(
    engine: _Remembers, http: httpx.AsyncClient, heard: Heard
) -> None:
    made = await http.post(
        "/v1/one-calls",
        headers={**heard.account.headers, "Idempotency-Key": uuid.uuid4().hex},
        json={
            "phone": heard.phone,
            "agent_id": str(heard.account.agent_id),
            "reason": "About their site visit",
        },
    )
    assert made.json()["status"] == "queued", made.text
    assert (engine.talked, engine.played) == (1, [])
