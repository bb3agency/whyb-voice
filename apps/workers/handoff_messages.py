"""The messages to a business's own people about a caller put through to them (D-1380).

`apps/api/agents/handoff_messages` decides what is owed and queues it; here it is read again and
sent, in three jobs:

- `send_hand_over_whatsapp`: one message to one person, from WHYB Voice's own number, on a template
  Meta approved.
- `push_hand_over`: the same to that person's own devices, where the number that rings is also the
  number of somebody who signs in. What their screen shows is replaced by what comes after it.
- `tell_urgent_missed`: an urgent caller nobody had, to everybody else we can reach: the account's
  bell and phones, the owners by email, and the addresses under "Tell my team".

THE FULL NUMBER is in them, as in "Tell my team" (`workers/team_alerts`): the business's own caller,
told to the people the owner chose to answer them, who must ring that number. The bell and the app
name nobody, because their words are kept (`notification_deliveries`). The reason is the agent's
sentence, redacted before it is stored and again here. Hard rule 6: ids only in logs and alarms.

WHO AGREED. Meta asks a business to be able to show that a person agreed to its messages, by any
means (developers.facebook.com/documentation/business-messaging/whatsapp/getting-opt-in, read 30 Dec
2026). For these people it is the owner's word, given on the save of this agent's list, whose screen
says so beside its WhatsApp switch. A list last saved before that screen existed gives no such word,
and nothing marks it but `takes_urgent`, which is off until a save turns it on: only somebody chosen
for urgent calls counts as agreed. A person's own word stands above the owner's, either way.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.calling_window import IST
from whyb_shared.engine import CALLER_HIDDEN_VARIABLE

from apps.api.agents.handoff import redacted_brief
from apps.api.agents.handoff_messages import KINDS, Kind, template_for
from apps.api.compliance.audit import write_audit
from apps.api.core.alerting import alert
from apps.api.core.console_links import CONSOLE_BASE
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import shown_or, shown_phone
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.crm.cut_short import party_sql
from apps.api.db.session import tenant_session
from apps.api.engine import voice_records
from apps.api.notifications.preferences import gate, post_bell
from apps.api.team_alerts import service as team_alert_service
from apps.workers.email_render import Email, alerts_reason, product_email
from apps.workers.push_alerts import send_push
from apps.workers.team_alerts import HIDDEN_CALLER_PHONE, TEST_CALL_WORDS, caller_phone
from apps.workers.whatsapp import (
    Destination,
    SendStatus,
    WhatsAppMessage,
    get_whatsapp_transport,
)
from apps.workers.whatsapp_cloud import RECIPIENT_UNREACHABLE_REASON

log = get_logger(__name__)

#: A ringing message that met a fault is tried again at once or not at all.
RINGING_RETRY_S: Final = 2.0
#: Somebody is waiting to be rung back.
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (10.0, 45.0)

MISSED_SUBJECT: Final = "Nobody answered an urgent caller"
#: A name longer than this is cut, and a reason likewise: Meta allows a body 1,024 characters
#: (.../whatsapp/templates/components, read 30 Dec 2026).
_NAME_CHARS: Final = 80
_REASON_CHARS: Final = 400


@dataclass(frozen=True, slots=True)
class Told:
    """What is said about one hand-over, read when it is sent."""

    agent_id: UUID
    call_id: UUID | None
    urgent: bool
    whatsapp_on: bool
    over: bool
    taken_by: UUID | None
    business: str
    slug: str
    #: Empty when nobody knows it.
    name: str
    phone: str
    reason: str
    at: datetime


_TOLD_SQL: Final = text(
    "SELECT h.agent_id, c.id, h.urgent, a.handoff_whatsapp, h.outcome <> 'started', h.member_id, "
    "h.reason, h.source_execution_id, COALESCE(c.started_at, h.started_at), o.name, o.slug, "
    "c.direction, c.from_e164, c.to_e164, c.caller_id_hidden, l.phone_e164, "
    "(c.trial_call OR c.paid_test_call), "
    "COALESCE(l.name, (SELECT p.name FROM leads p WHERE p.agent_id = h.agent_id "
    f"  AND p.phone_e164 = {party_sql('c')} AND p.deleted_at IS NULL "
    "  ORDER BY p.updated_at DESC LIMIT 1)) "
    "FROM handoff_attempts h JOIN agents a ON a.id = h.agent_id "
    "JOIN organizations o ON o.id = h.tenant_id "
    "LEFT JOIN calls c ON c.tenant_id = h.tenant_id AND (c.id = h.source_call_id "
    "  OR c.engine_call_id = h.source_execution_id) "
    "LEFT JOIN leads l ON l.id = c.lead_id "
    "WHERE h.id = :id AND o.deleted_at IS NULL AND o.status <> 'churned'"
)


async def _facts(session: AsyncSession, handle: str) -> voice_records.CallFacts:
    """What our own loop knows of the person while the call runs; empty for another engine's."""
    try:
        _, call_id = voice_records.parse_call_ref(handle)
    except ProblemError:
        return voice_records.CallFacts()
    row = await voice_records.load_call(session, call_id)
    return voice_records.CallFacts() if row is None else row.facts()


