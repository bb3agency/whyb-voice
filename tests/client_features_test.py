"""One master switch per client feature (D-1403, `ops/client_features`).

FAILS IF: a planned call, a queued message or a waiting try goes while its feature is off for
every client; what a client chose is changed by a master; switching back on does not plan again; a
starting value that needs a WhatsApp counts as on for a client with none connected; the page counts
a client a feature did nothing for; or, with every master on, anything is other than a client's own
choices.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import service
from apps.api.appointments import settings as own
from apps.api.campaigns import played_message
from apps.api.core.client_features import SWITCHED_OFF
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.follow_ups import campaign_whatsapp as cw
from apps.api.follow_ups import definition as d
from apps.api.follow_ups import runner
from apps.api.follow_ups import service as follow_ups
from apps.api.ops import client_features as cf
from apps.workers import appointments as worker
from apps.workers.appointments import appointment_tick, bookings_catch_up
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests import campaign_whatsapp_follow_up_test as cwt
from tests import played_message_test as pm
from tests.appointments_routes_test import BASE, _client, _keeps
from tests.appointments_support import book, clinic, due_now, google, held, soon
from tests.booking_messages_test import Meta, _agrees, _daytime, _rows, _sends, meta
from tests.booking_messages_true_test import _arrive, _callbacks
from tests.dispatch_budget_test import _settle_what_this_module_started
from tests.follow_ups_runs_test import _call, _lead, _run, _start
from tests.follow_ups_runs_test import _tick as _call_backs
from tests.follow_ups_support import publish, set_new_lead_call
from tests.played_message_test import _Remembers, engine

__all__ = ["_daytime", "_settle_what_this_module_started", "engine", "google", "meta"]

BOOKING_MASTERS = (
    "client_bookings_on",
    "client_booking_message_on",
    "client_booking_reminder_on",
    "client_booking_late_on",
    "client_booking_after_on",
)
NEW_MASTERS = (
    *BOOKING_MASTERS,
    "client_new_lead_retry_on",
    "client_campaign_whatsapp_on",
    "client_played_message_on",
)


@pytest.fixture
def switch(monkeypatch: pytest.MonkeyPatch) -> Any:
    def put(key: str, on: Any) -> None:
        monkeypatch.setattr(get_settings(), key, on)

    return put


async def _look(monkeypatch: pytest.MonkeyPatch, tenant_id: UUID) -> str:
    """The ten-minute look, at this account alone."""

    async def only() -> list[UUID]:
        return [tenant_id]

    monkeypatch.setattr(worker, "live_tenants", only)
    return await bookings_catch_up({})


async def _settings_row(tenant_id: UUID) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return dict(
            (await session.execute(text("SELECT * FROM appointment_settings"))).mappings().one()
        )


async def _resolved(tenant_id: UUID) -> own.Resolved:
    async with tenant_session(tenant_id) as session:
        return await own.resolve(session, tenant_id=tenant_id)


# --- a client's choices under the masters ----------------------------------------------------


def test_every_new_master_starts_on() -> None:
    for key in NEW_MASTERS:
        assert type(get_settings()).model_fields[key].default is True, key


async def test_with_every_master_on_a_client_has_what_it_had(meta: Meta) -> None:
    """The console's figures where it chose nothing, its own where it did."""
    platform = get_settings()
    never, _, _ = await clinic()
    figures = (await _resolved(never)).figures
    assert (figures.reminder_on, figures.late_on, figures.after_on) == (
        platform.appointment_reminder_on,
        platform.appointment_late_on,
        platform.appointment_after_on,
    )
    assert (figures.reminder_by, figures.late_by, figures.after_by) == (
        platform.appointment_reminder_by,
        platform.appointment_late_by,
        platform.appointment_after_by,
    )
    chose, _, _ = await clinic(
        reminder_on=False, late_on=True, after_on=True, after_by="call", booked_message_on=True
    )
    now = await _resolved(chose)
    assert now.shown and now.booked_message_on
    assert (now.figures.reminder_on, now.figures.late_on, now.figures.after_on) == (
        False,
        True,
        True,
    )
    assert set(vars_of(now.offered).values()) == {True}


