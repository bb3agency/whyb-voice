"""The client's handover screen, over HTTP (D-533, D-695).

The list is a SELECTION from the business's one escalation roster: names and numbers are
kept on the business profile, and each agent says only who of them it may put a caller
through to, in what order. Two things are worth asserting through the route:

* **The whole list is one write**, so a re-order and a removal land together or not at all.
* **The read answers "and is it working right now"**, which is the question the screen is
  for: it depends on the switch, on who is active, and on a clock.
"""

from __future__ import annotations

import json
import uuid
from typing import Any

import pytest
from apps.api.agents import urgent_calls
from apps.api.agents.business_hours import DAYS
from apps.api.agents.handoff import (
    HANDOFF_TRIGGER_DEFAULT,
    MAX_HANDOFF_MEMBERS,
    MAX_URGENT_SIGN_CHARS,
    MAX_URGENT_SIGNS,
)
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import reset_engine_cache
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.call_handling_test import _runs
from tests.conftest import accept_agreements, business_contact, create_org_with_receptionist


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


async def _account(role: str = "owner") -> tuple[uuid.UUID, uuid.UUID, dict[str, str]]:
    """A client whose business profile is open round the clock (`accept_agreements`), so
    "who is on duty" is decided by the roster rather than by the hour this suite runs."""
    reset_engine_cache()
    created = await create_org_with_receptionist(
        name="Handoff routes",
        slug=f"handoff-rt-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(created["id"]))
    agent_id = uuid.UUID(str(created["agent_id"]))
    await accept_agreements(tenant_id)
    user_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, created_at, updated_at) "
                "VALUES (:id, :email, now(), now())"
            ),
            {"id": user_id, "email": f"{user_id}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (:id, :tid, :uid, :role, now(), now())"
            ),
            {"id": uuid.uuid4(), "tid": tenant_id, "uid": user_id, "role": role},
        )
    return tenant_id, agent_id, {"Authorization": f"Bearer dev:client:{user_id}"}


async def _member(tenant_id: uuid.UUID, label: str, phone: str, **kw: Any) -> dict[str, Any]:
    contact_id = await business_contact(tenant_id, phone=phone, label=label)
    return {"contact_id": str(contact_id), **kw}


async def test_the_roster_round_trips_and_the_order_is_the_order_chosen() -> None:
    tenant_id, agent_id, headers = await _account()
    members = [
        await _member(tenant_id, "Ravi", "+919000000001"),
        await _member(tenant_id, "Priya", "+919000000002"),
    ]
    async with _client() as client:
        response = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": members},
            headers=headers,
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert [m["label"] for m in body["members"]] == ["Ravi", "Priya"]
    assert [m["contact_id"] for m in body["members"]] == [m["contact_id"] for m in members]
    assert [m["position"] for m in body["members"]] == [0, 1]
    # POSITION 0 IS WHO ANSWERS.
    assert body["on_duty_member_id"] == body["members"][0]["id"]
    assert body["members"][0]["on_duty"] is True
    assert body["members"][1]["on_duty"] is False
    assert body["unavailable_reason"] is None
    assert body["trigger"] is None
    assert body["effective_trigger"] == HANDOFF_TRIGGER_DEFAULT
    assert body["spoken_line"]


async def test_a_saved_list_reaches_the_agents_calls_without_a_publish_by_hand() -> None:
    """An engine that holds the destination itself went on ringing the person just switched
    off until something else republished the agent."""
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        for status, queued in (("draft", []), ("live", [("agent", agent_id, ["hand_over"])])):
            async with tenant_session(tenant_id) as session:
                await session.execute(
                    text("UPDATE agents SET status = :s WHERE id = :a"),
                    {"s": status, "a": agent_id},
                )
            saved = await client.put(
                path, json={"enabled": True, "members": [ravi]}, headers=headers
            )
            assert saved.status_code == 200, saved.text
            assert await _runs(tenant_id) == queued


async def test_an_agent_may_take_a_subset_of_the_business_roster() -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    await _member(tenant_id, "Priya", "+919000000002")
    async with _client() as client:
        response = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [ravi]},
            headers=headers,
        )
    assert [m["label"] for m in response.json()["members"]] == ["Ravi"]


