"""Jobs for clients' own WhatsApp accounts (D-784).

* `ingest_whatsapp_event` applies one normalized Meta webhook event (`api/whatsapp/
  webhooks.py`) to the client it belongs to: a template's review verdict, an account or
  number event, a failed delivery. The WABA names the client through
  `whatsapp_waba_session`, then everything runs under that client's `tenant_session`.
* `seed_whatsapp_templates` submits WHYB Voice's standard templates to a connected account
  (enqueued through the outbox by `api/whatsapp/signup.queue_templates`);
  `queue_missing_whatsapp_templates` finds, every hour, the accounts connected before a
  standard template or one of its languages was added.

Alarms an operator acts on: a rejected or paused template, an account Meta restricted or a
partner removal, a number whose quality dropped, and repeated delivery failures.
Ids and codes only in every log line (hard rule 6).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final, cast
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.appointments.agents import asking_follows
from apps.api.campaigns.engine_numbers import live_tenants
from apps.api.compliance.audit import write_audit
from apps.api.compliance.consent import read_messaging_consent, record_messaging_consent
from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import ist_moment
from apps.api.core.queue import WORKER_MAX_TRIES, enqueue, job_id_for, job_try
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session, whatsapp_waba_session
from apps.api.reliability.service import mark_inbox_failed, mark_inbox_processed
from apps.api.whatsapp import (
    accounts,
    graph,
    people,
    sends,
    signup,
    template_return,
    templates,
    token_health,
)
from apps.api.whatsapp.webhooks import (
    ACCOUNT_RESTORED,
    ACCOUNT_RESTRICTED,
    ACCOUNT_STOPPING,
    ACCOUNT_WARNING,
    NAME_DECISIONS,
    TOKEN_GONE,
    Tap,
    WabaEvent,
    event_from_payload,
    own_waba_id,
)
from apps.workers import whatsapp_wording
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

#: Number quality events that lower what the number may send.
QUALITY_DROPS: Final = frozenset({"FLAGGED", "DOWNGRADE"})
#: Seconds before each retry of an event that failed to apply.
_RETRY_AFTER_S: Final = (30.0, 120.0)
#: A failure or a tap Meta reported before the send that it is about was committed, and the seconds
#: before each look for it again. One still unmatched at the last is no message we keep, such as
#: one sent outside WHYB Voice.
UNMATCHED: Final = "send_failure_unmatched"
_MATCH_AGAIN_S: Final = (3.0, 15.0)


async def _resolve(waba_id: str) -> tuple[UUID, UUID, datetime | None] | None:
    """The one client that has this account live, the account, and when its owner last signed in
    with Meta. A second client cannot have it live (`ux_whatsapp_accounts_live_waba`)."""
    async with whatsapp_waba_session(waba_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT id, tenant_id, signed_in_at FROM whatsapp_accounts WHERE waba_id = :w "
                    "AND status <> 'disconnected' ORDER BY created_at DESC LIMIT 1"
                ),
                {"w": waba_id},
            )
        ).first()
    return (UUID(str(row[0])), UUID(str(row[1])), row[2]) if row is not None else None


async def _close_inbox(inbox_id: str | None) -> None:
    if not inbox_id:
        return
    async with untenanted_session() as session:
        await mark_inbox_processed(session, row_id=UUID(inbox_id))


async def _fail_inbox(inbox_id: str | None, *, error: str) -> None:
    if not inbox_id:
        return
    try:
        async with untenanted_session() as session:
            await mark_inbox_failed(session, row_id=UUID(inbox_id), error=error)
    except Exception:
        log.exception("whatsapp_event_inbox_unmarked")


async def _refresh_number(
    session: AsyncSession, *, tenant_id: UUID, account_id: UUID
) -> graph.PhoneInfo | None:
    """Read the number's quality, limit and name from Meta after Meta says one changed. None when
    it could not be read.

    The quality webhook names a throughput or limit event, not the quality rating the owner's
    screen shows, so the number itself is asked. Best effort: the webhook's own facts are
    already stored, and a Meta that cannot be read now is read again at the next event.
    """
    account = await accounts.get_account(session, account_id)
    if account.phone_number_id is None:
        return None
    try:
        token = await accounts.account_token(session, tenant_id=tenant_id, account=account)
        info = await graph.phone_info(phone_number_id=account.phone_number_id, token=token)
    except graph.GraphError as exc:
        if exc.token_dead:
            await token_health.mark_token_invalid(session, account_id=account_id, cause=exc.step)
        else:
            log.warning(
                "whatsapp_number_unread",
                extra={"account_id": str(account_id), "meta_code": exc.meta_code},
            )
        return None
    except ProblemError:
        return None
    await session.execute(
        text(
            "UPDATE whatsapp_accounts SET "
            "quality_rating = COALESCE(CAST(:qr AS text), quality_rating), "
            "messaging_limit = COALESCE(CAST(:ml AS text), messaging_limit), "
            "name_status = COALESCE(CAST(:ns AS text), name_status), "
            "verified_name = COALESCE(CAST(:vn AS text), verified_name), updated_at = now() "
            "WHERE id = :id"
        ),
        {
            "id": account_id,
            "qr": info.quality_rating,
            "ml": info.messaging_limit,
            "ns": info.name_status,
            "vn": info.verified_name,
        },
    )
    await sends.record_health(session, account_id=account_id, info=info)
    return info


def _instant(seconds: str | None) -> datetime | None:
    """Meta's times: seconds since 1970."""
    if seconds is not None and seconds.isdigit() and len(seconds) <= 10:
        return datetime.fromtimestamp(int(seconds), UTC)
    return None