async def read_told(session: AsyncSession, attempt_id: UUID) -> Told | None:
    """None once the hand-over is gone or the account is closed."""
    row = (await session.execute(_TOLD_SQL, {"id": attempt_id})).first()
    if row is None:
        return None
    facts = await _facts(session, str(row[7]))
    if row[1] is not None:
        phone = await caller_phone(
            session,
            direction=str(row[11]),
            from_e164=row[12],
            to_e164=row[13],
            hidden=bool(row[14]) or CALLER_HIDDEN_VARIABLE in facts.values,
            lead_phone=row[15],
        )
    elif CALLER_HIDDEN_VARIABLE in facts.values:
        phone = HIDDEN_CALLER_PHONE
    else:
        phone = facts.person
    reason = " ".join((redacted_brief(row[6]) or "").split())[:_REASON_CHARS]
    if row[16]:
        reason = f"{TEST_CALL_WORDS}. {reason}".strip()
    return Told(
        agent_id=UUID(str(row[0])),
        call_id=None if row[1] is None else UUID(str(row[1])),
        urgent=bool(row[2]),
        whatsapp_on=bool(row[3]),
        over=bool(row[4]),
        taken_by=None if row[5] is None else UUID(str(row[5])),
        business=shown_or(row[9], "your business"),
        slug=str(row[10]),
        name=shown_or(facts.values.get("name") or row[17], "")[:_NAME_CHARS],
        phone=shown_phone(phone),
        reason=reason,
        at=row[8],
    )


def clock(at: datetime) -> str:
    """`4:05 pm`: the day is today's, and the reader is in India."""
    return at.astimezone(IST).strftime("%I:%M %p").lstrip("0").lower()


def whatsapp_variables(kind: Kind, told: Told, *, who: str) -> tuple[str, ...]:
    """The blanks of `notifications/owner_whatsapp_templates.json`, in order. `who` is the person
    who has the caller."""
    number = told.phone or "not recorded"
    reason = told.reason or "not given"
    if kind == "ringing":
        return (told.business, told.name or "not known", number, reason)
    if kind == "taken":
        return (who, told.name or "a caller")
    return (told.name or "A caller", told.business, clock(told.at), number, reason)


def _rung_no_more(told: Told, *, said_at: object, member_id: UUID) -> str | None:
    """Why "your phone is ringing" is no longer worth sending to this person, or None."""
    late = timedelta(seconds=get_settings().hand_over_message_late_seconds)
    if datetime.now(UTC) - datetime.fromisoformat(str(said_at)) > late:
        return "too_late"
    # Whoever has the caller still wants to know who it is. Only an urgent hand-over writes who
    # took it as it happens.
    if told.over or (told.urgent and told.taken_by not in (None, member_id)):
        return "over"
    return None