async def test_a_reorder_and_a_removal_are_one_write() -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    priya = await _member(tenant_id, "Priya", "+919000000002")
    sunil = await _member(tenant_id, "Sunil", "+919000000003")
    async with _client() as client:
        await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [ravi, priya, sunil]},
            headers=headers,
        )
        response = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [priya, {**ravi, "active": False}]},
            headers=headers,
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert [m["label"] for m in body["members"]] == ["Priya", "Ravi"]
    assert body["members"][1]["active"] is False
    assert body["on_duty_member_id"] == body["members"][0]["id"]


async def test_the_same_person_twice_is_refused_rather_than_normalised() -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    async with _client() as client:
        response = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [ravi, ravi]},
            headers=headers,
        )
    assert response.status_code == 422
    assert response.json()["type"].endswith("handoff_duplicate_contact")


async def test_switching_it_on_with_nobody_on_the_list_is_refused() -> None:
    _tenant_id, agent_id, headers = await _account()
    async with _client() as client:
        response = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": []},
            headers=headers,
        )
    assert response.status_code == 422
    assert response.json()["type"].endswith("handoff_no_members")


async def test_an_eleventh_person_is_refused_at_the_boundary() -> None:
    tenant_id, agent_id, headers = await _account()
    members = [
        await _member(tenant_id, f"P{i}", f"+9190000001{i:02d}")
        for i in range(MAX_HANDOFF_MEMBERS + 1)
    ]
    async with _client() as client:
        response = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": members},
            headers=headers,
        )
    assert response.status_code == 422


async def test_a_contact_that_is_not_on_file_is_refused_and_nothing_is_written() -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    async with _client() as client:
        refused = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [ravi, {"contact_id": str(uuid.uuid4())}]},
            headers=headers,
        )
        after = await client.get(f"/v1/agents/{agent_id}/handoff", headers=headers)
    assert refused.status_code == 404, refused.text
    assert after.json()["members"] == []


async def test_the_read_says_why_nobody_is_on_duty_and_what_to_do_about_it() -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    async with _client() as client:
        await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": False, "members": [ravi]},
            headers=headers,
        )
        response = await client.get(f"/v1/agents/{agent_id}/handoff", headers=headers)
    body = response.json()
    assert body["on_duty_member_id"] is None
    assert body["unavailable_reason"] == "disabled"
    assert body["remediation"]
    assert body["published"] is False, "this agent has never been published"


async def test_a_staff_member_may_read_the_list_and_not_rewrite_it() -> None:
    tenant_id, agent_id, headers = await _account(role="staff")
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    async with _client() as client:
        read = await client.get(f"/v1/agents/{agent_id}/handoff", headers=headers)
        write = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [ravi]},
            headers=headers,
        )
    assert read.status_code == 200
    assert write.status_code == 403


async def test_another_tenants_agent_is_not_reachable_through_the_path() -> None:
    _first_tenant, first_agent, _first_headers = await _account()
    _second_tenant, _second_agent, second_headers = await _account()
    async with _client() as client:
        response = await client.get(f"/v1/agents/{first_agent}/handoff", headers=second_headers)
    assert response.status_code == 404


async def test_saving_the_list_keeps_who_took_each_past_call() -> None:
    """A past handover names the person rung. Saving the list again (here a swap and one
    removal) read "Someone since removed" beside people still on it."""
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    priya = await _member(tenant_id, "Priya", "+919000000002")
    sunil = await _member(tenant_id, "Sunil", "+919000000003")
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        first = await client.put(
            path, json={"enabled": True, "members": [ravi, priya, sunil]}, headers=headers
        )
        async with tenant_session(tenant_id) as session:
            for minutes, member in enumerate(first.json()["members"]):
                await session.execute(
                    text(
                        "INSERT INTO handoff_attempts (id, tenant_id, agent_id, "
                        "source_execution_id, member_id, destination_e164, started_at) VALUES "
                        "(:id, :t, :a, :ecid, :m, :to, now() - make_interval(mins => :ago))"
                    ),
                    {
                        "id": uuid.uuid4(),
                        "t": tenant_id,
                        "a": agent_id,
                        "ecid": f"exec-{uuid.uuid4().hex}",
                        "m": uuid.UUID(member["id"]),
                        "to": member["phone_e164"],
                        "ago": minutes,
                    },
                )
        saved = await client.put(
            path,
            json={"enabled": True, "members": [{**priya, "active": False}, ravi]},
            headers=headers,
        )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert [(m["label"], m["position"], m["active"]) for m in body["members"]] == [
        ("Priya", 0, False),
        ("Ravi", 1, True),
    ]
    assert [attempt["member"] for attempt in body["recent"]] == ["Ravi", "Priya", None]


