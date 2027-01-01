"""A booking on WhatsApp, from the row that asks for a message to what a tap on it does (D-1400,
docs/APPOINTMENTS.md section 8). Meta is a pretend one: nothing is sent."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.actions import in_call
from apps.api.actions.execution import CallFacts
from apps.api.actions.schema import (
    CALLER_AGREED_ARG,
    CALLER_WORDS_ARG,
    CalendarConfig,
    PreparedRequest,
)
from apps.api.actions.service import LoadedTool
from apps.api.appointments import messages, rules, service
from apps.api.appointments import settings as own
from apps.api.compliance import dnc
from apps.api.compliance.consent import record_messaging_consent
from apps.api.db.session import tenant_session
from apps.api.whatsapp import booking_messages as wa
from apps.api.whatsapp import caller_messages as cm
from apps.workers.appointments import appointment_tick, bookings_catch_up
from apps.workers.booking_messages import send_booking_message
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.appointments_routes_test import BASE, _client, _keeps
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    due_now,
    far_from_midnight,
    google,
    held,
    history,
    soon,
)
from tests.callback_dispatch_test import _daytime
from tests.follow_ups_runs_test import _call
from whyb_shared.calling_window import IST
from whyb_shared.written_days import written_when

__all__ = ["_daytime", "google"]


class Meta:
    """What was asked of WhatsApp, and what it answers."""

    def __init__(self) -> None:
        self.sent: list[tuple[str, str, wa.Details]] = []
        self.answers: list[cm.Answer] = []
        self.connected = True

    async def readiness(self, _session: Any, message: str) -> cm.Readiness:
        if not self.connected:
            return cm.Readiness("not_connected")
        return cm.Readiness("ready", (cm.Route("meta", uuid.uuid4(), message, "en", "1"),))

    async def prepare(self, _session: Any, message: str, **given: Any) -> PreparedRequest:
        self.sent.append((message, given["to_e164"], given["details"]))
        return PreparedRequest(method="POST", url="https://meta.test", headers={}, json_body={})

    async def put(self, _route: Any, _request: Any) -> cm.Answer:
        if self.answers:
            return self.answers.pop(0)
        return cm.Answer("sent", ref=f"ref{len(self.sent)}")


@pytest.fixture
def meta(monkeypatch: pytest.MonkeyPatch) -> Meta:
    pretend = Meta()
    monkeypatch.setattr(wa, "readiness", pretend.readiness)
    monkeypatch.setattr(wa, "prepare", pretend.prepare)
    monkeypatch.setattr(cm, "put", pretend.put)
    monkeypatch.setattr(wa, "language_for", lambda _message, **_: "en")
    monkeypatch.setattr(wa, "preview", lambda _message, **_: wa.Preview("Title", "Words", ()))
    # The waits here are minutes from now, whatever the hour the test runs at.
    monkeypatch.setattr(rules, "within_window", lambda _at: True)
    return pretend


async def _agrees(tenant_id: UUID, phone: str = RAVI) -> None:
    async with tenant_session(tenant_id) as session:
        await record_messaging_consent(
            session,
            tenant_id=tenant_id,
            raw_phone=phone,
            status="granted",
            source="web_form_optin",
            evidence={"form": "test"},
        )


async def _sends(tenant_id: UUID) -> list[str]:
    """Run every job that is asked for, as the outbox would."""
    async with tenant_session(tenant_id) as session:
        waiting = (
            await session.execute(
                text("SELECT id FROM appointment_messages WHERE status = 'queued' ORDER BY id")
            )
        ).scalars()
        ids = [str(one) for one in waiting]
    return [
        await send_booking_message({"job_try": 1}, {"tenant_id": str(tenant_id), "message_id": one})
        for one in ids
    ]


async def _rows(tenant_id: UUID) -> list[tuple[str, str, str | None, str | None]]:
    async with tenant_session(tenant_id) as session:
        found = await session.execute(
            text(
                "SELECT kind, status, refusal_code, answer FROM appointment_messages "
                "ORDER BY created_at, id"
            )
        )
        return [(str(r[0]), str(r[1]), r[2], r[3]) for r in found]


async def _tap(tenant_id: UUID, answer: Any, ref: str, *, at: datetime | None = None) -> bool:
    async with tenant_session(tenant_id) as session:
        return await messages.tapped(
            session, tenant_id=tenant_id, ref=ref, answer=answer, at=at or datetime.now(UTC)
        )


async def _reminded(tenant_id: UUID, row: service.Row) -> service.Row:
    """Its reminder's minute has come."""
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    await _sends(tenant_id)
    return await held(tenant_id, row.id)


