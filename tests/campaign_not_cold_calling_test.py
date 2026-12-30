"""The tick before a campaign calls anybody: this is not cold calling (D-1379)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.campaigns import service as campaigns
from apps.api.campaigns.not_cold_calling import (
    CONFIRMED_ACTION,
    STATEMENT_DETAIL,
    STATEMENT_LABEL,
    STATEMENT_VERSION,
)
from apps.api.campaigns.routes import NotColdCallingIn, confirm_not_cold_calling
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session, untenanted_session
from sqlalchemy import text
from starlette.requests import Request
from tests.campaign_controls_test import Account, _campaign, _client, _one
from tests.campaign_journey_2026_12_25_test import (  # noqa: F401
    _daytime,
    _due,
    _fire,
    _leave_the_platform_quiet,
    _plan_start,
    _ready,
    _set,
    _tick,
)

pytestmark = [pytest.mark.rls]

OLD = datetime.now(UTC) - timedelta(days=730)


async def _unconfirmed(account: Account, *, status: str = "draft") -> uuid.UUID:
    campaign_id = await _campaign(account, contacts=1, status=status)
    await _set(account, campaign_id, "consent_source = NULL, consent_collected_at = NULL")
    return campaign_id


async def _post(
    account: Account, path: str, body: dict[str, Any] | None = None
) -> tuple[int, dict[str, Any]]:
    async with _client() as client:
        said = await client.post(f"/v1/campaigns/{path}", headers=account.headers, json=body)
    return said.status_code, {} if said.status_code == 204 else dict(said.json())


async def _confirm(account: Account, campaign_id: uuid.UUID) -> None:
    said, problem = await _post(
        account,
        f"{campaign_id}/not-cold-calling",
        {"confirmed": True, "statement_version": STATEMENT_VERSION},
    )
    assert said == 204, problem


async def _add_a_person(account: Account, campaign_id: uuid.UUID) -> None:
    said, answer = await _post(
        account, f"{campaign_id}/contacts", {"contacts": [{"phone": "+919876511222", "name": "N"}]}
    )
    assert said == 200 and answer["added"] == 1, answer


async def _page(account: Account, campaign_id: uuid.UUID) -> dict[str, Any]:
    async with _client() as client:
        found = await client.get(f"/v1/campaigns/{campaign_id}", headers=account.headers)
    return dict(found.json())


async def _rules(account: Account, campaign_id: uuid.UUID, **asked: bool) -> list[str]:
    async with tenant_session(account.tenant_id) as session:
        found = await campaigns.launch_blockers(
            session, tenant_id=account.tenant_id, campaign_id=campaign_id, **asked
        )
    return [b.rule for b in found]


async def _audits(account: Account, campaign_id: uuid.UUID) -> list[tuple[str, str, str]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT action, actor_type, object_id FROM audit_log WHERE tenant_id = :t "
                "AND object_id LIKE :o AND (action = :a OR action LIKE 'campaign.consent%') "
                "ORDER BY at, id"
            ),
            {"t": account.tenant_id, "o": f"{campaign_id}%", "a": CONFIRMED_ACTION},
        )
        return [(str(r[0]), str(r[1]), str(r[2])) for r in rows]


async def test_no_campaign_starts_without_it_and_it_keeps_who_when_and_which_words() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account)
    asked = (await _page(account, campaign_id))["not_cold_calling"]
    assert (asked["label"], asked["detail"]) == (STATEMENT_LABEL, STATEMENT_DETAIL)
    assert (asked["needed"], asked["confirmed_at"], asked["confirmed_by"]) == (True, None, None)

    status, refused = await _post(account, f"{campaign_id}/launch")
    assert status == 422
    assert [f["rule"] for f in refused["fields"]] == ["consent_provenance_missing"]

    await _confirm(account, campaign_id)
    source, at, by, version = await _one(
        account.tenant_id,
        "SELECT consent_source, consent_collected_at, consent_confirmed_by, "
        "consent_statement_version FROM campaigns WHERE id = :c",
        c=campaign_id,
    )
    assert (source, version) == ("client_confirmed", STATEMENT_VERSION)
    assert datetime.now(UTC) - at < timedelta(minutes=1)
    assert by is not None
    said = (await _page(account, campaign_id))["not_cold_calling"]
    assert said["needed"] is False
    assert said["confirmed_by"], "the campaign says who confirmed it"
    assert await _audits(account, campaign_id) == [(CONFIRMED_ACTION, "user", str(campaign_id))]
    assert (await _post(account, f"{campaign_id}/launch"))[0] == 200


async def test_words_that_have_changed_since_the_page_was_opened_are_not_recorded() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account)
    status, problem = await _post(
        account,
        f"{campaign_id}/not-cold-calling",
        {"confirmed": True, "statement_version": STATEMENT_VERSION + 1},
    )
    assert status == 409 and problem["type"].endswith("not_cold_calling_outdated")
    said, _ = await _post(
        account,
        f"{campaign_id}/not-cold-calling",
        {"confirmed": False, "statement_version": STATEMENT_VERSION},
    )
    assert said == 422
    assert await _rules(account, campaign_id) == ["consent_provenance_missing"]


async def test_people_added_since_are_asked_about_at_the_next_start() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account)
    await _confirm(account, campaign_id)
    await _add_a_person(account, campaign_id)
    assert (await _page(account, campaign_id))["not_cold_calling"]["needed"] is True
    status, refused = await _post(account, f"{campaign_id}/launch")
    assert status == 422
    assert [f["rule"] for f in refused["fields"]] == ["consent_people_added"]
    await _confirm(account, campaign_id)
    assert (await _post(account, f"{campaign_id}/launch"))[0] == 200


async def test_leaving_somebody_out_is_not_adding_them() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account)
    await _confirm(account, campaign_id)
    said, _ = await _post(account, f"{campaign_id}/left-out", {"phones": ["9876500099"]})
    assert said == 200
    assert await _rules(account, campaign_id) == []


async def test_people_added_while_it_calls_do_not_stop_it_and_are_asked_about_at_resume() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account)
    await _confirm(account, campaign_id)
    assert (await _post(account, f"{campaign_id}/launch"))[0] == 200
    await _add_a_person(account, campaign_id)
    assert (await _page(account, campaign_id))["not_calling"] == []

    assert (await _post(account, f"{campaign_id}/pause"))[0] == 204
    status, problem = await _post(account, f"{campaign_id}/resume")
    assert status == 422 and "People were added" in str(problem), problem
    await _confirm(account, campaign_id)
    assert (await _post(account, f"{campaign_id}/resume"))[0] == 204


async def test_a_planned_start_does_not_ask_about_people_added_since() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account)
    await _confirm(account, campaign_id)
    await _plan_start(account, campaign_id)
    await _add_a_person(account, campaign_id)
    assert "consent_people_added" in await _rules(account, campaign_id)
    assert "consent_people_added" not in await _rules(account, campaign_id, by_itself=True)
    await _due(account, campaign_id, ago=timedelta(minutes=1))
    assert await _fire(account, campaign_id) == "fired"


async def test_an_answer_from_before_the_tick_still_stands_until_it_is_old() -> None:
    account = await _ready()
    campaign_id = await _campaign(account, contacts=1)
    said = (await _page(account, campaign_id))["not_cold_calling"]
    assert (said["needed"], said["confirmed_by"]) == (False, None)
    assert await _rules(account, campaign_id) == []
    assert (await _post(account, f"{campaign_id}/launch"))[0] == 200

    await _set(account, campaign_id, "consent_collected_at = :at", at=OLD)
    assert await _tick(account) == []
    page = await _page(account, campaign_id)
    assert [b["rule"] for b in page["not_calling"]] == ["consent_too_old"]
    assert page["not_cold_calling"]["needed"] is True
    await _confirm(account, campaign_id)
    assert (await _page(account, campaign_id))["not_calling"] == []
    assert len(await _tick(account)) == 1
    # The record it replaced stays in the audit, beside who confirmed the new one.
    assert await _audits(account, campaign_id) == [
        (
            "campaign.consent_superseded",
            "system",
            f"{campaign_id}:existing_customer:{OLD.isoformat()}",
        ),
        (CONFIRMED_ACTION, "user", str(campaign_id)),
    ]


async def test_an_archived_campaign_takes_no_tick() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account, status="paused")
    await _set(account, campaign_id, "archived_at = now()")
    status, problem = await _post(
        account,
        f"{campaign_id}/not-cold-calling",
        {"confirmed": True, "statement_version": STATEMENT_VERSION},
    )
    assert status == 409 and problem["type"].endswith("campaign_archived")


async def test_only_somebody_of_the_business_can_say_it() -> None:
    account = await _ready()
    campaign_id = await _unconfirmed(account)
    operator = Principal(
        realm="admin",
        user_id=uuid.uuid4(),
        tenant_id=account.tenant_id,
        role="owner",
        impersonating=True,
    )
    async with tenant_session(account.tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await confirm_not_cold_calling(
                campaign_id,
                NotColdCallingIn(confirmed=True, statement_version=STATEMENT_VERSION),
                session,
                Request({"type": "http", "headers": [], "client": None}),
                operator,
            )
    assert refused.value.code == "not_cold_calling_yours_to_say"
    assert await _rules(account, campaign_id) == ["consent_provenance_missing"]
