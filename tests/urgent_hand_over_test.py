"""A caller put through to several people on our own loop, from the agent's asking to the settled
call (D-1380): who is offered, who is rung, who is known to have taken them, who is told, and what
it costs, whatever order the phone company tells it in."""

from __future__ import annotations

import itertools
import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from apps.api.agents import handoff, handoff_attempts
from apps.api.agents.handoff import HANDOFF_DEGRADED_SAY
from apps.api.core.alerting import alert_scope
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import voice_records as records
from apps.api.engine.line_pool import phone_lines_on
from apps.api.engine.pipecat import PipecatEngine
from apps.api.engine.vendor_http import EngineRejectedError
from apps.api.reliability.call_claims import came_back_claim
from apps.workers import voice_calls
from apps.workers.handoff import settle_handoff
from apps.workers.pipeline import _transferred_line
from sqlalchemy import text
from tests.conftest import INSERT_HANDOFF_MEMBER_SQL, SET_BUSINESS_HOURS_SQL
from tests.own_call_loop_test import (
    CALLER,
    Place,
    _signed,
    callback,
    ingests,
    make_place,
    report,
    rings,
    set_call,
)
from tests.own_call_loop_test import carrier as carrier
from tests.own_call_loop_test import loop as loop
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.engine import URGENT_HEADER, UrgentCalls
from whyb_shared.voice_session import SESSIONS_PATH

RAVI, SITA, ANIL = "+919876500021", "+919876500022", "+919876500023"
HELP = "911911"
_DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
OPEN = {day: {"opens": "00:00", "closes": "23:59"} for day in _DAYS}
CLOSED: dict[str, Any] = dict.fromkeys(_DAYS)


@pytest.fixture
async def place(carrier: FakeCarrier, monkeypatch: pytest.MonkeyPatch) -> Place:
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "all")
    return await make_place(urgent=UrgentCalls(signs=("Water is coming in",), help_number=HELP))


@pytest.fixture
def told(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, dict[str, Any]]]:
    """What the team is told, with the record as it stood at that moment."""
    seen: list[tuple[str, dict[str, Any]]] = []

    def kept(name: str) -> Any:
        async def tell(session: Any, *, attempt_id: UUID) -> None:
            row = (
                (
                    await session.execute(
                        text("SELECT * FROM handoff_attempts WHERE id = :id"), {"id": attempt_id}
                    )
                )
                .mappings()
                .one()
            )
            seen.append((name, dict(row)))

        return tell

    for name in ("ringing", "taken", "missed"):
        monkeypatch.setattr(handoff_attempts, f"tell_{name}", kept(name))
    return seen


async def staff(
    place: Place,
    *,
    urgent: tuple[str, ...] = (RAVI, SITA, ANIL),
    calls: tuple[str, ...] = (RAVI, SITA, ANIL),
    hours: dict[str, Any] | None = OPEN,
    urgent_hours: str = "always",
) -> dict[str, UUID]:
    members = {phone: uuid4() for phone in dict.fromkeys((*calls, *urgent))}
    async with tenant_session(place.tenant) as session:
        for position, (phone, member) in enumerate(members.items()):
            await session.execute(
                text(INSERT_HANDOFF_MEMBER_SQL),
                {
                    "id": member,
                    "tid": place.tenant,
                    "aid": place.agent,
                    "label": f"Person {position}",
                    "phone": phone,
                    "pos": position,
                },
            )
            await session.execute(
                text(
                    "UPDATE agent_handoff_members SET takes_calls = :calls, takes_urgent = :urgent "
                    "WHERE id = :id"
                ),
                {"id": member, "calls": phone in calls, "urgent": phone in urgent},
            )
        await session.execute(
            text(SET_BUSINESS_HOURS_SQL),
            {"tid": place.tenant, "hours": json.dumps(hours) if hours else None},
        )
        await session.execute(
            text(
                "UPDATE agents SET handoff_enabled = :calls, urgent_enabled = :urgent, "
                "urgent_hours = :hours, urgent_help_number = :help WHERE id = :id"
            ),
            {
                "id": place.agent,
                "calls": bool(calls),
                "urgent": bool(urgent),
                "hours": urgent_hours,
                "help": HELP,
            },
        )
    return members


