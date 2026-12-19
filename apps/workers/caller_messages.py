"""The jobs behind the two WhatsApps a client's callers get, each sent from the client's own
WhatsApp (D-1152). What can carry a message, its switch and its words are
`api/whatsapp/caller_messages`; our own number (`workers/whatsapp.py`) messages the client and our
team, never a caller.

* `escalate_campaign_contact`: a campaign rang a person on every try and nobody answered (FLOWS
  §4.5). Recorded on the lead's timeline, one row per contact.
* `send_save_number_message`: a caller booked; they are asked to save the number the next call
  comes from. Recorded on `save_number_messages`, one row per caller ever.

Both ask the dispatch gate and then the person's own messaging opt-in on every try
(`actions/whatsapp.assert_recipient_may_be_messaged`): an opt-out made since the last try stops
the next one. Consent to be CALLED is not consent to be messaged.

The claim is committed, the provider is asked with no transaction open, then the answer is
written, alone in its transaction. A worker that dies in between leaves the claim, and whoever
finds one that old (the next try, or `sweep_caller_messages` every hour) records "not confirmed"
instead of sending again. arq retries a job only for `Retry` (0.28), raised here only when nothing
was sent.

WHAT PASSES BY ITSELF IS WAITED FOR. Outside the calling hours the message goes when they open;
while all our calls are halted or drained it is tried each hour. A day after the call it is too
old to send. Everything is asked again when it runs: do-not-call, the opt-in, the switch and the
connection.

Ids and reason codes only in every log line (hard rule 6).
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.actions import whatsapp as wa
from apps.api.actions.schema import PreparedRequest
from apps.api.campaigns.engine_numbers import live_tenants
from apps.api.campaigns.scheduling import first_dial_not_before
from apps.api.compliance.service import (
    BIG_RED_SWITCH_RULE,
    CALLING_HOURS_RULE,
    MAINTENANCE_DRAIN_RULE,
)
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_id_for, job_try
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.db.session import tenant_session
from apps.api.forwarding.save_number import caller_ref
from apps.api.ingest.service import normalize_phone
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.whatsapp import caller_messages as cm
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

ESCALATION_JOB_NAME: Final = "escalate_campaign_contact"
#: `forwarding/save_number.SEND_JOB`, spelled here because `scripts/check_job_wiring` resolves a
#: job name only through the calling file's own constants.
_SAVE_JOB: Final = "send_save_number_message"
#: Seconds before each retry of a send that reached nobody.
RETRY_BACKOFF_S: tuple[float, ...] = (30.0, 120.0)
#: A claim this old belongs to a try that died: longer than one request may take
#: (`actions/execution.SEND_DEADLINE_S`) with room for the writes around it.
CLAIM_STALE: Final = timedelta(seconds=90)

#: A message this long after the call it is about is not sent: one night's wait fits inside it,
#: and "we tried to call you" is not news a second day.
TOO_OLD: Final = timedelta(hours=24)
#: How soon a message is tried again while our own calls are halted or drained.
TRY_LATER: Final = timedelta(hours=1)
TOO_LATE: Final = "too_late"
SWITCHED_OFF: Final = "switched_off"

#: A person we may not message, in the words the lead's timeline shows.
NOT_OPTED_IN: Final = "recipient_not_opted_in"


@dataclass(frozen=True, slots=True)
class _Ready:
    route: cm.Route
    request: PreparedRequest


class _RefusedError(Exception):
    """This message may not or cannot go: the reason, and the account when one was asked."""

    def __init__(self, reason: str, *, account_id: UUID | None = None) -> None:
        super().__init__(reason)
        self.reason = reason
        self.account_id = account_id


async def _allowed(
    session: AsyncSession, *, tenant_id: UUID, agent_id: UUID, phone_e164: str
) -> str:
    """The number as the gate and the consent were asked about it."""
    try:
        return await wa.assert_recipient_may_be_messaged(
            session, tenant_id=tenant_id, agent_id=agent_id, recipient_e164=phone_e164
        )
    except wa.WhatsAppBlockedError as refused:
        # The RULE, never the client-facing prose and never the number.
        raise _RefusedError(refused.code.removeprefix("whatsapp_")) from refused
    except wa.WhatsAppNotOptedInError as refused:
        raise _RefusedError(NOT_OPTED_IN) from refused


async def _through_the_client(
    session: AsyncSession,
    message: cm.CallerMessage,
    *,
    tenant_id: UUID,
    to_e164: str,
    values: list[str],
    call_language: str | None,
    agent_language: str | None,
    call_summarised: bool = False,
) -> _Ready:
    ready = await cm.readiness(session, message)
    account_id = ready.account.id if ready.account is not None else None
    route = cm.choose(
        ready,
        call_language=call_language,
        agent_language=agent_language,
        call_summarised=call_summarised,
    )
    if route is None:
        raise _RefusedError(ready.refusal, account_id=account_id)
    try:
        request = await cm.prepare(
            session, tenant_id=tenant_id, route=route, to_e164=to_e164, values=values
        )
    except cm.CannotSendError as exc:
        raise _RefusedError(exc.reason, account_id=account_id) from exc
    return _Ready(route, request)


@dataclass(frozen=True, slots=True)
class _Later:
    """Put off: nothing is wrong with the message or the person, only with the hour."""

    due: datetime
    reason: str


def _put_off(reason: str, *, called_at: datetime) -> datetime | None:
    """When a message refused for this reason is tried again, or None when waiting does not
    help or would make it too old."""
    now = datetime.now(UTC)
    if reason == f"blocked_{CALLING_HOURS_RULE}":
        due = first_dial_not_before(now)
        if due <= now:
            # The gate read the clock an instant before the hours opened.
            due = now + timedelta(minutes=1)
    elif reason in (f"blocked_{BIG_RED_SWITCH_RULE}", f"blocked_{MAINTENANCE_DRAIN_RULE}"):
        due = now + TRY_LATER
    else:
        return None
    return due if due - called_at <= TOO_OLD else None


def _too_old(called_at: datetime) -> bool:
    return datetime.now(UTC) - called_at > TOO_OLD


def _ours_to_fix(reason: str | None) -> bool:
    """A refusal no owner's button clears: the request itself was wrong. Every other one is on
    the client's screen with its button, or is the consent rule working."""
    return (reason or "").startswith(cm.HTTP_REFUSED_PREFIX)


