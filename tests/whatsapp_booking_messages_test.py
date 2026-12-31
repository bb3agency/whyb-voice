"""The WhatsApps a booking sends (`whatsapp/booking_messages`, D-1400): their templates at Meta,
the request that sends one, the owner's edits, and a tap coming back. Meta is stood in for."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import messages as booking
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.follow_ups import starters
from apps.api.whatsapp import booking_messages as bm
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp import graph, template_edit, template_return, templates
from apps.api.whatsapp.webhooks import extract_events, message_ref
from apps.workers import whatsapp_meta, whatsapp_wording
from arq import Retry
from sqlalchemy import text
from tests.appointments_support import RAVI, book, clinic, held, soon
from tests.caller_message_support import connect_whatsapp, number_id
from tests.whatsapp_message_editor_test import DETAILS as OWNER_DETAILS
from tests.whatsapp_message_editor_test import (
    _change,
    _edit,
    _message,
    _row,
)
from tests.whatsapp_message_editor_test import connectable as connectable
from tests.whatsapp_message_editor_test import meta as meta
from tests.whatsapp_meta_health_test import _entry
from tests.whatsapp_meta_health_test import fake_graph as fake_graph
from tests.whatsapp_meta_health_test import meta_app as meta_app

SAID = bm.Details(
    business="Sunrise Dental",
    when="Saturday 2 January, 4:30 pm",
    phone="+91 98480 12345",
    address="12 Main Road,\nVijayawada",
)
ANSWERS = graph.reply_buttons(["I'm coming", "Another time", "Cancel it"])


async def _approve(tenant_id: UUID, account_id: UUID, **states: str) -> None:
    """The booking templates of a connected account, each language approved unless `states` says
    otherwise for its purpose."""
    async with tenant_session(tenant_id) as session:
        for standard in templates.BOOKING:
            for language in standard.bodies:
                made = await templates.insert_template(
                    session,
                    tenant_id=tenant_id,
                    account_id=account_id,
                    name=standard.name,
                    language=language,
                    category="UTILITY",
                    body=standard.bodies[language],
                    header=standard.titles[language],
                    button=standard.button(language),
                    variables=templates._variables(standard, standard.examples),
                    origin="whyb",
                    purpose=standard.purpose,
                )
                await session.execute(
                    text("UPDATE whatsapp_templates SET status = :s WHERE id = :id"),
                    {"s": states.get(standard.purpose, "approved"), "id": made},
                )


# --- the templates -------------------------------------------------------------------------------


@pytest.mark.parametrize("message", list(bm.BUTTONS))
def test_each_message_has_a_title_and_a_button_for_every_answer(message: bm.BookingMessage) -> None:
    standard = bm._standard(bm.PURPOSES[message])
    assert (
        set(standard.titles)
        == set(standard.replies)
        == set(standard.bodies)
        == {
            "en",
            "hi",
            "te",
        }
    )
    for language in standard.bodies:
        words = standard.replies[language]
        assert len(words) == len(bm.BUTTONS[message])
        # What the owner's own edit is held to.
        template_edit.MessageExtras.model_validate(
            {"header": standard.titles[language], "button": standard.button(language)}
        )
        template_edit.check_extras(
            template_edit.MessageExtras.model_validate(
                {"header": standard.titles[language], "button": standard.button(language)}
            ),
            held=standard.button(language),
        )


async def test_a_new_account_submits_them_whole(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _agent, _ = await clinic()
    account_id = await connect_whatsapp(tenant_id)
    asked: dict[tuple[str, str], list[dict[str, Any]]] = {}

    async def create(**kw: Any) -> tuple[str, str]:
        asked[(kw["name"], kw["language"])] = graph.components(kw["parts"])
        return str(9000 + len(asked)), "PENDING"

    monkeypatch.setattr(graph, "create_template", create)
    async with tenant_session(tenant_id) as session:
        await templates.seed_standard(
            session, tenant_id=tenant_id, account_id=account_id, waba_id="1", token="t"
        )
    header, body, buttons = asked[("whyb_booking_reminder_v1", "en")]
    assert header == {"type": "HEADER", "format": "TEXT", "text": "Booking reminder"}
    assert body["text"].startswith("You have a booking with *{{1}}*.\n\n*When*\n{{2}}\n\n")
    assert buttons == {
        "type": "BUTTONS",
        "buttons": [
            {"type": "QUICK_REPLY", "text": "I'm coming"},
            {"type": "QUICK_REPLY", "text": "Another time"},
            {"type": "QUICK_REPLY", "text": "Cancel it"},
        ],
    }
    assert [p["type"] for p in asked[("whyb_booking_place_v1", "te")]] == ["HEADER", "BODY"]


async def test_their_words_are_not_rewritten_for_a_business(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[str] = []

    async def write(_tenant: UUID, owed: whatsapp_wording.Owed) -> dict[Any, Any]:
        asked.extend(template.purpose for template, _ in owed)
        return {}

    monkeypatch.setattr(whatsapp_wording, "_tailor", write)
    await whatsapp_wording.tailor(uuid.uuid4(), [(t, "en") for t in templates.STANDARD])
    assert "callback_time" in asked
    assert not {t.purpose for t in templates.BOOKING} & set(asked)


@pytest.mark.parametrize(("judged", "shown", "sent"), [(False, True, True), (False, None, False)])
async def test_an_owner_who_keeps_bookings_gets_them_whatever_we_judged(
    monkeypatch: pytest.MonkeyPatch, judged: bool, shown: bool | None, sent: bool
) -> None:
    """FAILS IF: an owner switches the page and a message on, and Meta is never asked for it."""
    tenant_id, _agent, _ = await clinic(**({"shown": shown}))
    account_id = await connect_whatsapp(tenant_id)
    everything = templates.standard_for

    def not_a_booker(caps: Any) -> tuple[templates.StandardTemplate, ...]:
        return tuple(t for t in everything(caps) if "takes_bookings" not in t.needs or judged)

    monkeypatch.setattr(templates, "standard_for", not_a_booker)
    async with tenant_session(tenant_id) as session:
        owed = await templates.standard_owed(session, tenant_id=tenant_id, account_id=account_id)
    assert ("booking_reminder" in {t.purpose for t, _ in owed}) is sent


async def test_turning_a_message_on_sends_meta_what_the_account_lacks() -> None:
    tenant_id, _agent, _ = await clinic()

    async def ask() -> tuple[bool, int]:
        async with tenant_session(tenant_id) as session:
            queued = await bm.ensure_submitted(session, tenant_id=tenant_id)
            jobs = await session.scalar(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = 'seed_whatsapp_templates' "
                    "AND payload->>'tenant_id' = :t"
                ),
                {"t": str(tenant_id)},
            )
        return queued, int(jobs or 0)

    assert await ask() == (False, 0), "nothing is connected"
    account_id = await connect_whatsapp(tenant_id)
    assert await ask() == (True, 1)
    async with tenant_session(tenant_id) as session:
        for standard, language in await templates.standard_owed(
            session, tenant_id=tenant_id, account_id=account_id
        ):
            await templates.insert_template(
                session,
                tenant_id=tenant_id,
                account_id=account_id,
                name=standard.name,
                language=language,
                category="UTILITY",
                body=standard.bodies[language],
                variables=[],
                origin="whyb",
                purpose=standard.purpose,
            )
    assert await ask() == (False, 1)


async def test_no_follow_up_is_started_with_one_of_them() -> None:
    tenant_id, _agent, _ = await clinic()
    account_id = await connect_whatsapp(tenant_id, messages=())
    await _approve(tenant_id, account_id)
    async with tenant_session(tenant_id) as session:
        assert (await starters._account(session)).template is None


# --- what it says, and the request ---------------------------------------------------------------


def test_the_preview_reads_as_the_message_will() -> None:
    assert bm.language_for("reminder", agent_language="te-IN") == "te"
    assert bm.language_for("reminder", agent_language="ta-IN") == "en"
    seen = bm.preview("booked_at", language="en", details=SAID)
    assert seen == bm.Preview(
        title="Booking confirmed",
        body="Your booking with *Sunrise Dental* is confirmed.\n\n*When*\nSaturday 2 January, "
        "4:30 pm\n\n*Where*\n12 Main Road, Vijayawada\n\nCall +91 98480 12345 if you need to "
        "change it.",
        buttons=(),
    )
    assert bm.preview("late", language="te", details=SAID).buttons == (
        "అవును, పెట్టండి",
        "వద్దు, thank you",
    )
    nameless = bm.preview("booked", language="en", details=bm.Details("A", "B", ""))
    assert "Call [Your phone number] if" in nameless.body


async def _prepared(
    tenant_id: UUID, message: bm.BookingMessage, details: bm.Details = SAID
) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        ready = await bm.readiness(session, message)
        route = cm.choose(ready, call_language=None, agent_language="te-IN")
        assert route is not None
        request = await bm.prepare(
            session, message, tenant_id=tenant_id, route=route, to_e164=RAVI, details=details
        )
    body: Any = request.json_body
    assert number_id(tenant_id) in request.url and body["to"] == RAVI[1:]
    template: dict[str, Any] = body["template"]
    return template


def _texts(component: dict[str, Any]) -> list[str]:
    return [p["text"] for p in component["parameters"]]


async def test_the_request_carries_what_each_button_stands_for() -> None:
    tenant_id, _agent, _ = await clinic()
    await _approve(tenant_id, await connect_whatsapp(tenant_id))
    sent = await _prepared(tenant_id, "reminder")
    assert (sent["name"], sent["language"]) == ("whyb_booking_reminder_v1", {"code": "te"})
    body, *buttons = sent["components"]
    assert _texts(body) == ["Sunrise Dental", "Saturday 2 January, 4:30 pm"]
    assert buttons == [
        {
            "type": "button",
            "sub_type": "quick_reply",
            "index": str(place),
            "parameters": [{"type": "payload", "payload": tap}],
        }
        for place, tap in enumerate(("coming", "new_time", "cancel"))
    ]
    [body] = (await _prepared(tenant_id, "booked_at"))["components"]
    assert _texts(body) == [
        "Sunrise Dental",
        "Saturday 2 January, 4:30 pm",
        "12 Main Road, Vijayawada",
        "+91 98480 12345",
    ]


async def test_without_the_address_message_the_plain_one_goes() -> None:
    tenant_id, _agent, _ = await clinic()
    await _approve(tenant_id, await connect_whatsapp(tenant_id), booking_place="pending")
    sent = await _prepared(tenant_id, "booked_at")
    assert sent["name"] == "whyb_booking_note_v1"
    assert _texts(sent["components"][0])[-1] == "+91 98480 12345"


async def test_a_message_with_a_hole_in_it_is_not_sent() -> None:
    tenant_id, _agent, _ = await clinic()
    await _approve(tenant_id, await connect_whatsapp(tenant_id))
    with pytest.raises(cm.CannotSendError) as refused:
        await _prepared(tenant_id, "booked", bm.Details("Sunrise Dental", "Today", phone=""))
    assert refused.value.reason == cm.DETAIL_MISSING


async def test_only_a_whatsapp_connected_through_meta_carries_them(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent, _ = await clinic()

    async def state() -> tuple[str, int]:
        async with tenant_session(tenant_id) as session:
            ready = await bm.readiness(session, "reminder")
        return ready.state, len(ready.routes)

    assert await state() == ("not_connected", 0)

    async def pasted(_session: Any) -> list[cm.Key]:
        return [cm.Key(uuid.uuid4(), "aisensy", "AiSensy")]

    with monkeypatch.context() as key:
        key.setattr(cm, "keys", pasted)
        assert await state() == ("provider_setup", 0)
    account_id = await connect_whatsapp(tenant_id)
    assert await state() == ("waiting", 0)
    await _approve(tenant_id, account_id)
    assert await state() == ("ready", 3)


# --- the owner's own words -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("button", "code"),
    [
        (None, "whatsapp_template_replies_kept"),
        ({"kind": "call", "text": "Call us", "value": "+919876543210"}, "_replies_kept"),
        (graph.reply_buttons(["I'm coming", "Cancel it"]), "_replies_kept"),
        (graph.reply_buttons([*ANSWERS["texts"], "Maybe"]), "_replies_kept"),
        (graph.reply_buttons(["Cancel it", "Another time", "I'm coming"]), "_replies_order"),
        (graph.reply_buttons(["Cancel it", "New time", "Not coming"]), "_replies_order"),
        (graph.reply_buttons(["Yes", "yes", "No"]), "_replies_words"),
        (graph.reply_buttons(["Yes", " ", "No"]), "_replies_words"),
        (graph.reply_buttons(["Yes {{1}}", "Later", "No"]), "_replies_words"),
    ],
)
async def test_reply_buttons_keep_their_number_and_order(meta: Any, button: Any, code: str) -> None:
    tenant_id, message = await _message(button=ANSWERS)
    meta.parts = graph.MessageParts(meta.parts.body, button=ANSWERS)
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(button=button))
    assert refused.value.code.endswith(code)
    assert meta.edits == []


async def test_the_words_on_reply_buttons_are_the_owners(meta: Any) -> None:
    tenant_id, message = await _message(button=ANSWERS)
    meta.parts = graph.MessageParts(meta.parts.body, button=ANSWERS)
    own = graph.reply_buttons(["Yes, I'll come", "Another time", "No"])
    assert await _edit(tenant_id, message, _change(button=own)) == "approved"
    assert meta.edits[0].button == own
    row = await _row(tenant_id, message)
    assert (row.button, row.previous["button"]) == (own, ANSWERS)


async def test_reply_buttons_are_not_added_to_another_message(meta: Any) -> None:
    tenant_id, message = await _message()
    with pytest.raises(ProblemError) as refused:
        await _edit(tenant_id, message, _change(button=ANSWERS))
    assert refused.value.code == "whatsapp_template_replies_new"
    # Added in WhatsApp Manager, they would be lost to an edit from here.
    meta.parts = graph.MessageParts(meta.parts.body, button=ANSWERS)
    with pytest.raises(ProblemError) as more:
        await _edit(tenant_id, message, _change())
    assert more.value.code == "whatsapp_template_more_parts"


@pytest.mark.parametrize("kept", [True, False])
async def test_one_that_comes_back_without_its_buttons_is_not_used(meta: Any, kept: bool) -> None:
    """FAILS IF: a message whose buttons were removed in WhatsApp Manager is sent with taps for
    buttons it no longer has, which Meta refuses every time."""
    tenant_id, message = await _message(button=ANSWERS)
    meta.parts = graph.MessageParts(meta.parts.body, button=ANSWERS if kept else None)
    async with tenant_session(tenant_id) as session:
        await template_return._as_meta_has_it(
            session, await _row(tenant_id, message), tenant_id=tenant_id, waba_id="1", token="t"
        )
    row = await _row(tenant_id, message)
    assert row.status == ("approved" if kept else "submit_failed")
    assert [v["label"] for v in row.variables] == [d["label"] for d in OWNER_DETAILS]


# --- a tap ---------------------------------------------------------------------------------------


def _tapped(
    payload: str,
    *,
    ref: str,
    waba: str = "1",
    number: str = "555000111",
    sender: str | None = RAVI,
    at: datetime | None = None,
) -> dict[str, Any]:
    message: dict[str, Any] = {
        "id": f"wamid.{uuid.uuid4()}",
        "timestamp": str(int((at or datetime.now(UTC)).timestamp())),
        "type": "button",
        "button": {"payload": payload, "text": "I'm coming"},
        "context": {"from": "919800000000", "id": ref},
        "from_user_id": "IN.42",
    }
    if sender is not None:
        message["from"] = sender[1:]
    return _entry(
        "messages", {"metadata": {"phone_number_id": number}, "messages": [message]}, waba=waba
    )


def test_a_tap_names_our_button_and_our_message_and_nothing_they_read() -> None:
    [event] = extract_events(_tapped("cancel", ref="wamid.ours"))
    assert (event.detail["tap"], event.detail["about"]) == ("cancel", message_ref("wamid.ours"))
    assert "answers" not in event.detail, "the sender is known"
    assert "coming" not in str(event.payload())
    [other] = extract_events(_tapped("Unsubscribe me", ref="wamid.ours"))
    assert "tap" not in other.detail and "Unsubscribe" not in str(other.payload())


async def _reminded(ref: str) -> tuple[UUID, UUID, str]:
    """A booking whose reminder went out on WhatsApp as `ref`, and its account at Meta."""
    tenant_id, _agent, _ = await clinic()
    account_id = await connect_whatsapp(tenant_id)
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        assert await booking.queue(session, row.id, "reminder", tenant_id=tenant_id)
        message_id = await session.scalar(
            text("SELECT id FROM appointment_messages WHERE appointment_id = :id"), {"id": row.id}
        )
        await booking.write(
            session, message_id, status="sent", account_id=account_id, ref=message_ref(ref)
        )
        waba = await session.scalar(text("SELECT waba_id FROM whatsapp_accounts"))
    return tenant_id, row.id, str(waba)


async def _take(payload: dict[str, Any], *, attempt: int = 1) -> str:
    [event] = extract_events(payload)
    return await whatsapp_meta.ingest_whatsapp_event(
        {"job_try": attempt}, {"event": event.payload()}
    )


async def _message_row(tenant_id: UUID, appointment_id: UUID) -> Any:
    async with tenant_session(tenant_id) as session:
        return (
            await session.execute(
                text("SELECT status, answer FROM appointment_messages WHERE appointment_id = :id"),
                {"id": appointment_id},
            )
        ).one()


@pytest.mark.parametrize("sender", [RAVI, None])
async def test_a_tap_answers_the_booking_with_or_without_a_number(sender: str | None) -> None:
    ref = f"wamid.{uuid.uuid4()}"
    tenant_id, booked, waba = await _reminded(ref)
    # A little ahead: a report from before the account was connected is not this account's.
    at = datetime.now(UTC) + timedelta(seconds=5)
    event = _tapped("cancel", ref=ref, waba=waba, number=number_id(tenant_id), sender=sender, at=at)
    assert (await _take(event)).startswith("reply_stopped_")
    assert (await _message_row(tenant_id, booked)).answer == "cancel"
    assert (await held(tenant_id, booked)).state == "cancelled"


async def test_a_tap_before_our_own_record_of_the_send_is_looked_for_again() -> None:
    tenant_id, booked, waba = await _reminded(f"wamid.{uuid.uuid4()}")
    early = _tapped("coming", ref="wamid.unwritten", waba=waba, number=number_id(tenant_id))
    with pytest.raises(Retry):
        await _take(early)
    assert (await _take(early, attempt=whatsapp_meta.WORKER_MAX_TRIES)).startswith("reply_")
    assert (await _message_row(tenant_id, booked)).answer is None


async def test_one_meta_could_not_deliver_is_marked_on_the_booking(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(whatsapp_meta, "alert", lambda *_a, **_k: None)
    ref = f"wamid.{uuid.uuid4()}"
    tenant_id, booked, waba = await _reminded(ref)
    status = {
        "id": ref,
        "status": "failed",
        "timestamp": str(int(datetime.now(UTC).timestamp())),
        "errors": [{"code": 131026}],
    }
    value = {"metadata": {"phone_number_id": number_id(tenant_id)}, "statuses": [status]}
    assert await _take(_entry("messages", value, waba=waba)) == "send_failure_recorded"
    assert (await _message_row(tenant_id, booked)).status == "not_delivered"


async def test_who_answers_is_found_by_the_booking_message() -> None:
    """A STOP written under a username, on a booking's message, ends the permission."""
    from apps.api.compliance.consent import read_messaging_consent, record_messaging_consent

    ref = f"wamid.{uuid.uuid4()}"
    tenant_id, _booked, waba = await _reminded(ref)
    async with tenant_session(tenant_id) as session:
        await record_messaging_consent(
            session,
            tenant_id=tenant_id,
            raw_phone=RAVI,
            status="granted",
            source="web_form_optin",
            evidence={"form": "enquiry"},
        )
    at = datetime.now(UTC) + timedelta(seconds=5)
    event = _tapped("x", ref=ref, waba=waba, number=number_id(tenant_id), sender=None, at=at)
    message = event["entry"][0]["changes"][0]["value"]["messages"][0]
    message.update({"type": "text", "text": {"body": "STOP"}})
    del message["button"]
    await _take(event)
    async with tenant_session(tenant_id) as session:
        consent = await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=RAVI)
    assert not consent.messageable
