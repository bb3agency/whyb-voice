"""A business, its people and its WhatsApp for the tests of "People first" (D-1418), and a clock
that can be moved: `passes` puts all that has happened further back, which is what waiting does."""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.compliance.consent import record_messaging_consent
from apps.api.crm import swipe
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine import reset_engine_cache
from apps.api.follow_ups import people, runner
from apps.workers import follow_ups as worker
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.caller_message_support import connect_whatsapp

#: Every instant of these tables, for `passes`.
_INSTANTS: dict[str, tuple[str, ...]] = {
    "follow_up_runs": ("created_at", "updated_at", "started_at", "ended_at", "wake_at"),
    "scheduled_callbacks": (
        "created_at",
        "updated_at",
        "requested_at",
        "booked_at",
        "next_attempt_at",
        "grace_from",
        "settled_at",
    ),
    "calls": ("created_at", "updated_at", "started_at", "ended_at"),
    "lead_events": ("created_at",),
    "appointments": (
        "created_at",
        "updated_at",
        "starts_at",
        "ends_at",
        "next_call_at",
        "call_booked_at",
        "arrived_at",
    ),
    "appointment_messages": ("created_at", "updated_at", "sent_at"),
    "leads": ("created_at", "updated_at"),
}


async def passes(tenant_id: UUID, **span: float) -> None:
    back = timedelta(**span)
    async with tenant_session(tenant_id) as session:
        for table, columns in _INSTANTS.items():
            moved = ", ".join(f"{c} = {c} - :back" for c in columns)
            await session.execute(text(f"UPDATE {table} SET {moved}"), {"back": back})


def by_day(monkeypatch: pytest.MonkeyPatch) -> None:
    """Calls and messages may go whatever the hour the tests run at."""
    fixed = datetime(2026, 8, 11, 11, 0, tzinfo=UTC)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: fixed)
    monkeypatch.setattr("apps.api.ingest.lead_policy.is_open", lambda _plan, _at: True)
    for name in ("apps.api.appointments.rules", "apps.api.crm.swipe", "apps.api.follow_ups.plan"):
        monkeypatch.setattr(f"{name}.within_window", lambda _at: True)
    reset_engine_cache()


class Sent:
    """Meta, as `swipe` reaches it: every message it was asked to carry."""

    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []

    async def __call__(self, request: Any) -> Any:
        self.requests.append(request.json_body)
        return swipe._Answer(200, f"wamid.{len(self.requests)}-{uuid.uuid4().hex}")

    @property
    def names(self) -> list[str]:
        return [one["template"]["name"] for one in self.requests]


def sends(monkeypatch: pytest.MonkeyPatch) -> Sent:
    made = Sent()
    monkeypatch.setattr(swipe, "_send", made)
    return made


async def whatsapp(tenant_id: UUID, *names: str, replies: Sequence[str] = ()) -> dict[str, UUID]:
    """The client's connected WhatsApp with these messages of its own, approved."""
    account_id = await connect_whatsapp(tenant_id, messages=())
    made = {}
    async with tenant_session(tenant_id) as session:
        for name in names:
            made[name] = uuid7()
            await session.execute(
                text(
                    "INSERT INTO whatsapp_templates (id, tenant_id, account_id, name, language, "
                    "category, body, variables, button, origin, status) VALUES (:i, :t, :a, :n, "
                    "'en', 'UTILITY', :b, CAST(:v AS jsonb), CAST(:btn AS jsonb), 'client', "
                    "'approved')"
                ),
                {
                    "i": made[name],
                    "t": tenant_id,
                    "a": account_id,
                    "n": name,
                    "b": f"Hello {{{{1}}}}, {name} is here.",
                    "v": json.dumps([{"label": "Their name", "example": "Asha"}]),
                    "btn": json.dumps({"kind": "replies", "texts": list(replies)})
                    if replies
                    else None,
                },
            )
    return made


def phone() -> str:
    return f"+9198{uuid.uuid4().int % 100000000:08d}"


async def person(
    tenant_id: UUID,
    agent_id: UUID,
    *,
    name: str = "Asha",
    number: str | None = None,
    agrees: bool = True,
    data: dict[str, Any] | None = None,
) -> tuple[UUID, str]:
    lead_id, held = uuid7(), number or phone()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
                "data, created_at, updated_at) VALUES (:i, :t, :a, :p, :n, 'webhook', 'new', "
                "CAST(:d AS jsonb), now(), now())"
            ),
            {
                "i": lead_id,
                "t": tenant_id,
                "a": agent_id,
                "p": held,
                "n": name,
                "d": json.dumps(data or {}),
            },
        )
        if agrees:
            await record_messaging_consent(
                session,
                tenant_id=tenant_id,
                raw_phone=held,
                status="granted",
                source="web_form_optin",
                evidence={"form": "test"},
            )
    return lead_id, held