# --- a campaign could not reach them ----------------------------------------------------


@dataclass(frozen=True, slots=True)
class _Escalation:
    campaign_id: UUID
    agent_id: UUID
    lead_id: UUID | None
    phone_e164: str
    status: str
    business_name: str
    #: The contact's last call's language (`calls.summary_language`), then the agent's.
    call_language: str | None
    agent_language: str | None
    #: The last try: the call this message is about.
    called_at: datetime


async def _load_escalation(session: AsyncSession, *, contact_id: UUID) -> _Escalation | None:
    """One round trip for the contact, its campaign's agent, the client's trading name
    and the lead to record against. The contact's row is locked: two copies of one job cannot
    both find no claim.

    The lead is found through the contact's last CALL (`calls.lead_id`, which the
    pipeline sets when it upserts the lead) and falls back to the lead's natural key —
    one lead per (tenant, phone, agent) — so a contact whose last call row was retention-
    swept still lands on the right timeline.
    """
    row = (
        await session.execute(
            text(
                "SELECT cc.campaign_id, c.agent_id, cc.phone_e164, cc.status, o.name, "
                "  COALESCE(cl.lead_id, (SELECT l.id FROM leads l "
                "    WHERE l.tenant_id = cc.tenant_id AND l.phone_e164 = cc.phone_e164 "
                "    AND l.agent_id = c.agent_id)), "
                "  cl.summary_language, a.language_primary, "
                "  COALESCE(cc.last_attempt_at, cc.updated_at) "
                "FROM campaign_contacts cc "
                "JOIN campaigns c ON c.id = cc.campaign_id "
                "JOIN organizations o ON o.id = cc.tenant_id "
                "LEFT JOIN agents a ON a.id = c.agent_id "
                "LEFT JOIN calls cl ON cl.id = cc.last_call_id "
                "WHERE cc.id = :id FOR UPDATE OF cc"
            ),
            {"id": contact_id},
        )
    ).first()
    if row is None:
        return None
    return _Escalation(
        campaign_id=UUID(str(row[0])),
        agent_id=UUID(str(row[1])),
        phone_e164=str(row[2]),
        status=str(row[3]),
        business_name=str(row[4]),
        lead_id=UUID(str(row[5])) if row[5] is not None else None,
        call_language=row[6],
        agent_language=row[7],
        called_at=row[8],
    )


