"""Everybody a fault of ours cut off is the owner's to call again, whoever rang whom (D-1216).

A campaign's people are `campaign_cut_short_test`'s; here are the callers who rang in, the new
leads and the single calls: who is listed, how each leaves, and the call placed for them.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import cut_short as campaign_cut_short
from apps.api.compliance.service import add_to_dnc
from apps.api.crm import cut_short_people
from apps.api.crm.attention import CUT_SHORT_THEY_RANG, CUT_SHORT_WE_RANG, attention_queue
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from tests.agent_lifecycle_test import _number
from tests.campaign_cut_short_test import CUT, Cut, _another_call, _daytime, _waiting
from tests.dial_through_test import _live_line
from tests.lead_dial_routes_test import _client, _dialable_tenant, _finished_call, _lead
from whyb_shared.calling_window import IST

__all__ = ["_daytime"]


async def _broken(direction: str = "inbound", **more: Any) -> Cut:
    """One call a fault of ours ended, that no campaign placed."""
    made = Cut()
    made.tenant, made.agent, _slug, made.headers = await _dialable_tenant()
    lead, made.phone = await _lead(made.tenant, made.agent)
    made.call = await _finished_call(made.tenant, made.agent, lead, made.phone)
    if direction == "inbound":
        await made.run(
            "UPDATE calls SET direction = 'inbound', from_e164 = to_e164, to_e164 = "
            "'+918040000000' WHERE id = :c",
            c=made.call,
        )
    sets = "".join(f", {name} = :{name}" for name in more)
    await made.run(
        f"UPDATE calls SET ending = CAST(:e AS jsonb){sets} WHERE id = :c",
        e=CUT,
        c=made.call,
        **more,
    )
    return made


async def _listed(made: Cut) -> list[UUID]:
    async with tenant_session(made.tenant) as session:
        total, people = await cut_short_people.people(session)
    assert total == len(people)
    return [p.call_id for p in people]


async def _items(made: Cut) -> dict[str, list[dict[str, Any]]]:
    async with tenant_session(made.tenant) as session:
        queue = await attention_queue(session)
    kinds = ("call_cut_short", "call_needs_you")
    return {k: [i for i in queue["items"] if i["kind"] == k] for k in kinds}


@pytest.mark.parametrize("direction", ["inbound", "outbound"])
async def test_the_owner_is_told_once_and_led_to_the_call(direction: str) -> None:
    made = await _broken(direction)
    shown = await _items(made)
    [item] = shown["call_cut_short"]
    assert shown["call_needs_you"] == [], "the same person was named twice"
    assert (item["id"], item["href"]) == (str(made.call), f"/calls/{made.call}")
    assert item["title"].startswith("Call ") and item["title"].endswith(" again")
    said = CUT_SHORT_THEY_RANG if direction == "inbound" else CUT_SHORT_WE_RANG
    assert item["detail"] == said


async def test_somebody_with_no_name_takes_the_article_of_the_business_word() -> None:
    made = await _broken()
    await made.run("UPDATE leads SET name = NULL")
    await made.run(
        "UPDATE organizations SET own_words = CAST(:w AS jsonb) WHERE id = :t",
        w='{"person": "applicant", "people": "applicants"}',
        t=made.tenant,
    )
    [item] = (await _items(made))["call_cut_short"]
    assert item["title"] == "Call an applicant again"


@pytest.mark.parametrize(
    "more",
    [
        {"outcome_tag": "answered"},
        {"goal_reached": "yes"},
        {"refusal_reason": "not_interested"},
        {"paid_test_call": True},
        {"follow_up_state": "resolved"},
        {"from_e164": None},
    ],
)
async def test_somebody_nothing_is_owed_to_is_not_listed(more: dict[str, Any]) -> None:
    assert await _listed(await _broken(**more)) == []


async def test_a_call_that_ended_by_itself_is_not_listed() -> None:
    made = await _broken()
    await made.run("UPDATE calls SET ending = NULL WHERE id = :c", c=made.call)
    assert await _listed(made) == []


@pytest.mark.parametrize("direction", ["inbound", "outbound"])
async def test_a_conversation_since_takes_them_off_and_the_button_says_so(direction: str) -> None:
    made = await _broken()
    await _another_call(made, direction=direction, outcome_tag="hung_up_early")
    assert await _listed(made) == [made.call], "nobody spoke on that one"
    await _another_call(made, direction=direction)
    assert await _listed(made) == []
    async with _client() as http:
        asked = await http.get(f"/v1/calls/{made.call}/callback", headers=made.headers)
    assert (asked.json()["eligible"], asked.json()["rule"]) == (False, "callback_already_spoken")


async def test_a_second_break_stands_in_the_firsts_place() -> None:
    made = await _broken()
    later = await _another_call(made, direction="inbound")
    await made.run("UPDATE calls SET ending = CAST(:e AS jsonb) WHERE id = :c", e=CUT, c=later)
    assert await _listed(made) == [later]
    await made.run("UPDATE calls SET follow_up_state = 'resolved' WHERE id = :c", c=later)
    assert await _listed(made) == [], "handled once is handled"


async def test_somebody_a_call_is_coming_to_or_who_asked_for_none_is_not_listed() -> None:
    made = await _broken()
    await made.run(
        "INSERT INTO scheduled_callbacks (id, tenant_id, agent_id, source_execution_id, "
        "phone_e164, requested_at, booked_at) VALUES (:i, :t, :a, :x, :p, now(), now())",
        i=uuid7(),
        t=made.tenant,
        a=made.agent,
        x=f"follow-up:{uuid.uuid4()}:s1:1",
        p=made.phone,
    )
    assert await _listed(made) == []
    await made.run("UPDATE scheduled_callbacks SET status = 'missed', settled_at = now()")
    assert await _listed(made) == [made.call], "the call that was coming did not come"
    async with tenant_session(made.tenant) as session:
        await add_to_dnc(session, tenant_id=made.tenant, phone_e164=made.phone, source="manual")
    assert await _listed(made) == []


async def test_a_campaigns_person_stays_on_the_campaigns_list_alone() -> None:
    made = await _waiting()
    assert await _listed(made) == []
    rang_in = await _another_call(made, direction="inbound")
    await made.run("UPDATE calls SET ending = CAST(:e AS jsonb) WHERE id = :c", e=CUT, c=rang_in)
    assert [p.call_id for p in await made.waiting()] == [made.call]
    assert await _listed(made) == []
    assert len((await _items(made))["call_cut_short"]) == 1
    # A stopped campaign rings nobody, and neither list names its people.
    await made.run("UPDATE campaigns SET status = 'cancelled' WHERE id = :c", c=made.campaign)
    await made.run("DELETE FROM calls WHERE id = :c", c=rang_in)
    async with tenant_session(made.tenant) as session:
        assert (await campaign_cut_short.people(session))[0] == 0
    assert await _listed(made) == []


async def test_a_call_back_we_broke_is_named_once_and_not_on_the_call_it_was_promised_on() -> None:
    made = await _broken("outbound")
    promised = await _another_call(made, direction="inbound")
    await made.run(
        "UPDATE calls SET created_at = now() - interval '1 hour' WHERE id = :c", c=promised
    )
    await made.run(
        "INSERT INTO scheduled_callbacks (id, tenant_id, agent_id, source_call_id, "
        "source_execution_id, phone_e164, requested_at, booked_at, status, settled_at, "
        "last_call_id) VALUES (:i, :t, :a, :s, :x, :p, now(), now(), 'failed', now(), :c)",
        i=uuid7(),
        t=made.tenant,
        a=made.agent,
        s=promised,
        x=f"exec-{uuid.uuid4()}",
        p=made.phone,
        c=made.call,
    )
    shown = await _items(made)
    assert [i["id"] for i in shown["call_cut_short"]] == [str(made.call)]
    assert shown["call_needs_you"] == []


# --- Call again -----------------------------------------------------------------------------------


@pytest.mark.parametrize("direction", ["inbound", "outbound"])
async def test_call_again_rings_them_once_and_takes_them_off(direction: str) -> None:
    made = await _broken(direction)
    placed = await made.press()
    assert placed["status"] == "queued", placed
    assert (await made.press())["call_id"] == placed["call_id"]
    rows = (
        await made.run(
            "SELECT id, to_e164, placed_by_person FROM calls WHERE callback_of_call_id = :c",
            c=made.call,
        )
    ).all()
    assert [(str(r[0]), r[1], r[2]) for r in rows] == [(placed["call_id"], made.phone, True)]
    assert await _listed(made) == []
    await made.run(
        "UPDATE calls SET status = 'failed', not_placed_reason = 'refused' WHERE id = :c",
        c=UUID(placed["call_id"]),
    )
    assert await _listed(made) == [made.call], "nobody was rung, so they still wait"


async def test_whether_somebody_who_rang_us_may_be_rung_is_the_gates_to_say(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    made = await _broken()
    # An account that calls only people who agreed: having rung in is not that.
    await made.run("UPDATE organizations SET outbound_requires_consent = true")
    answer = await made.press()
    assert (answer["status"], answer["blocked_rule"]) == ("blocked", "no_consent_record")
    assert await _listed(made) == [made.call]
    await made.run("UPDATE organizations SET outbound_requires_consent = false")
    night = datetime(2026, 8, 11, 22, 0, tzinfo=IST)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: night)
    assert (await made.press())["blocked_rule"] == "calling_hours"


async def test_another_client_sees_none_of_it() -> None:
    made, other = await _broken(), await _broken()
    assert await _listed(other) == [other.call]
    async with _client() as http:
        refused = await http.post(f"/v1/calls/{made.call}/callback", headers=other.headers)
    assert refused.status_code == 404


async def test_somebody_who_rang_a_line_is_rung_from_that_lines_own_number() -> None:
    made = await _broken()
    agent = made.agent
    lines: list[tuple[UUID, str]] = []
    for _ in range(2):
        line, _ref = await _live_line(made.tenant, agent)
        number = await _number(made.tenant, agent, ref=f"num_{uuid.uuid4().hex[:10]}")
        await made.run(
            "UPDATE phone_numbers SET inbound_line_id = :l, direction = 'both' WHERE id = :n",
            l=line,
            n=number,
        )
        held = await made.run("SELECT e164 FROM phone_numbers WHERE id = :n", n=number)
        lines.append((line, str(held.scalar_one())))
    for line, number_e164 in lines:
        await made.run(
            "UPDATE calls SET inbound_line_id = :l, to_e164 = :n, callback_of_call_id = NULL "
            "WHERE id = :c",
            l=line,
            n=number_e164,
            c=made.call,
        )
        placed = await made.press()
        assert placed["status"] == "queued", placed
        shown = await made.run(
            "SELECT inbound_line_id, from_e164 FROM calls WHERE id = :c",
            c=UUID(placed["call_id"]),
        )
        assert tuple(shown.one()) == (line, number_e164)
        # The next one is another person's call, on the other line.
        lead, made.phone = await _lead(made.tenant, agent)
        made.call = await _finished_call(made.tenant, agent, lead, made.phone)
        await made.run(
            "UPDATE calls SET direction = 'inbound', from_e164 = to_e164, "
            "ending = CAST(:e AS jsonb) WHERE id = :c",
            e=CUT,
            c=made.call,
        )
