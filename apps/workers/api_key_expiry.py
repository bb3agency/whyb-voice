"""Tell the owner before an API key their systems use stops working.

A key lives 90 days unless somebody renews it (`api_keys/service.LIFETIME`), and until now only
its own page said so. The day it lapsed, every call and lead the client's software sent was
refused, and nobody at the business had been told.

* `warn_expiring_api_keys`: once a day, every account: each working key that was used in the last
  `STILL_USED` and lapses within `RENEW_FROM` gets a notice promised, and a second one in its last
  `LAST_CALL`. A key nobody uses is left to lapse in silence.
* `notify_api_key_expiring`: that notice, by email and on the bell. It reads the key again first,
  so one renewed or revoked since is not announced.

The key is named by the name its owner gave it, never by any of its characters.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.announcements import service as announcements
from apps.api.announcements.models import MAX_MESSAGE_CHARS
from apps.api.announcements.schemas import AnnouncementIn
from apps.api.api_keys.service import RENEW_FROM
from apps.api.core.alerting import alert
from apps.api.core.console_links import CONSOLE_BASE
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import ist_day
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.session import admin_session, tenant_session
from apps.api.reliability.service import enqueue_outbox_once
from apps.workers.account_closure import account_recipients
from apps.workers.email_render import Email, account_reason, product_email
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

NOTICE_JOB: Final = "notify_api_key_expiring"
#: Morning in India, at a minute no other fleet-wide walk uses (`tests/job_registration_test.py`).
WARN_HOUR_IST: Final = 10
WARN_MINUTE: Final = 46
#: A key used this recently is one something depends on.
STILL_USED: Final = timedelta(days=30)
#: The second notice, for a first one nobody acted on.
LAST_CALL: Final = timedelta(days=3)
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (30.0, 120.0)
KEYS_PATH: Final = "/integrations/developers"

_DIRECTORY: Final = (
    "SELECT id FROM organizations WHERE deleted_at IS NULL AND status <> 'churned' ORDER BY id"
)
_LAPSING: Final = (
    "SELECT id, expires_at FROM api_keys WHERE revoked_at IS NULL "
    "AND expires_at > :now AND expires_at <= :until AND last_used_at > :used_since ORDER BY id"
)


async def promise_notices(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """The notices this account's keys are due and were not promised before. Returns how many."""
    rows = (
        await session.execute(
            text(_LAPSING), {"now": now, "until": now + RENEW_FROM, "used_since": now - STILL_USED}
        )
    ).all()
    promised = 0
    for key_id, expires_at in rows:
        stage = "last" if expires_at - now <= LAST_CALL else "first"
        # A renewal moves the date, so the next lapse is announced again.
        lapse = f"{key_id}:{int(expires_at.timestamp())}"
        made = await enqueue_outbox_once(
            session,
            job=NOTICE_JOB,
            payload={"tenant_id": str(tenant_id), "key_id": str(key_id)},
            dedupe_key=f"api-key-expiring:{lapse}:{stage}",
        )
        promised += made is not None
    return promised


async def warn_expiring_api_keys(ctx: dict[str, Any]) -> str:
    del ctx
    now = datetime.now(UTC)
    async with admin_session() as directory:
        tenants = [UUID(str(t)) for t in (await directory.execute(text(_DIRECTORY))).scalars()]
    promised = failed = probed = 0
    async for tenant_id in resumed_walk("api_key_expiry", tenants, WalkBudget()):
        probed += 1
        try:
            async with tenant_session(tenant_id) as session:
                promised += await promise_notices(session, tenant_id=tenant_id, now=now)
        except Exception as exc:
            failed += 1
            log.error(
                "api_key_expiry_tenant_failed",
                extra={"tenant_id": str(tenant_id), "error": type(exc).__name__},
            )
    if failed or probed < len(tenants):
        alert(
            "WORKER_TERMINAL",
            "api_key_expiry_incomplete",
            detail=(
                f"{failed} account(s) failed and {len(tenants) - probed} were not reached; their "
                "owners may not hear that an API key is about to stop. Tomorrow's run tries again."
            ),
        )
    return f"promised={promised} failed={failed} probed={probed}"


def compose(*, business: str, key: str, expires_at: datetime, slug: str) -> Email:
    return product_email(
        subject=f"Your API key “{key}” stops on {ist_day(expires_at)}",
        preheader="Renew it with one press, and nothing you run has to change.",
        heading=f"“{key}” stops working on {ist_day(expires_at)}",
        lines=[
            f"Your own software uses this key to work with {business}. After that day we refuse "
            "everything it sends: calls, leads and reads.",
            "Press Renew to keep it for another 90 days. The key stays the same, so there is "
            "nothing to change in your software.",
            "If you no longer need it, you can leave it.",
        ],
        cta="Open API keys",
        url=f"{CONSOLE_BASE}/c/{slug}{KEYS_PATH}",
        reason=account_reason(business),
    )


def in_app_message(key: str, expires_at: datetime) -> str:
    then = f"” stops on {ist_day(expires_at)}. Renew it to keep your software working."
    said = f"Your API key “{key}"
    room = MAX_MESSAGE_CHARS - len(then)
    return (said if len(said) <= room else f"{said[: room - 1]}…") + then


async def notify_api_key_expiring(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id, key_id = UUID(str(payload["tenant_id"])), UUID(str(payload["key_id"]))
    attempt = job_try(ctx)
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT k.name, k.expires_at, k.revoked_at, o.name, o.slug FROM api_keys k "
                    "JOIN organizations o ON o.id = k.tenant_id WHERE k.id = :id"
                ),
                {"id": key_id},
            )
        ).first()
        if row is None or row[2] is not None or not now < row[1] <= now + RENEW_FROM:
            return "nothing_to_tell"
        key, expires_at, _revoked, business, slug = row
        recipients = await account_recipients(session, tenant_id=tenant_id)

    if attempt == 1:
        async with admin_session() as session:
            await announcements.create(
                session,
                AnnouncementIn(
                    message=in_app_message(str(key), expires_at),
                    link_url=KEYS_PATH,
                    link_label="Open API keys",
                    tone="warning",
                    audience="tenant",
                    target_tenant_id=tenant_id,
                    ends_at=expires_at,
                ),
                admin_user_id=None,
            )

    email = compose(business=str(business), key=str(key), expires_at=expires_at, slug=str(slug))
    transport = get_transport(EmailPurpose.NOTIFICATIONS)
    delivered = [
        address
        for address in recipients
        if await asyncio.to_thread(
            transport.send, to=address, subject=email.subject, body=email.text, html=email.html
        )
    ]
    if delivered:
        return "sent"
    if recipients and attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "api_key_expiry_notice_undelivered",
        detail="the email that a client's API key is about to stop reached nobody",
        tenant_id=str(tenant_id),
    )
    return "undelivered"


__all__ = [
    "NOTICE_JOB",
    "WARN_HOUR_IST",
    "WARN_MINUTE",
    "compose",
    "in_app_message",
    "notify_api_key_expiring",
    "promise_notices",
    "warn_expiring_api_keys",
]
