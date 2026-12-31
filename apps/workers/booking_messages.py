"""A booking's WhatsApp, from the row that asks for it to what became of it (D-1400,
docs/APPOINTMENTS.md §8). When one is asked for and what a tap does is `appointments/messages`.

The order is `workers/caller_messages`'s: the gate and the person's own consent are asked on every
try, the claim (`sending`) is committed, Meta is asked with no transaction open, then the answer is
written. Meta takes no idempotency key, so a claim whose worker died is never sent again:
`close_lost_messages` closes it as unanswered. Only an answer that proves nothing was sent is tried
again.

Ids and reason codes only in every log line (hard rule 6).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final, cast
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.calling_window import ist_wall_clock

from apps.api.actions import whatsapp as gate
from apps.api.actions.schema import PreparedRequest
from apps.api.appointments import messages, rules, service
from apps.api.appointments import settings as own
from apps.api.appointments.messages import GIVES_A_TIME
from apps.api.appointments.models import MessageKind
from apps.api.core.alerting import alert
from apps.api.core.client_features import SWITCHED_OFF as OFF_FOR_EVERYONE
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_id_for, job_try
from apps.api.db.session import tenant_session
from apps.api.tenancy.members import account_is_open
from apps.api.whatsapp import booking_messages as wa
from apps.api.whatsapp import caller_messages as cm

log = get_logger(__name__)

SEND_JOB: Final = "send_booking_message"
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (30.0, 120.0)
#: A message put off whose job is this late has lost it.
OVERDUE: Final = timedelta(minutes=15)
NO_AGENT: Final = "no_agent"

assert SEND_JOB == messages.SEND_JOB


@dataclass(frozen=True, slots=True)
class _Ready:
    message_id: UUID
    appointment_id: UUID
    kind: MessageKind
    route: cm.Route
    request: PreparedRequest


@dataclass(frozen=True, slots=True)
class _Later:
    due: datetime
    reason: str


#: A reminder due to the minute is claimed a moment later.
A_MOMENT: Final = timedelta(minutes=2)


async def _why_not(
    session: AsyncSession,
    row: service.Row,
    kind: MessageKind,
    resolved: own.Resolved,
    *,
    now: datetime,
) -> str | None:
    """Why this message no longer fits the booking as it stands, or None: it is asked for minutes
    before it goes, and one the night held is hours old."""
    if not (resolved.offered.page and getattr(resolved.offered, kind)):
        # Not the client's doing, and its page must not say that it was.
        return OFF_FOR_EVERYONE
    if not messages.still_on(kind, resolved):
        return messages.SWITCHED_OFF
    if kind == "after":
        return None if row.state == "arrived" else messages.STALE
    if kind == "late":
        if row.state not in rules.AWAITED or row.starts_at > now:
            return messages.STALE
        if ist_wall_clock(row.starts_at).date() != ist_wall_clock(now).date():
            return messages.TOO_LATE
        return messages.STALE if await service.no_late_word(session, row) else None
    if row.state in rules.OVER or row.starts_at <= now:
        return messages.STALE
    if await service.on_a_closed_day(session, row, resolved):
        return messages.STALE
    if kind == "reminder":
        if row.state != "booked":
            return messages.STALE
        if row.starts_at - now < resolved.figures.least_notice - A_MOMENT:
            return messages.TOO_LATE
    return None


def _may_wait(row: service.Row, kind: MessageKind, due: datetime) -> bool:
    """Whether a message the clock holds until `due` is still worth sending then."""
    if kind == "after":
        return True
    if kind == "late":
        return ist_wall_clock(due).date() == ist_wall_clock(row.starts_at).date()
    return due < row.starts_at


async def _claim(
    session: AsyncSession, *, tenant_id: UUID, message_id: UUID, now: datetime
) -> _Ready | _Later | str:
    """Everything before the send, and the claim. A string is the job's answer."""
    found = (
        await session.execute(
            text(
                "SELECT m.appointment_id, m.kind, m.status, "
                "m.step_id = (SELECT s.id FROM appointment_steps s "
                f"WHERE s.appointment_id = m.appointment_id AND s.kind IN {GIVES_A_TIME} "
                "ORDER BY s.at DESC, s.id DESC LIMIT 1) AS current "
                "FROM appointment_messages m WHERE m.id = :id FOR UPDATE"
            ),
            {"id": message_id},
        )
    ).first()
    if found is None or found.status != "queued":
        return "not_queued"
    kind = cast(MessageKind, str(found.kind))
    appointment_id = UUID(str(found.appointment_id))
    row = await service.get(session, appointment_id, lock=True)
    resolved = await own.resolve(session, tenant_id=tenant_id)

    async def refuse(reason: str, *, account_id: UUID | None = None) -> str:
        if reason == messages.STALE:
            await messages.pass_on(session, message_id, tenant_id=tenant_id)
        for one in await messages.write(
            session, message_id, status="refused", reason=reason, account_id=account_id
        ):
            await messages.plan_again(session, one)
        log.info("booking_message_refused", extra={"message_id": str(message_id), "reason": reason})
        return f"refused {reason}"

    if row.no_whatsapp:
        await messages.pass_on(session, message_id, tenant_id=tenant_id)
        return await refuse(messages.DECLINED)
    if not found.current or row.phone_e164 is None:
        return await refuse(messages.STALE)
    why_not = await _why_not(session, row, kind, resolved, now=now)
    if why_not is not None:
        return await refuse(why_not)
    agent_id = row.agent_id or resolved.agent_id
    if agent_id is None:
        return await refuse(NO_AGENT)
    try:
        to_e164 = await gate.assert_recipient_may_be_messaged(
            session, tenant_id=tenant_id, agent_id=agent_id, recipient_e164=row.phone_e164
        )
    except gate.WhatsAppBlockedError as blocked:
        due = gate.goes_later_at(blocked.code, now)
        if due is not None and _may_wait(row, kind, due):
            await _put_off(session, message_id, due)
            # A reminder keeps its distance from a confirmation that goes in the morning.
            await messages.plan_again(session, appointment_id)
            return _Later(due, blocked.code)
        return await refuse(blocked.code)
    except gate.WhatsAppNotOptedInError as refused:
        return await refuse(refused.code)
    languages = (
        await session.execute(
            text(
                "SELECT (SELECT summary_language FROM calls WHERE id = :call), "
                "(SELECT language_primary FROM agents WHERE id = :agent)"
            ),
            {"call": row.source_call_id, "agent": agent_id},
        )
    ).one()
    draft = await messages.details_for(
        session,
        tenant_id=tenant_id,
        agent_id=resolved.agent_id or agent_id,
        at=row.starts_at,
        language="en",
        now=now,
        with_address=kind == "booked" and resolved.booked_message_address,
    )
    template = messages.template_of(kind, draft)
    ready = await wa.readiness(session, template)
    account_id = ready.account.id if ready.account is not None else None
    route = cm.choose(ready, call_language=languages[0], agent_language=languages[1])
    if route is None:
        return await refuse(ready.refusal, account_id=account_id)
    details = messages.in_language(draft, row.starts_at, route.language, now=now)
    if not details.phone and ready.account is not None:
        details = messages.with_phone(details, ready.account.display_phone_number or "")
    try:
        request = await wa.prepare(
            session,
            template,
            tenant_id=tenant_id,
            route=route,
            to_e164=to_e164,
            details=details,
        )
    except cm.CannotSendError as exc:
        return await refuse(exc.reason, account_id=account_id)
    await messages.write(
        session, message_id, status="sending", language=route.language, account_id=account_id
    )
    return _Ready(message_id, appointment_id, kind, route, request)


