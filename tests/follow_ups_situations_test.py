"""The six situations (D-1418): each card says what is in force and its switch turns that and
nothing else; what was there before stays, and nothing pretends to run."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import settings as booking_settings
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.follow_ups import people, runner, service, situations
from apps.api.ingest.service import create_lead_source
from apps.api.main import app
from sqlalchemy import text
from tests import people_first_support as s
from tests.appointments_support import clinic
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_leave_alone_test import _message
from tests.follow_ups_runs_test import _start
from tests.follow_ups_support import publish, set_new_lead_call
from tests.lead_columns_test import _client, _tenant


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    s.by_day(monkeypatch)


async def _board(tenant_id: UUID) -> situations.Board:
    async with tenant_session(tenant_id) as session:
        found = await people.read(session, tenant_id=tenant_id)
        return await situations.board(session, tenant_id=tenant_id, who=found)


async def _card(tenant_id: UUID, key: people.Situation) -> situations.Card:
    return next(card for card in (await _board(tenant_id)).cards if card.key == key)


async def _change(tenant_id: UUID, key: people.Situation, **wanted: Any) -> None:
    async with tenant_session(tenant_id) as session:
        await situations.change_follow_up(
            session,
            key,
            situations.Change(**wanted),
            tenant_id=tenant_id,
            user_id=None,
        )


async def test_every_follow_up_is_on_the_page_once() -> None:
    """FAILS IF: one the business had before has no card and no line beside the cards."""
    tenant_id, agent_id = await _dialable_tenant()
    await set_new_lead_call(tenant_id, agent_id=agent_id)
    mine = await publish(
        tenant_id, steps=[{"id": "s1", "kind": "set_status", "status": "hot"}], name="Mine"
    )
    for name in ("Shop", "Fair"):
        await publish(
            tenant_id,
            steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id)}],
            trigger={"kind": "call_ended", "calls": "inbound", "outcomes": ["missed"]},
            name=name,
        )
    board = await _board(tenant_id)
    assert [card.key for card in board.cards] == list(people.SITUATIONS)
    shown = [card.follow_up.id for card in board.cards if card.follow_up is not None]
    beside = [row.id for row in board.others]
    async with tenant_session(tenant_id) as session:
        everything = [row.id for row in await service.list_all(session)]
    assert sorted(shown + beside) == sorted(everything)
    assert mine in beside and len(beside) == 2


async def test_looking_at_the_page_changes_nothing() -> None:
    """FAILS IF: the release, or opening the page, switches something on."""
    tenant_id, _agent = await _dialable_tenant()
    counted = "SELECT count(*) FROM follow_ups"
    async with tenant_session(tenant_id) as session:
        before = await session.scalar(text(counted))
    board = await _board(tenant_id)
    async with tenant_session(tenant_id) as session:
        assert await session.scalar(text(counted)) == before
    states = {card.key: card.state for card in board.cards}
    assert states["missed"] == states["deciding"] == "off"


async def test_somebody_new_is_switched_and_set_by_its_card() -> None:
    """FAILS IF: the card's choice is not what the next new person gets, or a run that is going on
    changes under somebody."""
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await set_new_lead_call(tenant_id, agent_id=agent_id, retries=2)
    lead_id, number = await s.person(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        live = await runner.new_lead_follow_up(session, source_id=None)
        assert live is not None
        await runner.start_run(
            session,
            tenant_id=tenant_id,
            follow_up=live,
            lead_id=lead_id,
            phone_e164=number,
            trigger_ref="delivery:x",
        )
    card = await _card(tenant_id, "new")
    assert (card.state, card.choices.tries, card.people) == ("on", 2, 1)
    assert [step.minutes for step in card.steps] == [0, 60, 120]
    await _change(tenant_id, "new", tries=1, retry_minutes=30)
    card = await _card(tenant_id, "new")
    assert [step.minutes for step in card.steps] == [0, 30]
    async with tenant_session(tenant_id) as session:
        held = await session.scalar(
            text("SELECT version_id FROM follow_up_runs WHERE follow_up_id = :f"),
            {"f": follow_up_id},
        )
        assert held == live.version_id
    await _change(tenant_id, "new", on=False)
    card = await _card(tenant_id, "new")
    assert (card.state, card.on) == ("off", False)
    await _change(tenant_id, "new", on=True)
    assert (await _card(tenant_id, "new")).on


async def test_the_consoles_switch_for_trying_again_is_on_the_card(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _dialable_tenant()
    await set_new_lead_call(tenant_id, agent_id=agent_id, retries=2)
    monkeypatch.setattr(get_settings(), "client_new_lead_retry_on", False)
    card = await _card(tenant_id, "new")
    assert len(card.steps) == 1 and card.choices.tries is None


async def test_the_days_an_enquiry_allows_calls_are_the_consoles(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mine = await _tenant("owner")
    monkeypatch.setattr(get_settings(), "inquiry_call_window_days", 3)
    async with _client() as http:
        answer = await http.get("/v1/follow-ups/situations", headers=mine.headers)
    assert answer.json()["enquiry_call_days"] == 3


async def test_missed_calls_are_called_back_from_one_press() -> None:
    tenant_id, _agent = await _dialable_tenant()
    off = await _card(tenant_id, "missed")
    assert off.follow_up is None and [step.minutes for step in off.steps] == [5]
    await _change(tenant_id, "missed", on=True, wait_minutes=10)
    card = await _card(tenant_id, "missed")
    assert (card.state, [step.minutes for step in card.steps]) == ("on", [10])
    await _change(tenant_id, "missed", on=False)
    assert not (await _card(tenant_id, "missed")).on


async def test_what_they_ask_for_has_no_switch() -> None:
    """FAILS IF: the page offers to stop keeping promises."""
    tenant_id, _agent = await _dialable_tenant()
    card = await _card(tenant_id, "asked")
    assert card.on and not card.can_switch
    assert [step.when for step in card.steps] == ["their_time"] * 3
    with pytest.raises(ProblemError) as refused:
        await _change(tenant_id, "asked", on=False)
    assert refused.value.code == "situation_no_switch"


async def test_still_deciding_pretends_nothing_without_whatsapp() -> None:
    """FAILS IF: the card is on, or lets itself be switched on, with no way to write."""
    tenant_id, _agent = await _dialable_tenant()
    card = await _card(tenant_id, "deciding")
    assert (card.state, card.needs) == ("off", ("whatsapp",))
    assert [step.days for step in card.steps] == [3, 7, 14]
    with pytest.raises(ProblemError) as refused:
        await _change(tenant_id, "deciding", on=True)
    assert refused.value.code == "whatsapp_not_connected"
    await s.whatsapp(tenant_id)
    assert (await _card(tenant_id, "deciding")).needs == ("whatsapp_message",)
    with pytest.raises(ProblemError) as refused:
        await _change(tenant_id, "deciding", on=True)
    assert refused.value.code == "situation_needs_message"


async def test_still_deciding_needs_something_once_its_message_is_gone() -> None:
    """FAILS IF: a card says on while WhatsApp has stopped its message or is no longer there."""
    tenant_id, agent_id = await _dialable_tenant()
    await s.whatsapp(tenant_id, "one", "two")
    await _change(tenant_id, "deciding", on=True)
    card = await _card(tenant_id, "deciding")
    assert (card.state, [day for day, _ in card.choices.messages]) == ("on", [3, 7])
    lead_id, number = await s.person(tenant_id, agent_id)
    await s.read_call(
        tenant_id, await s.talk(tenant_id, agent_id, lead_id, number, business="interested")
    )
    assert (await _card(tenant_id, "deciding")).people == 1
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE whatsapp_templates SET status = 'paused'"))
    card = await _card(tenant_id, "deciding")
    assert (card.state, card.needs) == ("needs", ("whatsapp_message",))
    row = await s.seen(tenant_id, number)
    assert row is None or row.next is None


async def test_the_owner_sets_the_days_and_messages() -> None:
    tenant_id, _agent = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "one", "two")
    await _change(
        tenant_id,
        "deciding",
        on=True,
        messages=[(2, held["two"], None), (20, held["one"], None)],
    )
    card = await _card(tenant_id, "deciding")
    assert card.choices.messages == ((2, held["two"]), (20, held["one"]))
    assert [step.days for step in card.steps] == [2, 20, None]
    with pytest.raises(ProblemError) as refused:
        await _change(tenant_id, "deciding", tries=1)
    assert refused.value.code == "situation_choice_invalid"


async def test_the_booking_cards_are_appointments_own_settings() -> None:
    """FAILS IF: a second set of settings or a second engine stands behind these two cards."""
    tenant_id, _agent, _ = await clinic()
    booked, after = await _card(tenant_id, "booked"), await _card(tenant_id, "after")
    assert booked.on and booked.managed_in == after.managed_in == "appointments"
    assert [(step.when, step.by) for step in booked.steps] == [("before_visit", "call")]
    async with tenant_session(tenant_id) as session:
        await situations.switch_bookings(session, "booked", on=False, tenant_id=tenant_id)
        await situations.switch_bookings(session, "after", on=True, tenant_id=tenant_id)
        held = (await booking_settings.resolve(session, tenant_id=tenant_id)).figures
    assert (held.reminder_on, held.late_on, held.after_on, held.after_by) == (
        False,
        True,
        True,
        "call",
    )
    after = await _card(tenant_id, "after")
    assert after.on and [step.when for step in after.steps] == ["after_visit", "after_visit"]


async def test_a_business_without_bookings_has_neither_card() -> None:
    tenant_id, _agent = await _dialable_tenant()
    async with tenant_session(tenant_id) as session:
        await booking_settings.save(session, tenant_id=tenant_id, changes={"shown": False})
    states = {card.key: card.state for card in (await _board(tenant_id)).cards}
    assert states["booked"] == states["after"] == "not_offered"


async def test_a_step_says_how_many_are_at_it_and_who() -> None:
    """FAILS IF: "12 here" is not twelve people somebody can open."""
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await publish(
        tenant_id,
        steps=[
            {"id": "s1", "kind": "wait", "days": 2, "next": "s2"},
            _message(held["offer"], "s2"),
        ],
    )
    runs = []
    for _ in range(3):
        lead_id, _number = await s.person(tenant_id, agent_id)
        runs.append(await _start(tenant_id, made, lead_id))
        await runner.drive(tenant_id, runs[-1])
    async with tenant_session(tenant_id) as session:
        await runner.end_run(session, runs[0], reason="said_no")
        now = await service.standing_now(session, made)
        here, _ = await service.list_runs(
            session, made, status=None, cursor=None, limit=50, step_id="s1"
        )
        no, _ = await service.list_runs(
            session, made, status=None, cursor=None, limit=50, how="said_no"
        )
    assert now.here == {"s1": 2} and len(here) == 2
    assert now.ended == {"said_no": 1} and [view.id for view in no] == [runs[0]]


async def test_who_may_switch_which() -> None:
    """FAILS IF: staff who may not touch the booking settings can turn them off from here."""
    t = await _tenant()
    async with _client() as http:
        for key, body, status in (
            ("asked", {"on": False}, 422),
            ("nothing", {"on": True}, 422),
            ("booked", {"on": "x"}, 422),
            ("new", {"tries": 9}, 422),
        ):
            answer = await http.put(
                f"/v1/follow-ups/situations/{key}", json=body, headers=t.headers
            )
            assert answer.status_code == status, (key, answer.text)
    paths = app.openapi()["paths"]
    declared = {
        path.rsplit("/", 1)[1]: methods["put"]["x-whyb-permission"]
        for path, methods in paths.items()
        if path.startswith("/v1/follow-ups/situations/")
    }
    assert declared == {"booked": "org:manage", "after": "org:manage", "{key}": "leads:dispatch"}


async def test_a_booking_card_with_nothing_to_turn_on_has_no_switch(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: with reminders off for every client, the card takes a press that does nothing."""
    monkeypatch.setattr(get_settings(), "client_booking_reminder_on", False)
    tenant_id, _agent, _ = await clinic()
    card = await _card(tenant_id, "booked")
    assert (card.state, card.on, card.can_switch) == ("off", False, False)


