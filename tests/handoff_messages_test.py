"""A business's own people are told about a caller put through to them (D-1380).

Who is told, once each; what a message says; when it is no longer true and is dropped; and that an
urgent caller nobody answered reaches the owners whatever WhatsApp does.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import handoff_messages
from apps.api.compliance.audit import write_audit
from apps.api.compliance.caller_ref import active_caller_ref
from apps.api.compliance.hand_over_optin import AGREED_ACTION, NOTICE_VERSION
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers import handoff_messages as worker
from apps.workers import whatsapp
from apps.workers.team_alerts import HIDDEN_CALLER_PHONE
from apps.workers.whatsapp import SendResult, SendStatus
from arq import Retry
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist

CALLER = "+919000005555"
PEOPLE = {"Ravi": "+919000000771", "Meena": "+919000000772", "Arjun": "+919000000773"}
REASON = "Water is coming in through the roof"


class Line:
    """One account, its people, one call and one hand-over."""

    def __init__(self, tenant_id: UUID, attempt_id: UUID, call_id: UUID, people: dict[str, UUID]):
        self.tenant_id = tenant_id
        self.attempt_id = attempt_id
        self.call_id = call_id
        self.people = people

    async def run(self, statement: str, **values: Any) -> Any:
        async with tenant_session(self.tenant_id) as session:
            result: Any = await session.execute(text(statement), values)
            return result.all() if result.returns_rows else None

    async def tell(self, kind: str) -> None:
        async with tenant_session(self.tenant_id) as session:
            await getattr(handoff_messages, f"tell_{kind}")(session, attempt_id=self.attempt_id)

    async def queued(self, job: str) -> list[dict[str, Any]]:
        rows = await self.run(
            "SELECT payload FROM outbox_messages WHERE job = :job "
            "AND payload ->> 'attempt_id' = :aid ORDER BY created_at, id",
            job=job,
            aid=str(self.attempt_id),
        )
        return [row[0] for row in rows]

    async def taken_by(self, who: str) -> None:
        await self.run(
            "UPDATE handoff_attempts SET member_id = :m WHERE id = :id",
            m=self.people[who],
            id=self.attempt_id,
        )


async def _agreed(line: Line, *names: str) -> None:
    """The business said, on the save of its list, that these people agreed."""
    async with tenant_session(line.tenant_id) as session:
        for name in names:
            ref = active_caller_ref(line.tenant_id, PEOPLE[name]).ref
            await write_audit(
                session,
                action=AGREED_ACTION,
                actor_type="system",
                tenant_id=line.tenant_id,
                object_id=f"{NOTICE_VERSION}:{ref}",
            )


async def _line(
    *,
    urgent: bool = True,
    rang: tuple[str, ...] = tuple(PEOPLE),
    agreed: tuple[str, ...] = tuple(PEOPLE),
) -> Line:
    created = await create_org_with_receptionist(
        name="Hand over told",
        slug=f"hand-told-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id, agent_id = UUID(str(created["id"])), UUID(str(created["agent_id"]))
    line = Line(tenant_id, uuid7(), uuid7(), {name: uuid7() for name in PEOPLE})
    handle = f"exec-{uuid.uuid4().hex[:10]}"
    for position, (name, phone) in enumerate(PEOPLE.items()):
        contact = uuid7()
        await line.run(
            "INSERT INTO business_contacts (id, tenant_id, position, label, phone_e164) "
            "VALUES (:c, :t, :pos, :name, :phone)",
            c=contact,
            t=tenant_id,
            pos=position,
            name=name,
            phone=phone,
        )
        await line.run(
            "INSERT INTO agent_handoff_members (id, tenant_id, agent_id, contact_id, position, "
            "label, phone_e164, active, takes_urgent) VALUES (:id, :t, :a, :c, :pos, :name, "
            ":phone, true, true)",
            id=line.people[name],
            t=tenant_id,
            a=agent_id,
            c=contact,
            pos=position,
            name=name,
            phone=phone,
        )
    await line.run(
        "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, from_e164, "
        "to_e164, started_at) VALUES (:id, :t, :a, :h, 'inbound', 'in_progress', :caller, "
        "'+911160000001', '2026-12-30T10:35:00+00:00')",
        id=line.call_id,
        t=tenant_id,
        a=agent_id,
        h=handle,
        caller=CALLER,
    )
    await line.run(
        "INSERT INTO handoff_attempts (id, tenant_id, agent_id, source_execution_id, "
        "source_call_id, destination_e164, started_at, urgent, rang_member_ids, reason) VALUES "
        "(:id, :t, :a, :h, :c, :to, now(), :urgent, :rang, :reason)",
        id=line.attempt_id,
        t=tenant_id,
        a=agent_id,
        h=handle,
        c=line.call_id,
        to=PEOPLE["Ravi"],
        urgent=urgent,
        rang=[line.people[name] for name in rang],
        reason=REASON,
    )
    await _agreed(line, *agreed)
    return line


class Meta:
    """WhatsApp's answers, and what it was asked to send."""

    name = "fake"

    def __init__(self) -> None:
        self.sent: list[whatsapp.WhatsAppMessage] = []
        self.answers: list[SendResult] = []

    async def send(self, message: whatsapp.WhatsAppMessage) -> SendResult:
        self.sent.append(message)
        return self.answers.pop(0) if self.answers else SendResult(SendStatus.DELIVERED)


