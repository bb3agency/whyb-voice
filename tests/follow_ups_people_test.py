"""The people page (D-1418): one person once, with the one next thing that will really happen, and
numbers that are the length of the lists behind them."""

from __future__ import annotations

import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.compliance.service import add_to_dnc
from apps.api.crm import handing
from apps.api.db.session import tenant_session
from apps.api.follow_ups import people, plan, runner, service
from sqlalchemy import text
from tests import people_first_support as s
from tests.appointments_support import clinic
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_leave_alone_test import _books, _message
from tests.follow_ups_runs_test import _owner, _start
from tests.follow_ups_support import publish
from tests.lead_columns_test import _client, _lead, _tenant


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    s.by_day(monkeypatch)


async def _read(tenant_id: UUID, now: datetime | None = None) -> people.People:
    async with tenant_session(tenant_id) as session:
        return await people.read(session, tenant_id=tenant_id, now=now)


async def _plan(tenant_id: UUID, lead_id: UUID) -> plan.Plan:
    async with tenant_session(tenant_id) as session:
        return await plan.read(session, tenant_id=tenant_id, lead_id=lead_id)


async def _waits_then_writes(tenant_id: UUID, template: UUID, days: int, name: str) -> UUID:
    return await publish(
        tenant_id,
        steps=[{"id": "s1", "kind": "wait", "days": days, "next": "s2"}, _message(template, "s2")],
        name=name,
    )


async def _goes_through(tenant_id: UUID, follow_up_id: UUID, lead_id: UUID) -> None:
    await runner.drive(tenant_id, await _start(tenant_id, follow_up_id, lead_id))


async def test_one_person_in_three_follow_ups_is_there_once_with_the_earliest() -> None:
    """FAILS IF: somebody is listed once per Follow-up, or a later thing is shown as next."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "one", "two", "three")
    lead_id, number = await s.person(tenant_id, agent_id, name="Meera")
    for days, name in ((9, "one"), (2, "two"), (5, "three")):
        made = await _waits_then_writes(tenant_id, held[name], days, name)
        await _goes_through(tenant_id, made, lead_id)
    found = await _read(tenant_id)
    [row] = found.of("next")
    assert row.name == "Meera" and row.next is not None
    assert (row.next.message, row.next.by, row.next.purpose) == ("two", "whatsapp", "step")
    assert [thing.message for thing in row.things] == ["two", "three", "one"]
    counts = people.counted(found)
    assert (counts.later, counts.today, counts.needs_you) == (1, 0, 0)
    assert await s.seen(tenant_id, number) is not None


async def test_what_will_not_happen_is_not_next() -> None:
    """FAILS IF: a refused, paused or handed-over thing is promised on the page."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await _waits_then_writes(tenant_id, held["offer"], 2, "Offer")
    paused = await _waits_then_writes(tenant_id, held["offer"], 1, "Paused")
    never, _ = await s.person(tenant_id, agent_id, agrees=False)
    with_team, team_number = await s.person(tenant_id, agent_id)
    on_hold, hold_number = await s.person(tenant_id, agent_id)
    await _goes_through(tenant_id, made, never)
    await _goes_through(tenant_id, paused, on_hold)
    await _goes_through(tenant_id, made, with_team)
    async with tenant_session(tenant_id) as session:
        await service.pause(session, paused)
    call_id = await s.talk(tenant_id, agent_id, with_team, team_number)
    await s.asks_for(
        tenant_id, agent_id, with_team, team_number, call_id, datetime.now(UTC) + timedelta(days=1)
    )
    owner = await _owner(tenant_id)
    async with tenant_session(tenant_id) as session:
        await handing.give(
            session,
            tenant_id=tenant_id,
            shares={owner: [with_team]},
            by_user_id=owner,
            actor="test",
            href="/x",
        )
    found = await _read(tenant_id)
    assert found.of("next") == []
    waits = {row.phone_e164: row.waits.kind for row in found.of("waiting") if row.waits}
    assert waits == {team_number: "colleague", hold_number: "paused"}


async def test_a_number_on_do_not_call_has_nothing_next() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    await s.asks_for(
        tenant_id, agent_id, lead_id, number, call_id, datetime.now(UTC) + timedelta(days=1)
    )
    assert (await s.seen(tenant_id, number)) is not None
    async with tenant_session(tenant_id) as session:
        await add_to_dnc(session, tenant_id=tenant_id, phone_e164=number, source="manual")
    row = await s.seen(tenant_id, number)
    assert row is None or row.next is None