async def test_a_follow_up_left_with_a_deleted_source_says_so_and_calls_nobody_else() -> None:
    """FAILS IF: the card reads as on while its only source is gone, or somebody from another
    source is taken into it (D-1420)."""
    from apps.api.ingest.service import delete_source

    tenant_id, agent_id = await _dialable_tenant()
    await set_new_lead_call(tenant_id, agent_id=agent_id)
    async with tenant_session(tenant_id) as session:
        gone, kept = [
            (
                await create_lead_source(
                    session,
                    tenant_id=tenant_id,
                    source="website_form",
                    mapping={"phone": "mobile"},
                    supplied_secret=None,
                    name=name,
                    entry_kind="signed",
                )
            )[0]
            for name in ("Visits", "Prices")
        ]
    await _change(tenant_id, "new", on=False)
    await publish(
        tenant_id,
        trigger={"kind": "new_lead", "source_ids": [str(gone)]},
        steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id)}],
    )
    assert (await _card(tenant_id, "new")).state == "on"
    async with tenant_session(tenant_id) as session:
        await delete_source(session, webhook_id=gone)
    card = await _card(tenant_id, "new")
    assert (card.state, card.on, card.needs) == ("needs", True, ("fix",))
    assert [problem.code for problem in card.problems] == ["source_unknown"]
    async with tenant_session(tenant_id) as session:
        assert await runner.new_lead_follow_up(session, source_id=kept) is None


async def test_somebody_new_who_never_picks_up_is_tried_three_times_an_hour_apart() -> None:
    """FAILS IF: the card says three tries and the person gets another number of them, or sooner."""
    tenant_id, agent_id = await _dialable_tenant()
    await set_new_lead_call(tenant_id, agent_id=agent_id, retries=2, retry_minutes=60)
    lead_id, number = await s.person(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        live = await runner.new_lead_follow_up(session, source_id=None)
        assert live is not None
        await runner.start_run(
            session,
            tenant_id=tenant_id,
            follow_up=live,
            lead_id=lead_id,
            phone_e164=number,
            trigger_ref="delivery:x",
        )
    await s.drive_all(tenant_id)
    for tried in range(3):
        if tried:
            await s.passes(tenant_id, minutes=55)
            assert (await s.dial_due(tenant_id))["dialled"] == 0
            await s.passes(tenant_id, minutes=6)
        assert (await s.dial_due(tenant_id))["dialled"] == 1
        await s.ended(tenant_id, number, status="no_answer")
        await s.drive_all(tenant_id)
    await s.passes(tenant_id, hours=3)
    assert (await s.dial_due(tenant_id))["dialled"] == 0
    assert await s.runs_of(tenant_id, number) == [("done", "finished")]