def _taken_since(told: Told, *, taken_by_then: object) -> bool:
    """Has somebody taken the caller since it was said that nobody had? One who had them too
    briefly to be a person (`urgent_short_talk_seconds`) is named already when it is said."""
    return told.taken_by is not None and str(told.taken_by) != str(taken_by_then)


@dataclass(frozen=True, slots=True)
class _Person:
    name: str
    destination: Destination


async def _person(session: AsyncSession, member_id: UUID) -> _Person | None:
    row = (
        await session.execute(
            text(
                "SELECT m.label, m.phone_e164, CASE WHEN m.takes_urgent THEN m.updated_at END, "
                "w.status, w.captured_at "
                "FROM agent_handoff_members m LEFT JOIN LATERAL ("
                "  SELECT status, captured_at FROM whatsapp_alert_optin_ledger k "
                "  WHERE k.tenant_id = m.tenant_id AND k.phone_e164 = m.phone_e164 "
                "  ORDER BY k.captured_at DESC, k.created_at DESC LIMIT 1) w ON true "
                "WHERE m.id = :id"
            ),
            {"id": member_id},
        )
    ).first()
    if row is None:
        return None
    agreed: datetime | None = {"granted": row[4], None: row[2]}.get(row[3])
    return _Person(
        name=shown_or(row[0], "Somebody")[:_NAME_CHARS],
        destination=Destination(to_e164=str(row[1]), opt_in_at=agreed),
    )


def _kind(payload: dict[str, Any]) -> Kind:
    for kind in KINDS:
        if kind == payload["kind"]:
            return kind
    raise ValueError("unknown hand-over message")