async def test_a_list_changed_meanwhile_is_not_saved_over() -> None:
    """Two people editing one list: the second save used to put the first one's change back."""
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    priya = await _member(tenant_id, "Priya", "+919000000002")
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        opened = (await client.get(path, headers=headers)).json()["digest"]
        first = {"enabled": True, "members": [ravi], "expected_digest": opened}
        saved = await client.put(path, json=first, headers=headers)
        assert saved.status_code == 200, saved.text

        second = {"enabled": True, "members": [priya], "expected_digest": opened}
        refused = await client.put(path, json=second, headers=headers)
        assert refused.status_code == 409, refused.text
        assert refused.json()["type"].endswith("/handoff_changed_elsewhere")
        now = (await client.get(path, headers=headers)).json()
        assert [m["label"] for m in now["members"]] == ["Ravi"]

        # The same save again after a lost answer is no conflict with itself.
        assert (await client.put(path, json=first, headers=headers)).status_code == 200
        # A contact renamed on the business profile changes no list.
        async with tenant_session(tenant_id) as session:
            await session.execute(text("UPDATE agent_handoff_members SET label = 'Ravi Kumar'"))
        latest = {**second, "expected_digest": now["digest"]}
        assert (await client.put(path, json=latest, headers=headers)).status_code == 200
        # A client that sends no digest is answered as before.
        assert (
            await client.put(path, json={"enabled": False, "members": []}, headers=headers)
        ).status_code == 200


@pytest.fixture
def urgent_open(monkeypatch: pytest.MonkeyPatch) -> list[uuid.UUID]:
    """Urgent calls open to every account; returns the agents the AI was asked to judge."""
    asked: list[uuid.UUID] = []

    async def _queue(_session: object, *, tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
        del tenant_id
        asked.append(agent_id)

    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "all")
    monkeypatch.setattr(urgent_calls, "queue_judgement", _queue)
    return asked


async def _store_signs(tenant_id: uuid.UUID, agent_id: uuid.UUID, *signs: tuple[str, str]) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET urgent_signs = CAST(:s AS jsonb) WHERE id = :a"),
            {"s": json.dumps([{"text": t, "by": by} for t, by in signs]), "a": agent_id},
        )


async def test_urgent_choices_round_trip_and_one_person_may_take_only_one_kind(
    urgent_open: list[uuid.UUID],
) -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001", takes_urgent=True, takes_calls=False)
    priya = await _member(tenant_id, "Priya", "+919000000002")
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        saved = await client.put(
            path,
            json={
                "enabled": True,
                "members": [ravi, priya],
                "urgent": {"enabled": True, "hours": "open", "signs": [], "help_number": "108"},
                "whatsapp": False,
            },
            headers=headers,
        )
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["urgent"] == {
        "enabled": True,
        "hours": "open",
        "signs": [],
        "writing": False,
        "help_number": "108",
        "default_help_number": get_settings().emergency_number,
        "available": True,
        "suggested": False,
    }
    assert body["whatsapp"] is False
    assert [(m["label"], m["takes_calls"], m["takes_urgent"]) for m in body["members"]] == [
        ("Ravi", False, True),
        ("Priya", True, False),
    ]
    # Ravi is first on the list and is rung only for urgent calls.
    assert body["on_duty_member_id"] == body["members"][1]["id"]


async def test_a_save_that_says_nothing_of_urgent_calls_leaves_them_as_they_are(
    urgent_open: list[uuid.UUID],
) -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    path = f"/v1/agents/{agent_id}/handoff"
    urgent = {
        "enabled": True,
        "hours": "open",
        "signs": [{"text": "Water is coming in"}],
        "help_number": "108",
    }
    async with _client() as client:
        first = await client.put(
            path,
            json={
                "enabled": True,
                "members": [{**ravi, "takes_urgent": True}],
                "urgent": urgent,
                "whatsapp": False,
            },
            headers=headers,
        )
        assert first.status_code == 200, first.text
        older = await client.put(path, json={"enabled": True, "members": [ravi]}, headers=headers)
    assert older.status_code == 200, older.text
    before, after = first.json(), older.json()
    for kept in ("urgent", "whatsapp", "members", "digest"):
        assert after[kept] == before[kept]