async def ask(
    loop: httpx.AsyncClient, handle: str, *, urgent: bool = True, reason: str = "Water everywhere."
) -> httpx.Response:
    return await loop.post(
        f"{SESSIONS_PATH}/{handle}/hand-over", json={"reason": reason, "urgent": urgent}
    )


async def attempt(place: Place) -> dict[str, Any]:
    async with tenant_session(place.tenant) as session:
        found = await session.execute(text("SELECT * FROM handoff_attempts"))
        return dict(found.mappings().one())


def leg(call: str, phone: str, action: str, seconds: int | None = None, **more: str) -> Any:
    said = {
        "DialALegUUID": call,
        "DialAction": action,
        "DialBLegUUID": f"leg-{phone}",
        "DialBLegTo": phone[1:],
        **more,
    }
    if seconds is not None:
        said |= {"DialBLegDuration": str(seconds), "DialBLegBillDuration": str(seconds)}
    return said


def over(call: str, seconds: int = 140) -> dict[str, str]:
    return {
        "CallUUID": call,
        "CallStatus": "completed",
        "Duration": str(seconds),
        "AnswerTime": "x",
    }


async def back(loop: httpx.AsyncClient, handle: str, call: str) -> dict[str, Any]:
    claim = came_back_claim(handle, carrier_call_id=call)
    answer = await loop.post(f"{SESSIONS_PATH}/open", json=_signed(claim, call))
    assert answer.status_code == 200, answer.text
    return dict(answer.json())


# --- who is offered -------------------------------------------------------------------------


async def test_at_night_an_urgent_caller_can_still_be_connected_and_nobody_else(
    place: Place, loop: httpx.AsyncClient
) -> None:
    await staff(place, hours=CLOSED)
    opened = await rings(loop, place.e164)
    assert opened["hand_over"] is None
    assert opened["urgent_hand_over"]["trigger"] and opened["urgent_hand_over"]["say_before"]
    assert HELP in opened["urgent_hand_over"]["nobody"]


@pytest.mark.parametrize(
    ("staffed", "gate"),
    [
        ({"urgent": ()}, "all"),
        ({"hours": CLOSED, "urgent_hours": "open"}, "all"),
        ({"hours": None, "urgent_hours": "open"}, "all"),
        ({}, ""),
        ({}, str(uuid4())),
    ],
)
async def test_the_urgent_tool_is_there_only_while_somebody_can_be_rung_for_it(
    place: Place,
    loop: httpx.AsyncClient,
    carrier: FakeCarrier,
    monkeypatch: pytest.MonkeyPatch,
    staffed: dict[str, Any],
    gate: str,
) -> None:
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", gate)
    await staff(place, **staffed)
    opened = await rings(loop, place.e164)
    assert opened["urgent_hand_over"] is None
    refused = await ask(loop, opened["engine_call_id"])
    assert refused.status_code == 409 and carrier.handed_over == []
    assert HELP in refused.json()["say"]


async def test_an_agent_published_before_urgent_calls_were_switched_on_is_told_and_offered_the_tool(
    carrier: FakeCarrier, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "urgent_hand_over_for", "all")
    unpublished = await make_place()
    await staff(unpublished)
    opened = await rings(loop, unpublished.e164)
    assert opened["urgent_hand_over"] is not None and URGENT_HEADER in opened["system_prompt"]