async def _put_off(session: AsyncSession, message_id: UUID, due: datetime) -> None:
    """Left `queued`; `updated_at` holds when it goes, so the sweep knows one that has lost its
    job."""
    await session.execute(
        text("UPDATE appointment_messages SET updated_at = :due WHERE id = :id OR told_by = :id"),
        {"id": message_id, "due": due},
    )


async def _enqueue(tenant_id: UUID, message_id: UUID, due: datetime) -> None:
    await enqueue(
        SEND_JOB,
        {"tenant_id": str(tenant_id), "message_id": str(message_id)},
        job_id=job_id_for(SEND_JOB, str(message_id), str(int(due.timestamp()))),
        _defer_until=due,
    )


async def send_booking_message(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    message_id = UUID(str(payload["message_id"]))
    attempt = job_try(ctx)
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        claimed = await _claim(
            session, tenant_id=tenant_id, message_id=message_id, now=datetime.now(UTC)
        )
    if isinstance(claimed, _Later):
        await _enqueue(tenant_id, message_id, claimed.due)
        return f"later {claimed.reason}"
    if isinstance(claimed, str):
        return claimed

    answer = await cm.put(claimed.route, claimed.request)

    again = answer.outcome == "retry" and attempt < WORKER_MAX_TRIES
    async with tenant_session(tenant_id) as session:
        if again:
            # Nothing was sent, so the next try may claim it.
            await messages.write(session, message_id, status="queued")
        else:
            status = "sent" if answer.outcome == "sent" else "failed"
            for one in await messages.write(
                session,
                message_id,
                status=status,
                reason=None if status == "sent" else answer.reason,
                ref=answer.ref,
            ):
                await messages.plan_again(session, one)
    try:
        async with tenant_session(tenant_id) as session:
            await cm.note(session, route=claimed.route, answer=answer)
    except Exception:
        log.exception("booking_message_refusal_unnoted", extra={"message_id": str(message_id)})
    if again:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    log.info(
        "booking_message_ended",
        extra={"message_id": str(message_id), "kind": claimed.kind, "outcome": answer.outcome},
    )
    if answer.outcome == "retry" or (answer.reason or "").startswith(cm.HTTP_REFUSED_PREFIX):
        # Every other refusal is on the client's own screen with its button.
        alert(
            "WORKER_DELIVERY",
            "booking_message_undelivered",
            detail=f"a booking's WhatsApp could not be sent: {answer.reason}",
            tenant_id=str(tenant_id),
            message_id=str(message_id),
        )
    return answer.outcome


async def close_lost_messages(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """What no job will finish, for one account: claims whose worker died, and messages put off
    whose job was lost. Run beside `bookings_catch_up`."""
    lost = await messages.close_lost(session)
    for appointment_id in lost:
        await messages.plan_again(session, appointment_id)
    overdue = (
        await session.execute(
            text(
                "UPDATE appointment_messages SET updated_at = now() WHERE status = 'queued' "
                "AND told_by IS NULL AND updated_at < :late RETURNING id"
            ),
            {"late": now - OVERDUE},
        )
    ).scalars()
    waiting = [UUID(str(one)) for one in overdue]
    for message_id in waiting:
        await _enqueue(tenant_id, message_id, now)
    return len(lost) + len(waiting)


__all__ = ["SEND_JOB", "close_lost_messages", "send_booking_message"]