#: States of the row after which this person is never messaged about this campaign again.
_SETTLED: Final = frozenset({"delivered", "not_delivered", "unanswered"})


@dataclass(frozen=True, slots=True)
class _Row:
    """The contact's one timeline row. Its `status` is `sending` while a try is under way, and
    `scheduled` while the message waits for `due`."""

    tenant_id: UUID
    lead_id: UUID
    campaign_id: UUID
    contact_id: UUID
    attempts: int

    async def write(
        self,
        session: AsyncSession,
        *,
        status: str,
        reason: str | None = None,
        route: cm.Route | None = None,
        account_id: UUID | None = None,
        ref: str | None = None,
        due: datetime | None = None,
    ) -> None:
        """Updated in place as the tries go, so one contact is one line on the timeline.
        `lead_events` is a timeline, not one of hard rule 4's append-only ledgers."""
        used = route.account_id if route is not None else account_id
        body = json.dumps(
            {
                "channel": "whatsapp",
                "kind": cm.MISSED_CALL_KIND,
                "campaign_id": str(self.campaign_id),
                "contact_id": str(self.contact_id),
                "delivered": status == "delivered",
                "status": status,
                "reason": reason or "",
                "attempts": self.attempts,
                "template": route.template if route is not None else None,
                "language": route.language if route is not None else None,
                "account_id": str(used) if used is not None else None,
                "message_ref": ref,
                "due": due.isoformat() if due is not None else None,
            }
        )
        updated = await session.execute(
            text(
                "UPDATE lead_events SET payload = CAST(:payload AS jsonb), updated_at = now() "
                "WHERE lead_id = :lid AND type = 'notification' "
                "AND payload->>'channel' = 'whatsapp' AND payload->>'kind' = :kind "
                "AND payload->>'contact_id' = :contact"
            ),
            {
                "lid": self.lead_id,
                "kind": cm.MISSED_CALL_KIND,
                "contact": str(self.contact_id),
                "payload": body,
            },
        )
        if rowcount_of(updated) == 0:
            await session.execute(
                text(
                    "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, "
                    "created_at, updated_at) VALUES (:id, :tid, :lid, 'notification', "
                    "CAST(:payload AS jsonb), 'system', now(), now())"
                ),
                {"id": uuid7(), "tid": self.tenant_id, "lid": self.lead_id, "payload": body},
            )


async def _earlier_try(
    session: AsyncSession, *, lead_id: UUID, contact_id: UUID
) -> tuple[str, datetime] | None:
    row = (
        await session.execute(
            text(
                "SELECT payload->>'status', updated_at FROM lead_events WHERE lead_id = :lid "
                "AND type = 'notification' AND payload->>'channel' = 'whatsapp' "
                "AND payload->>'kind' = :kind AND payload->>'contact_id' = :contact LIMIT 1"
            ),
            {"lid": lead_id, "kind": cm.MISSED_CALL_KIND, "contact": str(contact_id)},
        )
    ).first()
    return (str(row[0]), row[1]) if row is not None else None


def _under_way(since: datetime) -> bool:
    return datetime.now(UTC) - since < CLAIM_STALE


#: The timeline row's word for each answer.
_ROW_STATUS: Final[dict[cm.Outcome, str]] = {
    "sent": "delivered",
    "refused": "rejected",
    "retry": "transport_failed",
    "unanswered": "unanswered",
}