async def test_urgent_people_are_those_chosen_and_ordinary_ones_those_on_duty_in_order(
    place: Place,
) -> None:
    await staff(place, calls=(SITA, RAVI), urgent=(ANIL, RAVI))
    async with tenant_session(place.tenant) as session:
        urgent = await handoff.urgent_takers(session, agent_id=place.agent, tenant_id=place.tenant)
        ordinary = await handoff.ordinary_takers(
            session, agent_id=place.agent, enabled=True, agent_hours=OPEN
        )
        duty = await handoff.on_duty(session, agent_id=place.agent, enabled=True, agent_hours=OPEN)
        night = await handoff.ordinary_takers(
            session, agent_id=place.agent, enabled=True, agent_hours=CLOSED
        )
        off = await handoff.ordinary_takers(
            session, agent_id=place.agent, enabled=False, agent_hours=OPEN
        )
    assert {m.phone_e164 for m in urgent} == {ANIL, RAVI}
    assert [m.phone_e164 for m in ordinary] == [SITA, RAVI]
    assert duty.member == ordinary[0]
    assert night == off == []


async def test_somebody_switched_off_or_listed_twice_on_one_phone_is_rung_never_or_once(
    place: Place,
) -> None:
    members = await staff(place)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE agent_handoff_members SET active = false WHERE id = :id"),
            {"id": members[SITA]},
        )
        await session.execute(
            text("UPDATE agent_handoff_members SET phone_e164 = :p WHERE id = :id"),
            {"id": members[ANIL], "p": RAVI},
        )
        found = await handoff.urgent_takers(session, agent_id=place.agent, tenant_id=place.tenant)
    assert [m.id for m in found] == [members[RAVI]]


# --- ringing them ---------------------------------------------------------------------------


async def test_everybody_is_rung_at_once_and_told_with_the_reason_masked(
    place: Place,
    loop: httpx.AsyncClient,
    carrier: FakeCarrier,
    told: list[tuple[str, dict[str, Any]]],
) -> None:
    members = await staff(place, hours=CLOSED)
    opened = await rings(loop, place.e164)
    handle = opened["engine_call_id"]
    answer = await ask(loop, handle, reason="Water everywhere, ring 9876543210.")
    assert answer.json()["status"] == "connecting"
    [moved] = carrier.handed_over
    assert ([moved["to"], *moved["also"]], moved["together"]) == ([RAVI, SITA, ANIL], True)
    [(name, row)] = told
    assert (name, row["urgent"], row["member_id"]) == ("ringing", True, None)
    assert set(row["rang_member_ids"]) == set(members.values())
    assert row["reason"].startswith("Water everywhere") and "9876543210" not in row["reason"]
    # The loop asks again when an answer is lost: nobody is rung or told twice.
    assert (await ask(loop, handle)).status_code == 200
    assert len(carrier.handed_over) == len(told) == 1


async def test_every_phone_that_rings_is_a_line_until_somebody_has_the_caller(
    place: Place, loop: httpx.AsyncClient
) -> None:
    await staff(place)
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]

    async def lines() -> int:
        async with untenanted_session() as session:
            return await phone_lines_on(session)

    before = await lines()
    await ask(loop, handle)
    assert await lines() == before + 3
    await callback(handle, leg(call, SITA, "answer"), kind="person")
    await callback(handle, leg(call, SITA, "connected"), kind="person")
    assert await lines() == before + 1


async def test_an_ordinary_caller_is_rung_through_to_the_next_and_each_is_told_in_turn(
    place: Place,
    loop: httpx.AsyncClient,
    carrier: FakeCarrier,
    told: list[tuple[str, dict[str, Any]]],
) -> None:
    members = await staff(place)
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    await ask(loop, handle, urgent=False)
    assert carrier.handed_over[0]["also"] == [SITA, ANIL]
    assert not carrier.handed_over[0]["together"]
    await report(loop, handle, end_reason="handed_over")
    unanswered = leg(call, RAVI, "hangup", 0, turn="0")
    await callback(handle, unanswered, kind="person")
    result = {"DialALegUUID": call, "DialStatus": "no-answer", "turn": "0"}
    assert await callback(handle, result, kind="person") == "person:heard"
    await callback(handle, leg(call, SITA, "answer", turn="1"), kind="person")
    await callback(handle, leg(call, SITA, "hangup", 60, turn="1"), kind="person")
    assert [(name, len(row["rang_member_ids"])) for name, row in told] == [
        ("ringing", 1),
        ("ringing", 2),
        ("taken", 2),
    ]
    assert (await attempt(place))["member_id"] == members[SITA]
    assert await callback(handle, over(call)) == "closed_after_hand_over"
    line = (await PipecatEngine().get_execution(handle)).handoff
    assert line is not None and (line.outcome, line.duration_s) == ("connected", 60)