async def talk(
    tenant_id: UUID,
    agent_id: UUID,
    lead_id: UUID,
    number: str,
    *,
    direction: str = "outbound",
    status: str = "completed",
    outcome: str | None = "answered",
    business: str | None = None,
    refusal: str | None = None,
    answer: dict[str, Any] | None = None,
    next_step: str | None = None,
    moments: list[dict[str, Any]] | None = None,
    said: str | None = None,
) -> UUID:
    """A call with them that is over and read."""
    call_id = uuid7()
    other = "+914000000000"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, lead_id, engine_call_id, direction, "
                "from_e164, to_e164, status, outcome_tag, business_outcome, "
                "business_outcome_label, refusal_reason, "
                "next_step, duration_s, started_at, ended_at, created_at, updated_at) VALUES "
                "(:id, :t, :a, :l, :e, :d, :f, :to, :s, :o, :b, :b, :r, :n, 90, now(), "
                "now(), now(), now())"
            ),
            {
                "id": call_id,
                "t": tenant_id,
                "a": agent_id,
                "l": lead_id,
                "e": f"pf_{uuid.uuid4().hex}",
                "d": direction,
                "f": number if direction == "inbound" else other,
                "to": other if direction == "inbound" else number,
                "s": status,
                "o": outcome if status == "completed" else "missed",
                "b": business,
                "r": refusal,
                "n": next_step,
            },
        )
        if answer is not None or moments is not None:
            await session.execute(
                text(
                    "INSERT INTO call_extractions (id, tenant_id, call_id, data, "
                    "campaign_answer, moments, schema_version) SELECT :i, :t, :c, "
                    "'{}'::jsonb, CAST(:a AS jsonb), CAST(:m AS jsonb), 1"
                ),
                {
                    "i": uuid7(),
                    "t": tenant_id,
                    "c": call_id,
                    "a": None if answer is None else json.dumps(answer),
                    "m": None if moments is None else json.dumps(moments),
                },
            )
        if said is not None:
            await session.execute(
                text(
                    "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                    "text_redacted, start_ms, created_at, updated_at) VALUES (:i, :t, :c, 1, "
                    "'caller', :s, :s, 4200, now(), now())"
                ),
                {"i": uuid7(), "t": tenant_id, "c": call_id, "s": said},
            )
    return call_id


async def read_call(tenant_id: UUID, call_id: UUID) -> None:
    """What the post-call pipeline queues once a call is written up."""
    await worker.follow_up_call_ended({}, {"tenant_id": tenant_id, "call_id": call_id})


async def asks_for(
    tenant_id: UUID, agent_id: UUID, lead_id: UUID, number: str, call_id: UUID, at: datetime
) -> UUID:
    """The agent books the call back they asked for, on that call."""
    from apps.api.callbacks import service as callbacks

    async with tenant_session(tenant_id) as session:
        key = await session.scalar(
            text("SELECT engine_call_id FROM calls WHERE id = :id"), {"id": call_id}
        )
        booked = await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=call_id,
            source_execution_id=str(key),
            lead_id=lead_id,
            phone_e164=number,
            requested_at=at,
            booked_at=datetime.now(UTC),
            note="About the price",
            language=None,
        )
    assert booked is not None
    return booked[0]


async def drive_all(tenant_id: UUID) -> None:
    """Every run that is due, as the minute tick hands them out."""
    async with tenant_session(tenant_id) as session:
        due = await runner.due_runs(session, limit=50)
    for one in due:
        await runner.drive(tenant_id, one.run_id)


async def dial_due(tenant_id: UUID) -> dict[str, int]:
    return await dispatch_due_callbacks(tenant_id, slots=5)


async def ended(tenant_id: UUID, number: str, *, status: str, **read: Any) -> UUID:
    """The call going on with this person ends, and is read."""
    if "business_outcome" in read:
        read["business_outcome_label"] = read["business_outcome"]
    sets = ", ".join([f"{name} = :{name}" for name in read] + ["status = :status"])
    async with tenant_session(tenant_id) as session:
        call_id = UUID(
            str(
                await session.scalar(
                    text(
                        "SELECT id FROM calls WHERE to_e164 = :p ORDER BY created_at DESC LIMIT 1"
                    ),
                    {"p": number},
                )
            )
        )
        await session.execute(
            text(f"UPDATE calls SET {sets}, ended_at = now(), updated_at = now() WHERE id = :id"),
            {"id": call_id, "status": status, **read},
        )
    await read_call(tenant_id, call_id)
    return call_id


async def runs_of(tenant_id: UUID, number: str) -> list[tuple[str, str | None]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT status, end_reason FROM follow_up_runs WHERE phone_e164 = :p "
                "ORDER BY created_at, id"
            ),
            {"p": number},
        )
        return [(str(status), reason) for status, reason in rows.all()]


async def waiting_calls(tenant_id: UUID, number: str) -> list[str]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT source_execution_id FROM scheduled_callbacks WHERE phone_e164 = :p "
                "AND status = 'scheduled' ORDER BY requested_at, id"
            ),
            {"p": number},
        )
        return [str(key) for key in rows.scalars()]


async def seen(tenant_id: UUID, number: str, *, now: datetime | None = None) -> people.Row | None:
    """The one person, as the page reads them."""
    async with tenant_session(tenant_id) as session:
        found = await people.read(session, tenant_id=tenant_id, now=now, phone=number)
    return next((row for row in found.rows if row.phone_e164 == number), None)