async def test_urgent_calls_need_somebody_to_ring(urgent_open: list[uuid.UUID]) -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    async with _client() as client:
        refused = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [ravi], "urgent": {"enabled": True}},
            headers=headers,
        )
    assert refused.status_code == 422
    assert refused.json()["type"].endswith("handoff_urgent_nobody")
    assert refused.json()["remediation"]


async def test_a_person_rung_only_for_urgent_calls_does_not_take_the_others(
    urgent_open: list[uuid.UUID],
) -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001", takes_calls=False, takes_urgent=True)
    async with _client() as client:
        refused = await client.put(
            f"/v1/agents/{agent_id}/handoff",
            json={"enabled": True, "members": [ravi]},
            headers=headers,
        )
    assert refused.json()["type"].endswith("handoff_no_members")


async def test_a_sign_the_owner_changes_is_the_owners(urgent_open: list[uuid.UUID]) -> None:
    tenant_id, agent_id, headers = await _account()
    await _store_signs(tenant_id, agent_id, ("Gas smell", "ai"), ("No power", "ai"))
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        saved = await client.put(
            path,
            json={
                "enabled": False,
                "members": [],
                "urgent": {
                    "enabled": False,
                    "signs": [
                        {"text": "Gas smell", "by": "ai"},
                        {"text": "  No power  at night ", "by": "ai"},
                        {"text": "gas SMELL"},
                        {"text": "   "},
                    ],
                },
            },
            headers=headers,
        )
    assert saved.status_code == 200, saved.text
    assert saved.json()["urgent"]["signs"] == [
        {"text": "Gas smell", "by": "ai"},
        {"text": "No power at night", "by": "owner"},
    ]


async def test_signs_and_the_help_number_are_bounded() -> None:
    _tenant_id, agent_id, headers = await _account()
    many = [{"text": f"Sign {n}"} for n in range(MAX_URGENT_SIGNS + 1)]
    async with _client() as client:
        for urgent in (
            {"signs": many},
            {"signs": [{"text": "x" * (MAX_URGENT_SIGN_CHARS + 1)}]},
            {"help_number": "+91 112"},
            {"help_number": "12"},
        ):
            refused = await client.put(
                f"/v1/agents/{agent_id}/handoff",
                json={"enabled": False, "members": [], "urgent": {"enabled": False, **urgent}},
                headers=headers,
            )
            assert refused.status_code == 422, urgent


async def test_the_first_look_and_switching_on_ask_the_ai_for_the_signs(
    urgent_open: list[uuid.UUID],
) -> None:
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001", takes_urgent=True)
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        looked = (await client.get(path, headers=headers)).json()["urgent"]
        assert (looked["writing"], looked["signs"], urgent_open) == (True, [], [agent_id])
        saved = await client.put(
            path,
            json={"enabled": False, "members": [ravi], "urgent": {"enabled": True}},
            headers=headers,
        )
        assert saved.json()["urgent"]["writing"] is True, saved.text
        assert urgent_open == [agent_id, agent_id]
        await _store_signs(tenant_id, agent_id)
        assert (await client.get(path, headers=headers)).json()["urgent"]["writing"] is False
    assert urgent_open == [agent_id, agent_id]