async def _claim_contact(
    session: AsyncSession, *, tenant_id: UUID, contact_id: UUID, attempt: int
) -> tuple[_Row, _Ready] | _Later | str:
    """Everything before the send, and the claim. A string is the job's answer."""
    found = await _load_escalation(session, contact_id=contact_id)
    if found is None:
        log.warning("campaign_escalation_contact_missing", extra={"contact_id": str(contact_id)})
        return "contact_missing"
    if found.status != "failed":
        # The reaper put this contact back on the dial ladder between the enqueue and
        # now. Phoning beats messaging: let the ladder finish.
        return "not_exhausted"
    if found.lead_id is None:
        # No lead means no timeline, which means no visible record — so this refuses
        # rather than sending something it cannot account for. Reachable only when
        # every dial was refused by the ENGINE (no call row, so the post-call
        # pipeline never upserted a lead); a lead exists on every ordinary path.
        alert(
            "WORKER_TERMINAL",
            "campaign_escalation_unrecordable",
            detail="campaign contact exhausted with no lead to record the follow-up on",
            tenant_id=str(tenant_id),
            contact_id=str(contact_id),
        )
        return "no_lead"
    row = _Row(tenant_id, found.lead_id, found.campaign_id, contact_id, attempt)
    before = await _earlier_try(session, lead_id=found.lead_id, contact_id=contact_id)
    if not await cm.read_switch(session, "missed_call"):
        if before is not None and before[0] == "scheduled":
            await row.write(session, status="rejected", reason=SWITCHED_OFF)
        return SWITCHED_OFF
    if before is not None and before[0] in _SETTLED:
        return "duplicate"
    if before is not None and before[0] == "sending":
        if _under_way(before[1]):
            if attempt < WORKER_MAX_TRIES:
                raise Retry(defer=CLAIM_STALE.total_seconds())
            return "in_progress"
        await row.write(session, status="unanswered", reason=cm.UNANSWERED)
        return "unanswered"
    if _too_old(found.called_at):
        await row.write(session, status="rejected", reason=TOO_LATE)
        return f"rejected {TOO_LATE}"
    try:
        to_e164 = await _allowed(
            session, tenant_id=tenant_id, agent_id=found.agent_id, phone_e164=found.phone_e164
        )
        ready = await _through_the_client(
            session,
            "missed_call",
            tenant_id=tenant_id,
            to_e164=to_e164,
            values=[found.business_name],
            call_language=found.call_language,
            agent_language=found.agent_language,
        )
    except _RefusedError as refused:
        due = _put_off(refused.reason, called_at=found.called_at)
        if due is not None:
            await row.write(session, status="scheduled", reason=refused.reason, due=due)
            return _Later(due, refused.reason)
        await row.write(
            session, status="rejected", reason=refused.reason, account_id=refused.account_id
        )
        log.info(
            "campaign_escalation_refused",
            extra={"contact_id": str(contact_id), "reason": refused.reason},
        )
        return f"rejected {refused.reason}"
    await row.write(session, status="sending", route=ready.route)
    return row, ready


async def _enqueue_contact(payload: dict[str, Any], *, due: datetime) -> None:
    await enqueue(
        ESCALATION_JOB_NAME,
        payload,
        job_id=job_id_for(
            ESCALATION_JOB_NAME, str(payload["contact_id"]), str(int(due.timestamp()))
        ),
        _defer_until=due,
    )


async def _note(tenant_id: UUID, route: cm.Route, answer: cm.Answer) -> None:
    """What the refusal says about the client's account. After the answer is safe and in its own
    transaction: a failure here must not take the record of the message with it."""
    try:
        async with tenant_session(tenant_id) as session:
            await cm.note(session, route=route, answer=answer)
    except Exception:
        log.exception("caller_whatsapp_refusal_unnoted", extra={"tenant_id": str(tenant_id)})