async def test_a_team_member_who_rings_in_is_not_rung_on_the_phone_they_are_using(
    place: Place, loop: httpx.AsyncClient, carrier: FakeCarrier
) -> None:
    await staff(place, urgent=(CALLER, SITA))
    opened = await rings(loop, place.e164)
    await ask(loop, opened["engine_call_id"])
    assert carrier.handed_over[0]["to"] == SITA and "also" not in carrier.handed_over[0]


async def test_exotel_rings_the_first_alone(
    place: Place, loop: httpx.AsyncClient, carrier: FakeCarrier, monkeypatch: pytest.MonkeyPatch
) -> None:
    await staff(place)
    monkeypatch.setattr(carrier, "rings_several", False)
    opened = await rings(loop, place.e164)
    await ask(loop, opened["engine_call_id"])
    assert carrier.handed_over[0]["to"] == RAVI and "also" not in carrier.handed_over[0]


# --- who took them --------------------------------------------------------------------------


async def test_the_talk_ends_with_the_one_who_has_the_caller_in_every_order(
    place: Place,
    loop: httpx.AsyncClient,
    carrier: FakeCarrier,
    told: list[tuple[str, dict[str, Any]]],
) -> None:
    """Ravi and Sita pick up together, Sita gets the caller, Anil never answers. The call closes
    once, at the caller's whole time, with Sita's talk on it and Ravi's second paid for."""
    members = await staff(place)
    words = ["ravi-up", "sita-up", "ravi-over", "anil-over", "sita-over", "caller-over"]
    orders = list(itertools.permutations(words))
    # A spread of them, and the two that matter most: every losing phone told before and after.
    for order in [orders[0], orders[-1], *orders[17::97]]:
        told.clear()
        async with tenant_session(place.tenant) as session:
            await session.execute(text("DELETE FROM handoff_attempts"))
        opened = await rings(loop, place.e164)
        handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
        await ask(loop, handle)
        await report(loop, handle, end_reason="handed_over")
        said = {
            "ravi-up": leg(call, RAVI, "answer"),
            "sita-up": leg(call, SITA, "connected"),
            "ravi-over": leg(call, RAVI, "hangup", 1),
            "anil-over": leg(call, ANIL, "hangup", 0),
            "sita-over": leg(call, SITA, "hangup", 90),
        }
        for number, word in enumerate(order):
            for _ in range(2):  # Plivo may say anything twice
                if word == "caller-over":
                    await callback(handle, over(call))
                else:
                    await callback(handle, said[word], kind="person")
            row = await records.read_call(handle)
            if row.settled_at is not None:
                assert "sita-over" in order[: number + 1], f"closed early: {order}"
        # Plivo's own result names Sita's phone, whatever was heard before it.
        named = {"DialALegUUID": call, "DialStatus": "completed", "DialBLegUUID": f"leg-{SITA}"}
        await callback(handle, named, kind="person")
        row = await records.read_call(handle)
        assert (row.settled_at is not None, row.duration_s) == (True, 140), order
        assert (row.hand_over_status, row.hand_over_s) == ("completed", 90), order
        assert await ingests(handle) == 1
        kept = await attempt(place)
        assert (kept["member_id"], kept["destination_e164"]) == (members[SITA], SITA)
        names = [name for name, _ in told]
        assert names == ["ringing", "taken"], order
        assert told[1][1]["member_id"] == members[SITA]
        snapshot = await PipecatEngine().get_execution(handle)
        cost = _transferred_line(snapshot, Decimal(140))
        assert cost is not None and (cost.person_s, cost.lost_race_s) == (90, (1,))
        # 42 s of agent inside 140 s of caller, Sita's 90 s and one step for Ravi's second.
        assert cost.line_minutes(pulse_s=30) == Decimal("1.5") + Decimal("1.5") + Decimal("0.5")


