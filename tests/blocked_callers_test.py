"""A client stops answering one caller's number, and answers it again (D-1288).

FAILS IF: a stopped caller reaches our agent, the client's credit, a lead, a follow-up, its
own phone or its missed calls; anybody else is turned away because the look failed; the list
of one account touches another; the business's own phones can be stopped; or an erased person's
number stays on the list."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import plivo_calls
from apps.api.inbound import blocked
from apps.api.notifications import sources
from apps.api.reliability import blocked_callers
from apps.workers import carrier_reconcile
from sqlalchemy import text
from tests.api_security_test import _client, _make_tenant
from tests.one_person_everywhere_walk_test import owner
from tests.own_call_loop_test import (
    CALLER,
    SESSIONS_PATH,
    STAFF,
    Place,
    _asks,
    _calls_of,
    _comes_in,
    _document,
    _give_a_phone,
    _loop_is,
    _signed,
    callback,
    carrier,
    dial,
    hooks,
    loop,
    place,
    rings,
)

__all__ = ["carrier", "hooks", "loop", "owner", "place"]

BUSY = '<Hangup reason="busy"/>'
LIST = "/v1/blocked-callers"


async def _forget_flags(*phones: str) -> None:
    await blocked_callers.unflag([*phones])


async def _block(owner: httpx.AsyncClient, phone: str = CALLER) -> dict[str, Any]:
    answer = await owner.post(LIST, json={"phone": phone})
    assert answer.status_code == 201, answer.text
    return dict(answer.json())


async def _rings_in(
    hooks: httpx.AsyncClient, place: Place, *, path: str = "plivo/answer", caller: str = CALLER
) -> tuple[str, str]:
    call = f"in-{uuid.uuid4()}"
    said = await hooks.post(_asks(path), data=_comes_in(place, call, caller))
    assert said.status_code == 200, said.text
    return call, said.text


async def _over(place: Place, call: str, *, caller: str = CALLER) -> str:
    return await callback(
        None, {**_comes_in(place, call, caller), "CallStatus": "completed", "Duration": "0"}
    )


async def _count(place: Place, table: str) -> int:
    async with tenant_session(place.tenant) as session:
        return int(await session.scalar(text(f"SELECT count(*) FROM {table}")) or 0)


LEFT_BEHIND = (
    "voice_calls",
    "calls",
    "leads",
    "usage_events",
    "scheduled_callbacks",
    "follow_up_runs",
    "relayed_calls",
)


async def _traces(place: Place) -> dict[str, int]:
    return {table: await _count(place, table) for table in LEFT_BEHIND}


# --- the call ------------------------------------------------------------------------------------


async def test_a_stopped_number_is_refused_while_it_rings_and_leaves_only_a_count(
    place: Place, owner: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    before = await _traces(place)
    entry = await _block(owner)
    assert (entry["rang"], entry["last_rang_at"]) == (0, None)
    call, said = await _rings_in(hooks, place)
    assert BUSY in said and "<Stream" not in said and "<Speak" not in said
    # The phone company may tell its ending twice.
    assert [await _over(place, call) for _ in range(2)] == ["turned_away", "turned_away"]
    assert await _traces(place) == before
    [row] = (await owner.get(LIST)).json()
    assert row["rang"] == 1 and row["last_rang_at"] is not None

    _, other = await _rings_in(hooks, place, caller="+919876500012")
    assert "<Stream" in other, "only the one number"

    assert (await owner.delete(f"{LIST}/{row['id']}")).status_code == 204
    _, again = await _rings_in(hooks, place)
    assert "<Stream" in again and (await owner.get(LIST)).json() == []


@pytest.mark.parametrize("standing", ["down", "full"])
async def test_the_businesss_own_phone_does_not_ring_for_a_stopped_number(
    place: Place, owner: httpx.AsyncClient, hooks: httpx.AsyncClient, standing: Any
) -> None:
    from apps.api.reliability.call_claims import forward_claim, sign_call_claim

    await _give_a_phone(place)
    await _block(owner)
    await _loop_is(standing)
    call, said = await _rings_in(hooks, place)
    assert BUSY in said and "<Dial" not in said
    assert await _over(place, call) == "turned_away" and await _calls_of(place) == []
    _, fallback = await _rings_in(hooks, place, path="plivo/answer-fallback")
    assert BUSY in fallback and "<Speak" not in fallback
    # A number held while its agent is broken puts its callers through without our loop.
    claim = forward_claim(to=STAFF)
    signed = {"claim": claim, "signature": sign_call_claim(claim)}
    held = await hooks.post(
        _asks("plivo/forward", **signed), data=_comes_in(place, f"in-{uuid.uuid4()}")
    )
    assert BUSY in held.text and "<Dial" not in held.text


async def test_a_held_numbers_caller_is_put_through_without_a_call_id_and_nothing_is_noted(
    place: Place, hooks: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.api.reliability.call_claims import forward_claim, sign_call_claim

    noted: list[str] = []

    async def note(call_id: str, _number: str) -> None:
        noted.append(call_id)

    monkeypatch.setattr("carrier_routes._note_relayed", note)
    claim = forward_claim(to=STAFF)
    signed = {"claim": claim, "signature": sign_call_claim(claim)}
    for call in ("", f"in-{uuid.uuid4()}"):
        said = await hooks.post(_asks("plivo/forward", **signed), data=_comes_in(place, call))
        assert "<Dial" in said.text and STAFF.lstrip("+") in said.text
        assert noted == ([call] if call else [])


async def test_a_call_that_was_ringing_while_the_number_was_stopped_is_refused_by_our_api(
    place: Place, owner: httpx.AsyncClient, loop: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    await _give_a_phone(place)
    before = await _traces(place)
    call, said = await _rings_in(hooks, place)
    assert "<Stream" in said
    then = str(_document(httpx.Response(200, text=said)).findtext("Redirect"))
    await _block(owner)
    await _forget_flags(CALLER)
    opened = await rings(loop, place.e164, call=call)
    assert opened["reason"] == "number_blocked"
    # What follows the stream: nothing is said and no phone rings.
    over = await hooks.post(
        then.split("example.test")[-1],
        data={**_comes_in(place, call), "CallStatus": "in-progress"},
    )
    assert [part.tag for part in _document(over)] == ["Hangup"] and BUSY not in over.text
    assert await _over(place, call) == "turned_away"
    assert await _traces(place) == before
    _, next_time = await _rings_in(hooks, place)
    assert BUSY in next_time, "the refusal put the flag back, so the next call is not picked up"


async def test_a_call_already_going_on_is_left_alone(
    place: Place, owner: httpx.AsyncClient, loop: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    opened = await rings(loop, place.e164)
    await _block(owner)
    handle, call = opened["engine_call_id"], opened["_carrier_call_id"]
    over = {"CallUUID": call, "CallStatus": "completed", "Duration": "42"}
    assert await callback(handle, over) == "awaiting_report"


async def test_exotel_rings_nobody_for_a_stopped_number(
    place: Place, owner: httpx.AsyncClient, loop: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    await _give_a_phone(place)
    await _block(owner)
    call = uuid.uuid4().hex
    from apps.api.reliability.call_claims import inbound_claim

    claim = inbound_claim(call, from_number=CALLER, to_number=place.e164)
    body = {**_signed(claim, call), "carrier": "exotel"}
    refused = await loop.post(f"{SESSIONS_PATH}/open", json=body)
    assert refused.json()["reason"] == "number_blocked"
    who = {"CallFrom": f"0{CALLER[3:]}", "CallTo": f"0{place.e164[3:]}", "Direction": "incoming"}
    said = (await hooks.get(_asks("exotel/hand-over", CallSid=call, **who))).json()
    assert said == {"destination": {"numbers": []}}


async def test_the_business_may_still_call_a_number_it_does_not_answer(
    place: Place, owner: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    await _block(owner)
    handle = await dial(place)
    form = {"CallUUID": "out-1", "From": place.e164[1:], "To": CALLER[1:]}
    said = await hooks.post(_asks("plivo/answer", ref=handle), data=form)
    assert "<Stream" in said.text
    async with tenant_session(place.tenant) as session:
        listed = await session.scalar(
            text("SELECT count(*) FROM dnc_list WHERE tenant_id IS NOT NULL")
        )
    assert listed == 0


# --- when the look fails -------------------------------------------------------------------------


async def test_a_look_that_fails_or_is_slow_answers_the_caller(
    place: Place,
    owner: httpx.AsyncClient,
    hooks: httpx.AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _block(owner)

    async def slow(**_: str) -> bool:
        await asyncio.sleep(5)
        return True

    async def will_not_stop(**_: str) -> bool:
        try:
            await asyncio.sleep(5)
        except asyncio.CancelledError:
            await asyncio.sleep(3)  # psycopg asking a silent server to take its question back
        return True

    async def broken(**_: str) -> bool:
        raise ConnectionError("gone")

    monkeypatch.setattr(blocked_callers, "BLOCKED_LOOK_S", 0.2)
    for look in (slow, will_not_stop, broken):
        monkeypatch.setattr(blocked_callers, "_refuses", look)
        began = time.perf_counter()
        call, said = await _rings_in(hooks, place)
        assert "<Stream" in said and time.perf_counter() - began < 2
        assert not await blocked_callers.was_turned_away(call)


async def test_nobody_elses_call_asks_the_database(
    place: Place, hooks: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def asked(*_: Any) -> Any:
        raise AssertionError("a caller nobody stopped was looked up in the database")

    monkeypatch.setattr(blocked_callers, "dialled_number_session", asked)
    monkeypatch.setattr(blocked_callers.log, "warning", asked)
    _, said = await _rings_in(hooks, place, caller="+919876500013")
    assert "<Stream" in said


# --- the list ------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "written", ["98765 00011", "098765-00011", "+91 98765 00011", "0091 9876500011", "919876500011"]
)
async def test_a_number_is_read_in_any_of_its_usual_forms(
    place: Place, owner: httpx.AsyncClient, written: str
) -> None:
    assert (await _block(owner, written))["phone_e164"] == CALLER
    assert len({(await _block(owner))["id"], (await _block(owner, written))["id"]}) == 1


async def test_the_businesss_own_phones_and_our_line_cannot_be_stopped(
    place: Place, owner: httpx.AsyncClient, hooks: httpx.AsyncClient, monkeypatch: Any
) -> None:
    ours, shop, colleague = "+918065001122", "+914023456789", "+919876500077"
    monkeypatch.setattr(get_settings(), "trial_caller_number", ours)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO forwarded_lines (id, tenant_id, e164, line_kind, carrier, mode, "
                "ring_seconds, attested_at) VALUES (:id, :t, :p, 'landline', 'airtel', "
                "'conditional', 20, now())"
            ),
            {"id": uuid.uuid4(), "t": place.tenant, "p": shop},
        )
    await _give_a_phone(place)
    codes = {
        place.e164: "blocked_number_is_own",
        shop: "blocked_number_is_own",
        STAFF: "blocked_number_is_colleague",
        ours: "blocked_number_is_ours",
        "12345678": "blocked_number_unreadable",
    }
    for phone, code in codes.items():
        said = await owner.post(LIST, json={"phone": phone})
        assert (said.status_code, said.json()["type"].rsplit("/", 1)[-1]) == (422, code), phone

    # Somebody stopped first and made a colleague afterwards is answered from then on.
    await _block(owner, colleague)
    assert BUSY in (await _rings_in(hooks, place, caller=colleague))[1]
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO business_contacts (id, tenant_id, position, label, phone_e164, "
                "created_at, updated_at) VALUES (:id, :t, 0, 'Desk', :p, now(), now())"
            ),
            {"id": uuid.uuid4(), "t": place.tenant, "p": colleague},
        )
    assert "<Stream" in (await _rings_in(hooks, place, caller=colleague))[1]


async def test_the_list_is_bounded(
    place: Place, owner: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(blocked, "MAX_BLOCKED", 1)
    await _block(owner)
    await _block(owner)
    full = await owner.post(LIST, json={"phone": "+919876500014"})
    assert full.status_code == 422 and full.json()["type"].endswith("/blocked_list_full")


async def test_staff_may_and_another_account_sees_and_changes_nothing(
    place: Place, owner: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    entry = await _block(owner)
    tenant, slug, token = await _make_tenant("staff")
    headers = {"Authorization": f"Bearer {token}", "X-Org-Slug": slug}
    async with _client() as other:
        assert (await other.get(LIST, headers=headers)).json() == []
        gone = await other.delete(f"{LIST}/{entry['id']}", headers=headers)
        assert gone.status_code == 404
        theirs = await other.post(LIST, json={"phone": CALLER}, headers=headers)
        assert theirs.status_code == 201 and theirs.json()["id"] != entry["id"]
        # Answering again at one account leaves the other's.
        removed = await other.delete(f"{LIST}/{theirs.json()['id']}", headers=headers)
        assert removed.status_code == 204
    assert [row["id"] for row in (await owner.get(LIST)).json()] == [entry["id"]]
    async with tenant_session(tenant) as session:
        assert (await session.execute(text("SELECT 1 FROM blocked_callers"))).first() is None
        with pytest.raises(Exception, match="row-level security"):
            await session.execute(
                text(
                    "INSERT INTO blocked_callers (id, tenant_id, phone_e164) "
                    "VALUES (gen_random_uuid(), :t, '+919876500015')"
                ),
                {"t": place.tenant},
            )
    async with untenanted_session() as session:
        assert (await session.execute(text("SELECT 1 FROM blocked_callers"))).first() is None
        written = (
            await session.execute(
                text(
                    "SELECT action, object_id FROM audit_log WHERE tenant_id = :t "
                    "AND action LIKE 'blocked_caller.%' ORDER BY at, id"
                ),
                {"t": tenant},
            )
        ).all()
    assert [row.action for row in written] == ["blocked_caller.added", "blocked_caller.removed"]


async def test_the_number_itself_is_kept_nowhere_in_redis(
    place: Place, owner: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    await _block(owner)
    await _rings_in(hooks, place)
    keys = [str(key) async for key in get_redis().scan_iter("whyb:voice:stopped-*")]
    assert keys and not [key for key in keys if CALLER[3:] in key]


# --- what the person is told, and the records of the phone company --------------------------------


async def test_the_persons_own_document_says_so(place: Place, owner: httpx.AsyncClient) -> None:
    export = "/v1/compliance/subject-export"
    before = (await owner.post(export, json={"phone": CALLER})).json()["not_answered"]
    assert before == {
        "stopped": False,
        "since": None,
        "calls_refused": 0,
        "last_refused_at": None,
    }
    await _block(owner)
    after = (await owner.post(export, json={"phone": CALLER})).json()["not_answered"]
    assert after["stopped"] is True and after["since"]


async def test_the_days_comparison_with_the_phone_company_does_not_miss_it(
    place: Place, owner: httpx.AsyncClient, hooks: httpx.AsyncClient
) -> None:
    await _block(owner)
    call, _ = await _rings_in(hooks, place)
    now = datetime.now(UTC)

    async def kind(call_id: str) -> str | None:
        record = plivo_calls.CallRecord(
            call_id=call_id,
            parent_call_id="",
            direction="inbound",
            from_number=CALLER,
            to_number=place.e164,
            initiated_at=now,
            ended_at=now,
            answered=False,
        )
        day = (now - timedelta(hours=1), now + timedelta(hours=1))
        ours = await carrier_reconcile._DayCalls.read(*day)
        numbers = carrier_reconcile._Numbers()
        return (await carrier_reconcile._classify(record, *day, ours, set(), numbers))[0]

    assert await kind(call) == "turned_away"
    assert await kind(f"in-{uuid.uuid4()}") == "unrecorded"


# --- the bell -------------------------------------------------------------------------------------


async def _called(place: Place, times: int, seconds: int, *, caller: str = CALLER) -> None:
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, started_at, duration_s, created_at, updated_at) "
                "SELECT gen_random_uuid(), :t, :a, 'x:' || gen_random_uuid(), 'inbound', "
                "'completed', :f, :o, now() - make_interval(secs => n), :s, now(), now() "
                "FROM generate_series(1, :n) n"
            ),
            {
                "t": place.tenant,
                "a": place.agent,
                "f": caller,
                "o": place.e164,
                "s": seconds,
                "n": times,
            },
        )


async def _bell(owner: httpx.AsyncClient) -> list[dict[str, Any]]:
    items = (await owner.get("/v1/notifications")).json()["items"]
    return [item for item in items if item["source"] == "rings_often"]


async def _well_into_the_day() -> None:
    """The calls of these tests are of the last minute, so they are of two days at midnight IST."""
    ist = datetime.now(UTC) + timedelta(hours=5, minutes=30)
    if (ist.hour, ist.minute) == (0, 0):
        await asyncio.sleep(61 - ist.second)


async def test_the_owner_is_offered_it_once_after_thirty_calls_or_two_hours(
    place: Place, owner: httpx.AsyncClient
) -> None:
    await _well_into_the_day()
    await _called(place, 29, 10)
    assert await _bell(owner) == []
    await _called(place, 1, 10)
    [item] = await _bell(owner)
    assert "30 times" in item["title"] and item["href"].startswith("/calls/")
    assert CALLER[3:] not in json.dumps(item)
    await _called(place, 3, 10)
    [later] = await _bell(owner)
    assert later["id"] == item["id"]
    assert await _count(place, "blocked_callers") == 0, "it is never stopped by us"
    await _block(owner)
    assert await _bell(owner) == []

    await _called(place, 2, 3600, caller="+919876500016")
    [long_talk] = await _bell(owner)
    assert "2 hours" in long_talk["title"]


async def test_the_businesss_own_phone_ringing_often_is_no_news(place: Place) -> None:
    await _well_into_the_day()
    await _give_a_phone(place)
    await _called(place, 31, 10, caller=STAFF)
    async with tenant_session(place.tenant) as session:
        assert await sources.rings_often(session) == []