async def _everybody(tenant_id: UUID, agent_id: UUID) -> None:
    """A few of each view."""
    held = await s.whatsapp(tenant_id, "offer")
    later = await _waits_then_writes(tenant_id, held["offer"], 3, "Offer")
    for n in range(7):
        lead_id, number = await s.person(tenant_id, agent_id, name=f"Later {n}")
        await _goes_through(tenant_id, later, lead_id)
    for n in range(4):
        lead_id, number = await s.person(tenant_id, agent_id, name=f"Needs {n}")
        await s.talk(
            tenant_id,
            agent_id,
            lead_id,
            number,
            outcome="needs_you",
            next_step="Ask about a loan",
        )
        await _goes_through(tenant_id, later, lead_id)
    for n in range(3):
        _lead_id, number = await s.person(tenant_id, agent_id, name=f"Visits {n}")
        await _books(tenant_id, number)
    for n in range(2):
        lead_id, number = await s.person(tenant_id, agent_id, name=f"Done {n}")
        run = await _start(tenant_id, later, lead_id)
        async with tenant_session(tenant_id) as session:
            await runner.end_run(session, run, reason="said_no")


async def test_every_number_is_the_length_of_its_list() -> None:
    """FAILS IF: a count on the page and the list behind it differ, or one person is in two."""
    tenant_id, agent_id, _ = await clinic()
    await _everybody(tenant_id, agent_id)
    found = await _read(tenant_id)
    counts = people.counted(found)
    assert counts.needs_you == len(people.chosen(found, "needs_you")) == 4
    assert counts.today == len(people.chosen(found, "next", when="today"))
    assert counts.later == len(people.chosen(found, "next", when="later"))
    assert counts.today + counts.later == len(found.of("next")) == 7 + 3
    assert counts.today_calls + counts.today_messages == counts.today
    assert counts.waiting == len(found.of("waiting"))
    assert counts.finished == len(people.chosen(found, "finished", how="said_no")) == 2
    everybody = [row.phone_e164 for view in people.VIEWS for row in found.of(view)]
    assert len(everybody) == len(set(everybody)) == len(found.rows) == 16
    here = people.people_in(found, people.SITUATIONS)
    for situation, count in here.items():
        listed = [
            *people.chosen(found, "next", situation=situation),
            *people.chosen(found, "waiting", situation=situation),
        ]
        assert count == len(listed), situation
    [first, *_] = people.chosen(found, "needs_you")
    assert first.need is not None and first.need.words == "Ask about a loan"


async def test_pages_follow_each_other_whatever_leaves_between_them() -> None:
    tenant_id, agent_id, _ = await clinic()
    await _everybody(tenant_id, agent_id)
    for view in people.VIEWS:
        rows = (await _read(tenant_id)).of(view)
        walked: list[str] = []
        cursor = None
        for _ in range(20):
            shown, cursor = people.page(rows, cursor=cursor, limit=2)
            walked += [row.phone_e164 for row in shown]
            assert cursor is None or not any(row.phone_e164 in cursor for row in rows)
            if cursor is None:
                break
        assert walked == [row.phone_e164 for row in rows], view


async def test_today_is_the_india_day() -> None:
    """FAILS IF: a call at 9 in the morning is "today" at 11 the night before."""
    night = datetime(2027, 1, 4, 17, 31, tzinfo=UTC)
    assert people.is_today(datetime(2027, 1, 4, 18, 29, tzinfo=UTC), night)
    assert not people.is_today(datetime(2027, 1, 4, 18, 31, tzinfo=UTC), night)


async def test_one_account_never_sees_anothers_people() -> None:
    mine, agent_id, _ = await clinic()
    await _everybody(mine, agent_id)
    other, _agent = await _dialable_tenant()
    found = await _read(other)
    assert found.rows == []
    async with tenant_session(mine) as session:
        lead_id = UUID(str(await session.scalar(text("SELECT id FROM leads LIMIT 1"))))
    from apps.api.core.errors import ProblemError

    for asks in (plan.read, plan.stop_all):
        async with tenant_session(other) as session:
            more: dict[str, Any] = {"user_id": None} if asks is plan.stop_all else {}
            with pytest.raises(ProblemError) as refused:
                await asks(session, tenant_id=other, lead_id=lead_id, **more)
            assert refused.value.status == 404


# --- one person --------------------------------------------------------------------------------