async def test_the_time_is_sent_when_they_book_and_again_when_it_moves(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(booked_message_on=True)
    await _agrees(tenant_id)
    row = await book(tenant_id, soon())
    assert await _sends(tenant_id) == ["sent"]
    (template, to, details) = meta.sent[0]
    assert (template, to) == ("booked_at", RAVI)
    assert details.address and details.business == "Dial Estates" and "4:30 pm" in details.when
    async with tenant_session(tenant_id) as session:
        await service.edit(
            session,
            await service.get(session, row.id),
            tenant_id=tenant_id,
            by=service.Actor("person"),
            sets={"name": "Ravi Kumar"},
        )
    assert await _sends(tenant_id) == [], "a changed name is no new time"
    async with tenant_session(tenant_id) as session:
        await service.move(
            session,
            await service.get(session, row.id),
            starts_at=soon(3),
            ends_at=soon(3) + timedelta(minutes=30),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    assert await _sends(tenant_id) == ["sent"]
    assert [kind for kind, *_ in await _rows(tenant_id)] == ["booked", "booked"]


@pytest.mark.parametrize(
    ("language", "days", "says"),
    [
        ("en", 0, "Today, 4:30 pm"),
        ("en", 2, "Saturday 2 January, 4:30 pm"),
        ("te", 0, "ఈ రోజు, 4:30 pm"),
        ("te_IN", 1, "రేపు, 4:30 pm"),
        ("te", 2, "శనివారం 2 January, 4:30 pm"),
        # Hindi's word for tomorrow is also its word for yesterday.
        ("hi", 1, "शुक्रवार 1 January, 4:30 pm"),
        ("ta", 0, "Today, 4:30 pm"),
    ],
)
def test_a_message_writes_its_day_in_its_language(language: str, days: int, says: str) -> None:
    now = datetime(2026, 12, 31, 10, 0, tzinfo=IST)
    at = datetime(2026, 12, 31, 16, 30, tzinfo=IST) + timedelta(days=days)
    assert written_when(at, language, now=now) == says


async def test_nobody_is_messaged_who_has_not_agreed(meta: Meta) -> None:
    """FAILS IF: the desk puts somebody down and they get a WhatsApp nobody asked them about."""
    tenant_id, _, _ = await clinic(booked_message_on=True)
    await book(tenant_id, soon())
    assert await _sends(tenant_id) == ["refused whatsapp_recipient_not_opted_in"]
    assert meta.sent == []


async def test_a_list_sends_nobody_a_message(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(booked_message_on=True)
    async with tenant_session(tenant_id) as session:
        await service.create(
            session,
            service.New(
                name="Asha",
                phone_e164=RAVI,
                starts_at=soon(),
                ends_at=soon() + timedelta(minutes=30),
                source="list",
            ),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    assert await _rows(tenant_id) == []


async def test_both_calls_only_somebody_who_does_not_reply(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="both", reply_wait_minutes=30)
    await _agrees(tenant_id)
    row = await _reminded(tenant_id, await book(tenant_id, soon()))
    assert meta.sent[0][0] == "reminder"
    assert row.call_kind == "reminder" and row.next_call_at is not None
    wait = row.next_call_at - datetime.now(UTC)
    assert timedelta(minutes=28) < wait <= timedelta(minutes=30)

    assert await _tap(tenant_id, "coming", "ref1")
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("coming", None)
    assert "coming" in await history(tenant_id, row.id)

    silent = await _reminded(tenant_id, await book(tenant_id, soon(3), phone="+919876543211"))
    # That person never agreed, so the call goes in the message's place at once.
    assert silent.call_kind == "reminder" and silent.next_call_at is not None
    assert silent.next_call_at <= datetime.now(UTC)
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1


async def test_only_whatsapp_never_calls(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="whatsapp")
    await _agrees(tenant_id)
    row = await _reminded(tenant_id, await book(tenant_id, soon()))
    assert (row.next_call_at, row.no_call_reason) == (None, "answered")
    other = await _reminded(tenant_id, await book(tenant_id, soon(3), phone="+919876543211"))
    assert (other.next_call_at, other.no_call_reason) == (None, "no_whatsapp")
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0


async def test_somebody_who_has_just_booked_gets_no_reminder_of_either_kind(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="both", reminder_minutes=120)
    await _agrees(tenant_id)
    async with tenant_session(tenant_id) as session:
        row, _ = await service.create(
            session,
            service.New(
                name="Ravi",
                phone_e164=RAVI,
                starts_at=datetime.now(UTC) + timedelta(hours=3),
                ends_at=datetime.now(UTC) + timedelta(hours=4),
                source="typed",
                just_booked=True,
            ),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    assert (row.next_call_at, row.no_call_reason) == (None, "just_told")


async def test_another_time_has_the_agent_call_them_to_choose_one(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="whatsapp")
    await _agrees(tenant_id)
    row = await _reminded(tenant_id, await book(tenant_id, soon()))
    assert await _tap(tenant_id, "new_time", "ref1")
    asked = await held(tenant_id, row.id)
    assert (asked.state, asked.call_kind) == ("wants_time", "new_time")
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1
    # What was tapped again, late or twice, changes nothing that came after it.
    assert await _tap(tenant_id, "coming", "ref1", at=datetime.now(UTC) - timedelta(hours=1))
    assert (await held(tenant_id, row.id)).state == "wants_time"


async def test_cancel_frees_the_time(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="both")
    await _agrees(tenant_id)
    row = await _reminded(tenant_id, await book(tenant_id, soon()))
    assert await _tap(tenant_id, "coming", "ref1")
    assert await _tap(tenant_id, "cancel", "ref1")
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("cancelled", None)
    assert not await _tap(tenant_id, "cancel", "somebody elses")


async def test_a_tap_about_a_time_since_moved_changes_nothing(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="whatsapp")
    await _agrees(tenant_id)
    row = await _reminded(tenant_id, await book(tenant_id, soon()))
    async with tenant_session(tenant_id) as session:
        await service.move(
            session,
            await service.get(session, row.id),
            starts_at=soon(4),
            ends_at=soon(4) + timedelta(minutes=30),
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    assert await _tap(tenant_id, "cancel", "ref1")
    assert (await held(tenant_id, row.id)).state == "booked"


async def _has_passed(tenant_id: UUID, appointment_id: UUID, *, minutes: int = 70) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET starts_at = now() - make_interval(mins => :m), "
                "ends_at = now() - make_interval(mins => :m) + interval '30 minutes', "
                "call_kind = 'late' WHERE id = :id"
            ),
            {"id": appointment_id, "m": minutes},
        )


async def _marked(tenant_id: UUID, appointment_id: UUID, *, minutes_ago: int) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET arrived_at = now() - make_interval(mins => :m) "
                "WHERE id = :id"
            ),
            {"id": appointment_id, "m": minutes_ago},
        )


async def test_somebody_who_did_not_come_is_asked_for_another_time(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    far_from_midnight(monkeypatch)
    tenant_id, _, _ = await clinic(late_on=True, late_by="whatsapp", late_minutes=60)
    await _agrees(tenant_id)
    row = await book(tenant_id, soon())
    here = await book(tenant_id, soon(), phone="+919876543211", name="Sita")
    async with tenant_session(tenant_id) as session:
        await service.mark_arrived(
            session,
            await service.get(session, here.id, lock=True),
            arrived=True,
            tenant_id=tenant_id,
            by=service.Actor("person"),
        )
    await _has_passed(tenant_id, row.id)
    await _has_passed(tenant_id, here.id, minutes=130)
    await _marked(tenant_id, here.id, minutes_ago=120)
    waits = await _reminded(tenant_id, row)
    assert meta.sent == [], "the desk marked somebody only before this one's time"
    assert waits.next_call_at is not None and waits.next_call_at > datetime.now(UTC)
    await _marked(tenant_id, here.id, minutes_ago=5)
    await _reminded(tenant_id, row)
    assert [template for template, *_ in meta.sent] == ["late"]
    assert await _tap(tenant_id, "new_time", "ref1")
    assert (await held(tenant_id, row.id)).call_kind == "new_time"


async def test_after_the_visit_goes_the_chosen_day_and_hour(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(after_on=True, after_by="whatsapp", after_days=1)
    await _agrees(tenant_id)
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        came = await service.mark_arrived(
            session, row, arrived=True, tenant_id=tenant_id, by=service.Actor("person")
        )
    assert came.call_kind == "after" and came.next_call_at is not None
    assert came.next_call_at > datetime.now(UTC)
    await _reminded(tenant_id, came)
    assert [template for template, *_ in meta.sent] == ["after"]
    assert (await held(tenant_id, row.id)).next_call_at is None, "once"
    assert await _tap(tenant_id, "call_me", "ref1")
    assert (await held(tenant_id, row.id)).call_kind == "after"
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1


async def test_a_message_that_was_not_delivered_is_followed_by_the_call(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="both", reply_wait_minutes=60)
    await _agrees(tenant_id)
    row = await _reminded(tenant_id, await book(tenant_id, soon()))
    async with tenant_session(tenant_id) as session:
        assert await messages.sent_to(session, ref="ref1") == RAVI
        assert await messages.not_delivered(session, ref="ref1")
    again = await held(tenant_id, row.id)
    assert again.next_call_at is not None and again.next_call_at <= datetime.now(UTC)


async def test_a_worker_that_died_is_never_a_second_message(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="both", reply_wait_minutes=30)
    await _agrees(tenant_id)
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointment_messages SET status = 'sending', "
                "updated_at = now() - interval '1 hour'"
            )
        )
    await bookings_catch_up({})
    assert await _rows(tenant_id) == [("reminder", "failed", messages.UNANSWERED, None)]
    assert meta.sent == []
    assert (await held(tenant_id, row.id)).call_kind == "reminder", "and they are still called"


async def test_do_not_call_stops_the_message_too(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(booked_message_on=True)
    await _agrees(tenant_id)
    await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        await dnc.add_numbers(
            session, tenant_id=tenant_id, raw_numbers=[RAVI], source="customer_request"
        )
    assert await _sends(tenant_id) == ["refused whatsapp_blocked_dnc"]


async def test_another_business_sees_none_of_it(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(booked_message_on=True)
    await book(tenant_id, soon())
    other, _, _ = await clinic()
    assert len(await _rows(tenant_id)) == 1
    assert await _rows(other) == []
    assert not await _tap(other, "cancel", "ref1")


async def test_the_choices_are_the_client_s(meta: Meta) -> None:
    tenant_id, _, _ = await clinic(reminder_by="both", after_on=True, after_days=2)
    async with tenant_session(tenant_id) as session:
        resolved = await own.resolve(session, tenant_id=tenant_id)
        meta.connected = False
        assert await messages.uses_whatsapp(session, resolved) is False, "no Meta account of ours"
    assert (resolved.figures.reminder_by, resolved.figures.after_days) == ("both", 2)
    assert messages.wants_whatsapp(resolved)


# --- the yes on the call, and the settings ---------------------------------------------------


@pytest.mark.parametrize(
    ("agreed", "words", "sent"),
    [
        ("yes", "avunu pampandi", "sent"),
        # A no is kept for this booking, and nothing about it is written to them.
        ("no", "vaddu", None),
        ("yes", "", "refused whatsapp_recipient_not_opted_in"),
    ],
)
async def test_a_yes_on_the_call_they_book_on_lets_the_message_go(
    meta: Meta,
    google: Calendar,
    monkeypatch: pytest.MonkeyPatch,
    agreed: str,
    words: str,
    sent: str | None,
) -> None:
    """FAILS IF: they say yes to a WhatsApp while booking and never get one, or a yes the agent
    cannot quote counts as one."""
    tenant_id, agent_id, account = await clinic(calendar=True, booked_message_on=True)
    tool = LoadedTool(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        agent_id=agent_id,
        kind="calendar",
        provider="google",
        name="book_visit",
        description="Book a visit.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=account,
        config=CalendarConfig(
            operation="book", calendar_id="primary", start_param="start", duration_min=30
        ).model_dump(),
        params=[{"name": "start", "source": "ai", "description": "When"}],
    )

    async def held_by_agent(_session: Any, **_: Any) -> LoadedTool:
        return tool

    monkeypatch.setattr(in_call, "in_call_tool", held_by_agent)
    call_id = await _call(tenant_id, agent_id, lead_id=None, phone=RAVI)
    done = await in_call.run_in_call_action(
        tenant_id=tenant_id,
        agent_id=agent_id,
        name="book_visit",
        args={
            "start": soon().isoformat(),
            CALLER_AGREED_ARG: agreed,
            CALLER_WORDS_ARG: words,
        },
        call=CallFacts(
            call_ref=f"c-{uuid.uuid4()}", caller_e164=RAVI, direction="inbound", call_id=call_id
        ),
        job=None,
    )
    assert done.status == "booked", "booked whatever they answer"
    assert await _sends(tenant_id) == ([sent] if sent else [])


async def test_whatsapp_is_chosen_only_where_one_can_be_sent(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    submitted: list[UUID] = []

    async def ensure(_session: Any, *, tenant_id: UUID) -> None:
        submitted.append(tenant_id)

    monkeypatch.setattr(wa, "ensure_submitted", ensure)
    kept = await _keeps()
    url = f"{BASE}/settings"
    meta.connected = False
    async with _client() as http:
        refused = await http.put(url, json={"reminder_by": "both"}, headers=kept.headers)
        assert refused.status_code == 422, refused.text
        assert refused.json()["type"].endswith("whatsapp_not_connected")
        other = await http.put(url, json={"tries": 2}, headers=kept.headers)
        assert other.status_code == 200, "nothing else waits for WhatsApp"
        assert other.json()["reminder_by"] == "call"
        meta.connected = True
        saved = await http.put(
            url, json={"reminder_by": "both", "reply_wait_minutes": 45}, headers=kept.headers
        )
    assert saved.status_code == 200, saved.text
    now = saved.json()
    assert (now["reminder_by"], now["reply_wait_minutes"]) == ("both", 45)
    assert [one["kind"] for one in now["messages"]] == ["booked", "reminder", "late", "after"]
    assert len(submitted) == 1