def _said_at(event: WabaEvent) -> datetime | None:
    """When Meta says it happened."""
    return _instant(event.at)


def _before_this_connection(event: WabaEvent, signed_in_at: datetime | None) -> bool:
    """Meta repeats a delivery for up to 7 days, so a report can arrive after the account it
    was about was disconnected and connected again, by this client or another. The removal that
    ended the last connection must not end this one. Compared in whole seconds, which is all
    Meta's times hold."""
    said = _said_at(event)
    return (
        said is not None and signed_in_at is not None and said < signed_in_at.replace(microsecond=0)
    )


def _about_another_number(event: WabaEvent, account: accounts.Account) -> bool:
    """The client's account may hold numbers we do not send from; Meta reports on them all."""
    number_id, shown = event.detail.get("number_id"), event.detail.get("number")
    if number_id and account.phone_number_id:
        return number_id != account.phone_number_id
    if shown and account.display_phone_number:
        return shown != "".join(c for c in account.display_phone_number if c.isdigit())
    return False


def _about_another_app(event: WabaEvent) -> bool:
    """A client may remove some other provider's app from the account they share with us."""
    removed, ours = event.detail.get("partner_app_id"), get_settings().meta_app_id
    return event.code in TOKEN_GONE and bool(removed and ours) and removed != ours


async def _withdraw_messages(
    session: AsyncSession, tenant_id: UUID, *, phone_e164: str, at: datetime
) -> None:
    """The person wrote STOP: their permission to be messaged ends, and every send asks for it
    (`actions/whatsapp.assert_recipient_may_be_messaged`). Being called is another permission and
    is left as it is. Meta repeats a report for days, so a yes given after this message stands."""
    held = await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=phone_e164)
    if held.status != "granted" or held.captured_at is None or held.captured_at > at:
        return
    source = "whatsapp_inbound_message"
    await record_messaging_consent(
        session, tenant_id=tenant_id, raw_phone=phone_e164, status="withdrawn", source=source
    )
    # The id served only to find them for this.
    await people.forget(session, phone_e164=phone_e164)
    await write_audit(
        session,
        action="messaging_consent.recorded",
        actor_type="system",
        tenant_id=tenant_id,
        object_type="consent_ledger",
        object_id=None,
        summary={"status": "withdrawn", "source": source},
    )