async def test_urgent_calls_not_open_to_the_account_are_neither_shown_nor_written(
    urgent_open: list[uuid.UUID], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", str(uuid.uuid4()))
    _tenant_id, agent_id, headers = await _account()
    async with _client() as client:
        urgent = (await client.get(f"/v1/agents/{agent_id}/handoff", headers=headers)).json()[
            "urgent"
        ]
    assert (urgent["available"], urgent["writing"], urgent_open) == (False, False, [])


async def test_a_business_with_urgent_callers_is_asked_to_choose_who_we_ring(
    urgent_open: list[uuid.UUID],
) -> None:
    """On the panel, and among the agent's set-up checks, until somebody is chosen."""
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    path = f"/v1/agents/{agent_id}/handoff"

    async def said(client: AsyncClient) -> tuple[bool, bool]:
        panel = (await client.get(path, headers=headers)).json()["urgent"]["suggested"]
        checks = (await client.get(f"/v1/agents/{agent_id}/readiness", headers=headers)).json()
        return panel, "urgent" in [one["kind"] for one in checks["advice"]]

    async with _client() as client:
        # Nothing urgent for this business, which is the AI's answer too.
        await _store_signs(tenant_id, agent_id)
        assert await said(client) == (False, False)
        await _store_signs(tenant_id, agent_id, ("Gas smell", "ai"))
        assert await said(client) == (True, True)
        chosen = {"enabled": False, "members": [{**ravi, "takes_urgent": True}]}
        assert (await client.put(path, json=chosen, headers=headers)).status_code == 200
        assert await said(client) == (False, False)


async def test_nobody_is_messaged_until_a_save_said_they_agreed() -> None:
    """The WhatsApp switch is on from the start; the owner's save beside our sentence is what says
    that the people listed agreed, and it covers the numbers it was made of."""
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    priya = await _member(tenant_id, "Priya", "+919000000002")
    path = f"/v1/agents/{agent_id}/handoff"

    async def agreed(client: AsyncClient, **save: Any) -> list[bool]:
        saved = await client.put(path, json={"enabled": True, **save}, headers=headers)
        assert saved.status_code == 200, saved.text
        return [m["whatsapp_agreed"] for m in saved.json()["members"]]

    async with _client() as client:
        opened = (await client.get(path, headers=headers)).json()
        assert opened["whatsapp"] is True
        notice = opened["whatsapp_notice"]
        assert "have agreed" in notice["text"]
        ticked = {"whatsapp_agreed": True, "whatsapp_notice": notice["version"]}
        # A save that says nothing of the box, and a tick beside another wording, record nothing.
        assert await agreed(client, members=[ravi], whatsapp=True) == [False]
        assert await agreed(client, members=[ravi], **{**ticked, "whatsapp_notice": "x"}) == [False]
        assert await agreed(client, members=[ravi], **ticked) == [True]
        # Taken back, and said again: the last answer stands.
        assert await agreed(client, members=[ravi], whatsapp_agreed=False) == [False]
        assert await agreed(client, members=[ravi], **ticked) == [True]
        # Somebody added by a save that showed nothing is not covered by the one before.
        assert await agreed(client, members=[ravi, priya]) == [True, False]
        # Nor is another mobile.
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE business_contacts SET phone_e164 = '+919000000009' WHERE id = :c"),
                {"c": ravi["contact_id"]},
            )
        assert await agreed(client, members=[ravi, priya]) == [False, False]


async def test_the_same_answer_saved_again_is_not_written_down_twice() -> None:
    """The page sends the box with every save, so each later change of hours would add an entry for
    everybody listed. Somebody new on the list is still written down."""
    tenant_id, agent_id, headers = await _account()
    ravi = await _member(tenant_id, "Ravi", "+919000000001")
    priya = await _member(tenant_id, "Priya", "+919000000002")
    path = f"/v1/agents/{agent_id}/handoff"

    async def entries(client: AsyncClient, *members: dict[str, Any]) -> int:
        save = {"enabled": True, "members": list(members), "whatsapp_agreed": True}
        saved = await client.put(path, json={**save, "whatsapp_notice": notice}, headers=headers)
        assert saved.status_code == 200, saved.text
        assert all(m["whatsapp_agreed"] for m in saved.json()["members"])
        async with tenant_session(tenant_id) as session:
            count = await session.scalar(
                text(
                    "SELECT count(*) FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'handoff.whatsapp_agreed'"
                ),
                {"t": tenant_id},
            )
        return int(count or 0)

    async with _client() as client:
        notice = (await client.get(path, headers=headers)).json()["whatsapp_notice"]["version"]
        assert await entries(client, ravi) == 1
        assert await entries(client, ravi) == 1
        assert await entries(client, ravi, priya) == 2