async def test_the_plan_says_why_in_their_own_words_and_what_follows() -> None:
    """FAILS IF: the line they asked in is another's, or what follows is not what the rules say."""
    tenant_id, agent_id, _ = await clinic()
    lead_id, number = await s.person(tenant_id, agent_id, name="Suresh")
    call_id = await s.talk(
        tenant_id,
        agent_id,
        lead_id,
        number,
        outcome="call_back_booked",
        moments=[{"kind": "callback_agreed", "turn_idx": 1, "label": "x"}],
        said="Kal shaam paanch baje call karo.",
    )
    at = datetime.now(UTC) + timedelta(days=1)
    await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, at)
    found = await _plan(tenant_id, lead_id)
    assert found.row.next is not None and found.row.next.agent_name == "Outbound caller"
    assert found.said is not None and found.said.words == "Kal shaam paanch baje call karo."
    assert found.said.at_ms == 4200
    assert [one.kind for one in found.happened] == ["arrived", "called", "asked"]
    after = {one.when: one.does for one in found.after}
    assert list(after) == ["books", "undecided", "no_answer", "wants_person", "says_no"]
    assert [line.does for line in after["books"]] == ["remind", "stop"]
    assert [line.does for line in after["undecided"]] == ["nothing"]
    tries = [line.at for line in after["no_answer"]]
    assert len(tries) == 2 and tries[0] is not None
    assert tries[0] == found.row.next.at + timedelta(hours=2)


async def test_a_business_without_bookings_is_told_nothing_of_them() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    async with tenant_session(tenant_id) as session:
        from apps.api.appointments import settings as own

        await own.save(session, tenant_id=tenant_id, changes={"shown": False})
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    at = datetime.now(UTC) + timedelta(days=1)
    await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, at)
    found = await _plan(tenant_id, lead_id)
    assert "books" not in {one.when for one in found.after}


async def test_what_is_next_takes_another_time_and_an_old_page_changes_nothing() -> None:
    """FAILS IF: a change lands on something else than the person saw."""
    from apps.api.core.errors import ProblemError

    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await _waits_then_writes(tenant_id, held["offer"], 2, "Offer")
    lead_id, number = await s.person(tenant_id, agent_id)
    await _goes_through(tenant_id, made, lead_id)
    first = (await _plan(tenant_id, lead_id)).row.next
    assert first is not None
    sooner = datetime.now(UTC).replace(microsecond=0) + timedelta(hours=20)
    async with tenant_session(tenant_id) as session:
        await plan.change_next(
            session,
            tenant_id=tenant_id,
            lead_id=lead_id,
            token=first.token,
            at=sooner,
            call_instead=False,
        )
    moved = (await _plan(tenant_id, lead_id)).row.next
    assert moved is not None and moved.at == sooner and moved.message == "offer"
    for token, at, code in (
        (first.token, sooner, "next_changed"),
        (moved.token, datetime.now(UTC) + timedelta(days=29), "next_time_fixed"),
    ):
        with pytest.raises(ProblemError) as refused:
            async with tenant_session(tenant_id) as session:
                await plan.change_next(
                    session,
                    tenant_id=tenant_id,
                    lead_id=lead_id,
                    token=token,
                    at=at,
                    call_instead=False,
                )
        assert refused.value.code == code
    async with tenant_session(tenant_id) as session:
        await plan.change_next(
            session,
            tenant_id=tenant_id,
            lead_id=lead_id,
            token=moved.token,
            at=None,
            call_instead=True,
        )
    call = (await _plan(tenant_id, lead_id)).row.next
    assert call is not None and (call.by, call.purpose) == ("call", "arranged")
    assert await s.runs_of(tenant_id, number) == [("done", "finished")]


