"""What somebody answers to a Follow-up's WhatsApp (D-1418).

A client's own message may carry two reply buttons, known by their place
(`whatsapp/template_edit.FOLLOW_UP_REPLIES`): the first asks to be called, the second says not now.
A tap comes back with the message it was on, which the person's timeline knows by `message_ref`.
"Call me" is a call they asked for, made through the call-back tick like every other. Anything they
write instead stops what stops on a reply, as always, and the business is told.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.callbacks import service as callbacks
from apps.api.compliance.consent import record_callback_request_consent
from apps.api.core.logging import get_logger
from apps.api.db.base import uuid7
from apps.api.follow_ups import runner
from apps.api.ingest import lead_policy
from apps.api.whatsapp.webhooks import Tap

log = get_logger(__name__)

#: What the agent is told of why they are rung.
CALL_ME_NOTE: Final = "They pressed the button on our WhatsApp that asks us to call them."

_SENT_SQL: Final = text(
    "SELECT l.id AS lead_id, l.phone_e164, "
    "CASE WHEN left(e.actor, 10) = 'follow-up:' THEN substr(e.actor, 11) END AS follow_up_id "
    "FROM lead_events e JOIN leads l ON l.id = e.lead_id AND l.deleted_at IS NULL "
    "WHERE e.type = 'notification' AND e.payload ->> 'kind' = 'client_follow_up' "
    "AND e.payload ->> 'status' = 'sent' AND e.payload ->> 'message_ref' = :ref LIMIT 1"
)


async def tapped(
    session: AsyncSession, *, tenant_id: UUID, ref: str, tap: Tap, at: datetime
) -> bool:
    """They tapped a button of the message with this reference. False when it is none of ours."""
    sent = (await session.execute(_SENT_SQL, {"ref": ref})).first()
    if sent is None:
        return False
    phone = str(sent.phone_e164)
    await runner.hold_for_phones(session, phones=[phone])
    ends = "asked_for_call" if tap == "call_me" else "not_now"
    await runner.stop_for_reply(session, phone_e164=phone, at=at, reason=ends)
    if sent.follow_up_id is not None:
        # The one that asked ends on its own buttons, also where its owner lets it run on a reply.
        await runner.stop_runs(
            session,
            where="r.phone_e164 = :phone AND r.follow_up_id = CAST(:fid AS uuid)",
            params={"phone": phone, "fid": sent.follow_up_id},
            reason=ends,
        )
    if tap == "call_me":
        await _call_them(
            session, tenant_id=tenant_id, lead_id=sent.lead_id, phone_e164=phone, ref=ref
        )
    log.info("follow_up_message_tapped", extra={"lead_id": str(sent.lead_id), "tap": tap})
    return True


async def _call_them(
    session: AsyncSession, *, tenant_id: UUID, lead_id: UUID, phone_e164: str, ref: str
) -> None:
    """Book the call, for now or the next minute the account calls in. Once a message, however often
    it is tapped: the key is the message's own."""
    from apps.api.crm.swipe import contact_agent

    now = datetime.now(UTC)
    due = lead_policy.align(await lead_policy.load_plan(session), now)
    if due is None:
        return
    booked = await callbacks.book(
        session,
        callback_id=uuid7(),
        tenant_id=tenant_id,
        agent_id=await contact_agent(session, lead_id, None),
        source_call_id=None,
        source_execution_id=f"{callbacks.TAPPED_PREFIX}{ref}",
        lead_id=lead_id,
        phone_e164=phone_e164,
        requested_at=due,
        booked_at=now,
        note=CALL_ME_NOTE,
        language=None,
    )
    if booked is not None:
        await record_callback_request_consent(
            session,
            tenant_id=tenant_id,
            phone_e164=phone_e164,
            call_id=None,
            callback_id=booked[0],
            callback_at=due,
            tapped=ref,
        )


async def tell_they_wrote(
    session: AsyncSession, *, tenant_id: UUID, phone_e164: str, at: datetime
) -> None:
    """Their words stopped a Follow-up, and only the business can read them: its own WhatsApp has
    them, we never keep them. One bell item a person a day."""
    from apps.api.crm.attention import who_is
    from apps.api.notifications.preferences import post_bell

    lead = (
        await session.execute(
            text(
                "SELECT id, name FROM leads WHERE phone_e164 = :phone AND deleted_at IS NULL "
                "ORDER BY updated_at DESC, id LIMIT 1"
            ),
            {"phone": phone_e164},
        )
    ).first()
    if lead is None:
        return
    await post_bell(
        session,
        tenant_id=tenant_id,
        kind="follow_up_reply",
        dedupe_key=f"follow-up-reply:{lead.id}:{at:%Y-%m-%d}",
        title=f"{await who_is(session, lead.name)} answered your message",
        detail="Read it in your WhatsApp. The follow-up has stopped.",
        href=f"/leads/{lead.id}",
        at=at,
    )


__all__ = ["CALL_ME_NOTE", "tapped", "tell_they_wrote"]
