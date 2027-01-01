"""Tell one member of the account that people were given them to call (D-1413, `crm/handing`): on
their own bell and by email, once of each batch, with how many and a link. Nothing of the people
is in either."""

from __future__ import annotations

from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared.backoff import ladder_delay_s

from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import counted
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.crm.handing import TELL_JOB
from apps.api.db.session import tenant_session
from apps.api.notifications import preferences
from apps.api.tenancy.members import account_is_open
from apps.workers.auth_email import CONSOLE_BASE
from apps.workers.email_render import product_email
from apps.workers.notifications import send_to_each

log = get_logger(__name__)

JOB_NAME: Final = TELL_JOB
KIND: Final = "people_given"
_RETRY_S: Final = (60.0, 300.0)


async def tell_people_given(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    attempt = job_try(ctx)
    tenant_id, user_id = UUID(str(payload["tenant_id"])), UUID(str(payload["user_id"]))
    count, href = int(payload["count"]), str(payload["href"])
    title = f"{counted(count, 'person', 'people')} given to you to call"
    key = f"people-given:{payload['batch']}:{user_id}"
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        row = (
            await session.execute(
                text(
                    "SELECT u.email, o.slug FROM memberships m JOIN users u ON u.id = m.user_id "
                    "JOIN organizations o ON o.id = m.tenant_id "
                    "WHERE m.user_id = :uid AND u.deactivated_at IS NULL"
                ),
                {"uid": user_id},
            )
        ).first()
        if row is None:
            return "left_the_account"
        await preferences.post_bell(
            session,
            tenant_id=tenant_id,
            kind=KIND,
            dedupe_key=key,
            title=title,
            href=href,
            for_user=user_id,
        )
    email = product_email(
        look="campaign",
        subject=title,
        preheader=title,
        heading=title,
        lines=["For each one you see what was said on the last call, and can add how yours went."],
        cta="See who to call",
        url=f"{CONSOLE_BASE}/c/{row.slug}{href}",
        reason="You got this because somebody on your team gave you people to call.",
    )
    if await send_to_each(email, [str(row.email)]):
        log.info("people_given_told", extra={"tenant_id": str(tenant_id), "user_id": str(user_id)})
        return "sent"
    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(_RETRY_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "people_given_undelivered",
        detail=f"people-given email undelivered after {attempt} attempt(s)",
        tenant_id=str(tenant_id),
        user_id=str(user_id),
    )
    return "undelivered"


__all__ = ["JOB_NAME", "KIND", "tell_people_given"]