async def test_stop_ends_everything_for_this_person_and_nobody_else() -> None:
    """FAILS IF: a Follow-up, a call or a booking's reminder still goes out after Stop."""
    tenant_id, agent_id, _ = await clinic()
    held = await s.whatsapp(tenant_id, "offer")
    made = await _waits_then_writes(tenant_id, held["offer"], 2, "Offer")
    lead_id, number = await s.person(tenant_id, agent_id)
    other, other_number = await s.person(tenant_id, agent_id)
    row = await _books(tenant_id, number)
    for who in (lead_id, other):
        await _goes_through(tenant_id, made, who)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    at = datetime.now(UTC) + timedelta(days=1)
    await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, at)
    async with tenant_session(tenant_id) as session:
        done = await plan.stop_all(session, tenant_id=tenant_id, lead_id=lead_id, user_id=None)
    assert done == plan.Stopped(follow_ups=1, calls=1, bookings=1, campaigns=0)
    async with tenant_session(tenant_id) as session:
        from apps.api.appointments import service as bookings

        await bookings.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
        held_row = await bookings.get(session, row.id)
        assert (held_row.state, held_row.next_call_at, held_row.no_call_reason) == (
            "booked",
            None,
            "off",
        )
        # A new time is a new question: what stopped was about the old one.
        later = held_row.starts_at + timedelta(days=1)
        await bookings.move(
            session,
            held_row,
            starts_at=later,
            ends_at=later + timedelta(minutes=30),
            tenant_id=tenant_id,
            by=bookings.Actor("person"),
        )
        assert (await bookings.get(session, row.id)).next_call_at is not None
    mine = await s.seen(tenant_id, number)
    assert mine is not None and mine.next is not None and mine.next.source == "booking"
    theirs = await s.seen(tenant_id, other_number)
    assert theirs is not None and theirs.next is not None


async def test_stop_calls_off_a_bookings_call_that_was_about_to_be_made(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a reminder already handed to the dialler rings after Stop, or Stop cancels the
    booking itself."""
    from apps.api.appointments import calls as booking_calls
    from apps.api.appointments import service as bookings

    s.by_day(monkeypatch)
    tenant_id, agent_id, _ = await clinic()
    lead_id, number = await s.person(tenant_id, agent_id)
    row = await _books(tenant_id, number)
    async with tenant_session(tenant_id) as session:
        due = (await bookings.get(session, row.id)).next_call_at
        assert due is not None
        assert await booking_calls.book_due(session, tenant_id=tenant_id, now=due) == 1
    assert len(await s.waiting_calls(tenant_id, number)) == 1
    async with tenant_session(tenant_id) as session:
        done = await plan.stop_all(session, tenant_id=tenant_id, lead_id=lead_id, user_id=None)
    assert done == plan.Stopped(follow_ups=0, calls=0, bookings=1, campaigns=0)
    await s.passes(tenant_id, hours=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 0
    async with tenant_session(tenant_id) as session:
        held = await bookings.get(session, row.id)
        again = await plan.stop_all(session, tenant_id=tenant_id, lead_id=lead_id, user_id=None)
    assert (held.state, held.next_call_at, held.call_booked_at) == ("booked", None, None)
    assert again == plan.Stopped(follow_ups=0, calls=0, bookings=0, campaigns=0)


async def test_call_now_makes_the_call_they_asked_for_and_not_a_second() -> None:
    """FAILS IF: pressing Call now leaves tomorrow's call to ring them about the same thing."""
    from apps.api.core.context import Principal

    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    at = datetime.now(UTC) + timedelta(days=1)
    await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, at)
    me = Principal(realm="client", user_id=None, tenant_id=tenant_id, role="owner")
    async with tenant_session(tenant_id) as session:
        done = await plan.call_now(
            session, principal=me, lead_id=lead_id, token=None, idempotency_key="a", ip=None
        )
    assert done.status == "moved"
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    assert await s.waiting_calls(tenant_id, number) == []