async def _apply(
    account_id: UUID, tenant_id: UUID, event: WabaEvent, *, last_try: bool = True
) -> str:
    ids = {"tenant_id": str(tenant_id), "account_id": str(account_id), "kind": event.kind}
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE whatsapp_accounts SET last_event_at = now() WHERE id = :id"),
            {"id": account_id},
        )
        at = _said_at(event) or datetime.now(UTC)
        if event.kind in ("delivered", "charged", "reply", "send_failed", "phone_name") and (
            _about_another_number(event, await accounts.get_account(session, account_id))
        ):
            return "another_number"
        person_ref = event.detail.get("person_ref")
        number = event.detail.get("to_e164") or event.detail.get("from_e164")
        if person_ref and number and not event.detail.get("stop"):
            await people.learn(
                session, tenant_id=tenant_id, person_ref=person_ref, phone_e164=number
            )
        if event.kind in ("template_status", "template_category"):
            update = templates.StatusUpdate(
                meta_template_id=event.detail.get("template_id"),
                name=event.detail.get("name"),
                language=event.detail.get("language"),
                event=(event.code or "") if event.kind == "template_status" else "",
                reason=event.detail.get("reason"),
                new_category=event.code if event.kind == "template_category" else None,
                at=at,
            )
            async with asking_follows(session, tenant_id=tenant_id):
                status = await templates.apply_status_update(
                    session, account_id=account_id, update=update
                )
            if status in ("rejected", "paused", "disabled"):
                alert("WORKER_DELIVERY", "whatsapp_template_not_usable", status=status or "", **ids)
            if status == "paused":
                await templates.watch_pause(
                    session, tenant_id=tenant_id, account_id=account_id, update=update
                )
            if event.kind == "template_category":
                alert("WORKER_DELIVERY", "whatsapp_template_recategorised", **ids)
            return status or "template_unknown"
        if event.kind == "template_quality":
            if (event.code or "").upper() == "RED":
                alert("WORKER_DELIVERY", "whatsapp_template_quality_low", **ids)
            return "quality_recorded"
        if event.kind == "account" and _about_another_app(event):
            return "another_app"
        if event.kind == "account":
            code = (event.code or event.change)[:64]
            ends = _instant(event.detail.get("ends"))
            if ends is not None and ends <= datetime.now(UTC):
                # Reported after its own end.
                return "already_over"
            stopping = code.upper() in ACCOUNT_STOPPING
            restored = code.upper() in ACCOUNT_RESTORED
            # A routine event (a partner added, terms signed) must not replace the standing
            # word that Meta stopped this account: the owner's screen reads this column.
            await session.execute(
                text(
                    "UPDATE whatsapp_accounts SET "
                    "account_alert = CASE WHEN :stop OR :back OR status <> 'needs_attention' "
                    "THEN CAST(:code AS text) ELSE account_alert END, "
                    "account_alert_at = CASE WHEN :stop OR :back OR status <> 'needs_attention' "
                    "THEN CAST(:at AS timestamptz) ELSE account_alert_at END, "
                    "restricted_until = CASE WHEN :stop OR :back OR status <> 'needs_attention' "
                    "THEN CAST(:ends AS timestamptz) ELSE restricted_until END, "
                    "status = CASE WHEN :stop THEN 'needs_attention' "
                    "WHEN :back AND status = 'needs_attention' AND setup_error IS NULL "
                    "AND token_invalid_at IS NULL THEN 'connected' ELSE status END "
                    "WHERE id = :id AND status <> 'disconnected' "
                    # An older word arriving late does not replace a newer one, except that a
                    # removal stands whatever came after it.
                    "AND (:gone OR account_alert_at IS NULL "
                    "OR account_alert_at <= CAST(:at AS timestamptz))"
                ),
                {
                    "id": account_id,
                    "code": code,
                    "stop": stopping,
                    "back": restored,
                    "at": at,
                    "ends": ends,
                    "gone": code.upper() in TOKEN_GONE,
                },
            )
            if code.upper() in TOKEN_GONE:
                await token_health.mark_token_invalid(session, account_id=account_id, cause=code)
            if stopping or code.upper() in ACCOUNT_WARNING:
                alert("WORKER_DELIVERY", "whatsapp_account_restricted", meta_event=code, **ids)
            return "account_recorded"
        if event.kind == "security":
            # A new two-step PIN is how a number is moved to another WhatsApp account. The
            # client may have done it themselves, so it is put in front of an operator, no more.
            # Our own change (`signup.set_new_pin`) is reported to us too.
            ours = (
                await session.execute(
                    text(
                        "SELECT pin_set_at BETWEEN CAST(:at AS timestamptz) - interval '10 "
                        "minutes' AND CAST(:at AS timestamptz) + interval '10 minutes' "
                        "FROM whatsapp_accounts WHERE id = :id"
                    ),
                    {"id": account_id, "at": at},
                )
            ).scalar_one()
            if event.code != "PIN_RESET_REQUEST" and not ours:
                alert(
                    "WORKER_DELIVERY",
                    "whatsapp_number_pin_changed",
                    meta_event=event.code or "unknown",
                    **ids,
                )
            return "security_recorded"
        if event.kind in ("phone_quality", "capability"):
            await session.execute(
                text(
                    "UPDATE whatsapp_accounts SET "
                    "messaging_limit = COALESCE(CAST(:lim AS text), messaging_limit) WHERE id = :id"
                ),
                {"id": account_id, "lim": event.detail.get("limit")},
            )
            await _refresh_number(session, tenant_id=tenant_id, account_id=account_id)
            if (event.code or "").upper() in QUALITY_DROPS:
                alert("WORKER_DELIVERY", "whatsapp_number_quality_dropped", **ids)
            return "quality_recorded"
        if event.kind == "charged":
            await session.execute(
                text(
                    "UPDATE whatsapp_accounts SET "
                    "last_charged_at = GREATEST(last_charged_at, CAST(:at AS timestamptz)) "
                    "WHERE id = :id"
                ),
                {"id": account_id, "at": at},
            )
            return "charge_recorded"
        if event.kind == "delivered":
            await session.execute(
                text(
                    "UPDATE whatsapp_accounts SET "
                    "last_delivered_at = GREATEST(last_delivered_at, CAST(:at AS timestamptz)), "
                    "last_charged_at = CASE WHEN :counted "
                    "THEN GREATEST(last_charged_at, CAST(:at AS timestamptz)) "
                    "ELSE last_charged_at END, "
                    # A message that got through is later news than "this number cannot send".
                    "send_block_code = CASE WHEN send_block_at >= CAST(:at AS timestamptz) "
                    "THEN send_block_code END, "
                    "send_block_at = CASE WHEN send_block_at >= CAST(:at AS timestamptz) "
                    "THEN send_block_at END WHERE id = :id"
                ),
                {"id": account_id, "at": at, "counted": event.detail.get("counted") == "yes"},
            )
            return "delivery_recorded"
        if event.kind == "reply":
            from apps.api.appointments import messages as booking
            from apps.api.follow_ups import replies
            from apps.api.follow_ups.runner import stop_for_reply

            tap, about = event.detail.get("tap"), event.detail.get("about")
            # By the message alone: who tapped may be somebody Meta gives no number for.
            taken = (
                not (tap and about)
                or await booking.tapped(
                    session, tenant_id=tenant_id, ref=str(about), answer=cast(Tap, tap), at=at
                )
                or await replies.tapped(
                    session, tenant_id=tenant_id, ref=str(about), tap=cast(Tap, tap), at=at
                )
            )
            if not taken and not last_try:
                return UNMATCHED
            sender, answers = event.detail.get("from_e164"), event.detail.get("answers")
            if sender is None:
                from apps.api.whatsapp.caller_messages import person_messaged

                if person_ref:
                    sender = await people.number_of(session, person_ref=person_ref)
                if sender is None and answers:
                    sender = await person_messaged(session, ref=answers) or await booking.sent_to(
                        session, ref=answers
                    )
                if sender is None:
                    log.warning(
                        "whatsapp_reply_from_nobody_known",
                        extra={**ids, "stop": event.detail.get("stop") == "yes"},
                    )
            stopped = await stop_for_reply(session, phone_e164=sender, at=at) if sender else 0
            if sender and not tap:
                await booking.wrote(session, phone_e164=sender, at=at)
                if stopped:
                    await replies.tell_they_wrote(
                        session, tenant_id=tenant_id, phone_e164=sender, at=at
                    )
            if sender and event.detail.get("stop"):
                await _withdraw_messages(session, tenant_id, phone_e164=sender, at=at)
            return f"reply_stopped_{stopped}"
        if event.kind == "phone_name":
            decision = NAME_DECISIONS.get((event.code or "").upper())
            if decision is not None:
                decided = decision in ("APPROVED", "DECLINED")
                await session.execute(
                    text(
                        "UPDATE whatsapp_accounts SET name_status = CAST(:ns AS text), "
                        "name_rejection = CASE WHEN CAST(:ns AS text) = 'DECLINED' "
                        "THEN CAST(:why AS text) END, "
                        "name_decided_at = CASE WHEN :decided THEN CAST(:at AS timestamptz) "
                        "ELSE name_decided_at END WHERE id = :id AND "
                        "(name_decided_at IS NULL OR name_decided_at <= CAST(:at AS timestamptz))"
                    ),
                    {
                        "id": account_id,
                        "ns": decision,
                        "why": event.detail.get("reason"),
                        "decided": decided,
                        "at": at,
                    },
                )
            # The webhook names no shown name, and a decision on a NEW name leaves the one in use
            # as it was, so the number itself has the last word.
            await _refresh_number(session, tenant_id=tenant_id, account_id=account_id)
            return "name_recorded"
        if event.kind == "send_failed":
            await sends.record_failure(session, account_id=account_id, code=event.code, at=at)
            ref = event.detail.get("message_ref")
            if ref:
                # A message sent to a lead said "sent" when Meta took it; the owner reads
                # the lead's timeline, not our alert, so the failure goes there too.
                from apps.api.appointments.messages import not_delivered
                from apps.api.crm.swipe import record_whatsapp_not_delivered
                from apps.api.whatsapp.caller_messages import record_not_delivered

                found = (
                    await record_whatsapp_not_delivered(session, ref=ref, meta_code=event.code)
                    or await record_not_delivered(session, ref=ref, meta_code=event.code)
                    or await not_delivered(session, ref=ref)
                )
                if not found and not last_try:
                    return UNMATCHED
            alert(
                "WORKER_DELIVERY",
                "whatsapp_message_not_delivered",
                episode=str(account_id),
                meta_code=event.code or "unknown",
                **ids,
            )
            return "send_failure_recorded"
    return "activity"