def vars_of(offered: own.Offered) -> dict[str, bool]:
    return {name: getattr(offered, name) for name in own.Offered.__slots__}


@pytest.mark.parametrize(
    ("master", "read"),
    [
        ("client_bookings_on", lambda r: r.shown),
        ("client_booking_message_on", lambda r: r.booked_message_on),
        ("client_booking_reminder_on", lambda r: r.figures.reminder_on),
        ("client_booking_late_on", lambda r: r.figures.late_on),
        ("client_booking_after_on", lambda r: r.figures.after_on),
        ("appointment_calendar_new_events", lambda r: r.take_new_events),
    ],
)
async def test_off_is_off_whatever_the_client_chose_and_its_choice_is_kept(
    meta: Meta, switch: Any, master: str, read: Any
) -> None:
    tenant_id, _, _ = await clinic(
        booked_message_on=True, reminder_on=True, late_on=True, after_on=True, take_new_events=True
    )
    before = await _settings_row(tenant_id)
    assert read(await _resolved(tenant_id)) is True
    switch(master, False)
    off = await _resolved(tenant_id)
    assert read(off) is False
    others = [
        off.shown,
        off.booked_message_on,
        off.figures.reminder_on,
        off.figures.late_on,
        off.figures.after_on,
        off.take_new_events,
    ]
    assert others.count(False) == 1, "one master stops one feature"
    assert await _settings_row(tenant_id) == before
    switch(master, True)
    assert read(await _resolved(tenant_id)) is True


async def test_the_client_cannot_switch_on_what_is_off_and_is_told_what_is_offered(
    meta: Meta, switch: Any
) -> None:
    kept = await _keeps()
    url = f"{BASE}/settings"
    async with _client() as http:
        everything = (await http.get(url, headers=kept.headers)).json()["offered"]
        assert everything == dict.fromkeys(("page", "booked", "reminder", "late", "after"), True)
        for master, part, wanted in (
            ("client_bookings_on", "page", "shown"),
            ("client_booking_message_on", "booked", "booked_message_on"),
            ("client_booking_reminder_on", "reminder", "reminder_on"),
            ("client_booking_late_on", "late", "late_on"),
            ("client_booking_after_on", "after", "after_on"),
        ):
            switch(master, False)
            refused = await http.put(url, json={wanted: True}, headers=kept.headers)
            assert refused.status_code == 422, refused.text
            assert refused.json()["type"].endswith(SWITCHED_OFF)
            now = (await http.get(url, headers=kept.headers)).json()
            assert (now["offered"][part], now[wanted]) == (False, False)
            taken = await http.put(url, json={"tries": 2}, headers=kept.headers)
            assert taken.status_code == 200, "the rest is still the client's to change"
            switch(master, True)
        again = await http.put(url, json={"late_on": True}, headers=kept.headers)
    assert again.status_code == 200 and again.json()["late_on"] is True


# --- a starting value needs the client's own WhatsApp ----------------------------------------


async def test_a_starting_value_of_whatsapp_waits_for_the_clients_whatsapp(
    meta: Meta, switch: Any
) -> None:
    for key, value in {
        "appointment_booked_message_on": True,
        "appointment_reminder_by": "both",
        "appointment_late_on": True,
        "appointment_late_by": "whatsapp",
        "appointment_after_on": True,
        "appointment_after_by": "whatsapp",
    }.items():
        switch(key, value)
    tenant_id, _, _ = await clinic()
    before = await _settings_row(tenant_id)

    meta.connected = False
    without = await _resolved(tenant_id)
    assert (without.booked_message_on, without.figures.after_on) == (False, False)
    assert (without.figures.reminder_on, without.figures.reminder_by) == (True, "call")
    assert (without.figures.late_on, without.figures.late_by) == (True, "call")

    meta.connected = True
    connected = await _resolved(tenant_id)
    assert (connected.booked_message_on, connected.figures.after_on) == (True, True)
    assert (connected.figures.reminder_by, connected.figures.late_by) == ("both", "whatsapp")
    assert await _settings_row(tenant_id) == before, "nothing was written for either"


