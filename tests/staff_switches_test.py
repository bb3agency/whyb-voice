"""What an owner may let their staff do: call one person, play a recording (D-1305)."""

from __future__ import annotations

import uuid

import pytest
from apps.api.core.context import Principal
from apps.api.core.rbac import ROLE_PERMISSIONS, STAFF_SWITCHES, holds
from tests.authz_audit_test import _make_member
from tests.lead_dial_routes_test import _client, _dialable_tenant

pytestmark = [pytest.mark.rls]

SWITCHES = "/v1/organization/staff-switches"


def _h(token: str, slug: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}", "X-Whyb-Org": slug}


async def test_each_switch_opens_its_one_act_to_staff_and_nothing_else() -> None:
    tenant_id, _agent, slug, owner = await _dialable_tenant()
    _user, token = await _make_member(tenant_id, "staff")
    staff = _h(token, slug)
    call = uuid.uuid4()
    acts = {
        "calls:place": ("POST", f"/v1/calls/{call}/callback"),
        "recordings:play": ("GET", f"/v1/calls/{call}/recording"),
    }
    always_the_owners = (
        ("GET", f"/v1/calls/{call}/recording/download"),
        ("GET", f"/v1/calls/{call}/transcript/raw"),
        ("GET", "/v1/calls/export.csv"),
        ("POST", f"/v1/campaigns/{call}/launch"),
        ("PUT", SWITCHES),
    )
    async with _client() as client:

        async def allowed() -> set[str]:
            answers = {
                name: await client.request(method, path, headers=staff)
                for name, (method, path) in acts.items()
            }
            assert {answer.status_code for answer in answers.values()} <= {403, 404}
            told = (await client.get("/v1/me", headers=staff)).json()["permissions"]
            may = {name for name, answer in answers.items() if answer.status_code == 404}
            # The screens are told exactly what the doors do.
            assert may == set(told) & set(acts)
            return may

        assert await allowed() == set()
        assert (await client.get(SWITCHES, headers=staff)).json() == {
            "may_place_calls": False,
            "may_play_recordings": False,
        }
        for body, opened in (
            ({"may_place_calls": True, "may_play_recordings": False}, {"calls:place"}),
            ({"may_place_calls": False, "may_play_recordings": True}, {"recordings:play"}),
            ({"may_place_calls": True, "may_play_recordings": True}, set(acts)),
            ({"may_place_calls": False, "may_play_recordings": False}, set()),
        ):
            saved = await client.put(SWITCHES, headers=owner, json=body)
            assert saved.status_code == 200 and saved.json() == body
            assert await allowed() == opened
            for method, path in always_the_owners:
                refused = await client.request(method, path, headers=staff, json=body)
                assert refused.status_code == 403, path


async def test_changing_one_switch_leaves_the_other_as_it_is() -> None:
    _tenant, _agent, _slug, owner = await _dialable_tenant()
    async with _client() as client:
        for body, now in (
            ({"may_place_calls": True}, (True, False)),
            ({"may_play_recordings": True}, (True, True)),
            ({"may_place_calls": False}, (False, True)),
            ({}, (False, True)),
        ):
            saved = await client.put(SWITCHES, headers=owner, json=body)
            assert saved.status_code == 200, saved.text
            assert tuple(saved.json().values()) == now
            assert (await client.get(SWITCHES, headers=owner)).json() == saved.json()


async def test_the_search_box_shows_staff_the_call_page_only_while_they_may_call() -> None:
    tenant_id, _agent, slug, owner = await _dialable_tenant()
    _user, token = await _make_member(tenant_id, "staff")
    async with _client() as client:
        for may in (False, True):
            await client.put(SWITCHES, headers=owner, json={"may_place_calls": may})
            found = await client.post(
                "/v1/find", headers=_h(token, slug), json={"q": "make a call"}
            )
            assert found.status_code == 200, found.text
            routes = [screen["route"] for screen in found.json()["screens"]]
            assert ("/c/{slug}/make-a-call" in routes) is may


async def test_the_switches_of_one_account_open_nothing_in_another() -> None:
    _tenant, _agent, _slug, owner = await _dialable_tenant()
    theirs, _agent2, their_slug, _owner2 = await _dialable_tenant()
    _user, token = await _make_member(theirs, "staff")
    async with _client() as client:
        on = {"may_place_calls": True, "may_play_recordings": True}
        assert (await client.put(SWITCHES, headers=owner, json=on)).status_code == 200
        told = (await client.get("/v1/me", headers=_h(token, their_slug))).json()["permissions"]
    assert not set(told) & set(STAFF_SWITCHES.values())


def test_the_owner_needs_no_switch_and_staff_hold_neither_by_role() -> None:
    who = {"realm": "client", "user_id": uuid.uuid4(), "tenant_id": uuid.uuid4()}
    for permission in STAFF_SWITCHES.values():
        assert permission in ROLE_PERMISSIONS["owner"]
        assert not holds(Principal(role="staff", **who), permission)  # type: ignore[arg-type]
        assert holds(
            Principal(role="staff", granted=frozenset({permission}), **who),  # type: ignore[arg-type]
            permission,
        )