@pytest.fixture
def meta(monkeypatch: pytest.MonkeyPatch) -> Meta:
    settings = get_settings()
    monkeypatch.setattr(settings, "whatsapp_enabled", True)
    for name in ("urgent_ringing", "caller_ringing", "urgent_taken", "urgent_missed"):
        monkeypatch.setattr(settings, f"whatsapp_template_{name}", f"{name}_v1")
    fake = Meta()
    monkeypatch.setattr(worker, "get_whatsapp_transport", lambda: fake)
    return fake


@pytest.fixture
def mail(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, str]]:
    sent: list[dict[str, str]] = []

    class _Mail:
        def send(self, **message: str) -> bool:
            sent.append(message)
            return True

    monkeypatch.setattr(worker, "get_transport", lambda _purpose: _Mail())
    return sent


async def _owner(line: Line, address: str) -> UUID:
    user_id = uuid7()
    await line.run(
        "INSERT INTO users (id, email, phone) VALUES (:id, :email, :phone)",
        id=user_id,
        email=address,
        phone=PEOPLE["Ravi"],
    )
    await line.run(
        "INSERT INTO memberships (id, tenant_id, user_id, role) VALUES (:id, :t, :u, 'owner')",
        id=uuid7(),
        t=line.tenant_id,
        u=user_id,
    )
    return user_id


async def test_everybody_rung_is_told_who_is_calling_once(meta: Meta) -> None:
    line = await _line(rang=("Ravi", "Meena"))
    await line.tell("ringing")
    await line.tell("ringing")
    jobs = await line.queued(handoff_messages.WHATSAPP_JOB)
    assert [j["member_id"] for j in jobs] == [str(line.people[n]) for n in ("Ravi", "Meena")]
    assert CALLER not in str(jobs) and REASON not in str(jobs)
    assert await worker.send_hand_over_whatsapp({}, jobs[0]) == "sent"
    message = meta.sent[0]
    assert (message.to_e164, message.template) == (PEOPLE["Ravi"], "urgent_ringing_v1")
    assert message.variables == ("Hand over told", "not known", "+91 90000 05555", REASON)
    audited = await line.run(
        "SELECT 1 FROM audit_log WHERE action = 'hand_over.told' AND object_id = :c",
        c=str(line.call_id),
    )
    assert len(audited) == 1


async def test_an_ordinary_caller_has_its_own_words_and_the_next_person_is_told_too(
    meta: Meta,
) -> None:
    line = await _line(urgent=False, rang=("Ravi",))
    await line.tell("ringing")
    await line.run(
        "UPDATE handoff_attempts SET rang_member_ids = :r WHERE id = :id",
        r=[line.people["Ravi"], line.people["Meena"]],
        id=line.attempt_id,
    )
    await line.tell("ringing")
    jobs = await line.queued(handoff_messages.WHATSAPP_JOB)
    assert len(jobs) == 2
    await worker.send_hand_over_whatsapp({}, jobs[1])
    assert (meta.sent[0].to_e164, meta.sent[0].template) == (PEOPLE["Meena"], "caller_ringing_v1")
    # Told of while the phone rings, and not after.
    await line.taken_by("Ravi")
    await line.tell("taken")
    await line.tell("missed")
    assert len(await line.queued(handoff_messages.WHATSAPP_JOB)) == 2
    assert await line.queued(handoff_messages.MISSED_JOB) == []


async def test_the_others_are_told_who_has_the_caller(meta: Meta) -> None:
    line = await _line()
    await line.taken_by("Ravi")
    await line.tell("taken")
    jobs = await line.queued(handoff_messages.WHATSAPP_JOB)
    assert {j["member_id"] for j in jobs} == {str(line.people[n]) for n in ("Meena", "Arjun")}
    await worker.send_hand_over_whatsapp({}, jobs[0])
    assert meta.sent[0].variables == ("Ravi", "a caller")