async def test_a_past_urgent_call_says_who_was_rung_and_who_took_it() -> None:
    tenant_id, agent_id, headers = await _account()
    people = [
        await _member(tenant_id, "Ravi", "+919000000001"),
        await _member(tenant_id, "Priya", "+919000000002"),
    ]
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        saved = await client.put(path, json={"enabled": True, "members": people}, headers=headers)
        ids = [uuid.UUID(m["id"]) for m in saved.json()["members"]]
        async with tenant_session(tenant_id) as session:
            for minutes, (outcome, took) in enumerate((("connected", ids[1]), ("unreached", None))):
                await session.execute(
                    text(
                        "INSERT INTO handoff_attempts (id, tenant_id, agent_id, "
                        "source_execution_id, member_id, destination_e164, started_at, outcome, "
                        "urgent, rang_member_ids, settled_at) VALUES (:id, :t, :a, :ecid, :m, "
                        "'+919000000001', now() - make_interval(mins => :ago), :outcome, true, "
                        ":rang, now())"
                    ),
                    {
                        "id": uuid.uuid4(),
                        "t": tenant_id,
                        "a": agent_id,
                        "ecid": f"exec-{uuid.uuid4().hex}",
                        "m": took,
                        "ago": minutes,
                        "outcome": outcome,
                        "rang": ids,
                    },
                )
        recent = (await client.get(path, headers=headers)).json()["recent"]
    assert [(one["urgent"], one["member"], one["rang"]) for one in recent] == [
        (True, "Priya", ["Ravi", "Priya"]),
        (True, None, ["Ravi", "Priya"]),
    ]
    assert recent[1]["explanation"] == "Please ring this caller."


async def test_the_read_says_when_the_business_is_open_today() -> None:
    tenant_id, agent_id, headers = await _account()

    async def today(hours: dict[str, Any] | None) -> list[dict[str, str]] | None:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE business_profiles SET hours = CAST(:h AS jsonb)"),
                {"h": None if hours is None else json.dumps(hours)},
            )
        async with _client() as client:
            read = await client.get(f"/v1/agents/{agent_id}/handoff", headers=headers)
        assert read.status_code == 200, read.text
        said: list[dict[str, str]] | None = read.json()["opening_today"]
        return said

    twice = {"opens": "10:00", "shut_from": "13:00", "opens_again": "17:00", "closes": "21:00"}
    assert await today(dict.fromkeys(DAYS, twice)) == [
        {"opens": "10:00", "closes": "13:00"},
        {"opens": "17:00", "closes": "21:00"},
    ]
    assert await today(dict.fromkeys(DAYS)) == []
    assert await today({}) is None


async def test_the_message_shown_is_the_template_with_this_business_in_it(
    urgent_open: list[uuid.UUID], monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, agent_id, headers = await _account()
    await _store_signs(tenant_id, agent_id, ("gas smell", "ai"))
    path = f"/v1/agents/{agent_id}/handoff"
    async with _client() as client:
        urgent = (await client.get(path, headers=headers)).json()["whatsapp_preview"]
        monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "")
        ordinary = (await client.get(path, headers=headers)).json()["whatsapp_preview"]
    assert urgent.startswith("Urgent caller for Handoff routes\n")
    assert "Reason: Gas smell\n" in urgent
    assert ordinary.startswith("Caller for Handoff routes\n")
    assert "{{" not in urgent + ordinary


async def test_a_past_transfer_names_the_caller_and_their_call() -> None:
    tenant_id, agent_id, headers = await _account()
    call_id, lead_id, execution = uuid.uuid4(), uuid.uuid4(), f"exec-{uuid.uuid4().hex}"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source) "
                "VALUES (:l, :t, :a, '+919000000077', 'Lakshmi', 'inbound_call')"
            ),
            {"l": lead_id, "t": tenant_id, "a": agent_id},
        )
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, started_at, lead_id) VALUES (:c, :t, :a, :e, 'inbound', "
                "'completed', '+919000000077', '+914000000000', now(), :l)"
            ),
            {"c": call_id, "t": tenant_id, "a": agent_id, "e": execution, "l": lead_id},
        )
        for handle in (execution, f"exec-{uuid.uuid4().hex}"):
            await session.execute(
                text(
                    "INSERT INTO handoff_attempts (id, tenant_id, agent_id, source_execution_id, "
                    "destination_e164, started_at) VALUES (:id, :t, :a, :e, '+919000000001', "
                    "now() - CASE WHEN :e = :known THEN interval '0' ELSE interval '1 hour' END)"
                ),
                {
                    "id": uuid.uuid4(),
                    "t": tenant_id,
                    "a": agent_id,
                    "e": handle,
                    "known": execution,
                },
            )
    async with _client() as client:
        read = await client.get(f"/v1/agents/{agent_id}/handoff", headers=headers)
    assert [(one["caller"], one["call_id"]) for one in read.json()["recent"]] == [
        ("Lakshmi", str(call_id)),
        (None, None),
    ]
    assert "9000000077" not in read.text