#: A person's answer that could not be applied is tried again this often, and this many times. Only
#: Meta knew of it and it is told once: dropped, somebody who wrote STOP went on being messaged.
_REPLY_AGAIN: Final = timedelta(minutes=30)
_REPLY_ROUNDS: Final = 48
_INGEST_JOB: Final = "ingest_whatsapp_event"


async def _reply_kept(event: WabaEvent, payload: dict[str, Any]) -> bool:
    """Put a reply that ran out of tries back for later. False when it is no reply, when its
    rounds are over, or when the queue does not answer: it is then given up as any event is."""
    round_ = int(payload.get("round") or 0) + 1
    if event.kind != "reply" or round_ > _REPLY_ROUNDS:
        return False
    try:
        await enqueue(_INGEST_JOB, {**payload, "round": round_}, _defer_by=_REPLY_AGAIN)
    except Exception:
        log.exception("whatsapp_reply_not_kept")
        return False
    log.warning("whatsapp_reply_kept_for_later", extra={"round": round_})
    return True


async def ingest_whatsapp_event(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    raw = payload.get("event")
    if not isinstance(raw, dict):
        return "malformed"
    event = event_from_payload(raw)
    inbox_id = payload.get("inbox_id")
    attempt = job_try(ctx)
    try:
        about_us: str | None = None
        if event.waba_id == own_waba_id():
            # Our own account: its templates, its number and the warnings it carried to admins.
            # A client account may hold the same one (our own business on our own product), so
            # the event goes on to it below.
            from apps.workers.service_warnings import heard_from_meta

            about_us = await heard_from_meta(event, last_try=attempt >= WORKER_MAX_TRIES)
        resolved = await _resolve(event.waba_id)
        if resolved is None and about_us is not None:
            outcome = about_us
        elif resolved is None:
            # A WABA no client has live with us (disconnected, or never ours). Nothing to do.
            log.info("whatsapp_event_unclaimed", extra={"kind": event.kind})
            outcome = "unclaimed"
        elif _before_this_connection(event, resolved[2]):
            log.info("whatsapp_event_before_connection", extra={"kind": event.kind})
            outcome = "before_connection"
        else:
            outcome = await _apply(
                resolved[0], resolved[1], event, last_try=attempt >= WORKER_MAX_TRIES
            )
    except Exception as exc:
        # The webhook already answered Meta 200, so Meta will not redeliver: this job's
        # retries are the only ones, and arq treats a plain raise as terminal, hence
        # `Retry`. The inbox row stays open across retries so the one that succeeds can
        # close it (`mark_inbox_processed` only closes an open row), and is marked 'failed'
        # when the last attempt gives up rather than sitting at 'enqueued'.
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt)) from exc
        await _fail_inbox(inbox_id, error=type(exc).__name__)
        if await _reply_kept(event, payload):
            return "kept"
        alert(
            "WORKER_TERMINAL",
            "whatsapp_event_not_applied",
            detail=(
                f"a {event.kind} event from Meta for a client's WhatsApp account failed "
                f"{attempt} time(s) ({type(exc).__name__}) and was dropped"
            ),
            kind=event.kind,
        )
        return "abandoned"
    if outcome == "template_unknown" and attempt < WORKER_MAX_TRIES:
        # Meta can decide on a template before the transaction that submitted it has
        # committed, and its verdict comes only once. One still unknown at the last try is a
        # template the client made in WhatsApp Manager, which we do not list.
        raise Retry(defer=ladder_delay_s(_RETRY_AFTER_S, attempt))
    if outcome == UNMATCHED:
        raise Retry(defer=ladder_delay_s(_MATCH_AGAIN_S, attempt))
    await _close_inbox(inbox_id)
    return outcome