@pytest.mark.parametrize(
    ("change", "outcome"),
    [("late", "too_late"), ("taken by another", "over"), ("taken by them", "sent")],
)
async def test_a_ringing_message_goes_only_while_it_is_true(
    meta: Meta, change: str, outcome: str
) -> None:
    line = await _line()
    await line.tell("ringing")
    ravi = (await line.queued(handoff_messages.WHATSAPP_JOB))[0]
    if change == "late":
        late = get_settings().hand_over_message_late_seconds + 1
        ravi["at"] = (datetime.now(UTC) - timedelta(seconds=late)).isoformat()
    else:
        await line.taken_by("Meena" if change == "taken by another" else "Ravi")
    assert await worker.send_hand_over_whatsapp({}, ravi) == outcome
    assert len(meta.sent) == (outcome == "sent")


async def test_nobody_answered(meta: Meta) -> None:
    line = await _line()
    await line.tell("missed")
    jobs = await line.queued(handoff_messages.WHATSAPP_JOB)
    assert len(jobs) == 3
    await worker.send_hand_over_whatsapp({}, jobs[0])
    assert meta.sent[0].variables == (
        "A caller",
        "Hand over told",
        "4:05 pm",
        "+91 90000 05555",
        REASON,
    )
    await line.taken_by("Meena")
    assert await worker.send_hand_over_whatsapp({}, jobs[1]) == "taken_since"


async def test_a_talk_too_short_to_be_a_person_is_told_as_missed(meta: Meta) -> None:
    """The one who picked up is on the row already, which is not somebody taking them since."""
    line = await _line()
    await line.taken_by("Ravi")
    await line.tell("missed")
    jobs = await line.queued(handoff_messages.WHATSAPP_JOB)
    assert await worker.send_hand_over_whatsapp({}, jobs[0]) == "sent"


async def test_with_no_phone_to_ring_everybody_who_takes_urgent_calls_is_told(meta: Meta) -> None:
    line = await _line(rang=())
    await line.tell("missed")
    assert len(await line.queued(handoff_messages.WHATSAPP_JOB)) == 3


async def test_a_missed_message_is_tried_again_and_a_ringing_one_at_once(meta: Meta) -> None:
    line = await _line()
    away = SendResult(SendStatus.TRANSPORT_FAILED, reason="cloud_api_unavailable")
    await line.tell("ringing")
    await line.tell("missed")
    ringing, *_, missed = await line.queued(handoff_messages.WHATSAPP_JOB)
    waits = []
    for job in (ringing, missed):
        meta.answers = [away]
        with pytest.raises(Retry) as again:
            await worker.send_hand_over_whatsapp({"job_try": 1}, job)
        waits.append(again.value.defer_score)
    assert waits[0] == worker.RINGING_RETRY_S * 1000
    assert waits[1] is not None and waits[1] > waits[0]
    meta.answers = [away]
    assert await worker.send_hand_over_whatsapp({"job_try": 3}, missed) == (
        "unsent cloud_api_unavailable"
    )


async def test_without_an_approved_template_or_with_the_switch_off_nothing_goes(
    meta: Meta, monkeypatch: pytest.MonkeyPatch
) -> None:
    line = await _line()
    await line.tell("ringing")
    job = (await line.queued(handoff_messages.WHATSAPP_JOB))[0]
    monkeypatch.setattr(get_settings(), "whatsapp_template_urgent_ringing", None)
    assert await worker.send_hand_over_whatsapp({}, job) == "off"
    monkeypatch.setattr(get_settings(), "whatsapp_template_urgent_missed", "")
    await line.tell("missed")
    assert {j["kind"] for j in await line.queued(handoff_messages.WHATSAPP_JOB)} == {"ringing"}
    assert len(await line.queued(handoff_messages.MISSED_JOB)) == 1
    monkeypatch.setattr(get_settings(), "whatsapp_template_urgent_ringing", "approved_v1")
    await line.run("UPDATE agents SET handoff_whatsapp = false")
    assert await worker.send_hand_over_whatsapp({}, job) == "not_needed"
    assert meta.sent == []


async def test_a_person_who_stopped_our_whatsapp_is_not_messaged(meta: Meta) -> None:
    line = await _line()
    user_id = await _owner(line, f"o-{uuid.uuid4().hex[:8]}@example.com")
    await line.run(
        "INSERT INTO whatsapp_alert_optin_ledger (id, tenant_id, user_id, phone_e164, status, "
        "channel, captured_at, recorded_by_user_id, created_at) VALUES (:id, :t, :u, :p, "
        "'withdrawn', 'self_serve_console', now(), :u, now())",
        id=uuid7(),
        t=line.tenant_id,
        u=user_id,
        p=PEOPLE["Ravi"],
    )
    await line.tell("ringing")
    job = (await line.queued(handoff_messages.WHATSAPP_JOB))[0]
    assert await worker.send_hand_over_whatsapp({}, job) == "not_agreed"
    assert meta.sent == []