async def test_a_losing_phone_alone_never_closes_the_call(
    place: Place, loop: httpx.AsyncClient, told: list[tuple[str, dict[str, Any]]]
) -> None:
    await staff(place, urgent=(RAVI, SITA))
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    await ask(loop, handle)
    await report(loop, handle, end_reason="handed_over")
    await callback(handle, leg(call, RAVI, "hangup", 0), kind="person")
    assert await callback(handle, over(call)) == "awaiting_person"
    row = await records.read_call(handle)
    assert (row.settled_at, row.hand_over_s, row.hand_over_status) == (None, None, None)
    assert [name for name, _ in told] == ["ringing"]


# --- nobody took them -----------------------------------------------------------------------


async def test_nobody_picking_up_tells_the_team_and_gives_the_caller_the_number(
    place: Place,
    loop: httpx.AsyncClient,
    carrier: FakeCarrier,
    told: list[tuple[str, dict[str, Any]]],
) -> None:
    """The caller is back before the phone company's word of the ringing has been read, which by
    then is of an earlier transfer: the team is told all the same, once."""
    await staff(place)
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    await ask(loop, handle)
    await report(loop, handle, end_reason="handed_over")
    again = await back(loop, handle, call)
    late = {"DialALegUUID": call, "DialStatus": "no-answer"}
    assert await callback(handle, late, kind="person") == "person:earlier"
    assert [name for name, _ in told] == ["ringing", "missed"]
    assert told[1][1]["member_id"] is None
    note = again["came_back"]["note"]
    assert HELP in note and "Do not offer or book a call back" in note
    # One try each by the console's default, counted apart: asking for a person is still open.
    assert again["urgent_hand_over"] is None and again["hand_over"] is not None
    # No call-back from the agent for them either, once the call is filed.
    await report(loop, handle, part=1, turns=[])
    snapshot = await PipecatEngine().get_execution(handle)
    assert snapshot.handoff is not None and snapshot.handoff.outcome == "unreached"
    async with tenant_session(place.tenant) as session:
        call_id = records.parse_call_ref(handle)[1]
        settled = await settle_handoff(
            session, tenant_id=place.tenant, call_id=call_id, snapshot=snapshot
        )
        booked = await session.scalar(text("SELECT count(*) FROM scheduled_callbacks"))
    assert (settled, booked) == ("unreached", 0)


async def test_an_ordinary_try_in_vain_leaves_the_urgent_one_and_one_record(
    place: Place,
    loop: httpx.AsyncClient,
    carrier: FakeCarrier,
    told: list[tuple[str, dict[str, Any]]],
) -> None:
    members = await staff(place, calls=(RAVI,), urgent=(SITA, ANIL))
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    await ask(loop, handle, urgent=False, reason="Wants the manager.")
    await report(loop, handle, end_reason="handed_over")
    again = await back(loop, handle, call)
    assert again["hand_over"] is None and again["urgent_hand_over"] is not None
    assert again["came_back"]["note"] == handoff.HANDOFF_CAME_BACK_SAY
    assert (await ask(loop, handle)).status_code == 200
    second = leg(call, ANIL, "connected", transfer="2")
    await callback(handle, second, kind="person")
    kept = await attempt(place)
    assert set(kept["rang_member_ids"]) == set(members.values())
    assert (kept["urgent"], kept["member_id"]) == (True, members[ANIL])
    assert kept["reason"] == "Water everywhere."


