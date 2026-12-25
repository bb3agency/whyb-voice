"""The owner confirms a list's consent again on a campaign that has started (D-1219)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.campaigns import service as campaigns
from apps.api.copilot import write_tools
from apps.api.copilot.campaign_actions import CAMPAIGN_CONSENT_SET
from apps.api.copilot.write_tools_test import _actor
from apps.api.db.session import tenant_session, untenanted_session
from sqlalchemy import text
from tests.campaign_controls_test import Account, _campaign, _client, _one
from tests.campaign_journey_2026_12_25_test import (  # noqa: F401
    _daytime,
    _leave_the_platform_quiet,
    _ready,
    _set,
    _tick,
)

pytestmark = [pytest.mark.rls]

NOW = datetime.now(UTC)
OLD = NOW - timedelta(days=730)
LAST_WEEK = NOW - timedelta(days=7)


async def _held(account: Account, *, status: str = "running", at: datetime = OLD) -> uuid.UUID:
    """A campaign that has started, whose list's consent was given at `at`."""
    campaign_id = await _campaign(account, contacts=1, status=status)
    await _set(
        account,
        campaign_id,
        "launched_at = coalesce(launched_at, now()), consent_source = 'existing_customer', "
        "consent_collected_at = :at",
        at=at,
    )
    return campaign_id


async def _calling(account: Account) -> uuid.UUID:
    """One its owner really started, whose consent has aged out since."""
    campaign_id = await _campaign(account, contacts=1)
    async with _client() as client:
        started = await client.post(f"/v1/campaigns/{campaign_id}/launch", headers=account.headers)
    assert started.status_code == 200, started.text
    await _set(
        account,
        campaign_id,
        "consent_source = 'existing_customer', consent_collected_at = :at",
        at=OLD,
    )
    return campaign_id


async def _confirm(
    account: Account, campaign_id: uuid.UUID, *, at: datetime, source: str = "web_form_optin"
) -> tuple[int, str]:
    async with _client() as client:
        said = await client.post(
            f"/v1/campaigns/{campaign_id}/consent-provenance",
            headers=account.headers,
            json={"source": source, "collected_at": at.isoformat()},
        )
    code = "" if said.status_code == 204 else str(said.json()["type"]).rsplit("/", 1)[-1]
    return said.status_code, code


async def _page(account: Account, campaign_id: uuid.UUID) -> dict[str, Any]:
    async with _client() as client:
        found = await client.get(f"/v1/campaigns/{campaign_id}", headers=account.headers)
    return dict(found.json())


async def _record(account: Account, campaign_id: uuid.UUID) -> tuple[Any, ...]:
    return tuple(
        await _one(
            account.tenant_id,
            "SELECT consent_source, consent_collected_at FROM campaigns WHERE id = :c",
            c=campaign_id,
        )
    )


async def _audits(account: Account, campaign_id: uuid.UUID) -> list[tuple[str, str, str]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT action, actor_type, object_id FROM audit_log WHERE tenant_id = :t "
                "AND action LIKE 'campaign.consent%' AND object_id LIKE :o ORDER BY at, id"
            ),
            {"t": account.tenant_id, "o": f"{campaign_id}%"},
        )
        return [(str(r[0]), str(r[1]), str(r[2])) for r in rows]


async def test_a_running_campaign_held_by_old_consent_goes_on_by_itself() -> None:
    account = await _ready()
    campaign_id = await _calling(account)
    assert await _tick(account) == []
    page = await _page(account, campaign_id)
    assert [b["rule"] for b in page["not_calling"]] == ["consent_too_old"]
    assert page["not_calling"][0]["reason"].endswith(
        "Ask the contacts for their consent again, then confirm it on this campaign with the new "
        "date."
    )
    assert page["consent_step"] == "confirm_again"

    assert await _confirm(account, campaign_id, at=LAST_WEEK) == (204, "")
    assert await _record(account, campaign_id) == ("web_form_optin", LAST_WEEK)
    assert (await _page(account, campaign_id))["not_calling"] == []
    assert len(await _tick(account)) == 1
    # The record it replaced stays in the audit, beside who confirmed the new one.
    assert await _audits(account, campaign_id) == [
        (
            "campaign.consent_superseded",
            "system",
            f"{campaign_id}:existing_customer:{OLD.isoformat()}",
        ),
        ("campaign.consent_provenance_declared", "user", str(campaign_id)),
    ]