async def test_a_choice_of_whatsapp_stays_the_clients_when_its_whatsapp_goes(
    meta: Meta, switch: Any
) -> None:
    switch("appointment_after_on", True)
    chose, _, _ = await clinic(booked_message_on=True, reminder_by="whatsapp", late_by="whatsapp")
    by_call, _, _ = await clinic(after_by="call")
    meta.connected = False
    now = await _resolved(chose)
    assert now.booked_message_on
    assert (now.figures.reminder_by, now.figures.late_by) == ("whatsapp", "whatsapp")
    assert (await _resolved(by_call)).figures.after_on, "a call after the visit needs no WhatsApp"


# --- what is planned already -----------------------------------------------------------------


async def test_a_starting_wait_always_leaves_time_for_the_call() -> None:
    """FAILS IF: the console's wait for a reply, set for a long notice, leaves a client with a short
    one no call after its WhatsApp."""
    usual = get_settings().appointment_reply_wait_minutes
    tenant_id, _, _ = await clinic(reminder_by="both", reminder_minutes=30)
    async with tenant_session(tenant_id) as session:
        figures = (await own.resolve(session, tenant_id=tenant_id)).figures
        assert usual > figures.reply_wait_minutes == figures.longest_wait > 0
        await own.save(session, tenant_id=tenant_id, changes={"reminder_minutes": 240})
        assert (await own.resolve(session, tenant_id=tenant_id)).figures.reply_wait_minutes == usual


@pytest.mark.parametrize("master", ["client_booking_reminder_on", "client_bookings_on"])
async def test_a_planned_reminder_is_not_made_and_is_planned_again(
    meta: Meta, switch: Any, monkeypatch: pytest.MonkeyPatch, master: str
) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    planned = (await held(tenant_id, row.id)).next_call_at
    assert planned is not None

    switch(master, False)
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    assert await _callbacks(tenant_id) == []
    off = await held(tenant_id, row.id)
    assert (off.next_call_at, off.no_call_reason) == (None, "off")

    switch(master, True)
    await _look(monkeypatch, tenant_id)
    again = await held(tenant_id, row.id)
    assert (again.call_kind, again.next_call_at) == ("reminder", planned)


@pytest.mark.parametrize("master", ["client_booking_reminder_on", "client_bookings_on"])
async def test_a_reminder_handed_to_the_dialler_is_asked_about_once_more(
    meta: Meta, switch: Any, master: str
) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    assert [status for (status,) in await _callbacks(tenant_id)] == ["scheduled"]
    switch(master, False)
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    assert [status for (status,) in await _callbacks(tenant_id)] == ["cancelled"]


async def test_a_call_a_person_pressed_for_goes_without_reminders_and_not_without_bookings(
    meta: Meta, switch: Any
) -> None:
    pressed, _, _ = await clinic()
    row = await book(pressed, soon())

    async def call_now() -> int:
        async with tenant_session(pressed) as session:
            booking = await service.get(session, row.id, lock=True)
            await service.call_at(session, booking, now=datetime.now(UTC))
        await appointment_tick({})
        return (await dispatch_due_callbacks(pressed, slots=5))["dialled"]

    switch("client_bookings_on", False)
    assert await call_now() == 0
    switch("client_bookings_on", True)
    switch("client_booking_reminder_on", False)
    assert await call_now() == 1


@pytest.mark.parametrize(
    ("kind", "master", "chosen"),
    [
        ("booked", "client_booking_message_on", {"booked_message_on": True}),
        ("booked", "client_bookings_on", {"booked_message_on": True}),
        ("reminder", "client_booking_reminder_on", {"reminder_by": "whatsapp"}),
    ],
)
async def test_a_queued_whatsapp_does_not_go(
    meta: Meta, switch: Any, kind: str, master: str, chosen: dict[str, Any]
) -> None:
    tenant_id, _, _ = await clinic(**chosen)
    await _agrees(tenant_id)
    row = await book(tenant_id, soon())
    if kind == "reminder":
        await due_now(tenant_id, row.id)
        await appointment_tick({})
    assert [(one, status) for one, status, *_ in await _rows(tenant_id)] == [(kind, "queued")]
    switch(master, False)
    assert await _sends(tenant_id) == [f"refused {SWITCHED_OFF}"]
    assert meta.sent == []
    assert await _callbacks(tenant_id) == [], "nor a call in its place"