async def test_a_caller_who_hangs_up_while_the_phones_ring_is_told_to_the_team(
    place: Place, loop: httpx.AsyncClient, told: list[tuple[str, dict[str, Any]]]
) -> None:
    await staff(place)
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    await ask(loop, handle)
    await report(loop, handle, end_reason="handed_over")
    assert await callback(handle, over(call, 50)) == "awaiting_person"
    gone = {"DialALegUUID": call, "DialStatus": "cancel"}
    assert await callback(handle, gone, kind="person") == "person:cancel"
    assert [name for name, _ in told] == ["ringing", "missed"]
    row = await records.read_call(handle)
    assert row.settled_at is not None and row.duration_s == 50


async def test_phones_nobody_says_anything_about_are_given_up_soon_after_the_caller_left(
    place: Place, loop: httpx.AsyncClient, told: list[tuple[str, dict[str, Any]]]
) -> None:
    await staff(place)
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    await ask(loop, handle)
    await report(loop, handle, end_reason="handed_over")
    await callback(handle, over(call, 50))
    await voice_calls.sweep_voice_calls({})
    assert (await records.read_call(handle)).settled_at is None, "a word may still be coming"
    ago = datetime.now(UTC) - voice_calls.OVER_WAIT - timedelta(minutes=14)
    await set_call(
        handle,
        "carrier_over_at = now() - make_interval(mins => 3), created_at = :ago",
        ago=ago - timedelta(minutes=5),
    )
    await voice_calls.sweep_voice_calls({})
    row = await records.read_call(handle)
    assert row.settled_at is not None and row.hand_over_status is None
    assert [name for name, _ in told] == ["ringing", "missed"]


async def test_a_talk_too_short_to_be_one_tells_the_team_who_picked_up(
    place: Place, loop: httpx.AsyncClient, told: list[tuple[str, dict[str, Any]]]
) -> None:
    members = await staff(place)
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    await ask(loop, handle)
    await callback(handle, leg(call, RAVI, "connected"), kind="person")
    await callback(handle, leg(call, RAVI, "hangup", 6), kind="person")
    assert [name for name, _ in told] == ["ringing", "taken", "missed"]
    assert told[2][1]["member_id"] == members[RAVI]


async def test_phones_plivo_would_not_ring_are_still_told_of_an_urgent_caller(
    place: Place,
    loop: httpx.AsyncClient,
    carrier: FakeCarrier,
    told: list[tuple[str, dict[str, Any]]],
) -> None:
    await staff(place)
    opened = await rings(loop, place.e164)
    handle = opened["engine_call_id"]
    carrier.refuse = EngineRejectedError(status=400)
    refused = await ask(loop, handle)
    assert refused.status_code == 409 and HELP in refused.json()["say"]
    [(name, row)] = told
    assert (name, row["rang_member_ids"], row["reason"]) == ("missed", [], "Water everywhere.")
    held = await records.read_call(handle)
    assert held.handed_over_at is None and held.facts().trying is None
    ordinary = await ask(loop, handle, urgent=False)
    assert ordinary.json()["say"] == HANDOFF_DEGRADED_SAY


async def test_a_message_that_cannot_be_queued_costs_nobody_their_transfer(
    place: Place, loop: httpx.AsyncClient, carrier: FakeCarrier, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def tell_ringing(session: Any, *, attempt_id: UUID) -> None:
        await session.execute(text("SELECT 1 FROM no_such_table"))

    monkeypatch.setattr(handoff_attempts, "tell_ringing", tell_ringing)
    members = await staff(place)
    opened = await rings(loop, place.e164)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    with alert_scope() as raised:
        assert (await ask(loop, handle)).status_code == 200
    assert raised == ["hand_over_team_untold"]
    await callback(handle, leg(call, SITA, "connected"), kind="person")
    assert (await attempt(place))["member_id"] == members[SITA]
