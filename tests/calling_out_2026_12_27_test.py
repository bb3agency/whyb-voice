"""Whole campaigns driven through the real tick in states nobody plans for."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from apps.api.callbacks import service as callbacks
from apps.api.compliance import consent_routes, dnc
from apps.api.compliance.service import NO_ASSIGNMENT_RULE
from apps.api.core.errors import install_error_handlers
from apps.api.db.session import tenant_session
from apps.workers import campaign_dispatch
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.campaign_controls_test import Account, _call, _campaign, _client, _one
from tests.campaign_journey_2026_12_25_test import (
    _daytime,  # noqa: F401
    _due,
    _fire,
    _leave_the_platform_quiet,  # noqa: F401
    _ready,
    _repeat,
    _set,
)

pytestmark = [pytest.mark.rls]


async def _start(account: Account, campaign_id: uuid.UUID) -> None:
    async with _client() as client:
        began = await client.post(f"/v1/campaigns/{campaign_id}/launch", headers=account.headers)
    assert began.status_code == 200, began.text


@pytest.fixture
def refills(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    asked: list[str] = []

    async def ask(*, after_s: float = 0.0) -> None:
        asked.append("refill")

    monkeypatch.setattr(campaign_dispatch, "ask_for_refill", ask)
    return asked


# --- people it may not ring now -----------------------------------------------------------------


async def test_a_run_of_people_it_may_not_ring_now_does_not_leave_the_lines_idle(
    refills: list[str],
) -> None:
    """A second campaign to the same customers in one week: those the first one reached wait."""
    account = await _ready()
    before = await _campaign(account, status="cancelled")
    campaign_id = await _campaign(account, contacts=12)
    for n in range(9):
        await _call(account, before, status="completed", to=f"+9198765{n:05d}")
    await _start(account, campaign_id)

    await campaign_dispatch.dispatch_campaign_tick({})
    row = await _one(
        account.tenant_id,
        "SELECT count(*) FILTER (WHERE waiting_rule = 'recently_called'), "
        "count(*) FILTER (WHERE status = 'dialing') FROM campaign_contacts WHERE campaign_id = :c",
        c=campaign_id,
    )
    assert tuple(row) == (9, 3)
    assert refills == []


async def test_a_long_run_of_them_goes_on_in_the_next_second(
    refills: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """One visit passes over a bounded number, so other clients are not kept waiting."""
    monkeypatch.setattr(campaign_dispatch, "PASSED_OVER_PER_VISIT", 3)
    account = await _ready()
    before = await _campaign(account, status="cancelled")
    campaign_id = await _campaign(account, contacts=12)
    for n in range(9):
        await _call(account, before, status="completed", to=f"+9198765{n:05d}")
    await _start(account, campaign_id)

    waited = []
    for _ in range(3):
        await campaign_dispatch.dispatch_campaign_tick({})
        row = await _one(
            account.tenant_id,
            "SELECT count(*) FROM campaign_contacts WHERE campaign_id = :c "
            "AND waiting_rule = 'recently_called'",
            c=campaign_id,
        )
        waited.append(row[0])
    assert (waited, len(refills)) == ([3, 6, 9], 3)


async def test_a_campaign_whose_agent_was_paused_gives_its_lines_to_the_others(
    refills: list[str],
) -> None:
    """Refused for the agent, everybody behind is refused too: it sits out the sharing."""
    account = await _ready()
    campaign_id = await _campaign(account, contacts=9)
    await _start(account, campaign_id)
    await _set(account, campaign_id, "updated_at = now()")
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET status = 'paused' WHERE id = :a"), {"a": account.agent_id}
        )
    await campaign_dispatch.dispatch_campaign_tick({})
    row = await _one(
        account.tenant_id,
        "SELECT dial_held_until > now(), (SELECT count(*) FROM campaign_contacts cc "
        "WHERE cc.campaign_id = c.id AND cc.waiting_rule IS NOT NULL) FROM campaigns c "
        "WHERE c.id = :c",
        c=campaign_id,
    )
    assert tuple(row) == (True, 3)
    assert refills == ["refill"]


# --- the last run of a repeat -------------------------------------------------------------------


@pytest.mark.parametrize(("ran_before", "ends_as"), [(True, "completed"), (False, "draft")])
async def test_a_repeat_whose_last_run_did_not_happen_is_over(
    ran_before: bool, ends_as: str
) -> None:
    """Nobody new on the list in the last week of a repeat: it was left waiting for a start
    that could never come, and held its agent against being put away."""
    account = await _ready()
    campaign_id = await _campaign(account)
    await _repeat(account, campaign_id)
    await _due(account, campaign_id, ago=timedelta(hours=2))
    if ran_before:
        await _set(account, campaign_id, "launched_at = now() - interval '7 days'")
    await _set(
        account,
        campaign_id,
        "schedule = jsonb_set(schedule, '{until}', to_jsonb(CAST(:u AS text)))",
        u=(datetime.now(UTC) + timedelta(seconds=30)).isoformat(),
    )
    assert await _fire(account, campaign_id) == "skipped"
    row = await _one(
        account.tenant_id, "SELECT status, schedule FROM campaigns WHERE id = :c", c=campaign_id
    )
    assert tuple(row) == (ends_as, None)


# --- a number on the do-not-call list by mistake --------------------------------------------------


async def _ended(account: Account) -> None:
    async with tenant_session(account.tenant_id) as session:
        await session.execute(text("UPDATE calls SET status = 'completed'"))


@pytest.mark.parametrize("asked", [False, True])
async def test_a_number_taken_off_the_list_is_called_by_the_campaigns_that_have_it(
    asked: bool,
) -> None:
    """Put on the list by mistake while campaigns ran, they had settled the person for good, and
    adding the number again is a duplicate. One the national check passed over stays so."""
    account = await _ready()
    running = await _campaign(account, contacts=4)
    promotional = await _campaign(account, contacts=4, status="paused")
    await _start(account, running)
    number = "+919876500003"
    async with tenant_session(account.tenant_id) as session:
        source = "customer_request" if asked else "manual"
        await dnc.add_numbers(
            session, tenant_id=account.tenant_id, raw_numbers=[number], source=source
        )
        await session.execute(
            text("UPDATE campaigns SET classification = 'promotional' WHERE id = :c"),
            {"c": promotional},
        )
        await session.execute(
            text(
                "UPDATE campaign_contacts SET status = 'dnc_blocked' "
                "WHERE campaign_id = :c AND phone_e164 = :p"
            ),
            {"c": promotional, "p": number},
        )

    async def standing() -> list[str]:
        row = await _one(
            account.tenant_id,
            "SELECT array_agg(status ORDER BY campaign_id = :c DESC) FROM campaign_contacts "
            "WHERE phone_e164 = :p",
            p=number,
            c=running,
        )
        return list(row[0])

    await campaign_dispatch.dispatch_campaign_tick({})  # three lines, the three before them
    await _ended(account)
    await campaign_dispatch.dispatch_campaign_tick({})
    assert await standing() == ["dnc_blocked", "dnc_blocked"]

    async with tenant_session(account.tenant_id) as session:
        (entry,) = await dnc.list_entries(session)
        if asked:
            await dnc.restore_optout(
                session,
                tenant_id=account.tenant_id,
                entry_id=entry.id,
                ground=dnc.RESTORE_NEVER_ASKED,
                note=None,
                latest_evidence_id=None,
            )
        else:
            await dnc.remove_entry(session, tenant_id=account.tenant_id, entry_id=entry.id)
    assert await standing() == ["pending", "dnc_blocked"]
    await campaign_dispatch.dispatch_campaign_tick({})
    assert await standing() == ["dialing", "dnc_blocked"]


async def test_somebody_whose_permission_is_recorded_can_be_called_by_the_campaign() -> None:
    """An account that calls only people who agreed. Refused for want of it, the owner reads
    "capture consent before dialling", does, and there was still no way to have them called."""
    account = await _ready()
    async with tenant_session(account.tenant_id) as session:
        await session.execute(text("UPDATE organizations SET outbound_requires_consent = true"))
    campaign_id = await _campaign(account, contacts=2)
    await _start(account, campaign_id)
    await campaign_dispatch.dispatch_campaign_tick({})

    async def standing() -> tuple[str, list[str]]:
        row = await _one(
            account.tenant_id,
            "SELECT c.status, array_agg(cc.status ORDER BY cc.phone_e164) FROM campaigns c "
            "JOIN campaign_contacts cc ON cc.campaign_id = c.id WHERE c.id = :c GROUP BY 1",
            c=campaign_id,
        )
        return str(row[0]), list(row[1])

    assert await standing() == ("completed", ["dnc_blocked", "dnc_blocked"])
    api = FastAPI()
    install_error_handlers(api)
    api.include_router(consent_routes.call_router)
    async with AsyncClient(transport=ASGITransport(app=api), base_url="http://api") as client:
        said = await client.post(
            "/v1/compliance/call-consent",
            headers=account.headers,
            json={
                "phone": "98765 00001",
                "status": "granted",
                "source": "offline_form_optin",
                "evidence": {"form": "Booking form 12"},
            },
        )
    assert said.status_code == 201, said.text
    assert await standing() == ("completed", ["dnc_blocked", "pending"])
    await _start(account, campaign_id)
    await campaign_dispatch.dispatch_campaign_tick({})
    assert await standing() == ("running", ["dnc_blocked", "dialing"])


# --- a call booked on an account with nothing live ------------------------------------------------


async def test_a_call_booked_where_nothing_can_place_it_says_so_at_its_time() -> None:
    """The account holds nothing on the calling platform, so the sharing of lines never sees it:
    its booked call was given no line, tried by nobody, and read as late for no reason."""
    account = await _ready()
    async with tenant_session(account.tenant_id) as session:
        await callbacks.book(
            session,
            callback_id=uuid.uuid4(),
            tenant_id=account.tenant_id,
            agent_id=account.agent_id,
            source_call_id=None,
            source_execution_id=f"{callbacks.CLIENT_SCHEDULE_PREFIX}{uuid.uuid4()}",
            lead_id=None,
            phone_e164="+919876543210",
            requested_at=datetime.now(UTC) - timedelta(minutes=1),
            booked_at=datetime.now(UTC),
            note=None,
            language=None,
        )
    await campaign_dispatch.dispatch_campaign_tick({})
    row = await _one(account.tenant_id, "SELECT status, last_refusal_rule FROM scheduled_callbacks")
    assert tuple(row) == ("refused", NO_ASSIGNMENT_RULE)
