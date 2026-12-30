"""The first-round summary of a campaign (D-1315, `notifications/campaign_round`): the bell item and
the email in one job, WhatsApp in its own, so neither waits for or repeats the other."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.campaigns import results
from apps.api.campaigns.service import retry_policy_view
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.notifications import campaign_round, preferences
from apps.api.notifications.campaign_round import HELD_SQL
from apps.api.ops.admin_warnings import send_whatsapp
from apps.api.tenancy.caller_words import caller_words_for
from apps.api.tenancy.members import account_is_open
from apps.workers.account_closure import account_recipients
from apps.workers.auth_email import CONSOLE_BASE
from apps.workers.email_render import product_email
from apps.workers.notifications import send_to_each
from apps.workers.whatsapp import resolve_destination

log = get_logger(__name__)

_RETRY_S = (60.0, 300.0)


@dataclass(frozen=True, slots=True)
class _Read:
    name: str
    round: campaign_round.Round


async def _read(session: AsyncSession, campaign_id: UUID) -> _Read | None:
    row = (
        await session.execute(
            text(
                "SELECT c.name, c.retry_policy, (SELECT count(*) FROM campaign_contacts cc "
                "WHERE cc.campaign_id = c.id AND cc.included AND cc.attempts > 0 "
                "AND cc.status IN ('pending', 'dialing')), "
                "(SELECT count(*) FROM campaign_contacts cc WHERE cc.campaign_id = c.id "
                f"AND cc.attempts = 0 AND {HELD_SQL}) "
                "FROM campaigns c WHERE c.id = :cid"
            ),
            {"cid": campaign_id},
        )
    ).first()
    if row is None:
        return None
    result = await results.summary(session, campaign_id=campaign_id, include_spend=False)
    tries = int(retry_policy_view(row[1])["max_attempts"])
    said = campaign_round.figures(result, again=int(row[2]), tries=tries, held=int(row[3]))
    return _Read(str(row[0]), said)


async def notify_campaign_first_round(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    attempt = job_try(ctx)
    tenant_id = UUID(str(payload["tenant_id"]))
    campaign_id = UUID(str(payload["campaign_id"]))
    at = datetime.fromisoformat(str(payload["at"]))
    key = campaign_round.dedupe_key(campaign_id, at)
    href = f"/campaigns/{campaign_id}"
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        read = await _read(session, campaign_id)
        if read is None:
            return "campaign_missing"
        words = await caller_words_for(session, tenant_id)
        title = campaign_round.title(read.name, read.round, words)
        if get_settings().whatsapp_enabled:
            asked = await preferences.gate(
                session,
                tenant_id=tenant_id,
                kind=campaign_round.KIND,
                channel="whatsapp",
                dedupe_key=key,
                title=title,
                href=href,
                ref={"campaign_id": str(campaign_id), "at": at.isoformat()},
            )
            if asked == "send":
                await campaign_round.queue_whatsapp(
                    session, tenant_id=tenant_id, campaign_id=campaign_id, at=at
                )
        if payload["over"]:
            return "finished_says_it"
        await preferences.post_bell(
            session,
            tenant_id=tenant_id,
            kind=campaign_round.KIND,
            dedupe_key=key,
            title=title,
            href=href,
            at=at,
        )
        decision = await preferences.gate(
            session,
            tenant_id=tenant_id,
            kind=campaign_round.KIND,
            channel="email",
            dedupe_key=key,
            title=title,
            href=href,
        )
        recipients = await account_recipients(session, tenant_id=tenant_id)
        slug = str(
            await session.scalar(
                text("SELECT slug FROM organizations WHERE id = :tid"), {"tid": tenant_id}
            )
        )
    if decision != "send":
        return f"email_{decision}"
    if not recipients:
        log.warning("campaign_round_no_recipient", extra={"campaign_id": str(campaign_id)})
        return "no_recipient"
    email = product_email(
        look="campaign",
        subject="Everyone on your campaign has been called once",
        preheader=title,
        heading="Everyone has been called once",
        lines=campaign_round.lines(read.name, read.round),
        tiles=campaign_round.tiles(read.round),
        facts=campaign_round.facts(read.round, words),
        cta="See the results",
        url=f"{CONSOLE_BASE}/c/{slug}{href}",
        reason="You got this because campaign alerts are on in your alert settings.",
        settings_url=f"{CONSOLE_BASE}/c/{slug}/settings/alerts",
    )
    if await send_to_each(email, recipients):
        log.info("campaign_round_notified", extra={"campaign_id": str(campaign_id)})
        return "sent"
    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(_RETRY_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "campaign_round_undelivered",
        detail=f"first-round summary email undelivered after {attempt} attempt(s)",
        tenant_id=str(tenant_id),
        campaign_id=str(campaign_id),
    )
    return f"exhausted after {attempt}"


async def send_campaign_round_whatsapp(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """To an owner who agreed to WhatsApp, once Meta has approved the message."""
    tenant_id = UUID(str(payload["tenant_id"]))
    campaign_id = UUID(str(payload["campaign_id"]))
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        destination = await resolve_destination(session, tenant_id)
        if destination is None or destination.opt_in_at is None:
            return "no_opt_in"
        read = await _read(session, campaign_id)
        if read is None:
            return "campaign_missing"
    sent = await send_whatsapp(
        destination, "campaign_round", campaign_round.whatsapp_variables(read.name, read.round)
    )
    if sent.retryable and job_try(ctx) < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(_RETRY_S, job_try(ctx)))
    log.info(
        "campaign_round_whatsapp",
        extra={"campaign_id": str(campaign_id), "delivered": sent.delivered},
    )
    return "sent" if sent.delivered else sent.reason or "undelivered"


__all__ = ["notify_campaign_first_round", "send_campaign_round_whatsapp"]