async def test_the_other_two_follow_their_masters_both_ways(
    meta: Meta, switch: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The word after a visit, and the late call of somebody who has said they are coming: neither
    is left behind by a look at bookings that say calls are off."""
    tenant_id, _, _ = await clinic(after_on=True, after_by="call", late_on=True)
    came = await _arrive(tenant_id, await book(tenant_id, soon(0, "23:30")))
    coming = await book(tenant_id, soon(3), phone="+919876543299", name="Uma")
    async with tenant_session(tenant_id) as session:
        await service.said_coming(
            session,
            await service.get(session, coming.id, lock=True),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    plans = {
        one: ((row := await held(tenant_id, one)).call_kind, row.next_call_at)
        for one in (came.id, coming.id)
    }
    assert {kind for kind, _ in plans.values()} == {"after", "late"}

    switch("client_booking_after_on", False)
    switch("client_booking_late_on", False)
    await _look(monkeypatch, tenant_id)
    assert {(await held(tenant_id, one)).next_call_at for one in plans} == {None}

    switch("client_booking_after_on", True)
    switch("client_booking_late_on", True)
    await _look(monkeypatch, tenant_id)
    for one, plan in plans.items():
        row = await held(tenant_id, one)
        assert (row.call_kind, row.next_call_at) == plan


@pytest.mark.parametrize("new_events", [True, False])
async def test_with_every_master_on_the_look_leaves_plans_alone(
    meta: Meta, monkeypatch: pytest.MonkeyPatch, switch: Any, new_events: bool
) -> None:
    """At release no account has been looked at yet, and the calendar's older switch may be off."""
    switch("appointment_calendar_new_events", new_events)
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    # A minute of its own, as a try put off by hand would have: a plan made again would move it.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE appointments SET next_call_at = next_call_at - interval '7 minutes'")
        )
    before = (await held(tenant_id, row.id)).next_call_at
    await get_redis().hdel(worker.FOLLOWED_KEY, str(tenant_id))
    await _look(monkeypatch, tenant_id)
    await _look(monkeypatch, tenant_id)
    assert (await held(tenant_id, row.id)).next_call_at == before


# --- new enquiries ---------------------------------------------------------------------------


def _new_lead_call(agent_id: UUID, **call: Any) -> dict[str, Any]:
    return {
        "id": "s1",
        "kind": "call",
        "agent_id": str(agent_id),
        "retries": 2,
        "retry_minutes": 30,
        "next": {"answered": None, "not_reached": "s2"},
        **call,
    }


async def _new_lead(tenant_id: UUID, agent_id: UUID, *, then: dict[str, Any]) -> UUID:
    """A new-lead run at its first call, with `then` on the way out for somebody not reached."""
    follow_up_id = await set_new_lead_call(tenant_id, agent_id=agent_id)
    async with tenant_session(tenant_id) as session:
        row = await follow_ups.get(session, follow_up_id)
        row = await follow_ups.save_draft(
            session,
            follow_up_id,
            trigger=row.trigger,
            steps=d.load_steps([_new_lead_call(agent_id), then]),
            settings=row.settings,
        )
        await follow_ups.publish(
            session,
            follow_up_id,
            tenant_id=tenant_id,
            expected_updated_at=row.updated_at,
            user_id=None,
        )
    lead_id, _ = await _lead(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        [live] = [
            one
            for one in await runner.live_follow_ups(session, "new_lead")
            if one.id == follow_up_id
        ]
        phone = await session.scalar(
            text("SELECT phone_e164 FROM leads WHERE id = :id"), {"id": lead_id}
        )
        started = await runner.start_run(
            session,
            follow_up=live,
            tenant_id=tenant_id,
            lead_id=lead_id,
            phone_e164=str(phone),
            trigger_ref=f"delivery:{uuid.uuid4()}",
        )
    assert started.run is not None
    await runner.drive(tenant_id, started.run.id)
    return follow_up_id


async def _not_answered(tenant_id: UUID, follow_up_id: UUID) -> None:
    call_id = (await _run(tenant_id, follow_up_id))["waiting_call_id"]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET status = 'no_answer', updated_at = now() - interval '1 hour' "
                "WHERE id = :c"
            ),
            {"c": call_id},
        )
        await runner.on_call_ended(session, call_id=call_id)