async def send_hand_over_whatsapp(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    attempt = job_try(ctx)
    kind = _kind(payload)
    tenant_id = UUID(str(payload["tenant_id"]))
    attempt_id = UUID(str(payload["attempt_id"]))
    member_id = UUID(str(payload["member_id"]))
    settings = get_settings()
    ids = {
        "tenant_id": str(tenant_id),
        "attempt_id": str(attempt_id),
        "member_id": str(member_id),
        "kind": kind,
    }
    async with tenant_session(tenant_id) as session:
        told = await read_told(session, attempt_id)
        person = await _person(session, member_id)
        if told is None or person is None or not told.whatsapp_on:
            return "not_needed"
        template = template_for(kind, urgent=told.urgent, settings=settings)
        if template is None:
            return "off"
        stale = None
        if kind == "ringing":
            stale = _rung_no_more(told, said_at=payload["at"], member_id=member_id)
        elif kind == "missed" and _taken_since(told, taken_by_then=payload.get("taken_by")):
            stale = "taken_since"
        if stale:
            log.info("hand_over_message_dropped", extra={**ids, "why": stale})
            return stale
        taker = None
        if kind == "taken" and told.taken_by is not None:
            taker = await _person(session, told.taken_by)
        variables = whatsapp_variables(kind, told, who=taker.name if taker else "Somebody")
        call_id = told.call_id
    if person.destination.opt_in_at is None:
        return "not_agreed"
    # No session is held while Meta answers: ten people are told at once.
    result = await get_whatsapp_transport().send(
        WhatsAppMessage(
            to_e164=person.destination.to_e164,
            template=template,
            locale=settings.whatsapp_template_locale,
            variables=variables,
        )
    )
    if result.delivered:
        async with tenant_session(tenant_id) as session:
            await write_audit(
                session,
                action="hand_over.told",
                actor_type="system",
                tenant_id=tenant_id,
                object_type="call" if call_id else "handoff_attempt",
                object_id=str(call_id or attempt_id),
                summary={
                    "attempt_id": str(attempt_id),
                    "member_id": str(member_id),
                    "kind": kind,
                    "channel": "whatsapp",
                },
            )
        log.info("hand_over_message_sent", extra={**ids, "attempts": attempt})
        return "sent"
    if result.status is SendStatus.TRANSPORT_FAILED and attempt < WORKER_MAX_TRIES:
        raise Retry(
            defer=RINGING_RETRY_S if kind == "ringing" else ladder_delay_s(RETRY_BACKOFF_S, attempt)
        )
    log.warning("hand_over_message_unsent", extra={**ids, "reason": result.reason})
    if result.reason != RECIPIENT_UNREACHABLE_REASON:
        alert(
            "WORKER_DELIVERY",
            "hand_over_whatsapp_unsent",
            detail=f"a business's person was not told on WhatsApp of a caller put through to them "
            f"({kind}): {result.reason or 'no answer'}. An urgent caller nobody answered was also "
            "told by email, on the bell and in the app.",
            tenant_id=str(tenant_id),
            episode=f"hand_over_whatsapp:{result.reason}",
        )
    return f"unsent {result.reason}"


# --- the app and the bell -------------------------------------------------------------------

#: What a phone shows, and never who the caller is: these words are kept.
_PUSH_WORDS: Final[dict[tuple[Kind, bool], tuple[str, str]]] = {
    ("ringing", True): ("Urgent caller", "Your phone is ringing now. Tap to see the call."),
    ("ringing", False): ("A caller for you", "Your phone is ringing now. Tap to see the call."),
    ("taken", True): ("The urgent caller is being helped", "You don't need to do anything."),
    ("missed", True): (MISSED_SUBJECT, "Please call them now. Tap to see the call."),
}


async def _alert_phones(
    job: dict[str, Any],
    *,
    tenant_id: UUID,
    attempt_id: UUID,
    kind: Kind,
    told: Told,
    member_id: UUID | None = None,
    user_ids: list[str] | None = None,
) -> str:
    """Record the alert as every phone alert is, then send it in this same job: queued as another
    one it would leave after the ringing."""
    title, body = _PUSH_WORDS[(kind, told.urgent)]
    key = f"phone:hand-over:{kind}:{attempt_id}" + (f":{member_id}" if member_id else "")
    async with tenant_session(tenant_id) as session:
        await gate(
            session,
            tenant_id=tenant_id,
            kind="put_through",
            channel="phone",
            dedupe_key=key,
            title=title,
            detail=body,
            href=f"/calls/{told.call_id}" if told.call_id else None,
            ref={"occurred_at": datetime.now(UTC).isoformat(), "tag": f"hand-over:{attempt_id}"},
        )
        delivery = (
            await session.execute(
                text(
                    "SELECT id FROM notification_deliveries "
                    "WHERE channel = 'phone' AND dedupe_key = :key"
                ),
                {"key": key},
            )
        ).scalar_one()
    payload: dict[str, Any] = {"tenant_id": str(tenant_id), "delivery_ids": [str(delivery)]}
    if user_ids is not None:
        payload["user_ids"] = user_ids
        payload["ttl_s"] = get_settings().hand_over_message_late_seconds
    return await send_push(job, payload)


async def push_hand_over(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """To the devices of the person whose phone rings, where they sign in with that number."""
    kind = _kind(payload)
    tenant_id = UUID(str(payload["tenant_id"]))
    attempt_id = UUID(str(payload["attempt_id"]))
    member_id = UUID(str(payload["member_id"]))
    async with tenant_session(tenant_id) as session:
        told = await read_told(session, attempt_id)
        if told is None or (kind, told.urgent) not in _PUSH_WORDS:
            return "not_needed"
        if kind == "ringing" and (
            stale := _rung_no_more(told, said_at=payload["at"], member_id=member_id)
        ):
            return stale
        users = [
            str(u)
            for u in (
                await session.execute(
                    text(
                        "SELECT u.id FROM agent_handoff_members m "
                        "JOIN users u ON u.phone = m.phone_e164 "
                        "JOIN memberships k ON k.user_id = u.id AND k.tenant_id = m.tenant_id "
                        "JOIN push_subscriptions s ON s.user_id = u.id AND s.tenant_id = "
                        "m.tenant_id WHERE m.id = :id GROUP BY u.id"
                    ),
                    {"id": member_id},
                )
            ).scalars()
        ]
    if not users:
        return "no_device"
    return await _alert_phones(
        ctx,
        tenant_id=tenant_id,
        attempt_id=attempt_id,
        kind=kind,
        told=told,
        member_id=member_id,
        user_ids=users,
    )


# --- an urgent caller nobody had --------------------------------------------------------------


def compose_missed(told: Told) -> Email:
    return product_email(
        look="lead",
        tag=("Urgent", "warn"),
        subject=f"{MISSED_SUBJECT}: {told.business}",
        preheader="Please call them now.",
        heading=MISSED_SUBJECT,
        person=(told.name or "A caller", told.phone or "Number not recorded"),
        lines=[f"They called {told.business} at {clock(told.at)}. Please call them now."],
        facts=[("Reason", told.reason or "not given")],
        cta="Open the call",
        url=f"{CONSOLE_BASE}/c/{told.slug}"
        + (f"/calls/{told.call_id}" if told.call_id else "/calls"),
        reason=alerts_reason(told.business),
    )


_OWNERS_SQL: Final = text(
    "SELECT DISTINCT lower(u.email) FROM memberships m JOIN users u ON u.id = m.user_id "
    "WHERE m.tenant_id = :tid AND m.role = 'owner' AND u.deactivated_at IS NULL "
    "AND u.email IS NOT NULL AND u.email <> '' ORDER BY 1"
)


async def tell_urgent_missed(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """The owners, not the billing address: the number is a customer's, and nobody chose that inbox
    for customers' details. An owner whose address is also under "Tell my team" has both: standing
    one down for the other would leave them untold if the other failed."""
    attempt = job_try(ctx)
    tenant_id = UUID(str(payload["tenant_id"]))
    attempt_id = UUID(str(payload["attempt_id"]))
    async with tenant_session(tenant_id) as session:
        told = await read_told(session, attempt_id)
        if told is None:
            return "not_needed"
        if _taken_since(told, taken_by_then=payload.get("taken_by")):
            return "taken_since"
        await post_bell(
            session,
            tenant_id=tenant_id,
            kind="put_through",
            dedupe_key=f"hand-over:missed:{attempt_id}",
            title=MISSED_SUBJECT,
            detail="Please call them now.",
            href=f"/calls/{told.call_id}" if told.call_id else "/calls",
        )
        if told.call_id is not None:
            await team_alert_service.queue_urgent_missed(
                session,
                tenant_id=tenant_id,
                agent_id=told.agent_id,
                call_id=told.call_id,
                reason=told.reason or None,
            )
        owners = [
            str(a) for a in (await session.execute(_OWNERS_SQL, {"tid": tenant_id})).scalars()
        ]
    if attempt == 1:
        try:
            await _alert_phones(
                ctx, tenant_id=tenant_id, attempt_id=attempt_id, kind="missed", told=told
            )
        except Retry:
            # Mailing them does not wait for a push service; the next try of this job is the mail's.
            log.warning("hand_over_push_unsent", extra={"attempt_id": str(attempt_id)})
    if not owners:
        alert("WORKER_DELIVERY", "urgent_missed_no_address", tenant_id=str(tenant_id))
        return "no_address"
    message = compose_missed(told)
    transport = get_transport(EmailPurpose.ALERTS)
    delivered = 0
    for address in owners:
        delivered += bool(
            await asyncio.to_thread(
                transport.send,
                to=address,
                subject=message.subject,
                body=message.text,
                html=message.html,
            )
        )
    # Retried only when nobody got it: a retry after a partial send mails twice.
    if delivered:
        log.info("urgent_missed_told", extra={"attempt_id": str(attempt_id), "mailed": delivered})
        return "sent"
    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "urgent_missed_unsent",
        detail=f"the owners were not mailed about an urgent caller after {attempt} attempt(s)",
        tenant_id=str(tenant_id),
        attempt_id=str(attempt_id),
    )
    return f"exhausted after {attempt}"


__all__ = [
    "MISSED_SUBJECT",
    "Told",
    "clock",
    "compose_missed",
    "push_hand_over",
    "read_told",
    "send_hand_over_whatsapp",
    "tell_urgent_missed",
    "whatsapp_variables",
]