async def test_a_paused_campaign_goes_on_when_its_owner_resumes_it() -> None:
    account = await _ready()
    campaign_id = await _calling(account)
    async with _client() as client:
        await client.post(f"/v1/campaigns/{campaign_id}/pause", headers=account.headers)
    assert await _confirm(account, campaign_id, at=LAST_WEEK) == (204, "")
    assert await _tick(account) == []
    assert (await _page(account, campaign_id))["status"] == "paused"
    async with _client() as client:
        resumed = await client.post(f"/v1/campaigns/{campaign_id}/resume", headers=account.headers)
    assert resumed.status_code == 204
    assert len(await _tick(account)) == 1


@pytest.mark.parametrize("status", ["completed", "cancelled"])
async def test_a_campaign_that_ended_starts_again_after_it(status: str) -> None:
    account = await _ready()
    campaign_id = await _held(account, status=status)

    async def rules() -> set[str]:
        async with tenant_session(account.tenant_id) as session:
            found = await campaigns.launch_blockers(
                session, tenant_id=account.tenant_id, campaign_id=campaign_id
            )
        return {b.rule for b in found}

    assert "consent_too_old" in await rules()
    assert await _confirm(account, campaign_id, at=LAST_WEEK) == (204, "")
    assert "consent_too_old" not in await rules()


@pytest.mark.parametrize(
    ("at", "source", "status", "code"),
    [
        (LAST_WEEK, "web_form_optin", 422, "consent_not_newer"),
        (OLD, "web_form_optin", 422, "consent_not_newer"),
        (NOW + timedelta(days=1), "web_form_optin", 422, "consent_collected_in_future"),
        (NOW - timedelta(days=1), "purchased_list", 422, "consent_source_refused"),
    ],
)
async def test_only_a_newer_and_lawful_record_replaces_the_one_the_calls_were_made_on(
    at: datetime, source: str, status: int, code: str
) -> None:
    account = await _ready()
    campaign_id = await _held(account, at=LAST_WEEK)
    assert await _confirm(account, campaign_id, at=at, source=source) == (status, code)
    assert await _record(account, campaign_id) == ("existing_customer", LAST_WEEK)
    assert await _audits(account, campaign_id) == []


async def test_a_started_campaign_with_no_record_or_put_away_takes_none() -> None:
    account = await _ready()
    never_said = await _held(account)
    await _set(account, never_said, "consent_source = NULL, consent_collected_at = NULL")
    assert (await _page(account, never_said))["consent_step"] is None
    assert await _confirm(account, never_said, at=LAST_WEEK) == (422, "campaign_not_draft")

    archived = await _held(account, status="paused")
    await _set(account, archived, "archived_at = now()")
    assert (await _page(account, archived))["consent_step"] is None
    assert await _confirm(account, archived, at=LAST_WEEK) == (409, "campaign_archived")

    draft = await _campaign(account, contacts=1)
    assert (await _page(account, draft))["consent_step"] == "record"


async def test_pip_offers_the_same_and_says_what_is_replaced() -> None:
    account = await _ready()
    campaign_id = await _held(account)
    actor = _actor(account.tenant_id, uuid.uuid4())

    def args(at: datetime) -> dict[str, str]:
        return {
            "campaign_id": str(campaign_id),
            "source": "web_form_optin",
            "collected_on": at.date().isoformat(),
        }

    async with tenant_session(account.tenant_id) as session:
        with pytest.raises(write_tools.WriteRefusedError) as older:
            await CAMPAIGN_CONSENT_SET.plan(session, actor, args(OLD - timedelta(days=2)))
        assert "newer date than the one on record" in str(older.value.plain)
        plan = await CAMPAIGN_CONSENT_SET.plan(session, actor, args(LAST_WEEK))
        assert "were asked again" in plan.summary
        assert "they are existing customers, collected " in str(plan.current)
        done = await CAMPAIGN_CONSENT_SET.execute(session, actor, args(LAST_WEEK))
    assert done.applied and done.detail.startswith("Confirmed.")
    assert (await _record(account, campaign_id))[0] == "web_form_optin"