async def test_a_person_nobody_said_agreed_has_no_whatsapp_and_the_miss_is_still_told(
    meta: Meta, mail: list[dict[str, str]]
) -> None:
    line = await _line(rang=("Ravi", "Meena"), agreed=("Meena",))
    await _owner(line, f"owner-{uuid.uuid4().hex[:8]}@example.com")
    await line.tell("missed")
    ravi, meena = await line.queued(handoff_messages.WHATSAPP_JOB)
    assert await worker.send_hand_over_whatsapp({}, ravi) == "not_agreed"
    assert await worker.send_hand_over_whatsapp({}, meena) == "sent"
    assert [m.to_e164 for m in meta.sent] == [PEOPLE["Meena"]]
    [job] = await line.queued(handoff_messages.MISSED_JOB)
    assert await worker.tell_urgent_missed({}, job) == "sent" and len(mail) == 1


async def test_a_caller_who_showed_the_business_its_own_number_has_none_to_ring(
    meta: Meta,
) -> None:
    line = await _line()
    await line.run("UPDATE calls SET caller_id_hidden = true WHERE id = :id", id=line.call_id)
    await line.tell("ringing")
    await worker.send_hand_over_whatsapp({}, (await line.queued(handoff_messages.WHATSAPP_JOB))[0])
    assert meta.sent[0].variables[2] == HIDDEN_CALLER_PHONE


async def test_an_urgent_miss_reaches_the_owner_with_whatsapp_off(
    mail: list[dict[str, str]], caplog: pytest.LogCaptureFixture
) -> None:
    line = await _line()
    address = f"owner-{uuid.uuid4().hex[:8]}@example.com"
    await _owner(line, address)
    await line.tell("missed")
    job = (await line.queued(handoff_messages.MISSED_JOB))[0]
    with caplog.at_level(logging.DEBUG):
        assert await worker.tell_urgent_missed({}, job) == "sent"
    assert [m["to"] for m in mail] == [address]
    assert "+91 90000 05555" in mail[0]["body"] and REASON in mail[0]["body"]
    kept = await line.run(
        "SELECT channel, title, detail FROM notification_deliveries ORDER BY channel"
    )
    assert [row[0] for row in kept] == ["bell", "phone"]
    assert "05555" not in str(kept) and REASON not in str(kept)
    assert "05555" not in caplog.text and REASON not in caplog.text


async def test_an_urgent_miss_is_told_to_the_team_list_and_the_mail_is_retried(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    line = await _line()
    await _owner(line, f"owner-{uuid.uuid4().hex[:8]}@example.com")
    await line.run(
        "INSERT INTO team_alert_contacts (id, tenant_id, channel, address, verified_at) "
        "VALUES (:id, :t, 'email', :a, now())",
        id=uuid7(),
        t=line.tenant_id,
        a=f"desk-{uuid.uuid4().hex[:8]}@example.com",
    )

    class _Away:
        def send(self, **_: str) -> bool:
            return False

    monkeypatch.setattr(worker, "get_transport", lambda _purpose: _Away())
    await line.tell("missed")
    job = (await line.queued(handoff_messages.MISSED_JOB))[0]
    for attempt in (1, 2):
        with pytest.raises(Retry):
            await worker.tell_urgent_missed({"job_try": attempt}, job)
    assert await worker.tell_urgent_missed({"job_try": 3}, job) == "exhausted after 3"
    alerts = await line.run("SELECT reasons FROM team_alerts WHERE call_id = :c", c=line.call_id)
    assert [row[0] for row in alerts] == [[{"kind": "urgent_missed"}]]
    bells = await line.run("SELECT 1 FROM notification_deliveries WHERE channel = 'bell'")
    assert len(bells) == 1


async def test_the_app_tells_the_person_whose_phone_rings_and_no_other(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    line = await _line()
    user_id = await _owner(line, f"owner-{uuid.uuid4().hex[:8]}@example.com")
    await line.run(
        "INSERT INTO push_subscriptions (id, tenant_id, user_id, endpoint, p256dh, auth) VALUES "
        "(:id, :t, :u, 'https://fcm.googleapis.com/fcm/send/x', 'p', 'a')",
        id=uuid7(),
        t=line.tenant_id,
        u=user_id,
    )
    asked: list[dict[str, Any]] = []

    async def _push(_ctx: dict[str, Any], payload: dict[str, Any]) -> str:
        asked.append(payload)
        return "sent=1"

    monkeypatch.setattr(worker, "send_push", _push)
    await line.tell("ringing")
    results = [
        await worker.push_hand_over({}, job)
        for job in await line.queued(handoff_messages.PHONE_JOB)
    ]
    assert results == ["sent=1", "no_device", "no_device"]
    assert asked[0]["user_ids"] == [str(user_id)]
    assert asked[0]["ttl_s"] == get_settings().hand_over_message_late_seconds