async def _tries(tenant_id: UUID) -> list[tuple[str, str]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT split_part(source_execution_id, ':', 3) || split_part("
                "source_execution_id, ':', 4), status FROM scheduled_callbacks ORDER BY created_at"
            )
        )
        return [(str(a), str(b)) for a, b in rows.all()]


END = {"id": "s2", "kind": "end"}


async def test_a_new_lead_is_called_once_while_calling_again_is_off(switch: Any) -> None:
    from tests.callback_dispatch_test import _dialable_tenant

    tenant_id, agent_id = await _dialable_tenant()
    switch("client_new_lead_retry_on", False)
    follow_up_id = await _new_lead(tenant_id, agent_id, then=END)
    assert (await _call_backs(tenant_id))["dialled"] == 1, "the first call goes as ever"
    assert [key for key, _ in await _tries(tenant_id)] == ["s10"]
    await _not_answered(tenant_id, follow_up_id)
    run = await _run(tenant_id, follow_up_id)
    assert run["step_id"] == "s2", "not reached, and on by that way out"


async def test_a_next_try_booked_already_is_not_made(switch: Any) -> None:
    from tests.callback_dispatch_test import _dialable_tenant

    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await _new_lead(tenant_id, agent_id, then=END)
    assert (await _call_backs(tenant_id))["dialled"] == 1
    await _not_answered(tenant_id, follow_up_id)
    assert (await _tries(tenant_id))[-1] == ("s11", "scheduled")
    switch("client_new_lead_retry_on", False)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET requested_at = now() - interval '1 minute' "
                "WHERE status = 'scheduled'"
            )
        )
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    assert (await _tries(tenant_id))[-1] == ("s11", "cancelled")
    assert (await _run(tenant_id, follow_up_id))["step_id"] == "s2"


async def test_a_later_call_step_is_no_way_round_it(switch: Any) -> None:
    from tests.callback_dispatch_test import _dialable_tenant

    tenant_id, agent_id = await _dialable_tenant()
    switch("client_new_lead_retry_on", False)
    second = {**_new_lead_call(agent_id), "id": "s2", "next": {"answered": None}}
    follow_up_id = await _new_lead(tenant_id, agent_id, then=second)
    assert (await _call_backs(tenant_id))["dialled"] == 1
    await _not_answered(tenant_id, follow_up_id)
    run_id = (await _run(tenant_id, follow_up_id))["id"]
    await runner.drive(tenant_id, run_id)
    assert [key for key, _ in await _tries(tenant_id)] == ["s10"]
    assert (await _run(tenant_id, follow_up_id))["status"] == "done"


async def test_other_follow_ups_and_the_clients_number_of_tries_are_untouched(switch: Any) -> None:
    from tests.callback_dispatch_test import _dialable_tenant

    tenant_id, agent_id = await _dialable_tenant()
    switch("client_new_lead_retry_on", False)
    by_hand = await publish(tenant_id, steps=[_new_lead_call(agent_id), END])
    lead_id, _ = await _lead(tenant_id, agent_id)
    run_id = await _start(tenant_id, by_hand, lead_id)
    await runner.drive(tenant_id, run_id)
    assert (await _call_backs(tenant_id))["dialled"] == 1
    assert (await _tries(tenant_id))[-1] == ("s11", "scheduled")
    async with tenant_session(tenant_id) as session:
        assert (await runner.new_lead_call_plan(session)).retry_attempts == 0
        kept = (await follow_ups.get(session, by_hand)).steps[0]
    assert getattr(kept, "retries", None) == 2


async def test_the_clients_page_says_nothing_of_tries_nobody_makes(switch: Any) -> None:
    from tests.callback_dispatch_test import _dialable_tenant

    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await set_new_lead_call(tenant_id, agent_id=agent_id, retries=2)

    async def line(trigger: Any = None) -> str:
        async with tenant_session(tenant_id) as session:
            row = await follow_ups.get(session, follow_up_id)
            names = await follow_ups.names(session)
        return follow_ups.step_line(row.steps[0], trigger or row.trigger, names)

    assert "try 3 times" in await line()
    switch("client_new_lead_retry_on", False)
    assert "times" not in await line()
    assert "try 3 times" in await line(d.load_trigger({"kind": "manual"}))