async def escalate_campaign_contact(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """The message to a person whose tries are spent.

    One that did not go is on the lead's timeline with its reason, whatever the reason: "we
    never followed up" is a fact the client is entitled to see.
    """
    tenant_id = UUID(str(payload["tenant_id"]))
    contact_id = UUID(str(payload["contact_id"]))
    attempt = job_try(ctx)
    async with tenant_session(tenant_id) as session:
        claimed = await _claim_contact(
            session, tenant_id=tenant_id, contact_id=contact_id, attempt=attempt
        )
    if isinstance(claimed, _Later):
        await _enqueue_contact(payload, due=claimed.due)
        return f"later {claimed.reason}"
    if isinstance(claimed, str):
        return claimed
    row, ready = claimed

    answer = await cm.put(ready.route, ready.request)

    async with tenant_session(tenant_id) as session:
        await row.write(
            session,
            status=_ROW_STATUS[answer.outcome],
            reason=answer.reason,
            route=ready.route,
            ref=answer.ref,
        )
    await _note(tenant_id, ready.route, answer)

    if answer.outcome == "sent":
        log.info(
            "campaign_escalation_sent", extra={"contact_id": str(contact_id), "attempts": attempt}
        )
        return "sent"
    if answer.outcome == "unanswered":
        return "unanswered"
    if answer.outcome == "refused":
        if _ours_to_fix(answer.reason):
            alert(
                "WORKER_TERMINAL",
                "campaign_escalation_rejected",
                detail=f"campaign follow-up refused: {answer.reason}",
                tenant_id=str(tenant_id),
                contact_id=str(contact_id),
            )
        return f"rejected {answer.reason}"
    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "campaign_escalation_exhausted",
        detail=f"campaign follow-up undelivered after {attempt} attempt(s)",
        tenant_id=str(tenant_id),
        contact_id=str(contact_id),
    )
    return f"exhausted after {attempt}"


async def enqueue_campaign_escalation(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, contact_id: UUID
) -> bool:
    """Queue the follow-up through the OUTBOX, in the caller's transaction, when the client
    has it switched on.

    Called from `campaign_dispatch._exhaust_contact` the moment a contact's ladder is
    spent, so the escalation and the `failed` status share one fate: a rolled-back
    exhaustion cannot leave a message queued to somebody we are still trying to phone.

    ONCE PER CONTACT, and the outbox row is what says so. The status transition is not
    enough on its own: `_reap_stuck_dialing` returns a stranded contact to `pending`
    with its attempt count intact and no ceiling, so the same person can reach
    "exhausted" more than once — and messaging them again about one enquiry is exactly
    the behaviour that gets a WhatsApp number reported.
    """
    if not await cm.read_switch(session, "missed_call"):
        return False
    return (
        await enqueue_outbox_once(
            session,
            job=ESCALATION_JOB_NAME,
            payload={
                "tenant_id": str(tenant_id),
                "campaign_id": str(campaign_id),
                "contact_id": str(contact_id),
            },
            dedupe_key=f"campaign-escalation:{contact_id}",
        )
        is not None
    )


# --- "save our number" ------------------------------------------------------------------

#: Why a caller who never got the message does not get it after another booking either: they asked
#: not to be contacted, the number can never be one we message, or the message may have gone. Every
#: other refusal is about that day, and the next booking asks everything again.
_FINAL: Final = [
    "blocked_dnc",
    "blocked_destination_not_india",
    "blocked_destination_erased",
    cm.UNANSWERED,
]


async def _claim_caller(
    session: AsyncSession, *, tenant_id: UUID, ref: str, call_id: UUID
) -> UUID | None:
    """The once-ever claim: one row per caller per client. None when the caller has had the
    message, may not have it, or is being sent it now. A message put off is claimed again by the
    call it was put off for."""
    row = (
        await session.execute(
            text(
                "INSERT INTO save_number_messages AS m (id, tenant_id, caller_ref, call_id, "
                "status) VALUES (:id, :tid, :ref, :cid, 'queued') "
                "ON CONFLICT (tenant_id, caller_ref) DO UPDATE SET status = 'queued', "
                "call_id = EXCLUDED.call_id, refusal_code = NULL, due_at = NULL, "
                "updated_at = now() "
                "WHERE (m.status IN ('refused', 'failed') "
                "AND NOT coalesce(m.refusal_code, '') = ANY(:final) "
                "AND m.call_id IS DISTINCT FROM EXCLUDED.call_id) "
                "OR (m.status = 'scheduled' AND m.call_id = EXCLUDED.call_id) RETURNING m.id"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "ref": ref,
                "cid": call_id,
                "final": _FINAL,
            },
        )
    ).first()
    return UUID(str(row[0])) if row else None


