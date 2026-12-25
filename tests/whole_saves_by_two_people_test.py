"""Two people edit one thing that a save replaces whole: the second is told, not obeyed.

Each screen reads the value with its digest (or, for a follow-up, its `updated_at`) and sends it
back. A client that sends none is answered as before, and the same save sent twice is no
conflict.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.db.session import tenant_session
from apps.api.follow_ups.runner import ensure_call_new_leads
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.lead_fields_test import _tenant


async def _call(method: str, path: str, token: str, body: Any = None) -> tuple[int, Any]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        response = await http.request(
            method, path, json=body, headers={"Authorization": f"Bearer {token}"}
        )
    return response.status_code, response.json()


CALLING = {"days": ["mon", "tue"], "after_hours": "next_open"}


async def _campaign_alerts(tenant_id: uuid.UUID) -> str:
    campaign_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, status) "
                "SELECT :c, :t, id, 'Draft', 'promotional', 'draft' FROM agents LIMIT 1"
            ),
            {"c": campaign_id, "t": tenant_id},
        )
    return f"/v1/campaigns/{campaign_id}/team-alert"


@pytest.mark.parametrize(
    ("path", "mine", "theirs", "code"),
    [
        (
            "/v1/lead-stages",
            {"labels": {"hot": "App installed"}},
            {"labels": {"won": "Paid"}},
            "stage_names_changed_elsewhere",
        ),
        (
            "/v1/lead-calling",
            CALLING,
            {**CALLING, "holidays": ["2027-01-26"]},
            "lead_calling_changed_elsewhere",
        ),
        ("team-alert", {"on_outcomes": []}, None, "team_alert_changed_elsewhere"),
    ],
)
async def test_the_second_of_two_saves_is_refused(
    path: str, mine: dict[str, Any], theirs: dict[str, Any] | None, code: str
) -> None:
    tenant_id, token = await _tenant("real_estate")
    if path == "team-alert":
        path = await _campaign_alerts(tenant_id)
    _, opened = await _call("GET", path, token)
    if theirs is None:
        theirs = {"on_outcomes": [o["key"] for o in opened["outcomes"]][:2]}
        assert len({*theirs["on_outcomes"], *opened["on_outcomes"]}) > len(opened["on_outcomes"])
    digest = opened["digest"]

    status, saved = await _call("PUT", path, token, {**theirs, "expected_digest": digest})
    assert status == 200, saved
    status, refused = await _call("PUT", path, token, {**mine, "expected_digest": digest})
    assert status == 409 and refused["type"].endswith(f"/{code}")
    assert (await _call("GET", path, token))[1]["digest"] == saved["digest"] != digest

    # Sent again after a lost answer: what it asks for is already so.
    status, _ = await _call("PUT", path, token, {**theirs, "expected_digest": digest})
    assert status == 200
    status, _ = await _call("PUT", path, token, {**mine, "expected_digest": saved["digest"]})
    assert status == 200
    # Today's screens send none.
    assert (await _call("PUT", path, token, theirs))[0] == 200


async def test_two_people_on_the_business_profile_lose_nothing() -> None:
    _tenant_id, token = await _tenant("real_estate")
    path = "/v1/business-profile"
    _, opened = await _call("GET", path, token)
    digests = opened["digests"]

    def body(**sections: Any) -> dict[str, Any]:
        return {**sections, "expected_digests": {k: digests[k] for k in sections}}

    theirs = body(contacts=[{"label": "Front desk", "phone_e164": "+919876500011"}])
    assert (await _call("PATCH", path, token, theirs))[0] == 200
    # The same section, from the page opened before it.
    mine = body(contacts=[{"label": "Sales", "phone_e164": "+919876500012"}])
    status, refused = await _call("PATCH", path, token, mine)
    assert status == 409 and refused["type"].endswith("/business_profile_changed_elsewhere")
    # Another section is nobody else's.
    status, saved = await _call("PATCH", path, token, body(booking_rules="Ask for a visit."))
    assert status == 200
    assert [c["label"] for c in saved["contacts"]] == ["Front desk"]
    assert saved["booking_rules"] == "Ask for a visit."
    # Sent twice, and sent by today's screens.
    assert (await _call("PATCH", path, token, theirs))[0] == 200
    assert (await _call("PATCH", path, token, {"booking_rules": "Walk in."}))[0] == 200


async def test_two_people_on_a_follow_up_draft_lose_nothing() -> None:
    tenant_id, token = await _tenant("real_estate")
    async with tenant_session(tenant_id) as session:
        await ensure_call_new_leads(session, tenant_id=tenant_id)
        follow_up_id = await session.scalar(text("SELECT id FROM follow_ups"))
    path = f"/v1/follow-ups/{follow_up_id}"
    _, opened = await _call("GET", path, token)
    at = opened["updated_at"]
    status, saved = await _call(
        "PATCH", path, token, {"name": "Ring them", "expected_updated_at": at}
    )
    assert status == 200, saved

    steps = [{k: v for k, v in step.items() if k != "summary"} for step in opened["steps"]]
    draft = {"trigger": opened["trigger"], "steps": steps, "settings": opened["settings"]}
    for method, url, sent in (
        ("PUT", f"{path}/draft", draft),
        ("PATCH", path, {"name": "Mine"}),
    ):
        status, refused = await _call(method, url, token, {**sent, "expected_updated_at": at})
        assert status == 409 and refused["type"].endswith("/follow_up_changed")
        assert "not saved" in refused["detail"]
    assert (await _call("GET", path, token))[1]["name"] == "Ring them"
    status, _ = await _call(
        "PUT", f"{path}/draft", token, {**draft, "expected_updated_at": saved["updated_at"]}
    )
    assert status == 200
    assert (await _call("PUT", f"{path}/draft", token, draft))[0] == 200