# --- a campaign's WhatsApp -------------------------------------------------------------------


async def test_a_campaigns_whatsapp_is_refused_and_a_waiting_one_does_not_go(
    monkeypatch: pytest.MonkeyPatch, switch: Any
) -> None:
    from apps.api.crm import lead_message, swipe

    sent: list[str] = []

    async def _send(_session: Any, **kwargs: Any) -> swipe.WhatsAppSendOut:
        sent.append(kwargs["idempotency_key"])
        return swipe.WhatsAppSendOut(status="sent")

    monkeypatch.setattr(lead_message, "send_lead_whatsapp", _send)
    switch("campaign_whatsapp_follow_up_wait_minutes", 0)
    t = await cwt._tenant()
    campaign_id, untouched = await cwt._campaign(t), await cwt._campaign(t)
    await cwt._connect(t, monkeypatch)
    await cwt._set_up_and_write(t, campaign_id, monkeypatch, cwt.GROUNDED)
    await cwt._approve(t)

    async def press(on: bool) -> cw.Card:
        async with tenant_session(t.tenant_id) as session:
            return await cw.switch(
                session, tenant_id=t.tenant_id, campaign_id=campaign_id, on=on, user_id=None
            )

    async def person() -> UUID:
        lead_id, phone = await _lead(t.tenant_id, t.agent_id)
        call_id = await _call(
            t.tenant_id,
            t.agent_id,
            lead_id=lead_id,
            phone=phone,
            direction="outbound",
            outcome="hung_up_early",
        )
        async with tenant_session(t.tenant_id) as session:
            await session.execute(
                text("UPDATE calls SET campaign_id = :c WHERE id = :id"),
                {"c": campaign_id, "id": call_id},
            )
            [run_id] = await runner.start_for_call(session, tenant_id=t.tenant_id, call_id=call_id)
        return run_id

    assert (await press(True)).offered
    waiting, later = await person(), None
    switch("client_campaign_whatsapp_on", False)
    await runner.drive(t.tenant_id, waiting)
    assert sent == []

    card = await cwt._card(t, campaign_id)
    assert not card.offered
    assert card.made is not None and card.made.status == "live", "the client's switch is kept"
    async with tenant_session(t.tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await cw.set_up(session, tenant_id=t.tenant_id, campaign_id=untouched)
    assert refused.value.code == SWITCHED_OFF
    assert (await press(False)).made.status == "off", "off can still be pressed"  # type: ignore[union-attr]
    with pytest.raises(ProblemError) as refused:
        await press(True)
    assert refused.value.code == SWITCHED_OFF
    async with tenant_session(t.tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await follow_ups.resume(session, card.made.id, tenant_id=t.tenant_id)
    assert refused.value.code == SWITCHED_OFF, "nor from the Follow-ups page"

    switch("client_campaign_whatsapp_on", True)
    await press(True)
    later = await person()
    await runner.drive(t.tenant_id, later)
    assert sent == [f"follow-up:{later}:s1"]


# --- a played message ------------------------------------------------------------------------


async def test_a_campaign_that_plays_a_message_is_held_and_its_agent_never_talks(
    engine: _Remembers, switch: Any
) -> None:
    tenant, campaign = await pm._running("9876691203", "9876691204")
    message = await pm._message(tenant, campaign)
    switch("client_played_message_on", False)
    result = await pm._tick(tenant, campaign)
    assert result["dialled"] == 0 and (engine.talked, engine.played) == (0, [])
    assert await pm._blockers(tenant, campaign) == [played_message.MESSAGE_CANNOT_PLAY]
    async with tenant_session(tenant) as session:
        with pytest.raises(ProblemError) as refused:
            await played_message.set_plays(session, campaign_id=campaign, plays_message=True)
        assert refused.value.code == SWITCHED_OFF
        [[plays]] = (await session.execute(text("SELECT plays_message FROM campaigns"))).all()
    assert plays, "the client's choice is kept"
    switch("client_played_message_on", True)
    assert (await pm._tick(tenant, campaign))["dialled"] == 2
    assert engine.talked == 0 and {one.message_id for one in engine.played} == {message}


async def test_a_batch_being_dialled_stops_at_the_switch(
    engine: _Remembers, switch: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.workers import campaign_dispatch

    tenant, campaign = await pm._running("9876691205", "9876691206")
    await pm._message(tenant, campaign)
    ring = campaign_dispatch.dispatch_call

    async def then_off(*args: Any, **kwargs: Any) -> Any:
        handle = await ring(*args, **kwargs)
        switch("client_played_message_on", False)
        return handle

    monkeypatch.setattr(campaign_dispatch, "dispatch_call", then_off)
    result = await pm._tick(tenant, campaign)
    assert (result["dialled"], result["blocked"], engine.talked) == (1, 1, 0)
    waiting = await pm._all(
        tenant, "SELECT waiting_rule FROM campaign_contacts WHERE status = 'pending'"
    )
    assert [rule for (rule,) in waiting] == [played_message.MESSAGE_CANNOT_PLAY]


async def test_a_held_campaign_may_be_given_back_to_its_agent(
    engine: _Remembers, switch: Any
) -> None:
    tenant, campaign = await pm._running("9876691207")
    await pm._message(tenant, campaign)
    switch("client_played_message_on", False)
    async with tenant_session(tenant) as session:
        await played_message.set_plays(session, campaign_id=campaign, plays_message=False)
    assert (await pm._tick(tenant, campaign))["dialled"] == 1
    assert (engine.talked, engine.played) == (1, [])


# --- the page --------------------------------------------------------------------------------


def test_every_row_names_settings_the_console_has_and_offers_values_they_take() -> None:
    from apps.api.core import platform_config as pc

    managed = set(pc.managed_fields())
    ids = [feature.id for feature in cf.features()]
    assert len(ids) == len(set(ids)) == 12 and set(ids) == set(cf._USED)
    for feature in cf.features():
        assert feature.master in managed, feature.master
        starting = {start.key: start for start in feature.starts}
        assert set(starting) <= managed
        for start in feature.starts:
            for value, label in cf.options_of(start):
                assert pc.validate_value(start.key, value) == value and label.strip()
            if start.only_with is not None:
                key, values = start.only_with
                offered = {value for value, _ in cf.options_of(starting[key])}
                assert set(values) <= offered


def test_nothing_left_configuration_that_the_page_does_not_show() -> None:
    """Every setting of a booking and of what a client starts with is on one of the two screens."""
    moved = cf.feature_of()
    for key in ("urgent_hand_over_for", "public_lookup_enabled"):
        assert key not in moved, "it has more to it than on and off"
    for ours in (
        "appointment_after_talk_minutes",
        "appointment_least_notice_percent",
        "appointment_late_lasts_minutes",
        "appointment_change_after_minutes",
        "appointment_one_call_minutes",
        "appointment_calendar_days",
        "appointment_calendar_poll_minutes",
    ):
        assert ours not in moved, "a limit of ours stays in Configuration"


def test_a_value_nobody_offers_is_still_among_the_choices(switch: Any) -> None:
    switch("appointment_reminder_minutes", 95)
    start = next(
        start
        for feature in cf.features()
        for start in feature.starts
        if start.key == "appointment_reminder_minutes"
    )
    assert (95, "1 hour 35 minutes") in cf.options_of(start)


@pytest.mark.parametrize(
    ("minutes", "said"),
    [
        (1, "1 minute"),
        (45, "45 minutes"),
        (60, "1 hour"),
        (90, "1 hour 30 minutes"),
        (1440, "1 day"),
        (2880, "2 days"),
    ],
)
def test_a_length_of_time_reads_as_one(minutes: int, said: str) -> None:
    assert cf.length_words(minutes) == said


async def _used(monkeypatch: pytest.MonkeyPatch, *tenants: UUID) -> dict[str, int]:
    async def only() -> list[UUID]:
        return list(tenants)

    monkeypatch.setattr(cf, "live_tenants", only)
    counts = await cf.used_by(datetime.now(UTC))
    assert counts is not None
    return {feature: count for feature, count in counts.items() if count}


async def test_a_client_is_counted_where_a_feature_did_something_for_it(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    quiet, _, _ = await clinic(booked_message_on=True, reminder_on=True)
    busy, _, _ = await clinic(booked_message_on=True)
    assert await _used(monkeypatch, quiet, busy) == {}, "switched on is not used"

    await _agrees(busy)
    row = await book(busy, soon())
    await book(busy, soon(3))
    await book(quiet, soon(), phone="+919876543288")
    assert set(await _sends(busy)) == {"sent"}
    assert (await _sends(quiet)) != ["sent"], "nobody there has agreed to a WhatsApp"
    assert await _used(monkeypatch, quiet, busy) == {"bookings": 2, "booking-message": 1}

    async with tenant_session(busy) as session:
        await service.note(session, row.id, "reminder_missed", service.SYSTEM, tenant_id=busy)
    assert (await _used(monkeypatch, quiet, busy))["booking-reminder"] == 1

    # Longer ago than the page looks back.
    async with tenant_session(quiet) as session:
        await session.execute(
            text("UPDATE appointments SET created_at = now() - make_interval(days => :d)"),
            {"d": cf.USED_WITHIN_DAYS + 1},
        )
    assert (await _used(monkeypatch, quiet, busy))["bookings"] == 1


async def test_a_count_that_could_not_be_read_is_none(monkeypatch: pytest.MonkeyPatch) -> None:
    async def fails() -> list[UUID]:
        raise RuntimeError("no database")

    monkeypatch.setattr(cf, "live_tenants", fails)
    assert await cf.used_by(datetime.now(UTC)) is None


# --- its routes ------------------------------------------------------------------------------


@pytest.fixture
async def no_rows() -> AsyncIterator[None]:
    yield
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM platform_settings WHERE key = 'client_bookings_on'")
        )
    from apps.api.core import platform_config as pc

    await pc.refresh(force=True)


async def test_the_page_is_an_operators_and_a_switch_is_an_ordinary_setting(
    monkeypatch: pytest.MonkeyPatch, no_rows: None
) -> None:
    from apps.api.ops.config_routes import config_confirmation
    from tests.admin_security_test import _make_admin
    from tests.platform_config_routes_test import _auth

    async def nobody() -> list[UUID]:
        return []

    monkeypatch.setattr(cf, "live_tenants", nobody)
    url = "/v1/ops/client-features"
    token = await _make_admin()
    kept = await _keeps()
    async with _client() as http:
        assert (await http.get(url)).status_code == 401
        assert (await http.get(url, headers=kept.headers)).status_code in (401, 403)
        refused = await http.get(url, headers=_auth(await _make_admin("operator")))
        assert refused.status_code == 403, refused.text
        page = await http.get(url, headers=_auth(token))
        assert page.status_code == 200, page.text
        rows = {row["id"]: row for group in page.json()["groups"] for row in group["features"]}
        assert [group["label"] for group in page.json()["groups"]] == [
            "Bookings",
            "Calls",
            "Campaigns",
            "WhatsApp",
        ]
        assert rows["bookings"]["used_by"] == 0
        assert rows["web-facts"]["waits_for"], "what is missing is said before it is pressed"

        config = (await http.get("/v1/ops/config", headers=_auth(token))).json()["fields"]
        by_key = {field["key"]: field for field in config}
        for row in rows.values():
            assert row["master"] in by_key
            for start in row["starting"]:
                assert by_key[start["key"]]["feature"] == row["id"]
                assert by_key[start["key"]]["value"] in [one["value"] for one in start["options"]]
        assert by_key["appointment_calendar_days"]["feature"] is None

        off = await http.put(
            "/v1/ops/config/client_bookings_on",
            json={"value": False, "reason": "Stopped for everyone"},
            headers=_auth(token, config_confirmation("client_bookings_on")),
        )
        assert off.status_code == 200, off.text
    assert own.offered_now().page is False
    assert not (await _resolved(kept.tenant_id)).shown