async def _finish(
    session: AsyncSession,
    message_id: UUID,
    *,
    status: str,
    code: str | None = None,
    language: str | None = None,
    account_id: UUID | None = None,
    ref: str | None = None,
    due: datetime | None = None,
) -> None:
    await session.execute(
        text(
            "UPDATE save_number_messages SET status = :status, refusal_code = :code, "
            "due_at = :due, language = :lang, sent_at = CASE WHEN :sent THEN now() ELSE NULL END, "
            "account_id = :account, message_ref = :ref, updated_at = now() WHERE id = :id"
        ),
        {
            "id": message_id,
            "status": status,
            "code": code,
            "lang": language,
            "sent": status == "sent",
            "account": account_id,
            "ref": ref,
            "due": due,
        },
    )


async def _settle_dead_claim(session: AsyncSession, *, ref: str, call_id: UUID) -> bool | None:
    """Of this same call's claim: True when its try died, False while it is under way, None
    when the claim is another call's or already has its answer."""
    row = (
        await session.execute(
            text(
                "SELECT id, updated_at FROM save_number_messages WHERE caller_ref = :ref "
                "AND call_id = :cid AND status = 'queued' FOR UPDATE"
            ),
            {"ref": ref, "cid": call_id},
        )
    ).first()
    if row is None:
        return None
    if _under_way(row[1]):
        return False
    await _finish(session, UUID(str(row[0])), status="failed", code=cm.UNANSWERED)
    return True


async def _claim_booking(
    session: AsyncSession, *, tenant_id: UUID, call_id: UUID, attempt: int
) -> tuple[UUID, _Ready] | _Later | str:
    """Everything before the send, and the claim. A string is the job's answer."""
    row = (
        await session.execute(
            text(
                "SELECT o.save_number_message_enabled, o.name, c.agent_id, c.direction, "
                "c.from_e164, c.to_e164, c.summary_language, l.phone_e164, c.caller_id_hidden, "
                "a.language_primary, c.summary IS NOT NULL, "
                "COALESCE(c.ended_at, c.started_at, c.created_at) "
                "FROM calls c JOIN organizations o ON o.id = c.tenant_id "
                "LEFT JOIN agents a ON a.id = c.agent_id "
                "LEFT JOIN leads l ON l.id = c.lead_id WHERE c.id = :cid"
            ),
            {"cid": call_id},
        )
    ).first()
    if row is None:
        return "call_missing"
    if not row[0]:
        await session.execute(
            text(
                "UPDATE save_number_messages SET status = 'refused', refusal_code = :off, "
                "due_at = NULL, updated_at = now() WHERE call_id = :cid AND status = 'scheduled'"
            ),
            {"cid": call_id, "off": SWITCHED_OFF},
        )
        return SWITCHED_OFF
    (
        _enabled,
        business,
        agent_id,
        direction,
        from_e,
        to_e,
        language,
        lead_phone,
        hidden,
        agent_language,
        summarised,
        called_at,
    ) = row
    # The caller is the lead's number when the network hid theirs; ours is the other end.
    caller = lead_phone if hidden else (from_e if direction == "inbound" else to_e)
    ours = to_e if direction == "inbound" else from_e
    if not caller or not ours or normalize_phone(str(caller)) is None:
        return "no_number"
    from apps.api.agents.service import resolve_caller_id

    calling = await resolve_caller_id(session, agent_id=agent_id) or ours
    ref = caller_ref(tenant_id, str(caller))
    message_id = await _claim_caller(session, tenant_id=tenant_id, ref=ref, call_id=call_id)
    if message_id is None:
        died = await _settle_dead_claim(session, ref=ref, call_id=call_id)
        if died is False and attempt < WORKER_MAX_TRIES:
            raise Retry(defer=CLAIM_STALE.total_seconds())
        return "unanswered" if died else "already_sent"
    if _too_old(called_at):
        await _finish(session, message_id, status="refused", code=TOO_LATE)
        return f"refused {TOO_LATE}"
    try:
        to_e164 = await _allowed(
            session, tenant_id=tenant_id, agent_id=agent_id, phone_e164=str(caller)
        )
        ready = await _through_the_client(
            session,
            "save_number",
            tenant_id=tenant_id,
            to_e164=to_e164,
            values=[str(business), str(calling)],
            call_language=language,
            agent_language=agent_language,
            call_summarised=bool(summarised),
        )
    except _RefusedError as refused:
        due = _put_off(refused.reason, called_at=called_at)
        if due is not None:
            await _finish(session, message_id, status="scheduled", code=refused.reason, due=due)
            return _Later(due, refused.reason)
        await _finish(
            session,
            message_id,
            status="refused",
            code=refused.reason,
            account_id=refused.account_id,
        )
        return f"refused {refused.reason}"
    return message_id, ready


