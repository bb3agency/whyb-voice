"""The "save our number" WhatsApp (founder, 11 Oct 2026, D-746; from the client's own WhatsApp
since D-1152).

When a caller books an appointment or a call-back, the business can send them one WhatsApp
naming the number our agent calls from, so they pick up the next call instead of ignoring an
unknown number. Who sends it, its switch and its words are `whatsapp/caller_messages`.

WHAT MUST HOLD BEFORE IT IS SENT, in `workers/caller_messages.send_save_number_message`:
the switch is on; this caller of this client has never been sent one (`save_number_messages`
is unique on a keyed hash of the number, so "once ever" is the database's answer); the dial
gate's do-not-call, hours, halt and account checks; and the caller's own messaging opt-in. A
caller who booked has not thereby opted in to WhatsApp, so it reaches only callers whose
opt-in is on file: that is the consent rule working, not a gap to code around.

WHO PAYS. The client, to Meta, on their own card.
"""

from __future__ import annotations

import hashlib
import hmac
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.settings import get_settings, resolve_hmac_key
from apps.api.reliability.service import enqueue_outbox_once

SEND_JOB: Final = "send_save_number_message"


def caller_ref(tenant_id: UUID, phone_e164: str) -> str:
    """A keyed hash of one caller of one client: the number is never stored. Keyed with
    the idempotency-scope secret, which never rotates, so the same caller always maps to the
    same row (an unkeyed hash of an Indian number is reversible by enumeration)."""
    settings = get_settings()
    material = resolve_hmac_key(
        settings.idempotency_scope_secret,
        env_var="IDEMPOTENCY_SCOPE_SECRET",
        purpose="save-our-number caller references",
        code="idempotency_not_configured",
        title="Idempotent requests are not configured",
        local_fallback=f"whyb-local-dev-idempotency-scope-key:{settings.app_env}",
        app_env=settings.app_env,
    )
    message = f"save-number:{tenant_id}:{phone_e164}".encode()
    return hmac.new(material, message, hashlib.sha256).hexdigest()


async def queue_if_booked(session: AsyncSession, *, tenant_id: UUID, call_id: UUID) -> bool:
    """Queue the message for a completed call in which a call-back or appointment was
    booked, when the switch is on. Once per call (the outbox key); once per caller is the
    worker's, against `save_number_messages`. Called in the pipeline's last transaction."""
    row = (
        await session.execute(
            text(
                "SELECT o.save_number_message_enabled, c.forwarding_test_id IS NULL, "
                "(c.outcome_tag = 'call_back_booked' OR EXISTS (SELECT 1 FROM "
                "action_invocations i WHERE i.call_ref = c.engine_call_id "
                "AND i.status = 'booked')) "
                "FROM calls c JOIN organizations o ON o.id = c.tenant_id WHERE c.id = :cid"
            ),
            {"cid": call_id},
        )
    ).first()
    if row is None or not row[0] or not row[1] or not row[2]:
        return False
    queued = await enqueue_outbox_once(
        session,
        job=SEND_JOB,
        payload={"tenant_id": str(tenant_id), "call_id": str(call_id)},
        dedupe_key=f"save-number:{call_id}",
    )
    return queued is not None


__all__ = ["SEND_JOB", "caller_ref", "queue_if_booked"]