#: When the first direct check runs, counted from submission: Meta says review "can take up
#: to 24 hours" (`whatsapp/graph.py`), plus an hour for the webhook to land first.
TEMPLATE_FIRST_CHECK_AFTER: Final = timedelta(hours=25)
#: Spacing of later checks, and how many checks run before a still-pending template alarms.
TEMPLATE_RECHECK_EVERY: Final = timedelta(hours=24)
TEMPLATE_CHECKS: Final = 3
#: The pauses Meta names and how long each lasts (templates/template-pausing, read 20 Dec 2026);
#: any other is asked about after the longer.
PAUSE_LASTS: Final[dict[str, timedelta]] = {"FIRST_PAUSE": timedelta(hours=3)}
LONGEST_PAUSE: Final = timedelta(hours=6)
#: How often a pause that has run its time is asked about, and how many times before it alarms.
PAUSE_RECHECK_EVERY: Final = timedelta(hours=1)
PAUSE_CHECKS: Final = 24
_NOT_USABLE: Final = frozenset({"rejected", "paused", "disabled"})
#: `templates.TEMPLATE_CHECK_JOB`, spelled here because `scripts/check_job_wiring` resolves
#: an enqueued job name only through the calling file's own constants.
_CHECK_JOB: Final = "check_whatsapp_template"