async def test_call_now_is_a_follow_ups_own_call_when_one_is_next() -> None:
    """FAILS IF: the Follow-up calls them again as if nobody had."""
    from apps.api.core.context import Principal

    tenant_id, agent_id = await _dialable_tenant()
    made = await publish(
        tenant_id,
        steps=[
            {
                "id": "s1",
                "kind": "call",
                "agent_id": str(agent_id),
                "wait_minutes": 600,
                "next": {"answered": "s2", "not_reached": None},
            },
            {"id": "s2", "kind": "set_status", "status": "interested", "next": None},
        ],
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    await _goes_through(tenant_id, made, lead_id)
    me = Principal(realm="client", user_id=None, tenant_id=tenant_id, role="owner")
    async with tenant_session(tenant_id) as session:
        done = await plan.call_now(
            session, principal=me, lead_id=lead_id, token=None, idempotency_key="b", ip=None
        )
    assert done.status == "queued" and done.call_id is not None
    assert await s.waiting_calls(tenant_id, number) == []
    await s.ended(tenant_id, number, status="completed", outcome_tag="answered")
    await s.drive_all(tenant_id)
    assert await s.runs_of(tenant_id, number) == [("done", "finished")]


async def test_try_it_shows_the_days_and_words_and_writes_nothing() -> None:
    """FAILS IF: trying a Follow-up on somebody starts, books, sends or records anything."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await _waits_then_writes(tenant_id, held["offer"], 2, "Offer")
    lead_id, _number = await s.person(tenant_id, agent_id, name="Kavya")
    refused, _ = await s.person(tenant_id, agent_id, agrees=False)
    counted = (
        "SELECT (SELECT count(*) FROM follow_up_runs) + (SELECT count(*) FROM scheduled_callbacks) "
        "+ (SELECT count(*) FROM follow_up_run_events) + (SELECT count(*) FROM lead_events) "
        "+ (SELECT count(*) FROM outbox_messages WHERE payload ->> 'tenant_id' = :t)"
    )
    async with tenant_session(tenant_id) as session:
        before = await session.scalar(text(counted), {"t": str(tenant_id)})
        good = await plan.try_it(session, tenant_id=tenant_id, follow_up_id=made, lead_id=lead_id)
        bad = await plan.try_it(session, tenant_id=tenant_id, follow_up_id=made, lead_id=refused)
        assert await session.scalar(text(counted), {"t": str(tenant_id)}) == before
    assert good.starts_not is None and good.words == {"s2": "Hello Kavya, offer is here."}
    [moment] = good.moments
    assert moment.goes and moment.at - datetime.now(UTC) > timedelta(days=1, hours=23)
    assert bad.moments[0].why_not == "not_agreed"


# --- HTTP ------------------------------------------------------------------------------------


async def test_the_routes_answer_and_keep_to_their_account() -> None:
    mine, theirs = await _tenant(), await _tenant()
    lead_id = await _lead(mine)
    async with _client() as http:
        for path in ("people", "people?view=finished", "situations", f"people/{lead_id}"):
            answer = await http.get(f"/v1/follow-ups/{path}", headers=mine.headers)
            assert answer.status_code == 200, answer.text
        for method, path in (
            ("get", f"people/{lead_id}"),
            ("post", f"people/{lead_id}/stop"),
            ("post", f"people/{lead_id}/handled"),
        ):
            answer = await getattr(http, method)(f"/v1/follow-ups/{path}", headers=theirs.headers)
            assert answer.status_code == 404, (path, answer.text)
        nothing = await http.post(
            f"/v1/follow-ups/people/{lead_id}/next",
            json={"token": "x", "at": "2027-01-05T17:00:00+05:30"},
            headers=mine.headers,
        )
        assert nothing.status_code == 409 and nothing.json()["type"].endswith("nothing_next")
        keyless = await http.post(
            f"/v1/follow-ups/people/{lead_id}/call-now", json={}, headers=mine.headers
        )
        assert keyless.status_code == 400
        unknown = await http.get(f"/v1/follow-ups/{uuid.uuid4()}/now", headers=mine.headers)
        assert unknown.status_code == 404


# --- a thousand people --------------------------------------------------------------------------


async def test_a_thousand_people_are_read_in_a_fixed_number_of_statements() -> None:
    """FAILS IF: the page asks the database once per person."""
    from sqlalchemy import event

    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await _waits_then_writes(tenant_id, held["offer"], 2, "Offer")
    await _many(tenant_id, agent_id, made, 1000)
    asked = []
    async with tenant_session(tenant_id) as session:
        engine = (await session.connection()).sync_engine

        def count(*_: Any) -> None:
            asked.append(1)

        event.listen(engine, "before_cursor_execute", count)
        try:
            began = time.perf_counter()
            found = await people.read(session, tenant_id=tenant_id)
            took = time.perf_counter() - began
        finally:
            event.remove(engine, "before_cursor_execute", count)
    assert len(found.of("next")) == 1000
    assert len(asked) < 40, len(asked)
    print(f"read 1000 people in {took:.3f}s and {len(asked)} statements")


async def _many(tenant_id: UUID, agent_id: UUID, follow_up_id: UUID, count: int) -> None:
    async with tenant_session(tenant_id) as session:
        params = {"t": tenant_id, "a": agent_id, "f": follow_up_id, "n": count}
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "data, created_at, updated_at) SELECT gen_random_uuid(), :t, :a, "
                "'+9197' || lpad(n::text, 8, '0'), 'Person ' || n, 'webhook', 'new', "
                "'{}'::jsonb, now(), now() FROM generate_series(1, :n) n"
            ),
            params,
        )
        await session.execute(
            text(
                "INSERT INTO consent_ledger (id, tenant_id, phone_e164, purpose, status, "
                "consent_source, evidence, captured_at) SELECT gen_random_uuid(), :t, phone_e164, "
                "'messaging', 'granted', 'web_form_optin', '{\"form\": \"t\"}'::jsonb, now() "
                "FROM leads WHERE tenant_id = :t AND phone_e164 LIKE '+9197%'"
            ),
            params,
        )
        await session.execute(
            text(
                "INSERT INTO follow_up_runs (id, tenant_id, follow_up_id, version_id, lead_id, "
                "phone_e164, status, step_id, wake_at, trigger_ref) SELECT gen_random_uuid(), :t, "
                "f.id, f.live_version_id, l.id, l.phone_e164, 'waiting', 's1', now() + "
                "interval '2 days', 'manual:x' FROM leads l JOIN follow_ups f ON f.id = :f "
                "WHERE l.tenant_id = :t AND l.phone_e164 LIKE '+9197%'"
            ),
            params,
        )


async def test_what_is_due_now_can_still_be_changed() -> None:
    """FAILS IF: somebody whose next thing is due answers every press with "it has changed",
    because what names it holds the moment it was read."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await publish(tenant_id, steps=[_message(held["offer"], "s1")])
    lead_id, _number = await s.person(tenant_id, agent_id)
    await _start(tenant_id, made, lead_id)
    first = (await _plan(tenant_id, lead_id)).row.next
    later = (await _plan(tenant_id, lead_id)).row.next
    assert first is not None and later is not None and first.at != later.at
    assert first.token == later.token


async def test_another_time_for_a_message_leaves_out_nothing_on_the_way_to_it() -> None:
    """FAILS IF: a message given another time takes away the word to the team before it."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await publish(
        tenant_id,
        steps=[
            {"id": "s0", "kind": "call", "agent_id": str(agent_id), "next": {"answered": "s1"}},
            {"id": "s1", "kind": "wait", "days": 3, "next": "s2"},
            {"id": "s2", "kind": "tell_team", "why": "Ring them", "next": "s3"},
            _message(held["offer"], "s3"),
        ],
    )
    lead_id, number = await s.person(tenant_id, agent_id)
    await _goes_through(tenant_id, made, lead_id)
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    await s.ended(tenant_id, number, status="completed", outcome_tag="answered", duration_s=60)
    await s.drive_all(tenant_id)
    first = (await _plan(tenant_id, lead_id)).row.next
    assert first is not None and first.by == "whatsapp"
    sooner = datetime.now(UTC) + timedelta(hours=20)
    async with tenant_session(tenant_id) as session:
        await plan.change_next(
            session,
            tenant_id=tenant_id,
            lead_id=lead_id,
            token=first.token,
            at=sooner,
            call_instead=False,
        )
    moved = (await _plan(tenant_id, lead_id)).row.next
    assert moved is not None and (moved.by, moved.at) == ("whatsapp", sooner)
    async with tenant_session(tenant_id) as session:
        at_step = await session.scalar(text("SELECT step_id FROM follow_up_runs"))
    assert at_step == "s1"


async def test_done_clears_a_call_asked_for_by_a_tap_on_a_message_of_the_teams_own() -> None:
    """FAILS IF: Done says they are off "Needs you" and they stay, because no call and no Follow-up
    is there to carry the mark."""
    from apps.api.callbacks import service as callbacks
    from apps.api.crm import service as crm

    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number, status="no_answer")
    async with tenant_session(tenant_id) as session:
        booked = await callbacks.book(
            session,
            callback_id=uuid.uuid4(),
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=None,
            source_execution_id=f"{callbacks.TAPPED_PREFIX}one",
            lead_id=lead_id,
            phone_e164=number,
            requested_at=datetime.now(UTC) - timedelta(hours=1),
            booked_at=datetime.now(UTC) - timedelta(hours=1),
            note=None,
            language=None,
        )
        assert booked is not None
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET status = 'completed', last_call_id = :c, "
                "settled_at = now() - interval '5 minutes', "
                "created_at = now() - interval '1 hour'"
            ),
            {"c": call_id},
        )
    row = await s.seen(tenant_id, number)
    assert row is not None and row.need is not None and row.need.kind == "not_reached"
    async with tenant_session(tenant_id) as session:
        await plan.handled(session, lead_id=lead_id, user_id=None)
        said = await crm.lead_timeline(session, lead_id)
    row = await s.seen(tenant_id, number)
    assert row is None or row.need is None
    assert "Marked done" in {one.title for one in said.items}