async def _enqueue_booking(payload: dict[str, Any], *, due: datetime) -> None:
    await enqueue(
        _SAVE_JOB,
        payload,
        job_id=job_id_for(_SAVE_JOB, str(payload["call_id"]), str(int(due.timestamp()))),
        _defer_until=due,
    )


async def send_save_number_message(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Claim, gate, send, record, in that order. Every refusal is recorded on the claim row."""
    tenant_id = UUID(str(payload["tenant_id"]))
    call_id = UUID(str(payload["call_id"]))
    attempt = job_try(ctx)
    ids = {"tenant_id": str(tenant_id), "call_id": str(call_id)}
    async with tenant_session(tenant_id) as session:
        claimed = await _claim_booking(
            session, tenant_id=tenant_id, call_id=call_id, attempt=attempt
        )
    if isinstance(claimed, _Later):
        await _enqueue_booking(payload, due=claimed.due)
        return f"later {claimed.reason}"
    if isinstance(claimed, str):
        return claimed
    message_id, ready = claimed

    answer = await cm.put(ready.route, ready.request)

    again = answer.outcome == "retry" and attempt < WORKER_MAX_TRIES
    async with tenant_session(tenant_id) as session:
        if again:
            # Nothing was sent, so the caller is released for the next try to claim.
            await session.execute(
                text("DELETE FROM save_number_messages WHERE id = :id"), {"id": message_id}
            )
        else:
            status = (
                "sent"
                if answer.outcome == "sent"
                else "refused"
                if answer.reason in cm.OWNER_CLEARS
                else "failed"
            )
            await _finish(
                session,
                message_id,
                status=status,
                code=answer.reason,
                language=ready.route.language,
                account_id=ready.route.account_id,
                ref=answer.ref,
            )
    await _note(tenant_id, ready.route, answer)

    if again:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    if answer.outcome == "sent":
        log.info("save_number_sent", extra=ids)
        return "sent"
    if answer.outcome == "retry" or _ours_to_fix(answer.reason):
        alert(
            "WORKER_DELIVERY",
            "save_number_message_undelivered",
            detail=(
                f"the save-our-number WhatsApp could not be sent after {attempt} attempt(s): "
                f"{answer.reason}"
            ),
            **ids,
        )
        return "failed"
    return f"{'refused' if answer.outcome == 'refused' else 'failed'} {answer.reason}"


# --- what no job will finish ------------------------------------------------------------

#: The hourly sweep's minute: one no other fleet-wide walk uses.
CALLER_MESSAGE_SWEEP_MINUTE: Final = 24
#: How late a message put off may be before its job is taken for lost.
_OVERDUE: Final = timedelta(minutes=15)


async def _sweep_client(tenant_id: UUID) -> tuple[int, int]:
    """(claims closed as not confirmed, messages queued again) for one client."""
    now = datetime.now(UTC)
    old = {"old": now - CLAIM_STALE, "code": cm.UNANSWERED, "late": now - _OVERDUE}
    over = {"over": now - TOO_OLD, "code": TOO_LATE}
    async with tenant_session(tenant_id) as session:
        closed = rowcount_of(
            await session.execute(
                text(
                    "UPDATE lead_events SET payload = payload || jsonb_build_object("
                    "'status', 'unanswered', 'reason', CAST(:code AS text)), updated_at = now() "
                    "WHERE type = 'notification' AND payload->>'kind' = 'campaign_escalation' "
                    "AND payload->>'status' = 'sending' AND updated_at < :old"
                ),
                {"old": old["old"], "code": old["code"]},
            )
        ) + rowcount_of(
            await session.execute(
                text(
                    "UPDATE save_number_messages SET status = 'failed', refusal_code = :code, "
                    "updated_at = now() WHERE status = 'queued' AND updated_at < :old"
                ),
                {"old": old["old"], "code": old["code"]},
            )
        )
        # Put off, and nothing is left to send it for: the contact was reached after all, or its
        # campaign or call is gone.
        await session.execute(
            text(
                "UPDATE lead_events SET payload = payload || jsonb_build_object("
                "'status', 'rejected', 'reason', CAST(:code AS text)), updated_at = now() "
                "WHERE type = 'notification' AND payload->>'kind' = 'campaign_escalation' "
                "AND payload->>'status' = 'scheduled' "
                "AND CAST(payload->>'due' AS timestamptz) < :over"
            ),
            over,
        )
        await session.execute(
            text(
                "UPDATE save_number_messages SET status = 'refused', refusal_code = :code, "
                "due_at = NULL, updated_at = now() WHERE status = 'scheduled' AND due_at < :over"
            ),
            over,
        )
        contacts = (
            await session.execute(
                text(
                    "SELECT payload->>'campaign_id', payload->>'contact_id' FROM lead_events "
                    "WHERE type = 'notification' AND payload->>'kind' = 'campaign_escalation' "
                    "AND payload->>'status' = 'scheduled' "
                    "AND CAST(payload->>'due' AS timestamptz) < :late"
                ),
                {"late": old["late"]},
            )
        ).all()
        calls = (
            await session.execute(
                text(
                    "SELECT call_id FROM save_number_messages WHERE status = 'scheduled' "
                    "AND due_at < :late AND call_id IS NOT NULL"
                ),
                {"late": old["late"]},
            )
        ).all()
    for campaign_id, contact_id in contacts:
        payload = {
            "tenant_id": str(tenant_id),
            "campaign_id": str(campaign_id),
            "contact_id": str(contact_id),
        }
        await _enqueue_contact(payload, due=now)
    for (call_id,) in calls:
        await _enqueue_booking({"tenant_id": str(tenant_id), "call_id": str(call_id)}, due=now)
    return closed, len(contacts) + len(calls)


async def sweep_caller_messages(ctx: dict[str, Any]) -> str:
    """Hourly: a claim whose worker died is closed as not confirmed and never sent again, and a
    message put off whose job was lost is queued again. Both jobs ask every question afresh."""
    closed = queued = failed = probed = 0
    tenants = await live_tenants()
    async for tenant_id in resumed_walk("caller_messages", tenants, WalkBudget()):
        probed += 1
        try:
            done = await _sweep_client(tenant_id)
        except Exception:
            failed += 1
            log.exception("caller_messages_unswept", extra={"tenant_id": str(tenant_id)})
            continue
        closed += done[0]
        queued += done[1]
    if failed or probed < len(tenants):
        alert(
            "WORKER_TERMINAL",
            "caller_messages_sweep_incomplete",
            detail=(
                f"{failed} client(s) could not be checked and {len(tenants) - probed} were not "
                "reached for a WhatsApp to a caller left half sent or put off; the sweep runs "
                "again in an hour, after the last one reached"
            ),
        )
    return f"closed:{closed} queued:{queued} failed:{failed} unreached:{len(tenants) - probed}"


__all__ = [
    "CALLER_MESSAGE_SWEEP_MINUTE",
    "ESCALATION_JOB_NAME",
    "enqueue_campaign_escalation",
    "escalate_campaign_contact",
    "send_save_number_message",
    "sweep_caller_messages",
]
