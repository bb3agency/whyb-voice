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


async def _switch(owner: dict[str, str], **body: bool) -> None:
    async with _client() as client:
        assert (await client.put(SWITCHES, headers=owner, json=body)).status_code == 200


@pytest.mark.parametrize("still_on", [True, False])
async def test_a_plan_staff_approved_runs_while_the_owner_lets_them_call(still_on: bool) -> None:
    """Calling off many call-backs is a plan the worker runs after the press. FAILS IF the
    worker reads the role without the switch: staff who may call approve it, and nothing is
    done. Switched off before it runs, nothing is."""
    from apps.api.copilot.call_actions_test import _statuses, _waiting_callbacks
    from apps.workers.copilot_plans import run_copilot_plan
    from tests.lead_dial_routes_test import _lead

    tenant_id, agent_id, slug, owner = await _dialable_tenant()
    await _lead(tenant_id, agent_id)
    _user, token = await _make_member(tenant_id, "staff")
    ids = await _waiting_callbacks(tenant_id, 2)
    await _switch(owner, may_place_calls=True)
    async with _client() as client:
        plan = await client.post(
            "/v1/copilot/plans",
            headers=_h(token, slug),
            json={
                "tool": "callbacks_change_bulk",
                "args": {"change": "cancel", "callback_ids": [str(i) for i in ids]},
            },
        )
        assert plan.status_code == 201, plan.text
        approved = await client.post(
            f"/v1/copilot/plans/{plan.json()['id']}/approve",
            headers=_h(token, slug),
            json={"plan_hash": plan.json()["plan_hash"]},
        )
        assert approved.status_code == 200, approved.text
    await _switch(owner, may_place_calls=still_on)
    outcome = await run_copilot_plan(
        {}, {"tenant_id": str(tenant_id), "plan_id": plan.json()["id"]}
    )
    assert outcome == ("done" if still_on else "forbidden")
    after = [status for status, _at in await _statuses(tenant_id, ids)]
    assert after == ["cancelled" if still_on else "scheduled"] * 2


@pytest.mark.parametrize("meanwhile", ["nothing", "switched_off", "made_staff"])
async def test_a_task_acts_with_what_its_person_may_do_and_stops_when_that_is_taken_away(
    monkeypatch: pytest.MonkeyPatch, meanwhile: str
) -> None:
    """FAILS IF a task is run by the role alone (staff who may call are refused in a task), or
    goes on with an owner's rights after they were made staff, or after calling was switched
    off."""
    from collections.abc import AsyncIterator
    from typing import Any

    from apps.api.copilot import jobs, service
    from apps.api.copilot.schemas import CopilotStepEvent
    from apps.api.db.session import tenant_session
    from apps.workers import copilot_jobs
    from sqlalchemy import text
    from tests.conftest import turn_pip_on_for_tests

    tenant_id, _agent, _slug, owner = await _dialable_tenant()
    user_id, _token = await _make_member(
        tenant_id, "owner" if meanwhile == "made_staff" else "staff"
    )
    await turn_pip_on_for_tests(tenant_id)
    await _switch(owner, may_place_calls=True)
    async with tenant_session(tenant_id) as session:
        job = await jobs.create_job(
            session,
            tenant_id=tenant_id,
            user_id=user_id,
            goal="call them back",
            screen_route="/c/{slug}/calls",
        )
    went_on: list[bool] = []

    async def run(*_args: Any, **kwargs: Any) -> AsyncIterator[service.CopilotEvent]:
        assert holds(kwargs["principal"], "calls:place")
        assert kwargs["tool_context"].granted == kwargs["principal"].granted
        if meanwhile == "switched_off":
            await _switch(owner, may_place_calls=False)
        elif meanwhile == "made_staff":
            async with tenant_session(tenant_id) as session:
                await session.execute(
                    text("UPDATE memberships SET role = 'staff' WHERE user_id = :u"),
                    {"u": user_id},
                )
        yield service.CopilotEvent(
            step=CopilotStepEvent(
                id="1", tool="calls_recent", args="", label="Looked at calls", status="done"
            )
        )
        went_on.append(True)
        yield service.CopilotEvent(text="Done.")

    monkeypatch.setattr(service, "run_copilot", run)
    ended = await copilot_jobs.run_copilot_job(
        {}, {"job_id": str(job.id), "tenant_id": str(tenant_id)}
    )
    assert ended == ("done" if meanwhile == "nothing" else "failed")
    assert went_on == ([True] if meanwhile == "nothing" else [])
    async with tenant_session(tenant_id) as session:
        row = await jobs.read_job(session, job_id=job.id, user_id=user_id)
    assert row is not None
    assert row.error_code == (None if meanwhile == "nothing" else "copilot_access_changed")