async def _schedule_check(
    payload: dict[str, Any], *, check: int, due: datetime, since: datetime
) -> None:
    """`since` is the submission or the pause this check belongs to. Without it in the id, a
    message sent to Meta again found its first check still queued under the same id, and got
    none."""
    template_id = str(payload["template_id"])
    await enqueue(
        _CHECK_JOB,
        {**payload, "check": check},
        job_id=job_id_for(_CHECK_JOB, template_id, str(int(since.timestamp())), str(check)),
        _defer_until=due,
    )


async def check_whatsapp_template(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Ask Meta for a submitted template's verdict when its webhook has not brought one.

    Queued by `templates.submit` for every template Meta accepted as pending. It waits until
    review should be over, asks `GET /<template id>`, and records the answer exactly as the
    webhook would. A template still pending after `TEMPLATE_CHECKS` checks alarms
    `whatsapp_templates_stuck_pending`: the client cannot send it and nothing else will move it.

    A pause is watched the same way from its own end (`templates.watch_pause`), for that pause only:
    one Meta has since ended, or begun again, has a check of its own.
    """
    tenant_id = UUID(str(payload["tenant_id"]))
    template_id = UUID(str(payload["template_id"]))
    check = int(payload.get("check") or 0)
    ids = {"tenant_id": str(tenant_id), "template_id": str(template_id)}
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT status, meta_template_id, name, language, submitted_at, account_id, "
                    "decided_at, rejection_code "
                    "FROM whatsapp_templates WHERE id = :id"
                ),
                {"id": template_id},
            )
        ).first()
        if row is None or row[1] is None:
            return "settled"
        paused_at = payload.get("paused_at")
        if paused_at:
            if row[0] != "paused" or row[6] is None or row[6].isoformat() != paused_at:
                return "settled"
            since: datetime = row[6]
            due = since + PAUSE_LASTS.get(str(row[7]), LONGEST_PAUSE) + PAUSE_RECHECK_EVERY * check
        elif row[0] != "pending" or row[4] is None:
            return "settled"
        else:
            since = row[4]
            due = since + TEMPLATE_FIRST_CHECK_AFTER + TEMPLATE_RECHECK_EVERY * check
        if datetime.now(UTC) < due:
            await _schedule_check(payload, check=check, due=due, since=since)
            return "scheduled"
        account_id = UUID(str(row[5]))
        account = await accounts.get_account(session, account_id)
        if account.status == "disconnected":
            return "disconnected"
        token: str | None
        try:
            token = await accounts.account_token(session, tenant_id=tenant_id, account=account)
        except ProblemError:
            # Read as "Meta could not be read": the next check is still scheduled, so a key
            # that stays unreadable ends in `whatsapp_templates_stuck_pending`, not silence.
            log.warning("whatsapp_template_check_no_token", extra=ids)
            token = None
    meta_id, name, language = str(row[1]), str(row[2]), str(row[3])
    word: str | None = None
    reason: str | None = None
    if token is not None:
        try:
            word, reason = await graph.template_status(template_id=meta_id, token=token)
        except graph.GraphError as exc:
            word, reason = None, None
            if exc.token_dead:
                async with tenant_session(tenant_id) as session:
                    await token_health.mark_token_invalid(
                        session, account_id=account_id, cause=exc.step
                    )
    waiting = "paused" if paused_at else "pending"
    status: str | None = waiting
    # Still paused is no news: recorded, it would move the pause's own start.
    if word is not None and not (paused_at and templates.map_meta_status(word) == "paused"):
        async with (
            tenant_session(tenant_id) as session,
            asking_follows(session, tenant_id=tenant_id),
        ):
            status = await templates.apply_status_update(
                session,
                account_id=account_id,
                update=templates.StatusUpdate(
                    meta_template_id=meta_id,
                    name=name,
                    language=language,
                    event=word,
                    reason=reason,
                ),
            )
    if status in _NOT_USABLE and status != waiting:
        alert("WORKER_DELIVERY", "whatsapp_template_not_usable", status=status or "", **ids)
    if paused_at and status != waiting:
        return status or "unknown"
    if status != waiting:
        # Meta had decided and its webhook never said so (`message_template_status_update`).
        alert(
            "WORKER_STALL",
            "webhook_silent",
            detail=(
                "Meta decided on a client's WhatsApp template and never told us. Check our "
                "webhook in Meta's app dashboard: Operations, Webhooks shows what to look for."
            ),
            episode="whatsapp",
            hook="whatsapp",
        )
        return status or "unknown"
    checks, every = (
        (PAUSE_CHECKS, PAUSE_RECHECK_EVERY)
        if paused_at
        else (TEMPLATE_CHECKS, TEMPLATE_RECHECK_EVERY)
    )
    if check + 1 < checks:
        due = datetime.now(UTC) + every
        await _schedule_check(payload, check=check + 1, due=due, since=since)
        return f"still_{waiting}"
    alert(
        "WORKER_DELIVERY",
        "whatsapp_templates_stuck_pending",
        detail=(
            f"a client's WhatsApp template is still {waiting} at Meta after {checks} "
            "checks (or Meta could not be read); the client cannot send it"
        ),
        **ids,
    )
    return f"stuck_{waiting}"


#: `token_health.TOKEN_CHECK_JOB`, spelled here for `scripts/check_job_wiring` (see `_CHECK_JOB`).
_TOKEN_JOB: Final = "check_whatsapp_token"


async def check_whatsapp_token(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Warn before a client's business token expires, and mark it dead once it has.

    Queued at connect when Meta states an expiry (`token_health.record_token_info`). It reads
    the account's CURRENT expiry each time, so a Reconnect that brought a new date moves the
    next run instead of alarming about the old one. Two stops: the warning,
    `whatsapp_reconnect_warning_days` before, when the owner's screen already asks for a
    Reconnect; and the expiry itself, when the token is marked invalid so nothing tries it.

    The next stop waits months in Redis, so the hourly walk asks the same of every connected
    account (`_see_to_tokens`): with it still queued under its id nothing happens twice, and
    one lost with Redis is queued again.
    """
    del ctx
    return await _see_to_token(
        UUID(str(payload["tenant_id"])), UUID(str(payload["account_id"])), payload
    )


async def _see_to_token(tenant_id: UUID, account_id: UUID, payload: dict[str, Any]) -> str:
    ids = {"tenant_id": str(tenant_id), "account_id": str(account_id)}
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        account = await accounts.get_account(session, account_id)
        expires = account.token_expires_at
        if account.status == "disconnected" or account.token_invalid_at is not None:
            return "settled"
        if expires is None:
            return "no_expiry"
        if now >= expires:
            await token_health.mark_token_invalid(session, account_id=account_id, cause="expired")
            return "expired"
        warn_at = expires - timedelta(days=get_settings().whatsapp_reconnect_warning_days)
    due, stage = (warn_at, "warn") if now < warn_at else (expires, "expire")
    queued = await enqueue(
        _TOKEN_JOB,
        payload,
        job_id=job_id_for(_TOKEN_JOB, str(account_id), str(int(expires.timestamp())), stage),
        _defer_until=due,
    )
    if queued is None:
        return "waiting"
    if stage == "expire":
        alert(
            "WORKER_DELIVERY",
            "whatsapp_token_expiring",
            detail=(
                f"a client's WhatsApp key stops working on {ist_moment(expires)}; "
                "the owner's screen asks them to press Reconnect WhatsApp"
            ),
            **ids,
        )
    return "warned" if stage == "expire" else "scheduled"


async def seed_whatsapp_templates(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    account_id = UUID(str(payload["account_id"]))
    ids = {"tenant_id": str(tenant_id), "account_id": str(account_id)}
    async with tenant_session(tenant_id) as session:
        account = await accounts.get_account(session, account_id)
        if account.status == "disconnected":
            return "disconnected"
        try:
            token = await accounts.account_token(session, tenant_id=tenant_id, account=account)
        except Exception:
            # Nothing else submits these templates again, so an operator must hear of it.
            alert(
                "WORKER_DELIVERY",
                "whatsapp_templates_not_submitted",
                detail="the account's key could not be read, so no template was submitted",
                reason="no_token",
                **ids,
            )
            return "no_token"
        # Before the ready-made ones are counted: what came back is not written again.
        await template_return.take_back(
            session,
            tenant_id=tenant_id,
            account_id=account_id,
            waba_id=account.waba_id,
            token=token,
        )
        owed = await templates.standard_owed(session, tenant_id=tenant_id, account_id=account_id)
    # Asked with no transaction open: a model may take many seconds.
    tailored = await whatsapp_wording.tailor(tenant_id, owed)
    async with tenant_session(tenant_id) as session:
        if (await accounts.get_account(session, account_id)).status == "disconnected":
            return "disconnected"
        counts = await templates.seed_standard(
            session,
            tenant_id=tenant_id,
            account_id=account_id,
            waba_id=account.waba_id,
            token=token,
            tailored=tailored,
        )
    if counts["failed"]:
        alert(
            "WORKER_DELIVERY",
            "whatsapp_templates_not_submitted",
            failed=str(counts["failed"]),
            **ids,
        )
    log.info("whatsapp_templates_seeded", extra={**ids, **counts})
    return "seeded"


#: The hourly walk's minute: one no other fleet-wide walk uses.
MISSING_TEMPLATES_MINUTE: Final = 59


async def _end_restrictions(session: AsyncSession, *, tenant_id: UUID) -> None:
    """Meta says when a restriction ends and never that it has: let the number send again once the
    time has passed, or once Meta's own reading of it is clear."""
    for account in await accounts.list_accounts(session):
        code = account.account_alert
        if code not in ACCOUNT_RESTRICTED | ACCOUNT_WARNING:
            continue
        if await sends.lift_restriction(session, account_id=account.id, info=None):
            continue
        if code in ACCOUNT_RESTRICTED and account.token_state() != "invalid":
            info = await _refresh_number(session, tenant_id=tenant_id, account_id=account.id)
            await sends.lift_restriction(session, account_id=account.id, info=info)


async def _see_to_tokens(tenant_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT id FROM whatsapp_accounts WHERE status <> 'disconnected' "
                "AND token_expires_at IS NOT NULL AND token_invalid_at IS NULL"
            )
        )
        accounts_held = [UUID(str(row)) for row in rows.scalars()]
    for account_id in accounts_held:
        payload = {"tenant_id": str(tenant_id), "account_id": str(account_id)}
        await _see_to_token(tenant_id, account_id, payload)


async def _queue_missing(tenant_id: UUID) -> bool:
    from apps.api.crm.swipe import connected_account

    async with tenant_session(tenant_id) as session:
        await _end_restrictions(session, tenant_id=tenant_id)
        account = await connected_account(session)
        if account is None or account.templates_seeded_at is None:
            # Not connected, or its first submission is still owed and shown on its screen.
            return False
        if account.send_block_code is not None:
            # Nothing tells us when Meta lifts it, and nothing is sent that would show it.
            await _refresh_number(session, tenant_id=tenant_id, account_id=account.id)
        if not await templates.standard_missing(
            session, tenant_id=tenant_id, account_id=account.id
        ):
            return False
        await signup.queue_templates(
            session, account_id=account.id, tenant_id=tenant_id, again=True
        )
    return True


async def queue_missing_whatsapp_templates(ctx: dict[str, Any]) -> str:
    """Hourly: queue the ready-made messages a connected account has never had, read again a
    number Meta restricted or said cannot send, and see that the check on a key that expires is
    still queued (`check_whatsapp_token`). A message is stored before it is sent to Meta, so
    an account is queued once for each addition; one its owner deleted at Meta counts as had."""
    queued = failed = probed = 0
    tenants = await live_tenants()
    async for tenant_id in resumed_walk("whatsapp_templates", tenants, WalkBudget()):
        probed += 1
        try:
            await _see_to_tokens(tenant_id)
            queued += await _queue_missing(tenant_id)
        except Exception:
            failed += 1
            log.exception("whatsapp_templates_missing_unread", extra={"tenant_id": str(tenant_id)})
    if failed or probed < len(tenants):
        alert(
            "WORKER_TERMINAL",
            "whatsapp_templates_walk_incomplete",
            detail=(
                f"{failed} client(s) could not be checked and {len(tenants) - probed} were not "
                "reached for a ready-made WhatsApp message they still lack or a WhatsApp key "
                "about to expire; the walk runs again in an hour, after the last one reached"
            ),
        )
    return f"queued:{queued} failed:{failed} unreached:{len(tenants) - probed}"


__all__ = [
    "MISSING_TEMPLATES_MINUTE",
    "TEMPLATE_CHECKS",
    "check_whatsapp_template",
    "check_whatsapp_token",
    "ingest_whatsapp_event",
    "queue_missing_whatsapp_templates",
    "seed_whatsapp_templates",
]
